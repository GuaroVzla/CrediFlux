import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireLeadLinkOwner: vi.fn(),
  lookupClientForPayment: vi.fn(),
  insertPaymentReport: vi.fn(),
  saveUpload: vi.fn(),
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

vi.mock('@/server/leads/link-token', () => {
  class LeadLinkError extends Error {
    status = 400
  }
  return {
    LeadLinkError,
    requireLeadLinkOwner: mocks.requireLeadLinkOwner,
  }
})

vi.mock('@/server/payments/reports', () => ({
  lookupClientForPayment: mocks.lookupClientForPayment,
  insertPaymentReport: mocks.insertPaymentReport,
}))

vi.mock('@/server/services/uploads.js', () => ({
  saveUpload: mocks.saveUpload,
}))

import { GET, POST } from './route'
import { LeadLinkError } from '@/server/leads/link-token'

const loan = {
  id: 'loan_1',
  type: 'producto',
  productName: 'Teléfono',
  nextInstallment: { number: 1, amount: 100, dueDate: '2026-12-01' },
  pendingInstallments: 4,
  pendingBalance: 400,
  remainingPrincipal: null,
}

// Firma PNG real: el servidor valida los bytes, no el Content-Type declarado.
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function lookupFound() {
  return {
    found: true,
    client: { id: 'cli_1', name: 'Ana Pérez', dni: 'V-12345678' },
    loans: [loan],
  }
}

describe('/api/payment-link', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireLeadLinkOwner.mockReturnValue('usr_1')
    mocks.insertPaymentReport.mockImplementation(async (input: any) => ({ id: 'report_1', ...input }))
    mocks.saveUpload.mockResolvedValue({ url: 'supabase://receipts/usr_1/payment-reports/x.png' })
  })

  it('exige un enlace válido', async () => {
    mocks.requireLeadLinkOwner.mockReturnValue(null)
    const res: any = await GET(new Request('http://localhost/api/payment-link?dni=V-1'))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/enlace de pago/i)
  })

  it('traduce el error del token compartido al flujo de pago', async () => {
    mocks.requireLeadLinkOwner.mockImplementation(() => {
      throw new LeadLinkError('El enlace de solicitud no es válido')
    })
    const res: any = await GET(new Request('http://localhost/api/payment-link?ref=cf1.bad.bad&dni=V-1'))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/enlace de pago/i)
  })

  it('devuelve el cliente y sus financiamientos activos', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const res: any = await GET(new Request('http://localhost/api/payment-link?ref=cf1.x.y&dni=V-12345678'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.found).toBe(true)
    expect(body.client.name).toBe('Ana Pérez')
    expect(body.loans).toHaveLength(1)
    expect(body.loans[0].nextInstallment.amount).toBe(100)
  })

  it('informa cuando la cédula no existe', async () => {
    mocks.lookupClientForPayment.mockResolvedValue({ found: false })
    const res: any = await GET(new Request('http://localhost/api/payment-link?ref=cf1.x.y&dni=V-999'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.found).toBe(false)
  })

  it('rechaza el envío sin comprobante', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/comprobante/i)
    expect(mocks.insertPaymentReport).not.toHaveBeenCalled()
  })

  it('rechaza un monto distinto a la cuota pendiente', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '50')
    form.set('receiptFile', new File([PNG_BYTES], 'voucher.png', { type: 'image/png' }))

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/cuota pendiente/i)
  })

  it('rechaza un reporte sin comprobante si no declara monto en Bs', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')
    form.set('withoutReceipt', 'true')

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/bolívares/i)
    expect(mocks.insertPaymentReport).not.toHaveBeenCalled()
  })

  it('registra un reporte sin comprobante con el monto en Bs declarado', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')
    form.set('reportedDate', '2026-11-30')
    form.set('withoutReceipt', 'true')
    form.set('paidAmountBs', '7500.50')

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(mocks.saveUpload).not.toHaveBeenCalled()
    expect(mocks.insertPaymentReport).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: 'usr_1',
      amount: 100,
      receiptUrl: null,
      receiptMime: null,
      paidAmountBs: 7500.5,
      metadata: expect.objectContaining({ withoutReceipt: true, paidAmountBs: 7500.5 }),
    }))
  })

  it('guarda el comprobante y registra el reporte válido', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')
    form.set('reportedDate', '2026-11-30')
    form.set('receiptFile', new File([PNG_BYTES], 'voucher.png', { type: 'image/png' }))

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(mocks.saveUpload).toHaveBeenCalledWith(expect.any(Buffer), expect.objectContaining({
      folder: 'payment-reports',
      userId: 'usr_1',
    }))
    expect(mocks.insertPaymentReport).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: 'usr_1',
      paymentType: 'cuota',
      amount: 100,
      receiptUrl: 'supabase://receipts/usr_1/payment-reports/x.png',
      receiptMime: 'image/png',
    }))
  })

  it('rechaza contenido falso aunque declare image/png', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')
    form.set('receiptFile', new File([Buffer.from('<script>alert(1)</script>')], 'voucher.png', { type: 'image/png' }))

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()

    expect(res.status).toBe(415)
    expect(body.code).toBe('INVALID_FILE_TYPE')
    expect(mocks.saveUpload).not.toHaveBeenCalled()
    expect(mocks.insertPaymentReport).not.toHaveBeenCalled()
  })

  it('rechaza SVG y otros tipos declarados no permitidos', async () => {
    mocks.lookupClientForPayment.mockResolvedValue(lookupFound())
    const form = new FormData()
    form.set('dni', 'V-12345678')
    form.set('loanId', 'loan_1')
    form.set('paymentType', 'cuota')
    form.set('amount', '100')
    form.set('receiptFile', new File([Buffer.from('<svg></svg>')], 'voucher.svg', { type: 'image/svg+xml' }))

    const res: any = await POST(new Request('http://localhost/api/payment-link?ref=cf1.x.y', { method: 'POST', body: form }))
    const body = await res.json()

    expect(res.status).toBe(415)
    expect(body.code).toBe('INVALID_FILE_TYPE')
    expect(mocks.saveUpload).not.toHaveBeenCalled()
  })

  it('no expone mensajes internos al cliente en errores 500', async () => {
    mocks.lookupClientForPayment.mockRejectedValue(new Error('connection to db refused: secreto'))

    const res: any = await GET(new Request('http://localhost/api/payment-link?ref=cf1.x.y&dni=V-1'))
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBe('No se pudo consultar el cliente')
    expect(body.error).not.toContain('secreto')
  })
})
