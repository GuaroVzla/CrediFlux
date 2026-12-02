import { describe, expect, it } from 'vitest';
import {
  computeInstallmentSalePrice,
  getProductInstallmentPlans,
  isCashProduct,
  PRODUCT_INSTALLMENT_TERMS,
} from './pricing.js';

describe('modules/products/pricing', () => {
  it('calcula el precio de venta final por cuota a partir del costo base y porcentaje', () => {
    expect(computeInstallmentSalePrice(100, 10)).toBe(110);
    expect(computeInstallmentSalePrice(650, 15)).toBe(750);
    expect(computeInstallmentSalePrice(225.7, 15)).toBe(260);
    expect(computeInstallmentSalePrice('200', '12.5')).toBe(225);
  });

  it('maneja valores vacíos, inválidos o negativos sin retornar NaN', () => {
    expect(computeInstallmentSalePrice(100, '')).toBe(100);
    expect(computeInstallmentSalePrice(100, 'abc')).toBe(100);
    expect(computeInstallmentSalePrice(100, NaN)).toBe(100);
    expect(computeInstallmentSalePrice('', 15)).toBe(0);
    expect(computeInstallmentSalePrice('invalid', 'invalid')).toBe(0);
    expect(computeInstallmentSalePrice(-50, 10)).toBe(0);
    expect(computeInstallmentSalePrice(100, -10)).toBe(100);
  });

  it('reconoce el efectivo por bandera, categoría o nombre', () => {
    expect(isCashProduct({ isCash: true })).toBe(true)
    expect(isCashProduct({ category: 'Efectivo' })).toBe(true)
    expect(isCashProduct({ name: 'Préstamo de DINERO EN EFECTIVO' })).toBe(true)
    expect(isCashProduct({ name: 'Laptop', category: 'Computación' })).toBe(false)
  })

  it('permite planes de efectivo con costo base cero', () => {
    expect(getProductInstallmentPlans({
      isCash: true,
      costPrice: 0,
      installmentRates: { '2': 10, '3': 15 },
    })).toEqual([
      { cuotas: 2, rate: 10, finalPrice: 0 },
      { cuotas: 3, rate: 15, finalPrice: 0 },
    ])
  })

  it('genera solo los planes de 2 a 6 cuotas con monto y tasa distintos de cero', () => {
    const plans = getProductInstallmentPlans({
      costPrice: 100,
      installmentRates: { '2': 10, '3': 0, '4': 20, '5': '', '6': 30 },
    });

    expect(plans.map((p) => p.cuotas)).toEqual([2, 4, 6]);
    expect(plans).toEqual([
      { cuotas: 2, rate: 10, finalPrice: 110 },
      { cuotas: 4, rate: 20, finalPrice: 120 },
      { cuotas: 6, rate: 30, finalPrice: 130 },
    ]);

    expect(
      getProductInstallmentPlans({
        costPrice: 0,
        installmentRates: { '2': 10, '3': 15 },
      })
    ).toEqual([]);
  });
});
