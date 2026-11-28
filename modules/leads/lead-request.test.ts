import { describe, expect, it } from 'vitest'
import { computeLeadEstimate, validateLeadRequest } from './lead-request'

const product = {
  id: 'prod_1',
  name: 'Laptop',
  costPrice: 1000,
  stock: 3,
  installmentRates: { '2': 10, '4': 20 },
}

const base = {
  name: '  Ana Pérez  ',
  dni: 'V-12345678',
  phone: '0412-1234567',
  address: 'Caracas',
  productId: 'prod_1',
  installmentCount: 4,
  downPayment: 200,
}

describe('solicitudes públicas de financiamiento', () => {
  it('calcula el estimado con interés simple y abono inicial', () => {
    expect(computeLeadEstimate(product, 4, 200)).toEqual({
      principal: 1000,
      interestRate: 20,
      interestAmount: 200,
      totalAmount: 1000,
      downPayment: 200,
      financedAmount: 1000,
      installmentCount: 4,
      installmentAmount: 250,
    })
  })

  it('valida y normaliza los campos obligatorios', () => {
    const result = validateLeadRequest(base, [product])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.name).toBe('Ana Pérez')
    expect(result.value.downPayment).toBe(200)
  })

  it('rechaza un abono mayor al monto del producto', () => {
    const result = validateLeadRequest({ ...base, downPayment: 1200 }, [product])
    expect(result).toEqual({ ok: false, error: 'El abono inicial no puede superar el monto del producto' })
  })

  it('rechaza cuotas sin tasa activa y productos sin stock', () => {
    expect(validateLeadRequest({ ...base, installmentCount: 3 }, [product]).ok).toBe(false)
    expect(validateLeadRequest(base, [{ ...product, stock: 0 }]).ok).toBe(false)
  })

  it('rechaza datos de contacto incompletos', () => {
    expect(validateLeadRequest({ ...base, phone: '' }, [product]).ok).toBe(false)
    expect(validateLeadRequest({ ...base, address: '' }, [product]).ok).toBe(false)
  })
})
