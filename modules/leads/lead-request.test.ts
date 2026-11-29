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
      quantity: 1,
      principal: 1000,
      interestRate: 20,
      interestPerInstallment: 200,
      interestAmount: 200,
      totalAmount: 1000,
      downPayment: 200,
      financedAmount: 1000,
      installmentCount: 4,
      installmentAmount: 250,
    })
  })

  it('calcula DINERO con tasa por período: interés por cuota y total multiplicado', () => {
    expect(computeLeadEstimate({ ...product, isCash: true, costPrice: 1000, installmentRates: { '2': 5 } }, 2, 0)).toEqual({
      quantity: 1,
      principal: 1000,
      interestRate: 5,
      interestPerInstallment: 50,
      interestAmount: 100,
      totalAmount: 1100,
      downPayment: 0,
      financedAmount: 1100,
      installmentCount: 2,
      installmentAmount: 550,
    })
  })

  it('multiplica precio por cantidad antes de aplicar la tasa por período', () => {
    expect(computeLeadEstimate({ ...product, isCash: true, costPrice: 500 }, 4, 100, 3)).toEqual({
      quantity: 3,
      principal: 1500,
      interestRate: 20,
      interestPerInstallment: 300,
      interestAmount: 1200,
      totalAmount: 2600,
      downPayment: 100,
      financedAmount: 2600,
      installmentCount: 4,
      installmentAmount: 650,
    })
  })

  it('acepta monto libre de DINERO sin stock y lo usa como capital', () => {
    const cash = {
      id: 'prod_cash',
      name: 'Dinero en efectivo',
      isCash: true,
      costPrice: 0,
      stock: 0,
      installmentRates: { '2': 10 },
    }
    const result = validateLeadRequest(
      { ...base, productId: 'prod_cash', requestedAmount: 750, downPayment: 50, installmentCount: 2 },
      [cash]
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.quantity).toBe(1)
    expect(result.value.principal).toBe(750)
    const estimate = computeLeadEstimate(cash, 2, 50, 1, result.value.principal)
    expect(estimate).toMatchObject({
      principal: 750,
      interestPerInstallment: 75,
      interestAmount: 150,
      totalAmount: 850,
      installmentAmount: 425,
    })
  })

  it('rechaza el monto libre vacío y el producto inactivo', () => {
    const cash = { id: 'prod_cash', name: 'Dinero en efectivo', isCash: true, costPrice: 0, stock: 0, installmentRates: { '2': 10 } }
    expect(validateLeadRequest({ ...base, productId: 'prod_cash', requestedAmount: 0 }, [cash])).toEqual({
      ok: false,
      error: 'Ingresa un monto a financiar válido',
    })
    expect(validateLeadRequest(
      { ...base, productId: 'prod_cash', requestedAmount: 500 },
      [{ ...cash, isActive: false }]
    )).toEqual({ ok: false, error: 'El producto seleccionado no está disponible' })
  })

  it('valida y normaliza los campos obligatorios', () => {
    const result = validateLeadRequest(base, [product])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.name).toBe('Ana Pérez')
    expect(result.value.quantity).toBe(1)
    expect(result.value.downPayment).toBe(200)
  })

  it('acepta la cantidad de DINERO y valida el abono sobre el total solicitado', () => {
    const cash = { ...product, isCash: true, costPrice: 500, stock: 5 }
    const result = validateLeadRequest({ ...base, quantity: 3, downPayment: 1400 }, [cash])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.quantity).toBe(3)

    const tooMuch = validateLeadRequest({ ...base, quantity: 3, downPayment: 1501 }, [cash])
    expect(tooMuch).toEqual({ ok: false, error: 'El abono inicial no puede superar el monto del producto' })
  })

  it('rechaza cantidades inválidas o superiores al stock', () => {
    expect(validateLeadRequest({ ...base, quantity: 0 }, [product]).ok).toBe(false)
    expect(validateLeadRequest({ ...base, quantity: 4 }, [product])).toEqual({
      ok: false,
      error: 'La cantidad supera la disponibilidad del producto',
    })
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

  it('valida y normaliza cédula y teléfono con las máscaras compartidas', () => {
    const formatted = validateLeadRequest({ ...base, dni: '19123456', phone: '04121234567' }, [product])
    expect(formatted.ok).toBe(true)
    if (formatted.ok) {
      expect(formatted.value.dni).toBe('V-19.123.456')
      expect(formatted.value.phone).toBe('0412-1234567')
    }

    expect(validateLeadRequest({ ...base, dni: 'V-123' }, [product])).toEqual({
      ok: false,
      error: expect.stringContaining('7 y 9 dígitos'),
    })
    expect(validateLeadRequest({ ...base, phone: '0412-123' }, [product])).toEqual({
      ok: false,
      error: expect.stringContaining('11 dígitos'),
    })
  })
})
