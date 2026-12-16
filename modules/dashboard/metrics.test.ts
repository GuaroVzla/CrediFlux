import { describe, expect, it } from 'vitest'
import { computeDashboardMetrics, DASHBOARD_MONTHS } from './metrics'

const NOW = new Date('2026-12-15T12:00:00.000Z')

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    now: NOW,
    bcvRate: 10,
    netCapital: 10000,
    dashPeriodMode: 'month',
    dashMonth: '2026-12',
    loans: [
      { id: 'l1', type: 'dinero', financedAmount: 1000, totalAmount: 1200, createdAt: '2026-12-05', stats: { projectedProfit: 200, pendingAmount: 500 } },
      { id: 'l2', type: 'dinero', financedAmount: 2000, totalAmount: 2400, createdAt: '2026-11-20', stats: { projectedProfit: 400, pendingAmount: 2000 } },
      { id: 'l3', type: 'producto', financedAmount: 600, createdAt: '2026-12-06', stats: { pendingAmount: 600 } },
    ],
    payments: [
      { id: 'p1', loanId: 'l1', amount: 120, date: '2026-12-10', metadata: { cashPaymentType: 'interest_only' } },
      { id: 'p2', loanId: 'l1', amount: 100, date: '2026-12-11', metadata: { cashPaymentType: 'capital' } },
      { id: 'p3', loanId: 'l2', amount: 200, date: '2026-11-21', metadata: { cashPaymentType: 'interest_only' } },
    ],
    products: [
      { costPrice: 10, stock: 5 },
      { costPrice: 20, stock: 2 },
    ],
    ecommerceTransactions: [
      { type: 'compra', amountUSD: 100, amountBs: 1000, date: '2026-12-02' },
      { type: 'venta', amountUSD: 300, amountBs: 3000, date: '2026-12-03' },
      { type: 'venta', amountUSD: 200, amountBs: 2000, date: '2026-11-15' },
    ],
    capitalMovements: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm4' }, { id: 'm5' }, { id: 'm6' }, { id: 'm7' }],
    ...overrides,
  }
}

