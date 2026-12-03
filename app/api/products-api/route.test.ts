import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getStateForRequest: vi.fn(),
  saveStateForRequest: vi.fn(),
  checkWritePermission: vi.fn(),
  getRequestUser: vi.fn(),
  canAccessRecord: vi.fn(() => true),
  buildProductsBody: vi.fn((db: any) => ({ success: true, products: db.products })),
  normalizeDashboardState: vi.fn(),
}))

vi.mock('server-only', () => ({}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}))

vi.mock('@/modules/products/service', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    getStateForRequest: mocks.getStateForRequest,
    getPartialStateForRequest: mocks.getStateForRequest,
    saveStateForRequest: mocks.saveStateForRequest,
    checkWritePermission: mocks.checkWritePermission,
    getRequestUser: mocks.getRequestUser,
    canAccessRecord: mocks.canAccessRecord,
    buildProductsBody: mocks.buildProductsBody,
    normalizeDashboardState: mocks.normalizeDashboardState,
  }
})

import { GET, POST, DELETE } from './route'

const user = { id: 'usr_1', role: 'user' }

function makeDb() {
  return {
    products: [{ id: 'prod_1', userId: 'usr_1', name: 'Laptop', costPrice: 500, salePrice: 650 }],
  }
}

function postRequest(body: unknown) {
  return new Request('http://localhost/api/products-api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function deleteRequest(id: string) {
  return new Request(`http://localhost/api/products-api?id=${id}`, { method: 'DELETE' })
}

describe('GET /api/products-api', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canAccessRecord.mockReturnValue(true)
  })

  it('devuelve 401 sin usuario', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())
    mocks.getRequestUser.mockReturnValue(null)

    const res: any = await GET(new Request('http://localhost/api/products-api'))
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('No autenticado')
    expect(mocks.buildProductsBody).not.toHaveBeenCalled()
  })

  it('devuelve el catálogo del usuario', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)
    mocks.getRequestUser.mockReturnValue(user)

    const res: any = await GET(new Request('http://localhost/api/products-api'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.products).toEqual(db.products)
  })
})

