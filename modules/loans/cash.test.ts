import { describe, expect, it } from 'vitest'
import { computeLoanPlan } from './plan'
import {
  computeCashCapitalPayment,
  computeCashInterestOnlyPayment,
  pendingBalance,
  type AbonoInstallment,
} from './abono'

const schedule = (amount = 400, count = 4): AbonoInstallment[] => (
  Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    amount,
    paid: false,
    dueDate: `2026-0${index + 1}-01`,
  }))
)

const cashProduct = { id: 'p1', name: 'DINERO', category: 'Efectivo', isCash: true, costPrice: 100, stock: 10 }

describe('financiamientos de dinero — plan', () => {
  it('genera un cronograma de solo interés sin descuento de stock de DINERO', () => {
    const plan = computeLoanPlan({
      type: 'dinero',
      manualPrincipal: 800,
      items: [{ productId: 'p1', quantity: 8 }],
      products: [cashProduct],
      downPayment: 0,
      interestRate: 50,
      installmentCount: 4,
      frequency: 'mensual',
      startDate: '2026-01-01',
    })

    // Tasa por período: 800 × 50% = 400 por cuota, 1,600 proyectado.
    expect(plan.interestRate).toBe(50)
    expect(plan.installmentAmount).toBe(400)
    expect(plan.installments).toHaveLength(4)
    expect(plan.installments.every((i) => i.amount === 400)).toBe(true)
    expect(plan.interestAmount).toBe(1600)
    expect(plan.items).toEqual([{ productId: 'p1', quantity: 8 }])
    expect(plan.productId).toBe('p1')
    // El préstamo de dinero no descuenta stock del producto DINERO.
    expect(plan.stockDeltas).toEqual([])
  })

  it('no vuelve a descontar stock al editar un financiamiento de dinero', () => {
    const plan = computeLoanPlan({
      type: 'dinero',
      manualPrincipal: 800,
      items: [{ productId: 'p1', quantity: 8 }],
      existingItems: [{ productId: 'p1', quantity: 8 }],
      products: [{ ...cashProduct, stock: 2 }],
      downPayment: 0,
      interestRate: 50,
      installmentCount: 4,
      frequency: 'mensual',
      startDate: '2026-01-01',
    })

    expect(plan.stockDeltas).toEqual([])
  })

  it('no rechaza stock insuficiente de DINERO (no se valida stock en préstamos de dinero)', () => {
    // Aunque la cantidad supere el stock disponible, no se lanza error porque
    // los préstamos de dinero no descuentan ni validan stock de productos.
    expect(() => computeLoanPlan({
      type: 'dinero',
      manualPrincipal: 800,
      items: [{ productId: 'p1', quantity: 11 }],
      products: [cashProduct],
      downPayment: 0,
      interestRate: 50,
      installmentCount: 4,
      frequency: 'mensual',
      startDate: '2026-01-01',
    })).not.toThrow(/Stock insuficiente/i)
  })

  it('rechaza usar un producto físico para un financiamiento de dinero', () => {
    expect(() => computeLoanPlan({
      type: 'dinero',
      manualPrincipal: 800,
      items: [{ productId: 'p2', quantity: 1 }],
      products: [{ id: 'p2', name: 'Laptop', stock: 5, costPrice: 500 }],
      downPayment: 0,
      interestRate: 50,
      installmentCount: 4,
      frequency: 'mensual',
      startDate: '2026-01-01',
    })).toThrow(/producto de efectivo/i)
  })
})

describe('financiamientos de dinero — pago de intereses', () => {
  it('pago parcial de interés: cierra cuota actual y arrastra remanente a la siguiente', () => {
    const result = computeCashInterestOnlyPayment({
      installments: schedule(),
      amount: 100,
      remainingPrincipal: 800,
      interestRate: 50,
    })

    expect(result.appliedAmount).toBe(100)
    expect(result.newBalance).toBe(1500)
    expect(result.installments[0]).toMatchObject({ number: 1, paid: true, amount: 400 })
    expect(result.installments[1]).toMatchObject({ number: 2, paid: false, amount: 700 })
    expect(result.partialInstallment).toBeNull()
    expect(result.newRemainingPrincipal).toBe(800)
    expect(result.settled).toBe(false)
  })

  it('permite seguir pagando intereses cuando las cuotas programadas se agotaron', () => {
    const paid = schedule().map((inst) => ({ ...inst, paid: true, paidDate: '2026-01-01' }))
    const result = computeCashInterestOnlyPayment({
      installments: paid,
      amount: 120,
      remainingPrincipal: 800,
      interestRate: 50,
      paidDate: '2026-05-01',
    })

    // Se extiende el cronograma con el interés del período (800 × 50% = 400).
    expect(result.installments).toHaveLength(5)
    expect(result.installments[4]).toMatchObject({ number: 5, paid: true })
    expect(result.appliedAmount).toBe(120)
    expect(result.newBalance).toBe(0)
    // El capital sigue pendiente: el financiamiento NO se liquida.
    expect(result.newRemainingPrincipal).toBe(800)
    expect(result.settled).toBe(false)
  })
})

describe('financiamientos de dinero — abono a capital', () => {
  it('recalcula el interés de las cuotas sobre el nuevo capital restante', () => {
    const result = computeCashCapitalPayment({
      installments: schedule(),
      amount: 200,
      remainingPrincipal: 1000,
      interestRate: 50,
    })

    expect(result.appliedAmount).toBe(200)
    expect(result.newRemainingPrincipal).toBe(800)
    // 800 × 50% = 400 de interés por período.
    expect(result.recalculatedInterestTotal).toBe(400)
    expect(result.installments.every((i) => i.amount === 400)).toBe(true)
    // El saldo del cronograma es solo interés, nunca capital + interés.
    expect(result.newBalance).toBe(1600)
    expect(result.settled).toBe(false)
  })

  it('permite abonar capital aunque no queden cuotas de interés pendientes', () => {
    const paid = schedule().map((inst) => ({ ...inst, paid: true }))
    const result = computeCashCapitalPayment({
      installments: paid,
      amount: 300,
      remainingPrincipal: 800,
      interestRate: 50,
    })

    expect(result.newRemainingPrincipal).toBe(500)
    expect(result.recalculatedInterestTotal).toBe(250)
    expect(result.newBalance).toBe(0)
    expect(result.settled).toBe(false)
  })

  it('liquida el financiamiento cuando el capital llega a cero', () => {
    const result = computeCashCapitalPayment({
      installments: schedule(100, 2),
      amount: 800,
      remainingPrincipal: 800,
      interestRate: 50,
    })

    expect(result.newRemainingPrincipal).toBe(0)
    expect(result.newBalance).toBe(0)
    expect(result.settled).toBe(true)
    expect(pendingBalance(result.installments)).toBe(0)
  })
})
