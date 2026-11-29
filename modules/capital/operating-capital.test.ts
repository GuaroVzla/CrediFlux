import { describe, expect, it } from 'vitest'
import { computeOperatingCapital } from './operating-capital'

describe('computeOperatingCapital', () => {
  it('ignora la utilidad de e-commerce: su aporte es 0 cuando la ganancia es positiva', () => {
    const result = computeOperatingCapital({
      netCapital: 10000,
      disbursedLoans: 2000,
      recoveredPrincipal: 500,
      inventoryCost: 1500,
      ecommerceNetProfit: 800,
    })

    expect(result).toEqual({
      available: 7000,
      capitalInLoans: 1500,
      capitalInInventory: 1500,
      ecommerceNetProfit: 0,
    })
  })

  it('no incrementa la caja aunque e-commerce tenga utilidad sin otros movimientos', () => {
    const result = computeOperatingCapital({
      netCapital: 5000,
      ecommerceNetProfit: 250,
    })

    expect(result.ecommerceNetProfit).toBe(0)
    expect(result.available).toBe(5000)
  })

  it('devuelve el patrimonio completo cuando no hay capital inmovilizado ni resultados', () => {
    expect(computeOperatingCapital({ netCapital: 5000 }).available).toBe(5000)
  })

  it('no cuenta como inmovilizado el capital ya recuperado', () => {
    const result = computeOperatingCapital({
      netCapital: 4000,
      disbursedLoans: 2000,
      recoveredPrincipal: 2000,
    })

    expect(result.capitalInLoans).toBe(0)
    expect(result.available).toBe(4000)
  })

  it('no permite que una recuperación mayor al desembolso aumente la caja', () => {
    const result = computeOperatingCapital({
      netCapital: 3000,
      disbursedLoans: 500,
      recoveredPrincipal: 900,
    })

    expect(result.capitalInLoans).toBe(0)
    expect(result.available).toBe(3000)
  })

  it('reduce la caja si e-commerce cerró con pérdida', () => {
    const result = computeOperatingCapital({
      netCapital: 3000,
      ecommerceNetProfit: -400,
    })

    expect(result.ecommerceNetProfit).toBe(-400)
    expect(result.available).toBe(2600)
  })

  it('tolera valores ausentes, negativos y no numéricos', () => {
    const result = computeOperatingCapital({
      netCapital: '1200.50',
      disbursedLoans: NaN,
      recoveredPrincipal: undefined,
      inventoryCost: -300,
      ecommerceNetProfit: 'no-numero',
    })

    expect(result.available).toBe(1200.5)
    expect(result.capitalInInventory).toBe(0)
    expect(result.ecommerceNetProfit).toBe(0)
  })

  it('permite mostrar un déficit cuando hay más capital comprometido que aportado', () => {
    expect(computeOperatingCapital({
      netCapital: 1000,
      inventoryCost: 1500,
    }).available).toBe(-500)
  })
})
