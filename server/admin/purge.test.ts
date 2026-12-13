import { describe, expect, it } from 'vitest'
import { buildPurgePlan, normalizePurgeTargets } from './purge.js'

function baseState() {
  return {
    users: [{ id: 'u1' }, { id: 'u2' }],
    ecommerce: [
      { id: 'tx1', userId: 'u1', date: '2026-12-09', receiptUrl: 'supabase://receipts/u1/a.png' },
      { id: 'tx2', userId: 'u1', date: '2026-12-10', receipt_url: 'supabase://receipts/u1/b.png' },
      { id: 'tx3', userId: 'u2', date: '2026-12-09', receiptUrl: 'supabase://receipts/u2/c.png' },
      { id: 'tx4', userId: 'u1', date: '2026-12-09', receiptUrl: '' },
    ],
    loans: [],
    payments: [],
    clients: [],
    products: [],
    capitalMovements: [],
  }
}

describe('buildPurgePlan — comprobantes de e-commerce', () => {
  it('recoge las referencias de Storage solo de los registros que se van a borrar', () => {
    const plan = buildPurgePlan(baseState(), {
      targetUserId: 'u1',
      targets: normalizePurgeTargets({ ecommerce: true }),
      filter: { period: 'day', day: '2026-12-09' },
    })

    expect(plan.ids.ecommerce).toEqual(['tx1', 'tx4'])
    expect(plan.receiptRefs).toEqual(['supabase://receipts/u1/a.png'])
  })

  it('admite la forma receipt_url y no recoge referencias si e-commerce no está seleccionado', () => {
    const plan = buildPurgePlan(baseState(), {
      targetUserId: 'u1',
      targets: normalizePurgeTargets({ ecommerce: true }),
      filter: { period: 'day', day: '2026-12-10' },
    })
    expect(plan.receiptRefs).toEqual(['supabase://receipts/u1/b.png'])

    const withoutEcommerce = buildPurgePlan(baseState(), {
      targetUserId: 'u1',
      targets: normalizePurgeTargets({ capital: true }),
      filter: { period: 'all' },
    })
    expect(withoutEcommerce.receiptRefs).toEqual([])
  })
})
