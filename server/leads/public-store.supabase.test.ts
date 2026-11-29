import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const insert = vi.fn()
  const single = vi.fn(async () => ({ data: { id: 'uuid-persistido' }, error: null }))
  const from = vi.fn(() => ({
    insert: (row: any) => {
      insert(row)
      return { select: () => ({ single }) }
    },
  }))
  return { insert, single, admin: { from } }
})

vi.mock('server-only', () => ({}))
vi.mock('@/server/supabase/env', () => ({ isSupabaseConfigured: () => true }))
vi.mock('@/server/supabase/admin', () => ({ getSupabaseAdminClientOrNull: () => mocks.admin }))
vi.mock('@/server/persistence/persistence.js', () => ({
  getAppState: vi.fn(),
  saveAppStateWithResult: vi.fn(),
}))
vi.mock('@/modules/products/pricing', () => ({
  isCashProduct: (product: any) => Boolean(product?.isCash),
  getProductInstallmentPlans: () => [],
}))

import { insertPublicLead } from './public-store'

describe('insertPublicLead en modo Supabase', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.single.mockResolvedValue({ data: { id: 'uuid-persistido' }, error: null })
  })

  it('devuelve el UUID real de la fila en vez del ID interno lead_*', async () => {
    const lead = { id: 'lead_123', userId: 'usr_admin', name: 'María Perozo', dni: '25635569' }

    const saved = await insertPublicLead(lead, { ownerId: 'usr_admin' })

    expect(saved.id).toBe('uuid-persistido')
    expect(mocks.admin.from).toHaveBeenCalledWith('lead_requests')
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'María Perozo' }))
    expect(mocks.insert.mock.calls[0][0].id).not.toBe('lead_123')
  })

  it('falla con mensaje claro si la base de datos no confirma el ID', async () => {
    mocks.single.mockResolvedValueOnce({ data: null, error: null })

    await expect(insertPublicLead({ id: 'lead_123', name: 'Ana' }, { ownerId: 'usr_admin' }))
      .rejects.toThrow('No se pudo confirmar el identificador de la solicitud guardada')
  })
})
