import { beforeEach, describe, expect, it, vi } from 'vitest'

const envState = vi.hoisted(() => ({ legacy: true }))

const mocks = vi.hoisted(() => ({
  getPublicLeadCatalog: vi.fn(),
  insertPublicLead: vi.fn(async (lead: any) => lead),
  getStateForRequest: vi.fn(),
  saveStateForRequest: vi.fn(async () => true),
  checkWritePermission: vi.fn(),
  normalizeDni: vi.fn((value: unknown) => String(value || '').replace(/[^0-9a-zA-Z]/g, '').toLowerCase()),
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

vi.mock('@/modules/leads/service', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    getPublicLeadCatalog: mocks.getPublicLeadCatalog,
    insertPublicLead: mocks.insertPublicLead,
    getStateForRequest: mocks.getStateForRequest,
    saveStateForRequest: mocks.saveStateForRequest,
    checkWritePermission: mocks.checkWritePermission,
    normalizeDni: mocks.normalizeDni,
  }
})

vi.mock('@/server/supabase/env', async (importOriginal) => {
  const actual: any = await importOriginal()
  return { ...actual, isLegacyAuthAllowed: () => envState.legacy }
})

import { GET, POST, PATCH, dynamic } from './route'
import { createLeadLinkToken } from '@/server/leads/link-token'

const product = {
  id: 'prod_1',
  name: 'Laptop',
  costPrice: 1000,
  stock: 3,
  isCash: false,
  installmentRates: { '2': 10, '4': 20 },
}

const leadInput = {
  name: '  Ana Pérez ',
  dni: 'V-12345678',
  phone: '0412-1234567',
  address: 'Caracas',
  productId: 'prod_1',
  installmentCount: 4,
  downPayment: 200,
}

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lead_1',
    userId: 'usr_1',
    name: 'Ana Pérez',
    dni: 'V-12345678',
    phone: '0412-1234567',
    address: 'Caracas',
    productId: 'prod_1',
    productName: 'Laptop',
    quantity: 1,
    downPayment: 200,
    installmentCount: 4,
    interestRate: 20,
    principal: 1000,
    totalAmount: 1000,
    installmentAmount: 250,
    status: 'pendiente',
    notes: '',
    ...overrides,
  }
}

function makeDb(leads: any[] = [makeLead()]) {
  return {
    users: [{ id: 'usr_1', role: 'admin' }],
    leads,
    clients: [],
    blacklist: [],
    products: [{ ...product, userId: 'usr_1' }],
  }
}

const user = { id: 'usr_1', role: 'admin' }

