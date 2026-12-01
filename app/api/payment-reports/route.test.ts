import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getStateForRequest: vi.fn(),
  getPaymentReportsForRequest: vi.fn(),
  normalizeDashboardState: vi.fn(),
  getRequestUser: vi.fn(),
  checkWritePermission: vi.fn(),
  canAccessRecord: vi.fn(),
  resolveUploadUrls: vi.fn(),
  registerReportedPayment: vi.fn(),
  updatePaymentReportDecision: vi.fn(),
  buildPaymentReportsBody: vi.fn(),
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

vi.mock('@/modules/payments/service', () => ({
  getStateForRequest: mocks.getStateForRequest,
  getPaymentReportsForRequest: mocks.getPaymentReportsForRequest,
  normalizeDashboardState: mocks.normalizeDashboardState,
  getRequestUser: mocks.getRequestUser,
  checkWritePermission: mocks.checkWritePermission,
  canAccessRecord: mocks.canAccessRecord,
}))

vi.mock('@/server/dashboard/builders', () => ({
  buildPaymentReportsBody: mocks.buildPaymentReportsBody,
}))

vi.mock('@/server/services/uploads.js', () => ({
  resolveUploadUrls: mocks.resolveUploadUrls,
}))

vi.mock('@/modules/payments/reports', () => ({
  registerReportedPayment: mocks.registerReportedPayment,
}))

vi.mock('@/server/payments/reports', () => ({
  updatePaymentReportDecision: mocks.updatePaymentReportDecision,
}))

import { GET, PATCH } from './route'

const report = {
  id: 'report_1',
  userId: 'usr_1',
  loanId: 'loan_1',
  clientName: 'Ana Pérez',
  dni: 'V-12345678',
  paymentType: 'cuota',
  amount: 100,
  status: 'pendiente',
  receiptUrl: 'supabase://receipts/usr_1/payment-reports/x.png',
}

const loan = { id: 'loan_1', userId: 'usr_1', type: 'producto', installments: [] }

function makeDb() {
  return { paymentReports: [report], loans: [loan], payments: [] }
}

describe('/api/payment-reports', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getStateForRequest.mockResolvedValue(makeDb())
    mocks.getPaymentReportsForRequest.mockResolvedValue(makeDb())
    mocks.normalizeDashboardState.mockReturnValue(undefined)
    mocks.getRequestUser.mockReturnValue({ id: 'usr_1', role: 'user' })
    mocks.checkWritePermission.mockReturnValue({ allowed: true, user: { id: 'usr_1', role: 'user' } })
    mocks.canAccessRecord.mockReturnValue(true)
    mocks.resolveUploadUrls.mockImplementation(async (urls: string[]) => urls.map((url) => `signed:${url}`))
    mocks.buildPaymentReportsBody.mockImplementation((db: any) => ({
      success: true,
      paymentReports: db.paymentReports,
      pendingCount: 1,
    }))
    mocks.updatePaymentReportDecision.mockResolvedValue(undefined)
    mocks.registerReportedPayment.mockResolvedValue({
      result: { paymentId: 'pay_1', appliedAmount: 100, status: 'activo' },
    })
  })

  it('lista los reportes con el comprobante firmado usando la lectura acotada', async () => {
    const res: any = await GET(new Request('http://localhost/api/payment-reports'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.paymentReports).toHaveLength(1)
    expect(body.paymentReports[0].receiptUrl).toBe('signed:supabase://receipts/usr_1/payment-reports/x.png')
    // El sondeo no debe leer las 16 tablas del estado completo.
    expect(mocks.getPaymentReportsForRequest).toHaveBeenCalledTimes(1)
    expect(mocks.getStateForRequest).not.toHaveBeenCalled()
  })

  it('rechaza un reporte sin registrar el pago', async () => {
    const res: any = await PATCH(new Request('http://localhost/api/payment-reports', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'report_1', decision: 'reject' }),
    }))
    expect(res.status).toBe(200)
    expect(mocks.registerReportedPayment).not.toHaveBeenCalled()
    expect(mocks.updatePaymentReportDecision).toHaveBeenCalledWith(expect.objectContaining({
      reportId: 'report_1',
      status: 'rechazado',
    }))
  })

  it('aprueba un reporte y registra el pago en el financiamiento', async () => {
    const res: any = await PATCH(new Request('http://localhost/api/payment-reports', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'report_1', decision: 'approve' }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(mocks.registerReportedPayment).toHaveBeenCalledWith(expect.objectContaining({
      loan,
      report,
      userId: 'usr_1',
    }))
    expect(mocks.updatePaymentReportDecision).toHaveBeenCalledWith(expect.objectContaining({
      reportId: 'report_1',
      status: 'aprobado',
      metadataPatch: expect.objectContaining({ paymentId: 'pay_1' }),
    }))
  })

  it('no permite resolver dos veces el mismo reporte', async () => {
    const db = makeDb()
    db.paymentReports = [{ ...report, status: 'aprobado' }]
    mocks.getStateForRequest.mockResolvedValue(db)
    const res: any = await PATCH(new Request('http://localhost/api/payment-reports', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'report_1', decision: 'approve' }),
    }))
    expect(res.status).toBe(409)
  })
})
