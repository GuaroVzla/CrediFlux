import { describe, expect, it } from 'vitest'
import {
  loanFinancedUsd,
  paymentRealizedProfitUsd,
  paymentRecoveredCapitalUsd,
} from './profit'

const cashLoan = {
  type: 'dinero',
  totalAmount: 1200,
  financedAmount: 800,
  principal: 800,
  downPayment: 0,
  stats: { projectedProfit: 400 },
}

describe('ganancia neta por pago — dinero', () => {
  it('un pago de intereses es ganancia completa', () => {
    const payment = { amount: 300, metadata: { cashPaymentType: 'interest_only' } }
    expect(paymentRealizedProfitUsd(cashLoan, payment)).toBe(300)
    expect(paymentRecoveredCapitalUsd(cashLoan, payment)).toBe(0)
  })

  it('un abono a capital no genera ganancia y recupera el monto completo', () => {
    const payment = { amount: 300, metadata: { cashPaymentType: 'capital' } }
    expect(paymentRealizedProfitUsd(cashLoan, payment)).toBe(0)
    expect(paymentRecoveredCapitalUsd(cashLoan, payment)).toBe(300)
  })

  it('un pago histórico sin tipo conserva el prorrateo anterior', () => {
    const payment = { amount: 300 }
    // 300 × (400 / 1200) = 100 de ganancia; 300 × (800 / 1200) = 200 de capital.
    expect(paymentRealizedProfitUsd(cashLoan, payment)).toBeCloseTo(100, 2)
    expect(paymentRecoveredCapitalUsd(cashLoan, payment)).toBeCloseTo(200, 2)
  })
})

describe('ganancia neta por pago — productos', () => {
  const productLoan = {
    type: 'producto',
    totalAmount: 300,
    financedAmount: 200,
    principal: 200,
    downPayment: 0,
    stats: { projectedProfit: 100 },
  }

  it('reintegra primero el capital invertido y luego la ganancia', () => {
    expect(paymentRecoveredCapitalUsd(productLoan, { amount: 50 })).toBe(50)
    expect(paymentRealizedProfitUsd(productLoan, { amount: 50 }, 0)).toBe(0)
    expect(paymentRealizedProfitUsd(productLoan, { amount: 50 }, 200)).toBe(50)
  })

  it('no recupera más capital que el invertido (el llamador acota por acumulado)', () => {
    expect(paymentRecoveredCapitalUsd(productLoan, { amount: 50 })).toBe(50)
    expect(paymentRealizedProfitUsd(productLoan, { amount: 50 }, 180)).toBe(30)
  })
})

describe('loanFinancedUsd', () => {
  it('usa financedAmount y acepta cero válido', () => {
    expect(loanFinancedUsd({ financedAmount: 0, principal: 500 })).toBe(0)
  })

  it('deriva de principal - downPayment cuando falta financedAmount', () => {
    expect(loanFinancedUsd({ principal: 500, downPayment: 100 })).toBe(400)
  })

  it('devuelve 0 para entradas inválidas', () => {
    expect(loanFinancedUsd(null)).toBe(0)
    expect(loanFinancedUsd({})).toBe(0)
  })
})