describe('/api/lead-requests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    envState.legacy = true
    mocks.getPublicLeadCatalog.mockResolvedValue({ products: [product], ownerId: 'usr_1', mode: 'legacy' })
    mocks.insertPublicLead.mockImplementation(async (lead: any) => lead)
    mocks.checkWritePermission.mockReturnValue({ allowed: true, user, isAdmin: true })
    mocks.getStateForRequest.mockImplementation(async () => makeDb())
    mocks.saveStateForRequest.mockResolvedValue(true)
  })

  it('es dinámico y publica sólo productos con planes activos', async () => {
    expect(dynamic).toBe('force-dynamic')
    const res: any = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.products).toHaveLength(1)
    expect(body.products[0].plans).toEqual([
      { cuotas: 2, rate: 10, total: 1100 },
      { cuotas: 4, rate: 20, total: 1200 },
    ])
  })

  it('asocia la solicitud al dueño del enlace firmado', async () => {
    const token = createLeadLinkToken('usr_2')
    mocks.getPublicLeadCatalog.mockResolvedValue({ products: [product], ownerId: 'usr_2', mode: 'supabase' })

    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, ref: token }),
      headers: { 'Content-Type': 'application/json' },
    }))
    expect(res.status).toBe(201)
    expect(mocks.getPublicLeadCatalog).toHaveBeenCalledWith({ ownerId: 'usr_2' })
    expect(mocks.insertPublicLead).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'usr_2', metadata: { source: 'public_link' } }),
      { ownerId: 'usr_2' }
    )
  })

  it('rechaza enlaces firmados inválidos antes de consultar el catálogo', async () => {
    const badGet: any = await GET(new Request('http://localhost/api/lead-requests?ref=cf1.invalid.signature'))
    expect(badGet.status).toBe(400)

    const badPost: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, ref: 'not-a-token' }),
      headers: { 'Content-Type': 'application/json' },
    }))
    expect(badPost.status).toBe(400)
    expect(mocks.getPublicLeadCatalog).not.toHaveBeenCalled()
    expect(mocks.insertPublicLead).not.toHaveBeenCalled()
  })

  it('exige el enlace firmado para consultar la cédula fuera de desarrollo', async () => {
    envState.legacy = false
    const res: any = await GET(new Request('http://localhost/api/lead-requests?lookupDni=12345678'))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain('enlace')
  })

  it('exige el enlace firmado para enviar solicitudes fuera de desarrollo', async () => {
    envState.legacy = false
    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify(leadInput),
      headers: { 'Content-Type': 'application/json' },
    }))

    expect(res.status).toBe(400)
    expect(mocks.insertPublicLead).not.toHaveBeenCalled()
  })

  it('guarda una solicitud pendiente con el estimado calculado', async () => {
    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify(leadInput),
      headers: { 'Content-Type': 'application/json' },
    }))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(mocks.insertPublicLead).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'usr_1',
      name: 'Ana Pérez',
      status: 'pendiente',
      downPayment: 200,
      totalAmount: 1000,
      installmentAmount: 250,
      productId: 'prod_1',
    }), { ownerId: null })
  })

  it('devuelve el ID persistido (UUID) para aprobar la fila real desde el dashboard', async () => {
    mocks.insertPublicLead.mockImplementation(async (lead: any) => ({ ...lead, id: 'uuid-persistido' }))

    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify(leadInput),
      headers: { 'Content-Type': 'application/json' },
    }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.leadId).toBe('uuid-persistido')
  })

  it('guarda la cantidad solicitada de DINERO con el estimado multiplicado', async () => {
    const cashProduct = {
      ...product,
      id: 'prod_cash',
      name: 'PRESTAMO DE DINERO EN BS',
      costPrice: 500,
      stock: 10,
      isCash: true,
    }
    mocks.getPublicLeadCatalog.mockResolvedValue({ products: [cashProduct], ownerId: 'usr_1', mode: 'supabase' })

    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, productId: 'prod_cash', quantity: 3, downPayment: 100 }),
      headers: { 'Content-Type': 'application/json' },
    }))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(mocks.insertPublicLead).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'prod_cash',
      quantity: 3,
      principal: 1500,
      totalAmount: 2600,
      installmentAmount: 650,
    }), { ownerId: null })
  })

  it('guarda el monto libre de DINERO aunque no haya stock', async () => {
    const cashProduct = {
      id: 'prod_cash',
      name: 'Dinero en efectivo',
      costPrice: 0,
      stock: 0,
      isCash: true,
      isActive: true,
      installmentRates: { '2': 10 },
    }
    mocks.getPublicLeadCatalog.mockResolvedValue({ products: [cashProduct], ownerId: 'usr_1', mode: 'supabase' })

    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, productId: 'prod_cash', installmentCount: 2, downPayment: 50, requestedAmount: 750 }),
      headers: { 'Content-Type': 'application/json' },
    }))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(mocks.insertPublicLead).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'prod_cash',
      quantity: 1,
      principal: 750,
      totalAmount: 850,
      installmentAmount: 425,
      metadata: expect.objectContaining({ requestedAmount: 750 }),
    }), { ownerId: null })
  })

  it('rechaza el producto inactivo aunque sea efectivo con stock', async () => {
    mocks.getPublicLeadCatalog.mockResolvedValue({
      products: [{ ...product, id: 'prod_cash', isCash: true, isActive: false }],
      ownerId: 'usr_1',
      mode: 'supabase',
    })
    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, productId: 'prod_cash', requestedAmount: 500 }),
      headers: { 'Content-Type': 'application/json' },
    }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('El producto seleccionado no está disponible')
    expect(mocks.insertPublicLead).not.toHaveBeenCalled()
  })

  it('rechaza una cantidad superior al stock disponible', async () => {
    const res: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, quantity: 4 }),
      headers: { 'Content-Type': 'application/json' },
    }))
    expect(res.status).toBe(400)
    expect(mocks.insertPublicLead).not.toHaveBeenCalled()
  })

  it('rechaza campos obligatorios y abonos incoherentes', async () => {
    const missing: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, phone: '' }),
    }))
    expect(missing.status).toBe(400)

    const tooMuch: any = await POST(new Request('http://localhost/api/lead-requests', {
      method: 'POST',
      body: JSON.stringify({ ...leadInput, downPayment: 2000 }),
    }))
    expect(tooMuch.status).toBe(400)
    expect(mocks.insertPublicLead).not.toHaveBeenCalled()
  })

  it('aprueba creando el cliente y devolviendo los datos del modal precargado', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)
    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'approve' }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.client).toMatchObject({ name: 'Ana Pérez', dni: 'V-12345678' })
    // La solicitud sigue como 'pendiente' hasta que se genere el contrato.
    expect(db.leads[0].status).toBe('pendiente')
    expect(db.leads[0].clientId).toBe(body.client.id)
    expect(body.product).toMatchObject({ id: 'prod_1', costPrice: 1000 })
    expect(body.plan).toEqual({ cuotas: 4, rate: 20 })
    expect(mocks.saveStateForRequest).toHaveBeenCalledWith(expect.anything(), db)
  })

  it('reutiliza un cliente existente por cédula sin duplicarlo', async () => {
    const existing = { id: 'cli_exist', userId: 'usr_1', name: 'Ana Pérez', dni: 'V-12.345.678' }
    const db = makeDb()
    db.clients = [existing]
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'approve' }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.client.id).toBe('cli_exist')
    expect(db.clients).toHaveLength(1)
  })

  it('rechaza sin crear cliente ni financiamiento', async () => {
    const db = makeDb()
    mocks.getStateForRequest.mockResolvedValue(db)
    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'reject', notes: 'No cumple' }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(db.leads[0].status).toBe('rechazada')
    expect(db.leads[0].notes).toContain('Rechazo: No cumple')
    expect(db.clients).toHaveLength(0)
  })

  it('explica un ID desfasado que no existe en la base de datos', async () => {
    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_fantasma', decision: 'approve' }),
    }))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.error).toContain('lead_fantasma')
    expect(body.error).toContain('recarga la vista')
    expect(mocks.saveStateForRequest).not.toHaveBeenCalled()
  })

  it('informa el estado si un ID viejo corresponde a una solicitud ya resuelta por cédula', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb([makeLead({ status: 'aprobada' })]))

    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_viejo', decision: 'approve', dni: 'V-12345678' }),
    }))
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body.error).toContain('ya fue resuelta')
    expect(body.status).toBe('aprobada')
  })

  it('rechaza decisiones inválidas con un mensaje específico', async () => {
    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'otro' }),
    }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Decisión inválida: usa aprobar o rechazar')
  })

  it('bloquea decisiones de otros usuarios y solicitudes ya resueltas', async () => {
    mocks.getStateForRequest.mockResolvedValue(makeDb([makeLead({ status: 'aprobada' })]))
    const resolved: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'approve' }),
    }))
    expect(resolved.status).toBe(409)

    mocks.checkWritePermission.mockReturnValue({ allowed: false, user: null, error: 'No autenticado' })
    const denied: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'lead_1', decision: 'approve' }),
    }))
    expect(denied.status).toBe(403)
  })

  it('actualiza una solicitud pendiente en modo edición sin crear financiamiento', async () => {
    const db = makeDb([makeLead({ id: 'lead_1', status: 'pendiente', productId: 'prod_1' })])
    mocks.getStateForRequest.mockResolvedValue(db)

    const res: any = await PATCH(new Request('http://localhost/api/lead-requests', {
      method: 'PATCH',
      body: JSON.stringify({
        id: 'lead_1',
        action: 'update',
        productId: 'prod_1',
        clientId: 'cli_1',
        principal: 900,
        downPayment: 100,
        interestRate: 10,
        installmentCount: 4,
        frequency: 'quincenal',
        paymentWeekday: null,
        paymentDays: [5, 20],
        notes: 'Editada',
      }),
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.lead.principal).toBe(1000) // producto físico: costo * cantidad
    expect(body.lead.downPayment).toBe(100)
    expect(body.lead.notes).toBe('Editada')
    expect(body.lead.metadata).toMatchObject({ frequency: 'quincenal', paymentDays: [5, 20] })
    expect(mocks.saveStateForRequest).toHaveBeenCalled()
  })
})
