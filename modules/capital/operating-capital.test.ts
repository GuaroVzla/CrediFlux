import { describe, expect, it } from 'vitest'
import { computeOperatingCapital } from './operating-capital'

describe('computeOperatingCapital', () => {
  it('suma las ganancias de financiamiento reinvertidas al capital disponible', () => {
    const result = computeOperatingCapital({
      netCapital: 10000,
      disbursedLoans: 2000,
      recoveredPrincipal: 500,
      inventoryCost: 1500,
      accumulatedProfit: 800,
    })

    expect(result).toEqual({
      available: 7800,
      capitalInLoans: 1500,
      capitalInInventory: 1500,
    })
  })

  it('incrementa la caja a medida que se cobran los intereses', () => {
    const result = computeOperatingCapital({
      netCapital: 5000,
      accumulatedProfit: 250,
    })

    expect(result.available).toBe(5250)
  })

  it('devuelve el patrimonio completo cuando no hay capital inmovilizado ni ganancias', () => {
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

  it('no incluye e-commerce: ventas o compras no alteran el capital', () => {
    const result = computeOperatingCapital({
      netCapital: 3000,
      accumulatedProfit: 0,
    })

    expect(result.available).toBe(3000)
  })

  it('tolera valores ausentes, negativos y no numéricos', () => {
    const result = computeOperatingCapital({
      netCapital: '1200.50',
      disbursedLoans: NaN,
      recoveredPrincipal: undefined,
      inventoryCost: -300,
      accumulatedProfit: 'no-numero',
    })

    expect(result.available).toBe(1200.5)
    expect(result.capitalInInventory).toBe(0)
  })

  it('permite mostrar un déficit cuando hay más capital comprometido que aportado', () => {
    expect(computeOperatingCapital({
      netCapital: 1000,
      inventoryCost: 1500,
    }).available).toBe(-500)
  })
})
