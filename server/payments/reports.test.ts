import { beforeEach, describe, expect, it, vi } from 'vitest'

const OWNER = 'usr_admin'

const mocks = vi.hoisted(() => {
  const state = {
    profile: { id: 'usr_admin', is_active: true } as any,
    clients: [] as any[],
    loans: [] as any[],
    installments: [] as any[],
  }

  const table = (name: string) => {
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: async () => ({
        data: name === 'loan_installments' ? state.installments : [],
        error: null,
      }),
      maybeSingle: async () => ({ data: name === 'profiles' ? state.profile : null, error: null }),
      then: (resolve: any, reject: any) =>
        Promise.resolve({
          data:
            name === 'clients' ? state.clients : name === 'loans' ? state.loans : [],
          error: null,
        }).then(resolve, reject),
    }
    return chain
  }

  return { state, admin: { from: (name: string) => table(name) } }
})

vi.mock('server-only', () => ({}))
vi.mock('@/server/supabase/env', () => ({ isSupabaseConfigured: () => true }))
vi.mock('@/server/supabase/admin', () => ({ getSupabaseAdminClientOrNull: () => mocks.admin }))
vi.mock('@/server/persistence/persistence.js', () => ({
  getAppState: vi.fn(),
  saveAppStateWithResult: vi.fn(),
}))

import { lookupClientForPayment } from './reports'

const client = {
  id: '7f0c1d2e-0000-4000-8000-000000000001',
  user_id: OWNER,
  name: 'maria perozo',
  dni: '25635569',
  phone: '',
  is_active: true,
}

const loan = {
  id: '7f0c1d2e-0000-4000-8000-000000000002',
  user_id: OWNER,
  client_id: client.id,
  client_name: client.name,
  type: 'dinero',
  product_name: 'Préstamo en Efectivo',
  principal: 100,
  down_payment: 0,
  financed_amount: 100,
  interest_rate: 10,
  total_amount: 120,
  installment_count: 2,
  installment_amount: 60,
  frequency: 'mensual',
  start_date: '2026-11-29',
  status: 'al_dia',
  archived: false,
  metadata: { remainingPrincipal: 100 },
  created_at: '2026-11-29T14:24:03.869788+00:00',
}

const installments = [
  { id: 'i1', loan_id: loan.id, installment_number: 1, due_date: '2026-12-29', amount: 60, paid: false, paid_date: null, receipt_ref: null },
  { id: 'i2', loan_id: loan.id, installment_number: 2, due_date: '2027-01-29', amount: 60, paid: false, paid_date: null, receipt_ref: null },
]

describe('lookupClientForPayment', () => {
  beforeEach(() => {
    mocks.state.profile = { id: OWNER, is_active: true }
    mocks.state.clients = [client]
    mocks.state.loans = [loan]
    mocks.state.installments = installments
  })

  it('encuentra al cliente aunque su cédula esté guardada sin el prefijo V-', async () => {
    const result = await lookupClientForPayment(OWNER, 'V-25.635.569')

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.client.name).toBe('maria perozo')
    expect(result.loans).toHaveLength(1)
    expect(result.loans[0]).toMatchObject({
      id: loan.id,
      type: 'dinero',
      pendingInstallments: 2,
      pendingBalance: 120,
      remainingPrincipal: 100,
    })
  })

  it('también coincide con el valor sin prefijo ni puntos', async () => {
    const result = await lookupClientForPayment(OWNER, '25635569')
    expect(result.found).toBe(true)
  })

  it('devuelve found=false si la cédula no existe', async () => {
    const result = await lookupClientForPayment(OWNER, 'V-99.999.999')
    expect(result.found).toBe(false)
  })
})
