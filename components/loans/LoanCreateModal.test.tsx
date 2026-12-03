// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LoanCreateModal from './LoanCreateModal'

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    draft: {
      clientId: 'cli_1',
      type: 'producto',
      principal: 500,
      downPayment: 0,
      interestRate: 15,
      interestMode: 'percent',
      installmentCount: 4,
      frequency: 'quincenal',
      startDate: '2026-11-20',
      notes: '',
      interestRateUnlocked: false,
    },
    onPatch: vi.fn(),
    onItemsChange: vi.fn(),
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    clients: [
      { id: 'cli_1', name: 'Ana', dni: 'V-1' },
      { id: 'cli_2', name: 'Luis', dni: 'V-2' },
    ],
    availableProducts: [
      { id: 'p1', name: 'Laptop', stock: 5, costPrice: 500, installmentRates: { '2': 10, '3': 0, '4': 20, '5': 0, '6': 30 } },
      { id: 'p2', name: 'Tablet', stock: 3, costPrice: 300, installmentRates: { '2': 10, '3': 12, '4': 0, '5': 18, '6': 20 } },
    ],
    pricedItems: [{ productId: 'p1', quantity: 1, subtotal: 500, product: { name: 'Laptop' } }],
    base: 500,
    down: 0,
    rate: 15,
    interestMode: 'percent' as const,
    interesMonto: 75,
    totalAPagar: 575,
    remainingAmount: 575,
    installmentCountNum: 4,
    remainingInstallments: 4,
    perInstallment: 143.75,
    saving: false,
    theme: {
      modal: 'bg-slate-900',
      field: 'border-slate-700',
      border: 'border-slate-700/60',
    },
    ...overrides,
  }
}

