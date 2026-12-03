// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import LoanCreateModal from './LoanCreateModal'

const products = [
  { id: 'p1', name: 'Laptop', stock: 5, costPrice: 500, installmentRates: { '2': 10, '4': 20 } },
  { id: 'p2', name: 'Tablet', stock: 3, costPrice: 300, installmentRates: { '2': 10, '4': 0 } },
]

function Stateful() {
  const [draft, setDraft] = useState<any>({
    clientId: 'cli_1',
    type: 'producto',
    productId: '',
    items: [],
    principal: '',
    downPayment: 0,
    interestRate: 15,
    interestMode: 'percent',
    installmentCount: 4,
    frequency: 'quincenal',
    startDate: '2026-11-20',
    notes: '',
    interestRateUnlocked: false,
  })
  const patchDraft = (patch: any) => setDraft((prev: any) => ({ ...prev, ...patch }))
  const setItems = (next: any[]) =>
    patchDraft({ items: next, productId: next[0]?.productId || '' })
  const pricedItems = (draft.items || []).map((item: any) => {
    const product = products.find((p) => p.id === item.productId)
    return { ...item, product, subtotal: (Number(product?.costPrice) || 0) * Number(item.quantity) }
  })
  const base = Number(draft.principal) || 0
  return (
    <LoanCreateModal
      draft={draft}
      onPatch={patchDraft}
      onItemsChange={setItems}
      onClose={() => {}}
      onSubmit={() => {}}
      clients={[{ id: 'cli_1', name: 'Ana', dni: 'V-1' }]}
      availableProducts={products}
      pricedItems={pricedItems}
      base={base}
      down={0}
      rate={Number(draft.interestRate) || 0}
      interestMode="percent"
      interesMonto={0}
      totalAPagar={base}
      remainingAmount={base}
      installmentCountNum={Number(draft.installmentCount) || 1}
      remainingInstallments={1}
      perInstallment={0}
      saving={false}
      theme={{ modal: 'bg-slate-900', field: 'border-slate-700', border: 'border-slate-700/60' }}
    />
  )
}

describe('LoanCreateModal stateful', () => {
  it('actualiza el monto base al cambiar de producto', () => {
    render(<Stateful />)
    const principal = screen.getByLabelText('Monto base ($) *') as HTMLInputElement

    fireEvent.click(screen.getByRole('radio', { name: 'Seleccionar Laptop' }))
    expect(principal.value).toBe('500')

    fireEvent.click(screen.getByRole('radio', { name: 'Seleccionar Tablet' }))
    expect(principal.value).toBe('300')
  })
})