describe('POST /api/products-api', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.checkWritePermission.mockReturnValue({ allowed: true, user })
    mocks.getRequestUser.mockReturnValue(user)
    mocks.canAccessRecord.mockReturnValue(true)
    mocks.saveStateForRequest.mockResolvedValue(undefined)
  })

  it('calcula el precio de venta desde costo y margen', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await POST(postRequest({
      name: '  Tablet  ',
      category: ' Electrónica ',
      costPrice: 100,
      stock: 3,
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      name: 'Tablet',
      category: 'Electrónica',
      costPrice: 100,
      salePrice: 130,
      profitMarginPercent: 30,
      manualSalePrice: false,
      stock: 3,
      userId: 'usr_1',
    })
    expect(mocks.saveStateForRequest).toHaveBeenCalledWith(expect.anything(), db)
  })

  it('calcula el margen cuando el precio de venta es manual', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await POST(postRequest({
      name: 'Monitor',
      costPrice: 100,
      salePrice: 150,
      manualSalePrice: true,
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      salePrice: 150,
      profitMarginPercent: 50,
      manualSalePrice: true,
    })
  })

  it('guarda el switch Activo/Inactivo (default activo)', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)

    const created: any = await POST(postRequest({ name: 'Dinero en efectivo', isCash: true, costPrice: 0 }))
    expect((await created.json()).product).toMatchObject({ isActive: true, isCash: true })

    const updated: any = await POST(postRequest({ id: 'prod_1', name: 'Laptop', isActive: false }))
    const body = await updated.json()
    expect(updated.status).toBe(200)
    expect(body.product).toMatchObject({ isActive: false, name: 'Laptop' })
  })

  it('respeta la bandera explícita isCash aunque el nombre o categoría digan efectivo', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await POST(postRequest({
      name: 'Dinero en efectivo',
      category: 'Efectivo',
      isCash: false,
      costPrice: 100,
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({ isCash: false, category: 'Efectivo' })
  })

  it('rechaza un producto sin nombre', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await POST(postRequest({ name: '   ', costPrice: 10 }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('El nombre del producto es obligatorio')
    expect(mocks.saveStateForRequest).not.toHaveBeenCalled()
  })

  it('persiste la programación de pago semanal y limpia días residuales', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await POST(postRequest({
      name: 'Laptop',
      costPrice: 100,
      paymentFrequency: 'semanal',
      paymentWeekday: 4,
      paymentDays: [10, 25],
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      paymentFrequency: 'semanal',
      paymentWeekday: 4,
      paymentDays: [],
    })
  })

  it('persiste los dos días del cobro quincenal', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await POST(postRequest({
      name: 'Moto',
      costPrice: 100,
      paymentFrequency: 'quincenal',
      paymentDays: ['5', '20'],
      paymentWeekday: 2,
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      paymentFrequency: 'quincenal',
      paymentWeekday: null,
      paymentDays: [5, 20],
    })
  })

  it('rechaza días inválidos o repetidos según la frecuencia', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const sameDays: any = await POST(postRequest({
      name: 'Moto',
      costPrice: 100,
      paymentFrequency: 'quincenal',
      paymentDays: [5, 5],
    }))
    expect(sameDays.status).toBe(400)
    expect((await sameDays.json()).error).toMatch(/diferentes/i)

    const missingWeekday: any = await POST(postRequest({
      name: 'Laptop',
      costPrice: 100,
      paymentFrequency: 'semanal',
    }))
    expect(missingWeekday.status).toBe(400)
    expect((await missingWeekday.json()).error).toMatch(/semana/i)

    const outOfRange: any = await POST(postRequest({
      name: 'Tablet',
      costPrice: 100,
      paymentFrequency: 'mensual',
      paymentDays: [32],
    }))
    expect(outOfRange.status).toBe(400)
    expect(mocks.saveStateForRequest).not.toHaveBeenCalled()
  })

  it('al editar sin enviar la programación conserva la existente', async () => {
    const db: any = makeDb()
    db.products[0] = {
      ...db.products[0],
      paymentFrequency: 'mensual',
      paymentWeekday: null,
      paymentDays: [15],
    }
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await POST(postRequest({ id: 'prod_1', name: 'Laptop', costPrice: 500 }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      paymentFrequency: 'mensual',
      paymentWeekday: null,
      paymentDays: [15],
    })
  })

  it('permite limpiar la programación enviando una frecuencia vacía', async () => {
    const db: any = makeDb()
    db.products[0] = {
      ...db.products[0],
      paymentFrequency: 'mensual',
      paymentWeekday: null,
      paymentDays: [15],
    }
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await POST(postRequest({
      id: 'prod_1',
      name: 'Laptop',
      costPrice: 500,
      paymentFrequency: '',
      paymentWeekday: null,
      paymentDays: [],
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.product).toMatchObject({
      paymentFrequency: null,
      paymentWeekday: null,
      paymentDays: [],
    })
  })
})

describe('DELETE /api/products-api', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.checkWritePermission.mockReturnValue({ allowed: true, user })
    mocks.getRequestUser.mockReturnValue(user)
    mocks.canAccessRecord.mockReturnValue(true)
    mocks.saveStateForRequest.mockResolvedValue(undefined)
  })

  it('elimina el producto indicado', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await DELETE(deleteRequest('prod_1'))
    expect(res.status).toBe(200)
    expect(db.products).toHaveLength(0)
    expect(mocks.saveStateForRequest).toHaveBeenCalledWith(expect.anything(), db)
  })

  it('devuelve 404 si el producto no existe', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb())

    const res: any = await DELETE(deleteRequest('prod_inexistente'))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Producto no encontrado')
  })
})
