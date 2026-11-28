import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getAppState: vi.fn(),
  saveAppStateWithResult: vi.fn(async () => ({ ok: true })),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/server/supabase/env', () => ({ isSupabaseConfigured: () => false }))
vi.mock('@/server/persistence/persistence.js', () => ({
  getAppState: mocks.getAppState,
  saveAppStateWithResult: mocks.saveAppStateWithResult,
}))
vi.mock('@/modules/products/pricing', () => ({
  getProductInstallmentPlans: (product: any) =>
    Object.entries(product?.installmentRates || {})
      .map(([cuotas, rate]) => ({ cuotas: Number(cuotas), rate: Number(rate) }))
      .filter((plan) => plan.rate > 0),
}))

import { getPublicLeadCatalog, insertPublicLead } from './public-store'

const product = (id: string, userId: string) => ({
  id,
  userId,
  name: `Producto ${id}`,
  costPrice: 100,
  stock: 2,
  installmentRates: { '2': 10 },
})

const state = () => ({
  users: [{ id: 'usr_1', role: 'admin' }, { id: 'usr_2', role: 'user' }],
  products: [product('p1', 'usr_1'), product('p2', 'usr_2')],
  leads: [],
})

describe('catálogo público por enlace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getAppState.mockImplementation(async () => state())
    mocks.saveAppStateWithResult.mockResolvedValue({ ok: true })
  })

  it('sirve sólo los productos del dueño del enlace', async () => {
    const catalog = await getPublicLeadCatalog({ ownerId: 'usr_2' })
    expect(catalog.ownerId).toBe('usr_2')
    expect(catalog.products.map((p) => p.id)).toEqual(['p2'])
    expect(mocks.getAppState).toHaveBeenCalled()
  })

  it('mantiene el catálogo global cuando no hay token', async () => {
    const catalog = await getPublicLeadCatalog()
    expect(catalog.ownerId).toBe('usr_1')
    expect(catalog.products.map((p) => p.id)).toEqual(['p1', 'p2'])
  })

  it('rechaza un enlace que no pertenece a ningún usuario', async () => {
    await expect(getPublicLeadCatalog({ ownerId: 'usr_fantasma' }))
      .rejects.toThrow('El enlace de solicitud no es válido')
  })

  it('guarda la solicitud con el dueño explícito del enlace', async () => {
    const current = state()
    mocks.getAppState.mockResolvedValue(current)
    const lead = { id: 'lead_1', userId: 'usr_2', name: 'Ana' }
    await insertPublicLead(lead, { ownerId: 'usr_2' })
    expect(current.leads[0]).toBe(lead)
  })
})
