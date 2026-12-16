import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

const pagePath = fileURLToPath(new URL('./page.jsx', import.meta.url))
const loanEditModalPath = fileURLToPath(new URL('../components/loans/LoanEditModal.tsx', import.meta.url))
const loanCreateModalPath = fileURLToPath(new URL('../components/loans/LoanCreateModal.tsx', import.meta.url))
const paginationHookPath = fileURLToPath(new URL('../hooks/usePaginationController.js', import.meta.url))
const dashboardMetricsPath = fileURLToPath(new URL('../modules/dashboard/metrics.ts', import.meta.url))
let source = ''
let loanEditModalSource = ''
let loanCreateModalSource = ''
let paginationSource = ''
let dashboardMetricsSource = ''

describe('M-009: page.jsx — invariantes de paginación y sesión', () => {
  beforeAll(() => {
    source = fs.readFileSync(pagePath, 'utf8')
    loanEditModalSource = fs.readFileSync(loanEditModalPath, 'utf8')
    loanCreateModalSource = fs.readFileSync(loanCreateModalPath, 'utf8')
    paginationSource = fs.readFileSync(paginationHookPath, 'utf8')
    dashboardMetricsSource = fs.readFileSync(dashboardMetricsPath, 'utf8')
  })

  it('numera las filas usando el desplazamiento real de la paginación de financiamientos', () => {
    expect(source).toContain('loanPaging.from + index')
    expect(source).toContain('loanPaging.items.map')
    expect(source).toContain('loanPagingController = usePaginationController')
  })

  it('define y limpia la cookie de inicio de sesión', () => {
    expect(source).toContain("const SESSION_START_COOKIE = 'cf_session_start'")
    expect(source).toContain('${SESSION_START_COOKIE}=; path=/; max-age=0')
  })

  it('ajusta el estado de la página cuando el rango válido cambia', () => {
    expect(paginationSource).toContain('const safePage = Math.min(Math.max(1, page), totalPages);')
    expect(paginationSource).toContain('if (safePage !== page) setPage(safePage);')
    expect(paginationSource).toContain('const offset = (safePage - 1) * pageSize;')
  })

  it('no deja enlaces inactivos con href="#"', () => {
    expect(source).not.toContain('href="#"')
    expect(source).not.toMatch(/href=\{["']#["']\}/)
  })

  it('expone la edición restringida a condiciones de pago con resumen contable', () => {
    expect(source).toContain('aria-label="Editar financiamiento"')
    expect(source).toContain("method: isEdit ? 'PATCH' : 'POST'")
    expect(source).toContain('const payload = isEdit ? condiciones : {')
    expect(source).toContain('<LoanEditModal')
    expect(source).toContain('fetchAllData();')
    expect(source).not.toContain('manualInstallmentAmount')

    expect(loanEditModalSource).toContain('max-w-3xl')
    expect(loanEditModalSource).toContain('Datos de referencia')
    expect(loanEditModalSource).toContain('Condiciones editables')
    expect(loanEditModalSource).toContain('Base original')
    expect(loanEditModalSource).toContain('Abonado')
    expect(loanEditModalSource).toContain('Saldo pendiente')
    expect(loanEditModalSource).toContain('Nuevo valor por cuota')
    expect(loanEditModalSource).toContain('Guardar cambios')
    expect(loanEditModalSource).toContain('tabular-nums')
  })

  it('usa el mismo layout compacto para el registro de nuevo financiamiento', () => {
    expect(source).toContain('<LoanCreateModal')
    expect(loanCreateModalSource).toContain('max-w-4xl')
    expect(loanCreateModalSource).toContain('Datos principales')
    expect(loanCreateModalSource).toContain('Cálculos y montos')
    expect(loanCreateModalSource).toContain('Condiciones de pago')
    expect(loanCreateModalSource).toContain('Resumen financiero')
    expect(loanCreateModalSource).toContain('Generar Contrato')
    expect(loanCreateModalSource).toContain('tabular-nums')
    expect(loanCreateModalSource).toContain('lg:grid-cols-[minmax(0,1fr)_300px]')
    expect(loanCreateModalSource).toContain('lg:sticky')
  })

  it('envía el producto DINERO al registrar y mantiene visible el efectivo sin stock', () => {
    // El dinero no descuenta inventario; se conserva en el contrato como ítem
    // de catálogo y la tabla sigue mostrándolo aunque su stock sea 0.
    expect(source).toContain('productId: productItems[0]?.productId || null')
    expect(source).toContain('items: productItems.map(item => ({ productId: item.productId')
    expect(source).toContain('isCashProduct(p) || (Number(p.stock) || 0) > 0')
    // El catálogo del modal de nuevo financiamiento incluye el efectivo sin stock.
    expect(source).toMatch(/const availableProducts = \(products \|\| \[\]\)\.filter\(p =>\s*isCashProduct\(p\)\s*\|\| \(Number\(p\.stock\) \|\| 0\) > 0\s*\|\| productItems\.some/)
    // DINERO no tiene costo base: sus tasas deben guardarse aunque el precio final sea 0.
    expect(source).toContain('(finalPrice > 0 || productFormIsCash)')
    expect(source).toContain('fetchAllData();')
  })

  it('registra siempre los productos como activos sin control de disponibilidad', () => {
    expect(source).toContain('handleToggleProductActive')
    expect(source).toContain('role="switch"')
    expect(source).toContain('isActive: true,')
    expect(source).toContain('isCash: productFormIsCash,')
    expect(source).toContain('setProductFormIsCash(isCashProduct(productModal.data))')
    expect(source).not.toContain('isActive: productFormIsActive,')
    expect(source).not.toContain('name="isActive"')
    expect(source).not.toContain('setProductFormIsActive')
    expect(source).not.toContain('Activo: visible y disponible para nuevas solicitudes')
    expect(source).not.toContain('defaultChecked={productModal.data?.isActive !== false}')
    expect(source).not.toContain('isActive: fd.get(\'isActive\') === \'on\'')
    expect(source).toContain('Sin inventario')
  })

  it('usa un selector de tipo de producto y un monto sugerido opcional en efectivo', () => {
    expect(source).toContain('role="radiogroup" aria-label="Tipo de producto"')
    expect(source).toContain('type="radio"')
    expect(source).toContain('name="isCash"')
    expect(source).toContain('Producto físico')
    expect(source).toContain('Dinero en efectivo')
    expect(source).toContain('Monto libre, sin stock')
    expect(source).toContain('Monto base sugerido ($) (opcional)')
    expect(source).toContain('required={!productFormIsCash}')
    expect(source).toContain('configura al menos una tasa de interés')
  })

  it('usa una tabla de productos compacta con columnas fijas y estados vacíos/de carga', () => {
    expect(source).toContain('w-full table-fixed text-left text-xs')
    expect(source).not.toContain('min-w-[880px]')
    expect(source).toContain('text-[10px] font-bold uppercase tracking-wide')
    expect(source).toContain('truncate text-xs font-semibold leading-tight')
    expect(source).toContain('tabular-nums')
    expect(source).toContain('+{hiddenPlans}')
    expect(source).toContain('product-skeleton-')
    expect(source).toContain('colSpan={8}')
    expect(source).toContain('Fecha de pago')
    expect(source).toContain('productPaymentScheduleSummary')
    expect(source).toContain('hover:bg-slate-800/40')
    expect(source).toContain('hover:bg-slate-50')
  })

  it('muestra solo la fecha de alta en la columna REGISTRO y elimina notas del registro de cliente', () => {
    expect(source).toContain('Fecha de alta')
    expect(source).toContain('formatClientDate(client.createdAt)')
    expect(source).not.toContain('Alta / Notas')
    expect(source).not.toContain('client.notes')
    expect(source).not.toContain('client-notes')
    expect(source).not.toContain('Notas / Observaciones')
    expect(source).not.toContain("notes: fd.get('notes')")
  })

  it('evita solicitudes fantasma en el KPI al recibir un evento de creación', () => {
    expect(source).toContain("event.data?.type === 'lead-created'")
    expect(source).toContain('const incomingId = String(event.data.lead.id || \'\')')
    expect(source).toContain('prev.some(l => String(l.id) === incomingId)')
    expect(source).toContain('handleLeadDecision(lead, \'approve\')')
    expect(source).toContain("body: JSON.stringify({ id: lead.id, decision, dni: lead.dni })")
  })

  it('ordena Cobros vencidos y solicitudes antes de Capital operativo', () => {
    const cobros = source.indexOf('{/* Bloque: Cobros vencidos, solicitudes y accesos rápidos */}')
    const capital = source.indexOf('{/* Bloque: Capital operativo */}')
    expect(cobros).toBeGreaterThan(-1)
    expect(capital).toBeGreaterThan(cobros)
  })

  it('muestra el monto real abonado por cuota y conserva el esperado', () => {
    expect(source).toContain("import { buildInstallmentLedger } from '@/modules/payments/installment-ledger'")
    expect(source).toContain('const installmentLedger = buildInstallmentLedger(')
    expect(source).toContain('const realPaid = Number((ledgerEntry?.paid || 0).toFixed(2))')
    expect(source).toContain('Pagado (parcial)')
    expect(source).toContain('Sin abonos')
    expect(source).toContain('>Esperado<')
    expect(source).toContain('fmtUsd(realPaid)')
    expect(source).toContain('Saldo pendiente:')
  })

  it('sincroniza en vivo los reportes de pago creados desde /pago', () => {
    // El formulario público avisa a las pestañas abiertas del dashboard.
    expect(source).toContain("new window.BroadcastChannel('crediflux-payment-reports')")
    expect(source).toContain("type === 'payment-report-created'")
    expect(source).toContain('refreshPaymentReports()')
    // Respaldo para reportes enviados desde otro dispositivo.
    expect(source).toMatch(/fetch\('\/api\/payment-reports', \{\s*cache: 'no-store',/)
  })

  it('aplica las máscaras de cédula y teléfono en el registro de clientes', () => {
    expect(source).toContain("import { formatDni, formatPhone } from '@/shared/lib/contact-masks.js'")
    expect(source).toContain('defaultValue={formatDni(clientModal.data?.dni || \'\')}')
    expect(source).toContain('onChange={(e) => { e.target.value = formatDni(e.target.value); }}')
    expect(source).toContain('defaultValue={formatPhone(clientModal.data?.phone || \'\')}')
    expect(source).toContain('onChange={(e) => { e.target.value = formatPhone(e.target.value); }}')
    expect(source).toContain('{formatDni(client.dni)}')
    expect(source).toContain('client.phone ? formatPhone(client.phone) : \'No registrado\'')
  })

  it('calcula el capital operativo como caja disponible sin reemplazar el patrimonio', () => {
    // Los cálculos se extrajeron a una función pura memoizada.
    expect(source).toContain("import { computeDashboardMetrics } from '@/modules/dashboard/metrics'")
    expect(source).toContain('const dashboardMetrics = useMemo(() => computeDashboardMetrics({')
    expect(source).toContain('} = dashboardMetrics;')

    expect(dashboardMetricsSource).toContain("import { computeOperatingCapital } from '@/modules/capital/operating-capital'")
    expect(dashboardMetricsSource).toContain('const desembolsosPrestamosUsd = loans')
    expect(dashboardMetricsSource).toContain("loan.type === 'producto'")
    expect(dashboardMetricsSource).toContain('const recuperacionesCapitalUsd = Object.values(recoveredCapitalByLoanAll)')
    expect(dashboardMetricsSource).toContain('const inventarioUsd = products')
    expect(dashboardMetricsSource).toContain('const ecomOperationalTxs = ecommerceTransactions')
    expect(dashboardMetricsSource).toContain('const comprasEcomAcumuladasUsd = ecomOperationalTxs')
    expect(dashboardMetricsSource).toContain('const ventasEcomAcumuladasUsd = ecomOperationalTxs')
    expect(dashboardMetricsSource).toContain('const gananciaEcomAcumuladaUsd = ventasEcomAcumuladasUsd - comprasEcomAcumuladasUsd')
    expect(dashboardMetricsSource).toContain('const operatingCapital = computeOperatingCapital({')
    expect(dashboardMetricsSource).toContain('netCapital,')
    expect(dashboardMetricsSource).toContain('disbursedLoans: desembolsosPrestamosUsd,')
    expect(dashboardMetricsSource).toContain('recoveredPrincipal: recuperacionesCapitalUsd,')
    expect(dashboardMetricsSource).toContain('inventoryCost: inventarioUsd,')
    expect(dashboardMetricsSource).toContain('accumulatedProfit: gananciasReinvertidasUsd,')

    expect(source).toContain('CAPITAL FINANCIAMIENTOS')
    expect(source).toContain('fmtUsd(operatingCapital.available)')
    expect(source).not.toContain('operatingCapital.ecommerceNetProfit')
    expect(source).not.toContain('Ganancia e-commerce')
    expect(source).toContain('Préstamos {fmtUsd(operatingCapital.capitalInLoans)}')

    // El capital invertido neto se conserva para ROI y para el tope de retiros.
    expect(dashboardMetricsSource).toContain('const roiGlobal = patrimonioInvertidoUsd > 0')
    expect(source).toContain('Máximo retirable: <strong>{fmtUsd(capitalSummary.netCapital)}</strong>')
  })

  it('registra capital P2P con KPI propio, listado y edición', () => {
    expect(source).toContain('Registro Capital P2P')
    expect(source).toContain('CAPITAL P2P')
    expect(source).toContain("const CAPITAL_P2P_CHANNEL = 'capital_p2p'")
    expect(source).toContain('calcCapitalP2PUSD')
    expect(source).toContain('capitalP2PUsd')
    expect(source).not.toContain('Flujo del período')
    expect(source).toContain('calcCapitalP2PRegisteredUSD + allGananciasP2PUSD + allCambiosUSD')
    expect(source).toContain('Ganancias P2P - Cambios')
    expect(source).toContain('const calcGananciasUSD = Number((calcComprasUSD - calcVentasUSD).toFixed(2))')
    expect(source).toContain('const resolveTxBcvRate = (tx) =>')
    expect(source).toContain('const calcGananciasBs = Number(calcEcomTransactions.reduce')
    expect(source).toContain('Ganancias P2P')
    expect(source).not.toContain('Capital consumido')
    expect(source).not.toContain('Capital recuperado')
    expect(source).toContain("fd.append('capitalP2P', 'true')")
    expect(source).toContain('capitalP2P: true')
    expect(source).toContain('handleSaveCapitalP2P')
    expect(source).toContain('handleDeleteCapitalP2P')
    expect(dashboardMetricsSource).toContain("t?.metadata?.channel !== 'capital_p2p'")
    expect(source).toContain('Patrimonio {fmtUsd(capitalP2PRegisteredUsd)}')
    expect(source).toContain('Ganancia P2P {fmtUsd(capitalP2PProfitUsd)}')
    expect(source).toContain('Ganancia Cambios {fmtUsd(capitalP2PChangesUsd)}')
  })

  it('suma el Monto USD guardado por fila y solo deriva con BCV de su fecha si falta', () => {
    expect(source).toContain('const bsToUsdAtTransactionDate = (tx) =>')
    expect(source).toContain('return amountBs / rate')
    expect(source).toContain('const txUsdAmount = (tx) => {')
    expect(source).toContain('if (Number.isFinite(stored) && stored > 0) return stored')
    expect(source).toContain('return bsToUsdAtTransactionDate(tx)')
    expect(source).toContain('const calcComprasUSD = Number(calcEcomTransactions')
    expect(source).toContain('const calcVentasUSD = Number(calcEcomTransactions')
    expect(source).toContain('${calcComprasUSD.toLocaleString')
    expect(source).toContain('${calcVentasUSD.toLocaleString')
    // No se debe dividir el acumulado total de Bs entre una tasa única.
    expect(source).not.toContain('calcComprasBs / resolveTxBcvRate')
    expect(source).not.toContain('calcVentasBs / resolveTxBcvRate')
  })

  it('muestra los abonos a capital de DINERO en el cronograma de pagos realizados', () => {
    // Los abonos a monto base no cierran cuotas de interés: se leen de
    // `payments` con metadata.cashPaymentType === 'capital' y se despliegan
    // como filas propias dentro del cronograma expandido del financiamiento.
    expect(source).toContain("p?.metadata?.cashPaymentType === 'capital'")
    expect(source).toContain('const cashCapitalPayments = isCashLoan')
    expect(source).toContain('paymentRecoveredCapitalUsd(loan, p)')
    expect(source).toContain('Capital abonado $${cashCapitalAbonado.toFixed(2)}')
    expect(source).toContain('Abonos al monto base (capital)')
    expect(source).toContain('Capital pendiente: ${(Number(p.metadata?.newRemainingPrincipal) || 0).toFixed(2)}')
    expect(source).toContain("isCashLoan ? 'Cronograma de pagos realizados (intereses y capital)'")
    // El historial global distingue el abono a capital del pago de intereses.
    expect(source).toContain("? 'Abono a capital'")
    expect(source).toContain("? 'Pago de intereses'")
  })

  it('integra las solicitudes públicas en el KPI renombrado con aprobación, rechazo y enlace compartible', () => {
    expect(source).toContain('Cobros vencidos y solicitudes')
    expect(source).not.toContain('Cobros urgentes y vencimientos')
    expect(source).toContain('resLeads = dashboard.leads')
    expect(source).toContain('setLeads(resLeads.leads || [])')
    expect(source).toContain('Solicitudes pendientes ({pendingLeadCount})')
    expect(source).toContain("handleLeadDecision(lead, 'reject')")
    expect(source).toContain("handleEditLead(lead)")
    expect(source).toContain("handleLeadDecision(lead, 'approve')")
    expect(source).toContain("fetch('/api/lead-requests'")
    expect(source).toContain('leadId: lead.id')
    expect(source).toContain('leadId: draft.leadId || null')
    expect(source).toContain('${window.location.origin}/solicitud')
    expect(source).toContain('Nuevas solicitudes de financiamiento')
  })

  it('preselecciona al solicitante aprobado resolviendo el cliente persistido', () => {
    expect(source).toContain("import { resolveApprovedClient } from '@/shared/lib/client-preselection.js'")
    expect(source).toContain('const freshData = await fetchAllData()')
    expect(source).toContain('return { clients: Array.isArray(resClients?.clients) ? resClients.clients : [] }')
    expect(source).toContain('const preselectedClient = resolveApprovedClient(approvedClient, freshData?.clients, lead.dni)')
    expect(source).toContain("const clientId = preselectedClient?.id || approvedClient?.id || lead.clientId || ''")
    expect(source).toContain("const loanPayload = buildLeadLoanPayload(lead, clientId, product)")
    expect(source).toContain("clientId: '', type: 'producto'")
  })

  it('muestra cada solicitud pendiente con encabezado de cliente y detalle financiero', () => {
    expect(source).toContain("({lead.dni})")
    expect(source).toContain("mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-snug")
    expect(source).toContain("{lead.productName || 'Producto'}")
    expect(source).toContain('Cantidad: {Number(lead.quantity) || 1}')
    expect(source).toContain('{Number(lead.interestRate) || 0}% interés')
    expect(source).toContain('{Number(lead.installmentCount) || 0} cuotas')
    expect(source).toContain('Total esperado: {fmtUsd(lead.totalAmount)}')
    expect(source).toContain('bg-emerald-50/70 border-emerald-200')
    expect(source).not.toContain('Abono ${fmtUsd(lead.downPayment)}')
  })

  it('cuenta solo financiamientos activos en el botón "Ver financiamientos"', () => {
    expect(source).toContain('Ver financiamientos ({activeLoans.length})')
    expect(source).not.toContain('Ver financiamientos ({loans.length})')
    // El contador usa la misma regla que la tabla de financiamientos activos.
    expect(source).toContain("const isActiveLoan = (l) => Boolean(l) && !l.archived && l.status !== 'completado' && l.status !== 'archivado'")
    expect(source).toContain('const active = loans.filter(isActiveLoan);')
    expect(source).toContain('activeLoans: active,')
  })

  it('expone el enlace único por usuario con botón Copiar y feedback', () => {
    expect(source).toContain('Link de Solicitud y Pagos')
    expect(source).toContain("fetch('/api/lead-link'")
    expect(source).toContain('URL pública de solicitudes')
    expect(source).toContain("'Copiado' : 'Copiar enlace de solicitud'")
    expect(source).toContain("'Copiado' : 'Copiar enlace de pago'")
    expect(source).toContain('URL pública de pagos')
    expect(source).toContain('navigator.clipboard.writeText(url)')
  })

  it('valida tokens de alto contraste en el header y KPIs del Tema Claro', () => {
    // Header brand contrast
    expect(source).toContain("themeDark ? 'text-white' : 'text-slate-900'")
    expect(source).toContain("themeDark ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent' : 'text-emerald-700'")

    // KPI "Pendiente de morosos" en Modo Claro
    expect(source).toContain("themeDark ? 'text-rose-300/80' : 'text-rose-900 font-bold'")
    expect(source).toContain("themeDark ? 'text-rose-400' : 'text-rose-700'")
  })

  it('muestra el KPI de Ganancias Pendientes en Financiamientos y Deudas', () => {
    expect(source).toContain('const pendingProfit = activePortfolioLoans.reduce')
    expect(source).toContain('Ganancias pendientes')
    expect(source).toContain('${(pendingProfit || 0).toFixed(2)}')
  })
})
