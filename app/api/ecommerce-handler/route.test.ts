import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const scope = vi.hoisted(() => {
  class OcrNotConfiguredError extends Error {
    code = 'OCR_NOT_CONFIGURED'
  }
  return {
    allow: true,
    user: { id: 'usr_1', role: 'admin' } as { id: string; role: string } | null,
    saveCount: 0,
    ecommerce: [] as any[],
    savedEcommerce: [] as any[],
    ocrConfigured: true,
    OcrNotConfiguredError,
    globalPatterns: [
      {
        id: 'pat-admin-1',
        bankName: 'Banesco',
        keywords: ['banesco', 'pago movil'],
        referenceFormat: '8-12 dígitos',
        referenceRegex: '',
        extra: {},
        isActive: true,
        version: 1,
      },
    ] as any[],
    patternSource: 'global-admin',
    adminProfiles: 1,
  }
})

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      body,
      json: async () => body,
    }),
  },
}))

vi.mock('@/shared/lib/db.js', () => ({
  checkWritePermission: () => scope.allow
    ? { allowed: true, user: scope.user, isAdmin: scope.user?.role === 'admin' }
    : { allowed: false, error: 'Licencia del sistema caducada' },
  getRequestUser: () => scope.user,
  canAccessRecord: () => true,
}))

vi.mock('@/server/services/ocr.js', () => ({
  parseReceiptWithAI: vi.fn(async () => ({
    success: true,
    provider: 'Tesseract.js (Motor Local)',
    data: {
      monto: 100,
      fecha: '2026-06-15',
      referencia: '123456789',
      bancoOrigen: 'Banesco',
      bancoDestino: 'Desconocido',
    },
  })),
}))

vi.mock('@/server/ocr/global-config', () => ({
  OcrNotConfiguredError: scope.OcrNotConfiguredError,
  resolveOcrRuntimeConfig: vi.fn(async () => {
    if (!scope.ocrConfigured) {
      throw new scope.OcrNotConfiguredError('El administrador debe configurar el servicio OCR en Ajustes Admin antes de procesar comprobantes.')
    }
    return {
      provider: 'tesseract',
      apiKey: '',
      ocrSpaceApiKey: null,
      endpoint: undefined,
      model: undefined,
      confidenceThreshold: 0.8,
    }
  }),
}))

vi.mock('@/server/ocr/global-patterns', () => ({
  resolveGlobalOcrPatterns: vi.fn(async () => ({
    patterns: scope.globalPatterns,
    source: scope.patternSource,
    adminProfiles: scope.adminProfiles,
  })),
}))

vi.mock('@/server/persistence/supabase-store', () => ({
  getStateForRequest: async () => ({
    ecommerce: scope.ecommerce,
    users: [scope.user],
    settings: { aiProvider: 'tesseract' },
    receiptPatterns: [{ id: 'pat-sesion', bankName: 'Banco del Usuario', isActive: true }],
  }),
  getPartialStateForRequest: async () => ({
    ecommerce: scope.ecommerce,
    users: [scope.user],
    settings: { aiProvider: 'tesseract' },
    receiptPatterns: [{ id: 'pat-sesion', bankName: 'Banco del Usuario', isActive: true }],
  }),
  saveStateForRequest: async (_request: Request, state: any) => {
    scope.saveCount += 1;
    scope.savedEcommerce = state?.ecommerce || [];
    return true;
  },
  persistenceInfo: () => ({ mode: 'test' }),
}))

vi.mock('@/server/dashboard/builders', () => ({
  normalizeDashboardState: () => {},
  buildEcommerceBody: () => ({ success: true }),
}))

vi.mock('@/server/services/uploads.js', () => ({
  saveUpload: vi.fn(async () => ({ url: '/uploads/recibo.png' })),
  resolveUploadUrl: async (url: string | null) => url || '',
  resolveUploadUrls: async (urls: string[]) => urls,
  deleteUpload: vi.fn(async () => ({ deleted: true })),
}))

