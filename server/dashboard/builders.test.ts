import { describe, expect, it, vi } from 'vitest'

// `builders` importa el módulo `server-only`; en el entorno de pruebas Node
// se simula para poder verificar las reglas puras de agregación.
vi.mock('server-only', () => ({}))

import { buildLoansBody } from '@/server/dashboard/builders'

const user = { id: 'user_a' }

function makeLoan(id: string, userId: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    userId,
    type: 'producto',
    principal: 1000,
    totalAmount: 1100,
    installmentCount: 2,
    installments: [
      { number: 1, amount: 550, paid: false },
      { number: 2, amount: 550, paid: false },
    ],
    ...extra,
  }
}

const db = {
  products: [],
  loans: [
    makeLoan('activo', 'user_a'),
    makeLoan('archivado', 'user_a', { archived: true, finalStatus: 'incumplimiento' }),
    makeLoan('otro_tenant', 'user_b'),
  ],
}

describe('buildLoansBody — aislamiento y estado de financiamientos', () => {
  it('devuelve únicamente los financiamientos del usuario autenticado', () => {
    const res = buildLoansBody(db, user)

    expect(res.success).toBe(true)
    expect(res.loans.map((l: any) => l.id)).toEqual(['activo', 'archivado'])
    expect(res.loans.every((l: any) => l.userId === 'user_a')).toBe(true)
  })

  it('conserva los archivados para el historial; el conteo activo se filtra en la UI', () => {
    const res = buildLoansBody(db, user)
    const active = res.loans.filter((l: any) =>
      Boolean(l) && !l.archived && l.status !== 'completado' && l.status !== 'archivado'
    )

    expect(active).toHaveLength(1)
    expect(active[0].id).toBe('activo')
  })
})
