// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LeadForm, { PAYMENT_NOTICE } from './LeadForm'

const products = [
  {
    id: 'prod_1',
    name: 'Laptop',
    costPrice: 1000,
    stock: 3,
    isCash: false,
    plans: [
      { cuotas: 2, rate: 10, total: 1100 },
      { cuotas: 4, rate: 20, total: 1200 },
    ],
  },
]

const cashProducts = [
  {
    id: 'prod_cash',
    name: 'PRESTAMO DE DINERO EN BS',
    costPrice: 1000,
    stock: 5,
    isCash: true,
    plans: [
      { cuotas: 2, rate: 5, total: 1050 },
      { cuotas: 4, rate: 20, total: 1200 },
    ],
  },
]

describe('LeadForm', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, leadId: 'lead_1', message: 'Solicitud enviada.' }),
    })))
  })

  it('muestra los campos obligatorios, las cuotas con interés y el aviso exacto', () => {
    render(<LeadForm products={products} />)

    expect(screen.getByLabelText(/Nombre completo/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Cédula/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Teléfono/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Dirección/)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /4 cuotas • 20% de interés/ })).toBeInTheDocument()
    expect(screen.getByText(PAYMENT_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(/subjecta a aprobación|sujeta a aprobación/)).toBeInTheDocument()
    expect(screen.getByText('$1,000.00')).toBeInTheDocument()
  })

  it('calcula el resumen con interés y abono inicial', () => {
    render(<LeadForm products={products} />)

    fireEvent.change(screen.getByLabelText(/Cantidad de cuotas/), { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText(/Abono inicial/), { target: { value: '200' } })

    // Principal + 20% interés - abono = $1,000.00; el interés es $200.00
    expect(screen.getAllByText('$1,000.00').length).toBeGreaterThan(1)
    expect(screen.getByText('$200.00')).toBeInTheDocument()
    expect(screen.getByText('-$200.00')).toBeInTheDocument()
  })

  it('muestra el campo Monto a financiar y recalcula el resumen para DINERO', () => {
    render(<LeadForm products={cashProducts} />)

    const amountInput = screen.getByLabelText('Monto a financiar ($) *')
    expect(amountInput).toBeInTheDocument()
    expect(screen.queryByLabelText('Cantidad *')).not.toBeInTheDocument()
    fireEvent.change(amountInput, { target: { value: '3000' } })
    fireEvent.change(screen.getByLabelText(/Cantidad de cuotas/), { target: { value: '4' } })

    expect(screen.getByText('$3,000.00')).toBeInTheDocument()
    expect(screen.getByText('$600.00')).toBeInTheDocument()
    expect(screen.getByText('$5,400.00')).toBeInTheDocument()
    expect(screen.queryByText(/Cuota estimada/)).not.toBeInTheDocument()
  })

  it('no muestra las filas de Cantidad ni Cuota estimada en el resumen', () => {
    render(<LeadForm products={products} />)

    expect(screen.getByText('Resumen de tu solicitud')).toBeInTheDocument()
    expect(screen.queryByText('Cantidad')).not.toBeInTheDocument()
    expect(screen.queryByText(/Cuota estimada/)).not.toBeInTheDocument()
  })

  it('muestra el desglose DINERO exacto: $1,000 al 5% en 2 cuotas', () => {
    render(<LeadForm products={cashProducts} />)

    expect(screen.getByText('Interés a pagar por cuota')).toBeInTheDocument()
    expect(screen.getByText('Monto base de préstamo')).toBeInTheDocument()
    expect(screen.getByText('Total a pagar (Capital + Intereses)')).toBeInTheDocument()
    expect(screen.getByText('$50.00')).toBeInTheDocument()
    expect(screen.getByText('$1,000.00')).toBeInTheDocument()
    expect(screen.getByText('$1,100.00')).toBeInTheDocument()
  })

  it('no muestra el campo Cantidad para productos que no son DINERO', () => {
    render(<LeadForm products={products} />)
    expect(screen.queryByLabelText('Cantidad *')).not.toBeInTheDocument()
  })

  it('envía el monto libre solicitado de DINERO', async () => {
    render(<LeadForm products={cashProducts} />)

    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-12.345.678' } })
    fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '0412-1234567' } })
    fireEvent.change(screen.getByLabelText(/Dirección/), { target: { value: 'Caracas' } })
    fireEvent.change(screen.getByLabelText('Monto a financiar ($) *'), { target: { value: '2000' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/lead-requests', expect.objectContaining({
      method: 'POST',
    })))

    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(body).toMatchObject({ productId: 'prod_cash', quantity: 1, requestedAmount: 2000 })
  })

  it('formatea cédula y teléfono en tiempo real y bloquea caracteres inválidos', () => {
    render(<LeadForm products={products} />)
    const dniInput = screen.getByLabelText(/Cédula/) as HTMLInputElement
    const phoneInput = screen.getByLabelText(/Teléfono/) as HTMLInputElement

    expect(dniInput.value).toBe('V-')
    fireEvent.change(dniInput, { target: { value: '19123456abc' } })
    expect(dniInput.value).toBe('V-19.123.456')

    fireEvent.change(phoneInput, { target: { value: '0412abc1234567' } })
    expect(phoneInput.value).toBe('0412-1234567')

    fireEvent.change(dniInput, { target: { value: '' } })
    expect(dniInput.value).toBe('V-')
  })

  it('rechaza contactos incompletos antes de enviar la solicitud', async () => {
    render(<LeadForm products={products} />)

    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-123' } })
    fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '0412-123' } })
    fireEvent.change(screen.getByLabelText(/Dirección/), { target: { value: 'Caracas' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    expect(screen.getByText(/7 y 9 dígitos/)).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-12.345.678' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    expect(screen.getByText(/11 dígitos/)).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('envía el token del enlace cuando el formulario se abre desde un link único', async () => {
    render(<LeadForm products={products} refToken="cf1.payload.signature" />)

    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-12.345.678' } })
    fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '0412-1234567' } })
    fireEvent.change(screen.getByLabelText(/Dirección/), { target: { value: 'Caracas' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(body.ref).toBe('cf1.payload.signature')
  })

  it('envía la solicitud con los datos normalizados', async () => {
    render(<LeadForm products={products} />)

    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-12.345.678' } })
    fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '0412-1234567' } })
    fireEvent.change(screen.getByLabelText(/Dirección/), { target: { value: 'Caracas' } })
    fireEvent.change(screen.getByLabelText(/Abono inicial/), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/lead-requests', expect.objectContaining({
      method: 'POST',
    })))

    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(body).toMatchObject({
      name: 'Ana Pérez',
      dni: 'V-12.345.678',
      phone: '0412-1234567',
      address: 'Caracas',
      productId: 'prod_1',
      installmentCount: 2,
      downPayment: 100,
    })
    expect(await screen.findByText('¡Solicitud enviada!')).toBeInTheDocument()
  })

  it('no muestra ni valida stock para DINERO en efectivo', async () => {
    render(<LeadForm products={[{ ...cashProducts[0], stock: 0 }]} />)

    expect(screen.queryByText(/stock 0/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText(/Cédula/), { target: { value: 'V-12.345.678' } })
    fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '0412-1234567' } })
    fireEvent.change(screen.getByLabelText(/Dirección/), { target: { value: 'Caracas' } })
    fireEvent.change(screen.getByLabelText('Monto a financiar ($) *'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud/ }))

    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(body.requestedAmount).toBe(500)
  })

  it('muestra un estado vacío cuando no hay productos disponibles', () => {
    render(<LeadForm products={[]} />)
    expect(screen.getByText('Sin productos disponibles')).toBeInTheDocument()
  })
})