import { parseReceiptWithAI } from '@/server/services/ocr.js'
import { resolveGlobalOcrPatterns } from '@/server/ocr/global-patterns'
import { deleteUpload } from '@/server/services/uploads.js'
import { DELETE, PATCH, POST } from './route.js'

function requestWith(fields: Record<string, unknown>): Request {
  const form = new Map(Object.entries(fields))
  return { formData: async () => form } as unknown as Request
}

// Firma PNG real: el servidor valida los bytes, no el Content-Type declarado.
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const imageFile = {
  size: PNG_BYTES.length,
  type: 'image/png',
  name: 'recibo.png',
  arrayBuffer: async () => PNG_BYTES.buffer.slice(0),
}

describe('M-003: POST /api/ecommerce-handler — validación antes de OCR y persistencia', () => {
  beforeEach(() => {
    scope.allow = true
    scope.user = { id: 'usr_1', role: 'admin' }
    scope.saveCount = 0
    scope.ecommerce = []
    scope.ocrConfigured = true
    scope.globalPatterns = [
      {
        id: 'pat-admin-1',
        bankName: 'Banesco',
        keywords: ['banesco', 'pago movil'],
        referenceFormat: '8-12 dígitos',
        referenceRegex: '',
        extra: {},
        isActive: true,
        version: 1,
      },
    ]
    scope.patternSource = 'global-admin'
    scope.adminProfiles = 1
    vi.mocked(parseReceiptWithAI).mockClear()
    vi.mocked(resolveGlobalOcrPatterns).mockClear()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rechaza la petición sin usuario autenticado antes de invocar al OCR', async () => {
    scope.user = null
    const response = await POST(requestWith({ manual: 'true' }))

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ success: false, error: 'No autenticado' })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
    expect(scope.saveCount).toBe(0)
  })

  it('devuelve 400 si el registro manual omite banco o referencia y no llama al OCR', async () => {
    const response = await POST(requestWith({
      manual: 'true',
      amountBs: '100',
      bcvRate: '40',
      bankOrigin: '',
      reference: '',
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'MISSING_MANUAL_FIELDS',
      error: 'El banco emisor y la referencia son obligatorios en el registro manual.',
    })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
    expect(scope.saveCount).toBe(0)
  })

  it('devuelve 422 si no hay comprobante ni datos manuales, sin invocar al OCR', async () => {
    const response = await POST(requestWith({ type: 'venta' }))

    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'OCR_EXTRACTION_FAILED',
    })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
    expect(scope.saveCount).toBe(0)
  })

  it('rechaza archivos que no son imágenes antes de leerlos o enviarlos al OCR', async () => {
    const response = await POST(requestWith({
      receiptFile: { size: 8, type: 'application/pdf', name: 'recibo.pdf' },
    }))

    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_FILE_TYPE' })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
  })

  it('rechaza archivos con MIME falsificado que no son imágenes reales', async () => {
    const response = await POST(requestWith({
      receiptFile: {
        size: 13,
        type: 'image/png',
        name: 'recibo.png',
        arrayBuffer: async () => new TextEncoder().encode('<html></html>').buffer,
      },
    }))

    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_FILE_TYPE' })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
    expect(scope.saveCount).toBe(0)
  })

  it('persiste un registro manual completo sin pasar por el OCR', async () => {
    const response = await POST(requestWith({
      manual: 'true',
      type: 'venta',
      amountBs: '100',
      bcvRate: '40',
      bankOrigin: 'Banesco',
      reference: 'REF-123456',
      date: '2026-06-15',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      userId: 'usr_1',
      type: 'venta',
      amountBs: 100,
      amountUSD: 2.5,
      bcvRate: 40,
      bankOrigin: 'Banesco',
      reference: 'REF-123456',
      manual: true,
      ocrProvider: 'Manual',
    })
    expect(scope.saveCount).toBe(1)
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
  })

  it('persiste un registro manual con el Monto USDT como Monto USD', async () => {
    const response = await POST(requestWith({
      manual: 'true',
      type: 'venta',
      amountBs: '708000',
      amountUsd: '650',
      bcvRate: '40',
      bankOrigin: 'Banesco',
      reference: 'REF-USDT-1',
      date: '2026-06-15',
      operationRate: '1089.2308',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      amountBs: 708000,
      amountUSD: 650,
      bcvRate: 40,
      metadata: { operationRate: 1089.2308, quantityUsd: 650 },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('persiste la tasa real y la comisión para el cálculo WAC', async () => {
    const response = await POST(requestWith({
      manual: 'true',
      type: 'compra',
      amountBs: '5200',
      bcvRate: '36.5',
      bankOrigin: 'Banesco',
      reference: 'REF-WAC-1',
      date: '2026-06-15',
      operationRate: '52',
      feeBs: '10',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction.metadata).toMatchObject({
      operationRate: 52,
      quantityUsd: 100,
      feeBs: 10,
      wallet: 'USDT',
    })
    expect(scope.saveCount).toBe(1)
  })

  it('rechaza una tasa de operación negativa', async () => {
    const response = await POST(requestWith({
      manual: 'true',
      type: 'venta',
      amountBs: '100',
      bcvRate: '40',
      bankOrigin: 'Banesco',
      reference: 'REF-WAC-2',
      operationRate: '-1',
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_OPERATION_RATE' })
    expect(scope.saveCount).toBe(0)
  })

  it('persiste un cambio con ganancia neta y total calculados', async () => {
    const response = await POST(requestWith({
      change: 'true',
      origin: 'USD Fiat',
      destination: 'Zelle',
      amountUSD: '100',
      percentage: '1.5',
      date: '2026-12-04',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      userId: 'usr_1',
      type: 'venta',
      bankOrigin: 'USD Fiat',
      bankDestination: 'Zelle',
      amountUSD: 100,
      ocrProvider: 'Cambio',
      metadata: {
        channel: 'change',
        originFunds: 'USD Fiat',
        destinationAccount: 'Zelle',
        percentage: 1.5,
        profitUsd: 1.5,
        totalUsd: 101.5,
      },
    })
    expect(scope.saveCount).toBe(1)
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
  })

  it('rechaza un cambio con porcentaje no permitido', async () => {
    const response = await POST(requestWith({
      change: 'true',
      origin: 'USD Fiat',
      destination: 'Zelle',
      amountUSD: '100',
      percentage: '7',
      date: '2026-12-04',
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_CHANGE_PERCENTAGE' })
    expect(scope.saveCount).toBe(0)
  })

  it('registra capital P2P sin pasar por OCR', async () => {
    const response = await POST(requestWith({
      capitalP2P: 'true',
      amountUSD: '1500',
      date: '2026-12-04',
      note: 'Fondo inicial',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      userId: 'usr_1',
      type: 'venta',
      amountBs: 0,
      amountUSD: 1500,
      ocrProvider: 'Capital P2P',
      metadata: { channel: 'capital_p2p', note: 'Fondo inicial' },
    })
    expect(scope.saveCount).toBe(1)
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
  })

  it('rechaza un capital P2P con monto inválido', async () => {
    const response = await POST(requestWith({ capitalP2P: 'true', amountUSD: '0', date: '2026-12-04' }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_CAPITAL_AMOUNT' })
    expect(scope.saveCount).toBe(0)
  })

  it('devuelve 503 con mensaje del administrador si no hay motor OCR global configurado', async () => {
    scope.ocrConfigured = false

    const response = await POST(requestWith({ receiptFile: imageFile }))

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      success: false,
      code: 'OCR_NOT_CONFIGURED',
      error: 'El administrador debe configurar el servicio OCR en Ajustes Admin antes de procesar comprobantes.',
    })
    expect(parseReceiptWithAI).not.toHaveBeenCalled()
    expect(scope.saveCount).toBe(0)
  })

  it('llama al OCR con el proveedor configurado cuando se sube una imagen', async () => {
    const response = await POST(requestWith({ receiptFile: imageFile }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(parseReceiptWithAI).toHaveBeenCalledTimes(1)
    expect(vi.mocked(parseReceiptWithAI).mock.calls[0][0]).toMatchObject({
      provider: 'tesseract',
      mimeType: 'image/png',
    })
    expect(body.transaction).toMatchObject({
      amountBs: 100,
      bankOrigin: 'Banesco',
      reference: '123456789',
      receiptUrl: '/uploads/recibo.png',
    })
    expect(scope.saveCount).toBe(1)
  })

  it('usa los patrones globales del admin para un usuario final y devuelve banco_emisor', async () => {
    scope.user = { id: 'usr_final', role: 'user' }

    const response = await POST(requestWith({
      receiptFile: imageFile,
      bcvRate: '40',
    }))

    expect(response.status).toBe(200)
    expect(resolveGlobalOcrPatterns).toHaveBeenCalledTimes(1)

    const parseArgs: any = vi.mocked(parseReceiptWithAI).mock.calls[0][0]
    expect(parseArgs.registeredPatterns).toEqual(scope.globalPatterns)

    const body: any = await response.json()
    expect(body.banco_emisor).toBe('Banesco')
    expect(body.ocr.data.banco_emisor).toBe('Banesco')
    expect(body.ocr.data.bancoOrigen).toBe('Banesco')
    expect(body.transaction).toMatchObject({
      userId: 'usr_final',
      bankOrigin: 'Banesco',
    })

    const infoCalls = vi.mocked(console.info).mock.calls as any[][]
    expect(infoCalls.some(([message, meta]) => (
      message === '[ocr-patterns] carga' && meta?.role === 'user' && meta?.loaded === 1
    ))).toBe(true)
    expect(infoCalls.some(([message, meta]) => (
      message === '[ocr-patterns] matching' && meta?.patternsLoaded === 1 && meta?.bancoEmisor === 'Banesco'
    ))).toBe(true)
  })

  it('ignora patrones del estado del usuario aunque el DTO scoped los traiga', async () => {
    scope.user = { id: 'usr_final', role: 'user' }
    const response = await POST(requestWith({ receiptFile: imageFile, bcvRate: '40' }))

    const parseArgs: any = vi.mocked(parseReceiptWithAI).mock.calls[0][0]
    expect(parseArgs.registeredPatterns).toHaveLength(1)
    expect(parseArgs.registeredPatterns[0].id).toBe('pat-admin-1')
    expect(response.status).toBe(200)
  })

  const bankOcrResult = {
    success: true,
    provider: 'Tesseract.js (Motor Local)',
    data: {
      monto: 5200,
      fecha: '2026-06-15',
      referencia: '123456789',
      bancoOrigen: 'Banesco',
      bancoDestino: 'Desconocido',
      origenComprobante: 'banco',
    },
  }

  const binanceOcrResult = {
    success: true,
    provider: 'Tesseract.js (Motor Local)',
    data: {
      monto: 220000,
      montoUsdt: 201.43,
      fecha: '2026-06-15',
      referencia: 'BIN-123',
      bancoOrigen: 'Binance Venta',
      bancoDestino: 'Desconocido',
      origenComprobante: 'binance',
    },
  }

  it('exige Monto USD en comprobantes bancarios y no persiste sin él', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce(bankOcrResult as any)

    const response = await POST(requestWith({ receiptFile: imageFile, bcvRate: '40' }))

    expect(response.status).toBe(422)
    const body: any = await response.json()
    expect(body).toMatchObject({ success: false, code: 'AMOUNT_USD_REQUIRED' })
    expect(body.ocr.data.origenComprobante).toBe('banco')
    expect(scope.saveCount).toBe(0)
  })

  it('calcula la Tasa P2P como Monto Bs / Monto USD en comprobantes bancarios', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce(bankOcrResult as any)

    const response = await POST(requestWith({
      receiptFile: imageFile,
      bcvRate: '40',
      amountUsd: '100',
    }))

    expect(response.status).toBe(200)
    const body: any = await response.json()
    expect(body.transaction).toMatchObject({
      amountBs: 5200,
      amountUSD: 100,
      metadata: {
        receiptSource: 'banco',
        operationRate: 52,
        quantityUsd: 100,
      },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('suma 0.30% al monto Bs para la Tasa P2P cuando es Pago Móvil', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce(bankOcrResult as any)

    const response = await POST(requestWith({
      receiptFile: imageFile,
      bcvRate: '40',
      amountUsd: '100',
      isPagoMovil: 'true',
    }))

    expect(response.status).toBe(200)
    const body: any = await response.json()
    expect(body.transaction).toMatchObject({
      amountBs: 5200,
      amountUSD: 100,
      metadata: {
        receiptSource: 'banco',
        operationRate: 52.156,
        quantityUsd: 100,
        isPagoMovil: true,
      },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('usa la cantidad de USDT del comprobante Binance como Monto USD', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce(binanceOcrResult as any)

    const response = await POST(requestWith({ receiptFile: imageFile, bcvRate: '40' }))

    expect(response.status).toBe(200)
    const body: any = await response.json()
    expect(body.transaction).toMatchObject({
      amountBs: 220000,
      amountUSD: 201.43,
      metadata: {
        receiptSource: 'binance',
        operationRate: 1092.1908,
        quantityUsd: 201.43,
      },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('sin USDT legible en Binance cae al equivalente BCV', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce({
      ...binanceOcrResult,
      data: { ...binanceOcrResult.data, montoUsdt: 0 },
    } as any)

    const response = await POST(requestWith({ receiptFile: imageFile, bcvRate: '1100' }))

    expect(response.status).toBe(200)
    const body: any = await response.json()
    expect(body.transaction).toMatchObject({ amountBs: 220000, amountUSD: 200 })
  })

  it('rechaza un Monto USD inválido', async () => {
    vi.mocked(parseReceiptWithAI).mockResolvedValueOnce(bankOcrResult as any)

    const response = await POST(requestWith({
      receiptFile: imageFile,
      bcvRate: '40',
      amountUsd: 'abc',
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ success: false, code: 'INVALID_AMOUNT_USD' })
    expect(scope.saveCount).toBe(0)
  })
})

describe('M-003: PATCH /api/ecommerce-handler — corregir tasa P2P en registros OCR', () => {
  beforeEach(() => {
    scope.allow = true
    scope.user = { id: 'usr_1', role: 'admin' }
    scope.saveCount = 0
    scope.ecommerce = [{
      id: 'ecom_ocr_1',
      userId: 'usr_1',
      type: 'venta',
      date: '2026-12-03',
      bankOrigin: 'Banesco',
      reference: 'REF-1',
      amountBs: 81400,
      amountUSD: 87.12,
      bcvRate: 934.2954,
      ocrProvider: 'Tesseract.js (Motor Local)',
      metadata: {},
    }]
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function patchWith(body: Record<string, unknown>): Request {
    return { json: async () => body } as unknown as Request
  }

  it('permite editar la tasa real de un registro OCR y recalcula la cantidad', async () => {
    const response = await PATCH(patchWith({
      id: 'ecom_ocr_1',
      type: 'venta',
      bankOrigin: 'Banesco',
      reference: 'REF-1',
      amountBs: 81400,
      bcvRate: 934.2954,
      operationRate: 1036,
      feeBs: 12,
      date: '2026-12-03',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction.metadata).toMatchObject({
      wallet: 'USDT',
      operationRate: 1036,
      feeBs: 12,
    })
    expect(body.transaction.metadata.quantityUsd).toBeCloseTo(78.5714, 3)
    // No debe convertir el registro OCR en manual.
    expect(body.transaction.manual).toBeUndefined()
    expect(scope.saveCount).toBe(1)
  })

  it('al editar un registro manual conserva como Monto USD el Monto USDT enviado', async () => {
    scope.ecommerce = [{
      id: 'ecom_manual_1',
      userId: 'usr_1',
      type: 'venta',
      date: '2026-12-03',
      bankOrigin: 'Banesco',
      reference: 'REF-M1',
      amountBs: 708000,
      amountUSD: 17700,
      bcvRate: 40,
      ocrProvider: 'Manual',
      manual: true,
      metadata: { operationRate: 1089.2308, quantityUsd: 650 },
    }]

    const response = await PATCH(patchWith({
      id: 'ecom_manual_1',
      type: 'venta',
      bankOrigin: 'Banesco',
      reference: 'REF-M1',
      amountBs: 708000,
      amountUsd: 650,
      bcvRate: 40,
      operationRate: 1089.2308,
      date: '2026-12-03',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      amountBs: 708000,
      amountUSD: 650,
      metadata: { quantityUsd: 650 },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('rechaza editar movimientos físicos o de cambio', async () => {
    scope.ecommerce = [{
      id: 'ecom_physical_1',
      userId: 'usr_1',
      type: 'venta',
      metadata: { channel: 'physical' },
      ocrProvider: 'Fisico',
    }]

    const response = await PATCH(patchWith({ id: 'ecom_physical_1' }))

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ success: false, code: 'NOT_EDITABLE_RECORD' })
    expect(scope.saveCount).toBe(0)
  })

  it('edita un capital P2P sin exigir Bs ni tasa BCV', async () => {
    scope.ecommerce = [{
      id: 'cap_1',
      userId: 'usr_1',
      type: 'venta',
      date: '2026-12-01',
      amountBs: 0,
      amountUSD: 1000,
      ocrProvider: 'Capital P2P',
      metadata: { channel: 'capital_p2p', note: 'Inicial' },
    }]

    const response = await PATCH(patchWith({
      id: 'cap_1',
      capitalP2P: true,
      amountUSD: 1250.5,
      date: '2026-12-04',
      note: 'Ajuste de capital',
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({
      amountUSD: 1250.5,
      date: '2026-12-04',
      metadata: { channel: 'capital_p2p', note: 'Ajuste de capital' },
    })
    expect(scope.saveCount).toBe(1)
  })

  it('edita tipo y Monto USD con la edición rápida sin exigir banco ni referencia', async () => {
    const response = await PATCH(patchWith({
      id: 'ecom_ocr_1',
      quickEdit: true,
      type: 'compra',
      amountUSD: 95.5,
    }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.transaction).toMatchObject({ type: 'compra', amountUSD: 95.5 })
    // Conserva el resto del registro intacto.
    expect(body.transaction.bankOrigin).toBe('Banesco')
    expect(body.transaction.amountBs).toBe(81400)
    expect(scope.saveCount).toBe(1)
  })

  it('rechaza la edición rápida con Monto USD inválido o tipo desconocido', async () => {
    const invalidAmount = await PATCH(patchWith({
      id: 'ecom_ocr_1',
      quickEdit: true,
      type: 'compra',
      amountUSD: 0,
    }))
    expect(invalidAmount.status).toBe(400)
    expect(await invalidAmount.json()).toMatchObject({ success: false, code: 'INVALID_AMOUNT_USD' })

    const invalidType = await PATCH(patchWith({
      id: 'ecom_ocr_1',
      quickEdit: true,
      type: 'otro',
      amountUSD: 10,
    }))
    expect(invalidType.status).toBe(400)
    expect(await invalidType.json()).toMatchObject({ success: false, code: 'INVALID_TYPE' })
    expect(scope.saveCount).toBe(0)
  })
})

describe('DELETE /api/ecommerce-handler — elimina también el comprobante de Storage', () => {
  beforeEach(() => {
    scope.allow = true
    scope.user = { id: 'usr_1', role: 'admin' }
    scope.saveCount = 0
    scope.savedEcommerce = []
    scope.ecommerce = [{
      id: 'ecom_del_1',
      userId: 'usr_1',
      type: 'compra',
      amountBs: 30000,
      amountUSD: 27.2,
      receiptUrl: 'supabase://receipts/usr_1/uploads/recibo.png',
    }]
    vi.mocked(deleteUpload).mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('borra la fila y luego el archivo de Supabase Storage', async () => {
    const request = {
      url: 'http://localhost/api/ecommerce?id=ecom_del_1',
      headers: { get: () => null },
    } as unknown as Request

    const response = await DELETE(request)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true })
    expect(scope.saveCount).toBe(1)
    expect(scope.savedEcommerce).toHaveLength(0)
    expect(deleteUpload).toHaveBeenCalledWith({ url: 'supabase://receipts/usr_1/uploads/recibo.png' })
  })
})
