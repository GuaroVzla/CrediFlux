/**
 * Métricas derivadas del Dashboard General.
 *
 * Es una función pura para poder memoizarla por identidad de los arrays de
 * origen: escribir en un modal ya no recalcula los agregados de todo el
 * histórico. Reproduce exactamente los cálculos que antes vivían dentro del
 * render de `app/page.jsx`.
 */
import {
  loanFinancedUsd,
  paymentRealizedProfitUsd,
  paymentRecoveredCapitalUsd,
} from '@/modules/payments/profit';
import { computeOperatingCapital } from '@/modules/capital/operating-capital';


export const DASHBOARD_MONTHS = [
  { v: '01', l: 'Enero' }, { v: '02', l: 'Febrero' }, { v: '03', l: 'Marzo' }, { v: '04', l: 'Abril' },
  { v: '05', l: 'Mayo' }, { v: '06', l: 'Junio' }, { v: '07', l: 'Julio' }, { v: '08', l: 'Agosto' },
  { v: '09', l: 'Septiembre' }, { v: '10', l: 'Octubre' }, { v: '11', l: 'Noviembre' }, { v: '12', l: 'Diciembre' },
];

const MONTH_LABELS = [
  { num: 1, name: 'Enero' }, { num: 2, name: 'Febrero' }, { num: 3, name: 'Marzo' },
  { num: 4, name: 'Abril' }, { num: 5, name: 'Mayo' }, { num: 6, name: 'Junio' },
  { num: 7, name: 'Julio' }, { num: 8, name: 'Agosto' }, { num: 9, name: 'Septiembre' },
  { num: 10, name: 'Octubre' }, { num: 11, name: 'Noviembre' }, { num: 12, name: 'Diciembre' },
];

export interface DashboardMetricsInput {
  loans?: any[] | null;
  payments?: any[] | null;
  products?: any[] | null;
  ecommerceTransactions?: any[] | null;
  exchangeRates?: any[] | null;
  capitalMovements?: any[] | null;
  netCapital?: number | null;
  bcvRate?: number | null;
  dashPeriodMode?: string | null;
  dashMonth?: string | null;
  dashYear?: string | null;
  dashDateFrom?: string | null;
  dashDateTo?: string | null;
  now?: Date;
}