describe('computeDashboardMetrics', () => {
  it('filtra por mes y resume entradas, egresos y flujo neto', () => {
    const m = computeDashboardMetrics(baseInput())

    expect(m.filteredPayments.map(p => p.id)).toEqual(['p1', 'p2'])
    expect(m.filteredEcomTxs).toHaveLength(2)
    expect(m.filteredLoansMoney.map(l => l.id)).toEqual(['l1'])

    expect(m.dashPeriodLabel).toBe('Diciembre 2026')
    expect(m.ingresoPagosFinUsd).toBe(220)
    expect(m.ingresoVentasEcomBs).toBe(3000)
    expect(m.totalEntradasBs).toBe(5200)

    expect(m.egresoInventarioUsd).toBe(90)
    expect(m.egresoComprasEcomUsd).toBe(100)
    expect(m.totalEgresosUsd).toBe(190)

    expect(m.colocacionPrestamosUsd).toBe(1000)
    expect(m.gananciaFinUsd).toBe(120)
    expect(m.gananciaEcomUsd).toBe(200)
    expect(m.totalGananciasUsd).toBe(320)
    expect(m.flujoNetoUsd).toBe(230)
    expect(m.capitalP2PUsd).toBe(-400)
    // Acumulado: financiamientos 320 + P2P (compras − ventas) -400 + cambios 0.
    expect(m.rendimientoUsd).toBe(-80)
    // ROI sobre patrimonio: capital financiamientos (6730) + capital P2P (-400) = 6330.
    expect(m.roiGlobal).toBeCloseTo(-1.2638, 3)
  })

  it('suma rendimiento acumulado de financiamientos + P2P + cambios sin filtro de período', () => {
    const m = computeDashboardMetrics(baseInput({
      dashPeriodMode: 'month',
      dashMonth: '2026-11',
      payments: [
        { id: 'p1', loanId: 'l1', amount: 120, date: '2026-12-10', metadata: { cashPaymentType: 'interest_only' } },
        { id: 'p3', loanId: 'l2', amount: 200, date: '2026-11-21', metadata: { cashPaymentType: 'interest_only' } },
      ],
      ecommerceTransactions: [
        { type: 'compra', amountUSD: 100, date: '2026-12-02' },
        { type: 'venta', amountUSD: 300, date: '2026-12-03' },
        { type: 'compra', amountUSD: 50, date: '2026-11-05', metadata: { channel: 'change', profitUsd: 7.5 } },
      ],
    }))

    // Financiamientos 320 + P2P (100 − 300) -200 + cambios 7.5.
    expect(m.rendimientoUsd).toBe(127.5)
    expect(m.rendimientoBs).toBe(1275)
    // Patrimonio = capital financiamientos (6630) + capital P2P (-192.5) = 6437.5.
    expect(m.roiGlobal).toBeCloseTo(1.9806, 3)
    // El total del período no cambia.
    expect(m.totalGananciasUsd).toBe(200)
    expect(m.cambiosEcomUsd).toBe(7.5)

    // Desglose del KPI CAPITAL P2P: patrimonio + ganancia P2P + cambios.
    expect(m.capitalP2PRegisteredUsd).toBe(0)
    expect(m.capitalP2PProfitUsd).toBe(-200)
    expect(m.capitalP2PChangesUsd).toBe(7.5)
    expect(m.capitalP2PUsd).toBe(-192.5)
  })

  it('acota por rango de fechas y etiqueta el período', () => {
    const m = computeDashboardMetrics(baseInput({
      dashPeriodMode: 'range',
      dashDateFrom: '2026-11-01',
      dashDateTo: '2026-11-30',
    }))

    expect(m.filteredPayments.map(p => p.id)).toEqual(['p3'])
    expect(m.filteredLoansMoney.map(l => l.id)).toEqual(['l2'])
    expect(m.colocacionPrestamosUsd).toBe(2000)
    expect(m.dashPeriodLabel).toBe('Desde 2026-11-01 hasta 2026-11-30')
  })

  it('en vista anual incluye todo el año sin salir de él', () => {
    const m = computeDashboardMetrics(baseInput({
      dashPeriodMode: 'year',
      dashYear: '2026',
      ecommerceTransactions: [
        ...(baseInput().ecommerceTransactions as any[]),
        { type: 'venta', amountUSD: 50, date: '2025-12-31' },
      ],
    }))

    expect(m.filteredPayments).toHaveLength(3)
    expect(m.filteredEcomTxs).toHaveLength(3)
    expect(m.dashPeriodLabel).toBe('Año 2026')
  })

  it('calcula cartera activa y capital operativo con el histórico completo', () => {
    const m = computeDashboardMetrics(baseInput())

    expect(m.activeLoansKpi.map(l => l.id)).toEqual(['l1', 'l2', 'l3'])
    expect(m.carteraActivaUsd).toBe(3100)
    expect(m.desembolsosPrestamosUsd).toBe(3600)
    expect(m.recuperacionesCapitalUsd).toBe(100)
    expect(m.operatingCapital.available).toBe(6730)
    expect(m.operatingCapital.capitalInLoans).toBe(3500)
  })

  it('expone meses, capital reciente y nombre de mes', () => {
    const m = computeDashboardMetrics(baseInput())

    expect(m.monthsOfYear).toBe(DASHBOARD_MONTHS)
    expect(m.selectedMonthNum).toBe('12')
    expect(m.selectedMonthYear).toBe('2026')
    expect(m.recentCapitalMovements).toHaveLength(6)
    expect(m.monthNameFor('2026-12-05')).toBe('Diciembre 2026')
    expect(m.monthNameFor('fecha-invalida')).toBe('—')
  })

  it('tolera datos ausentes sin lanzar y devuelve ceros', () => {
    const m = computeDashboardMetrics({ now: NOW })

    expect(m.filteredPayments).toEqual([])
    expect(m.totalEgresosUsd).toBe(0)
    expect(m.totalGananciasUsd).toBe(0)
    expect(m.carteraActivaUsd).toBe(0)
    expect(m.operatingCapital.available).toBe(0)
  })

  it('producto financiado: capital comprometido no se libera al financiar y se reintegra con pagos', () => {
    const loans = [
      {
        id: 'lp1',
        type: 'producto',
        principal: 200,
        downPayment: 0,
        financedAmount: 200,
        totalAmount: 300,
        createdAt: '2026-12-01',
        stats: { projectedProfit: 100, pendingAmount: 300 },
      },
    ]
    const products: any[] = [] // stock ya descontado al financiar
    const base = {
      now: NOW,
      netCapital: 1000,
      dashPeriodMode: 'month',
      dashMonth: '2026-12',
      loans,
      products,
      payments: [] as any[],
      ecommerceTransactions: [],
      capitalMovements: [],
    }

    const beforePayments = computeDashboardMetrics(base)
    expect(beforePayments.operatingCapital.available).toBe(800)
    expect(beforePayments.operatingCapital.capitalInLoans).toBe(200)

    const afterFour = computeDashboardMetrics({
      ...base,
      payments: [
        { id: 'pp1', loanId: 'lp1', amount: 50, date: '2026-12-05' },
        { id: 'pp2', loanId: 'lp1', amount: 50, date: '2026-12-10' },
        { id: 'pp3', loanId: 'lp1', amount: 50, date: '2026-12-15' },
        { id: 'pp4', loanId: 'lp1', amount: 50, date: '2026-12-20' },
      ],
    })
    expect(afterFour.recuperacionesCapitalUsd).toBe(200)
    expect(afterFour.operatingCapital.capitalInLoans).toBe(0)
    expect(afterFour.operatingCapital.available).toBe(1000)
  })
})