describe('LoanCreateModal', () => {
  it('muestra el layout compacto con cálculos y resumen', () => {
    render(<LoanCreateModal {...makeProps()} />)

    expect(screen.getByRole('dialog', { name: 'Nuevo financiamiento' })).toBeInTheDocument()
    expect(screen.getByText('Datos principales')).toBeInTheDocument()
    expect(screen.getByText('Cálculos y montos')).toBeInTheDocument()
    expect(screen.getByText('Condiciones de pago')).toBeInTheDocument()
    expect(screen.getByText('Resumen financiero')).toBeInTheDocument()
    expect(screen.getAllByText('$575.00')).toHaveLength(1)
    expect(screen.getAllByText('$500.00')).toHaveLength(1)
    expect(screen.queryByText('Monto a financiar')).not.toBeInTheDocument()
    expect(screen.queryByText('Valor estimado por cuota')).not.toBeInTheDocument()
    expect(screen.getByText('Intereses (15%)')).toBeInTheDocument()
    expect(screen.getByText('$75.00')).toBeInTheDocument()
    expect(screen.getByText('4 cuota(s) pactadas')).toBeInTheDocument()
    expect(screen.getByText('$143.75 / cuota')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Luis \(V-2\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generar Contrato' })).toBeInTheDocument()
  })

  it('notifica cambios de cliente y actualiza monto base al elegir producto', () => {
    const props = makeProps()
    render(<LoanCreateModal {...props} />)

    expect(screen.queryByText('Cuotas - Montos')).not.toBeInTheDocument()
    expect(screen.queryByText('2 cuotas - $330.00')).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Producto' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Stock' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Cliente *'), { target: { value: 'cli_2' } })
    expect(props.onPatch).toHaveBeenCalledWith({ clientId: 'cli_2' })

    fireEvent.click(screen.getAllByRole('radio')[1])
    expect(props.onPatch).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'p2',
      principal: 300,
    }))
    expect(props.onItemsChange).toHaveBeenCalledWith([{ productId: 'p2', quantity: 1 }])
  })

  it('muestra cantidad y solo cuotas activas (> 0) y actualiza monto base al cambiar cantidad', () => {
    const props = makeProps()
    render(<LoanCreateModal {...props} />)

    const qtyInput = screen.getByLabelText(/Cantidad/) as HTMLInputElement
    fireEvent.change(qtyInput, { target: { value: '2' } })
    expect(props.onPatch).toHaveBeenCalledWith({ principal: 1000 })
    expect(props.onItemsChange).toHaveBeenCalledWith([{ productId: 'p1', quantity: 2 }])

    const cuotasSelect = screen.getByLabelText('Cuotas configuradas') as HTMLSelectElement
    const options = Array.from(cuotasSelect.options).map((o) => o.value)
    expect(options).toEqual(['2', '4', '6'])

    fireEvent.change(cuotasSelect, { target: { value: '6' } })
    expect(props.onPatch).toHaveBeenCalledWith({
      installmentCount: 6,
      interestMode: 'percent',
      interestRate: 30,
    })
  })

  it('ofrece efectivo sin stock sin campo de cantidad y respeta el monto base', () => {
    const props = makeProps({
      availableProducts: [
        { id: 'cash', name: 'Dinero en efectivo', stock: 0, costPrice: 0, isCash: true, installmentRates: { '2': 10 } },
      ],
      pricedItems: [{ productId: 'cash', quantity: 1, subtotal: 750, product: { name: 'Dinero en efectivo' } }],
      draft: { ...makeProps().draft, type: 'dinero', principal: 750 },
    })
    render(<LoanCreateModal {...props} />)

    expect(screen.getByRole('radio', { name: 'Seleccionar Dinero en efectivo' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Seleccionar Dinero en efectivo' }))
    expect(props.onPatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'dinero',
      productId: 'cash',
      principal: 750,
    }))
    expect(props.onItemsChange).toHaveBeenCalledWith([{ productId: 'cash', quantity: 1 }])
    expect(screen.queryByLabelText(/Cantidad \(/)).not.toBeInTheDocument()
    // En efectivo también se debe poder elegir cuotas con su interés.
    expect(screen.getByLabelText('Cuotas configuradas')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '2 cuotas (10% interés)' })).toBeInTheDocument()
  })

  it('limpia el monto base al cambiar de un producto físico a efectivo', () => {
    const props = makeProps({
      availableProducts: [
        { id: 'p1', name: 'Laptop', stock: 5, costPrice: 500, installmentRates: { '2': 10 } },
        { id: 'cash', name: 'Dinero en efectivo', stock: 0, costPrice: 0, isCash: true, installmentRates: { '2': 10 } },
      ],
      pricedItems: [{ productId: 'p1', quantity: 1, subtotal: 500, product: { name: 'Laptop' } }],
    })
    render(<LoanCreateModal {...props} />)

    fireEvent.click(screen.getByRole('radio', { name: 'Seleccionar Dinero en efectivo' }))
    expect(props.onPatch).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'cash',
      principal: '',
    }))
  })

  it('oculta los controles de interés y mantiene el calendario', () => {
    render(<LoanCreateModal {...makeProps()} />)

    expect(screen.queryByLabelText('Modalidad')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Tasa (%)')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Permitir editar la tasa sugerida')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Frecuencia')).toBeInTheDocument()
  })

  it('cierra, envía y deshabilita acciones durante el guardado', () => {
    const props = makeProps()
    const { unmount } = render(<LoanCreateModal {...props} />)

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)

    const form = screen.getByRole('button', { name: 'Generar Contrato' }).closest('form') as HTMLFormElement
    fireEvent.submit(form)
    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    unmount()

    render(<LoanCreateModal {...makeProps({ saving: true })} />)
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Guardando/ })).toBeDisabled()
  })

  it('muestra los días de cobro según la frecuencia y limpia al cambiarla', () => {
    const props = makeProps({
      draft: { ...makeProps().draft, frequency: 'semanal', paymentWeekday: 1, paymentDays: [] },
    })
    render(<LoanCreateModal {...props} />)

    const weekday = screen.getByLabelText('Día de cobro semanal *') as HTMLSelectElement
    expect(weekday.value).toBe('1')
    expect(screen.getByRole('option', { name: 'Lunes' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Domingo' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Frecuencia'), { target: { value: 'mensual' } })
    expect(props.onPatch).toHaveBeenCalledWith({
      frequency: 'mensual',
      paymentWeekday: null,
      paymentDays: [],
    })
  })

  it('hereda el calendario de pago del producto seleccionado', () => {
    const props = makeProps({
      availableProducts: [
        {
          id: 'p1',
          name: 'Laptop',
          stock: 5,
          costPrice: 500,
          installmentRates: { '2': 10 },
          paymentFrequency: 'quincenal',
          paymentWeekday: null,
          paymentDays: [5, 20],
        },
        { id: 'p2', name: 'Tablet', stock: 3, costPrice: 300, installmentRates: { '2': 10 } },
      ],
    })
    render(<LoanCreateModal {...props} />)

    fireEvent.click(screen.getAllByRole('radio')[0])
    expect(props.onPatch).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'p1',
      frequency: 'quincenal',
      paymentWeekday: null,
      paymentDays: [5, 20],
    }))
  })

  it('aplica el calendario del producto preseleccionado al abrir el modal', () => {
    const props = makeProps({
      availableProducts: [
        {
          id: 'p1',
          name: 'Laptop',
          stock: 5,
          costPrice: 500,
          installmentRates: { '2': 10 },
          paymentFrequency: 'semanal',
          paymentWeekday: 3,
          paymentDays: [],
        },
      ],
    })
    render(<LoanCreateModal {...props} />)

    expect(props.onPatch).toHaveBeenCalledWith({
      frequency: 'semanal',
      paymentWeekday: 3,
      paymentDays: [],
    })
  })
})