export function computeDashboardMetrics(input: DashboardMetricsInput) {
  const loans = input.loans || [];
  const payments = input.payments || [];
  const products = input.products || [];
  const ecommerceTransactions = input.ecommerceTransactions || [];
  const exchangeRates = input.exchangeRates || [];
  const capitalMovements = input.capitalMovements || [];
  const netCapital = Number(input.netCapital) || 0;
  const bcvRate = Number(input.bcvRate) || 0;
  const dashPeriodMode = input.dashPeriodMode || 'month';
  const dashMonth = input.dashMonth || '';
  const dashYear = input.dashYear || '';
  const dashDateFrom = input.dashDateFrom || '';
  const dashDateTo = input.dashDateTo || '';
  const now = input.now || new Date();

  const toBs = (usd: any) => (Number(usd) || 0) * bcvRate;

  const currentMonthKey = now.toISOString().slice(0, 7);
  const currentYearStr = String(now.getFullYear());
  const currentYearNum = now.getFullYear();

  const inDashPeriod = (dateLike: any) => {
    if (!dateLike) return false;
    const dStr = String(dateLike).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}/.test(dStr)) return false;
    if (dashPeriodMode === 'month') return dStr.startsWith(dashMonth || currentMonthKey);
    if (dashPeriodMode === 'year') return dStr.startsWith(dashYear || currentYearStr);
    if (dashPeriodMode === 'range') {
      if (dashDateFrom && dStr < dashDateFrom) return false;
      if (dashDateTo && dStr > dashDateTo) return false;
      return Boolean(dashDateFrom || dashDateTo);
    }
    return true;
  };

  const dashPeriodLabel = (() => {
    if (dashPeriodMode === 'month') {
      const [y, m] = (dashMonth || currentMonthKey).split('-');
      const names = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
      return `${names[(Number(m) || 1) - 1] || dashMonth} ${y}`;
    }
    if (dashPeriodMode === 'year') return `Año ${dashYear || currentYearStr}`;
    if (dashPeriodMode === 'range') {
      if (dashDateFrom && dashDateTo) return `Desde ${dashDateFrom} hasta ${dashDateTo}`;
      if (dashDateFrom) return `Desde ${dashDateFrom}`;
      if (dashDateTo) return `Hasta ${dashDateTo}`;
      return 'Rango personalizado';
    }
    return 'Período';
  })();

  const filteredPayments = payments.filter((p: any) => inDashPeriod(p.date || p.createdAt));
  const isPhysicalEcom = (t: any) => t?.metadata?.channel === 'physical' || t?.ocrProvider === 'Fisico';
  const isChangeEcom = (t: any) => t?.metadata?.channel === 'change';
  const filteredEcomTxsAll = ecommerceTransactions.filter((t: any) => inDashPeriod(t.date || t.createdAt));
  const filteredEcomTxs = filteredEcomTxsAll.filter((t: any) => !isPhysicalEcom(t) && !isChangeEcom(t) && t?.metadata?.channel !== 'capital_p2p');
  const filteredChangeEcomTxs = filteredEcomTxsAll.filter((t: any) => isChangeEcom(t));
  const filteredLoansMoney = loans.filter(
    (l: any) => l && l.type === 'dinero' && inDashPeriod(l.createdAt || l.startDate),
  );

  const monthsOfYear = DASHBOARD_MONTHS;
  const selectedMonthNum = (dashMonth || currentMonthKey).split('-')[1] || '01';
  const selectedMonthYear = (dashMonth || currentMonthKey).split('-')[0] || currentYearStr;

  // --- Salidas / Egresos operativos ---
  const egresoInventarioUsd = products.reduce(
    (sum: number, p: any) => sum + (Number(p.costPrice) || 0) * (Number(p.stock) || 0),
    0,
  );
  const egresoComprasEcomUsd = filteredEcomTxs
    .filter((t: any) => t.type === 'compra')
    .reduce((sum: number, t: any) => sum + (Number(t.amountUSD) || 0), 0);
  const egresoComprasEcomBs = filteredEcomTxs
    .filter((t: any) => t.type === 'compra')
    .reduce((sum: number, t: any) => sum + (Number(t.amountBs) || (bcvRate ? (Number(t.amountUSD) || 0) * bcvRate : 0)), 0);
  const egresos = [
    { label: 'Compras de inventario (operativas)', usd: egresoInventarioUsd, bs: toBs(egresoInventarioUsd), note: 'Stock actual' },
    { label: 'Compras operativas de e-commerce', usd: egresoComprasEcomUsd, bs: egresoComprasEcomBs, note: 'Período' },
  ];
  const totalEgresosUsd = egresos.reduce((s: number, i: any) => s + i.usd, 0);
  const totalEgresosBs = egresos.reduce((s: number, i: any) => s + i.bs, 0);

  // --- Colocaciones ---
  const colocacionCapitalEcomUsd = netCapital;
  const colocacionPrestamosUsd = filteredLoansMoney.reduce(
    (sum: number, l: any) => sum + loanFinancedUsd(l),
    0,
  );

  // --- Entradas / Ingresos (Bs) ---
  const ingresoPagosFinBs = filteredPayments.reduce((sum: number, p: any) => {
    const usd = Number(p.amount) || 0;
    const rate = Number(p.bcvRate) || bcvRate;
    const bs = p.amountBs != null ? Number(p.amountBs) : (rate > 0 ? usd * rate : 0);
    return sum + (Number.isFinite(bs) ? bs : 0);
  }, 0);
  const ingresoVentasEcomBs = filteredEcomTxs
    .filter((t: any) => t.type === 'venta')
    .reduce((sum: number, t: any) => sum + (Number(t.amountBs) || (bcvRate ? (Number(t.amountUSD) || 0) * bcvRate : 0)), 0);
  const totalEntradasBs = ingresoPagosFinBs + ingresoVentasEcomBs;
  const ingresoPagosFinUsd = filteredPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

  // --- Ganancias netas ---
  const loansById = loans.reduce((acc: Record<string, any>, l: any) => { acc[l.id] = l; return acc; }, {});
  const isCapitalLoan = (loan: any) => loan && (loan.type === 'dinero' || loan.type === 'producto');

  // Capital recuperado por préstamo (histórico completo, acotado al capital invertido).
  const recoveredCapitalByLoanAll: Record<string, number> = {};
  payments.forEach((p: any) => {
    const loan = loansById[p.loanId];
    if (!isCapitalLoan(loan)) return;
    const disbursed = loanFinancedUsd(loan);
    if (disbursed <= 0) return;
    const capitalPart = paymentRecoveredCapitalUsd(loan, p);
    if (capitalPart <= 0) return;
    const previous = recoveredCapitalByLoanAll[loan.id] || 0;
    recoveredCapitalByLoanAll[loan.id] = Math.min(disbursed, previous + capitalPart);
  });

  // Recuperación de capital del período (para flujo neto) y ganancia del período.
  const recoveredCapitalByLoanPeriod: Record<string, number> = {};
  let gananciaFinUsd = 0;
  filteredPayments.forEach((p: any) => {
    const loan = loansById[p.loanId];
    if (isCapitalLoan(loan)) {
      const disbursed = loanFinancedUsd(loan);
      const before = recoveredCapitalByLoanPeriod[loan.id] || 0;
      const capitalPart = Math.min(Math.max(0, paymentRecoveredCapitalUsd(loan, p)), Math.max(0, disbursed - before));
      recoveredCapitalByLoanPeriod[loan.id] = before + capitalPart;
      gananciaFinUsd += Math.max(0, (Number(p.amount) || 0) - capitalPart);
      return;
    }
    gananciaFinUsd += paymentRealizedProfitUsd(loan, p);
  });
  const capitalPrestamosRecuperadoUsd = Object.values(recoveredCapitalByLoanPeriod)
    .reduce((sum, value) => sum + value, 0);

  const gananciaFinBs = toBs(gananciaFinUsd);
  const ecomVentasUsdPeriodo = filteredEcomTxs.filter((t: any) => t.type === 'venta').reduce((s: number, t: any) => s + (Number(t.amountUSD) || 0), 0);
  const ecomVentasBsPeriodo = filteredEcomTxs.filter((t: any) => t.type === 'venta').reduce((s: number, t: any) => s + (Number(t.amountBs) || 0), 0);
  const gananciaEcomUsd = ecomVentasUsdPeriodo - egresoComprasEcomUsd;
  const gananciaEcomBs = ecomVentasBsPeriodo - egresoComprasEcomBs;
  const totalGananciasUsd = gananciaFinUsd + gananciaEcomUsd;
  const totalGananciasBs = gananciaFinBs + gananciaEcomBs;
  const cambiosEcomUsd = Number(filteredChangeEcomTxs.reduce((sum: number, t: any) => {
    const stored = Number(t?.metadata?.profitUsd);
    if (Number.isFinite(stored)) return sum + stored;
    const amount = Number(t.amountUSD) || 0;
    const percentage = Number(t?.metadata?.percentage) || 0;
    return sum + (amount * percentage) / 100;
  }, 0).toFixed(2));
  const cambiosEcomBs = toBs(cambiosEcomUsd);

  // --- KPIs principales ---
  const entradasPeriodoUsd = ingresoPagosFinUsd + ecomVentasUsdPeriodo;
  const flujoNetoUsd = entradasPeriodoUsd - capitalPrestamosRecuperadoUsd - totalEgresosUsd;
  const activeLoansKpi = loans.filter(
    (l: any) => l && !l.archived && l.status !== 'completado' && l.status !== 'archivado',
  );
  const carteraActivaUsd = activeLoansKpi.reduce(
    (sum: number, l: any) => sum + (Number(l.stats?.pendingAmount) || 0),
    0,
  );

  // --- Capital operativo ---
  // Capital comprometido en calle: dinero desembolsado + costo financiado de productos.
  const desembolsosPrestamosUsd = loans
    .filter((l: any) => isCapitalLoan(l))
    .reduce((sum: number, l: any) => sum + Math.max(0, loanFinancedUsd(l)), 0);
  // Recuperación histórica completa, acotada por préstamo al capital invertido.
  const recuperacionesCapitalUsd = Object.values(recoveredCapitalByLoanAll)
    .reduce((sum: number, value) => sum + Math.max(0, Number(value) || 0), 0);
  const inventarioUsd = products
    .reduce((sum: number, p: any) => sum + Math.max(0, Number(p.costPrice) || 0) * Math.max(0, Number(p.stock) || 0), 0);
  const ecomOperationalTxs = ecommerceTransactions.filter((t: any) => !isPhysicalEcom(t) && !isChangeEcom(t) && t?.metadata?.channel !== 'capital_p2p');
  const comprasEcomAcumuladasUsd = ecomOperationalTxs
    .filter((t: any) => t?.type === 'compra')
    .reduce((sum: number, t: any) => sum + Math.max(0, Number(t.amountUSD) || 0), 0);
  const ventasEcomAcumuladasUsd = ecomOperationalTxs
    .filter((t: any) => t?.type === 'venta')
    .reduce((sum: number, t: any) => sum + Math.max(0, Number(t.amountUSD) || 0), 0);
  const gananciaEcomAcumuladaUsd = ventasEcomAcumuladasUsd - comprasEcomAcumuladasUsd;

  // CAPITAL P2P del dashboard: capital registrado + ganancia P2P acumulada
  // (compras − ventas) + ganancia acumulada de cambios. Mismo criterio que el
  // KPI de E-commerce y sin filtro de período.
  const capitalP2PRegisteredUsd = Number(
    ecommerceTransactions
      .filter((t: any) => t?.metadata?.channel === 'capital_p2p')
      .reduce((sum: number, t: any) => sum + Math.max(0, Number(t.amountUSD) || Number(t.amount) || 0), 0)
      .toFixed(2),
  );
  const capitalP2PProfitUsd = Number(ecomOperationalTxs.reduce((sum: number, t: any) => {
    const usd = Number(t.amountUSD) || Number(t.amount) || 0;
    if (t?.type === 'compra') return sum + usd;
    if (t?.type === 'venta') return sum - usd;
    return sum;
  }, 0).toFixed(2));
  const capitalP2PChangesUsd = Number(ecommerceTransactions
    .filter((t: any) => isChangeEcom(t))
    .reduce((sum: number, t: any) => {
      const stored = Number(t?.metadata?.profitUsd);
      if (Number.isFinite(stored)) return sum + stored;
      const amount = Number(t.amountUSD) || 0;
      const percentage = Number(t?.metadata?.percentage) || 0;
      return sum + (amount * percentage) / 100;
    }, 0).toFixed(2));
  const capitalP2PUsd = Number(
    (capitalP2PRegisteredUsd + capitalP2PProfitUsd + capitalP2PChangesUsd).toFixed(2),
  );

  // Ganancias realizadas acumuladas que se reinvierten en el capital de
  // financiamientos: solo intereses cobrados (pagos). E-commerce y cambios no
  // se incluyen en este capital.
  const recoveredCapitalForProfitAll: Record<string, number> = {};
  let gananciaFinAcumuladaUsd = 0;
  payments.forEach((p: any) => {
    const loan = loansById[p.loanId];
    if (isCapitalLoan(loan)) {
      const disbursed = loanFinancedUsd(loan);
      const before = recoveredCapitalForProfitAll[loan.id] || 0;
      const capitalPart = Math.min(Math.max(0, paymentRecoveredCapitalUsd(loan, p)), Math.max(0, disbursed - before));
      recoveredCapitalForProfitAll[loan.id] = before + capitalPart;
      gananciaFinAcumuladaUsd += Math.max(0, (Number(p.amount) || 0) - capitalPart);
      return;
    }
    gananciaFinAcumuladaUsd += paymentRealizedProfitUsd(loan, p);
  });
  const gananciasReinvertidasUsd = Number(gananciaFinAcumuladaUsd.toFixed(2));

  // Rendimiento / Ganancias del dashboard: ganancias netas acumuladas de
  // financiamientos + ganancia P2P + ganancia de cambios de e-commerce.
  // Histórico completo, sin filtro de período.
  const rendimientoUsd = Number(
    (gananciasReinvertidasUsd + capitalP2PProfitUsd + capitalP2PChangesUsd).toFixed(2),
  );
  const rendimientoBs = toBs(rendimientoUsd);

  const operatingCapital = computeOperatingCapital({
    netCapital,
    disbursedLoans: desembolsosPrestamosUsd,
    recoveredPrincipal: recuperacionesCapitalUsd,
    inventoryCost: inventarioUsd,
    accumulatedProfit: gananciasReinvertidasUsd,
  });

  // ROI sobre el patrimonio invertido: capital de financiamientos + capital P2P.
  const patrimonioInvertidoUsd = operatingCapital.available + capitalP2PUsd;
  const roiGlobal = patrimonioInvertidoUsd > 0
    ? (rendimientoUsd / patrimonioInvertidoUsd) * 100
    : 0;

  const recentCapitalMovements = capitalMovements.slice(0, 6);
  const monthNameFor = (dateLike: any) => {
    const d = new Date(dateLike || 0);
    if (Number.isNaN(d.getTime())) return '—';
    return `${MONTH_LABELS[d.getMonth()]?.name || ''} ${d.getFullYear()}`.trim();
  };

  return {
    bcvRate,
    toBs,
    currentMonthKey,
    currentYearStr,
    currentYearNum,
    dashPeriodLabel,
    filteredPayments,
    filteredEcomTxs,
    filteredLoansMoney,
    monthsOfYear,
    selectedMonthNum,
    selectedMonthYear,
    egresoInventarioUsd,
    egresoComprasEcomUsd,
    egresoComprasEcomBs,
    egresos,
    totalEgresosUsd,
    totalEgresosBs,
    colocacionCapitalEcomUsd,
    colocacionPrestamosUsd,
    ingresoPagosFinBs,
    ingresoVentasEcomBs,
    totalEntradasBs,
    ingresoPagosFinUsd,
    loansById,
    capitalPrestamosRecuperadoUsd,
    gananciaFinUsd,
    gananciaFinBs,
    ecomVentasUsdPeriodo,
    ecomVentasBsPeriodo,
    gananciaEcomUsd,
    gananciaEcomBs,
    totalGananciasUsd,
    totalGananciasBs,
    cambiosEcomUsd,
    cambiosEcomBs,
    rendimientoUsd,
    rendimientoBs,
    entradasPeriodoUsd,
    flujoNetoUsd,
    roiGlobal,
    activeLoansKpi,
    carteraActivaUsd,
    desembolsosPrestamosUsd,
    recuperacionesCapitalUsd,
    inventarioUsd,
    comprasEcomAcumuladasUsd,
    ventasEcomAcumuladasUsd,
    gananciaEcomAcumuladaUsd,
    capitalP2PUsd,
    capitalP2PRegisteredUsd,
    capitalP2PProfitUsd,
    capitalP2PChangesUsd,
    operatingCapital,
    recentCapitalMovements,
    monthNameFor,
  };
}
