import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

const pagePath = fileURLToPath(new URL('./page.jsx', import.meta.url))
const loanEditModalPath = fileURLToPath(new URL('../components/loans/LoanEditModal.tsx', import.meta.url))
const loanCreateModalPath = fileURLToPath(new URL('../components/loans/LoanCreateModal.tsx', import.meta.url))
const paginationHookPath = fileURLToPath(new URL('../hooks/usePaginationController.js', import.meta.url))
let source = ''
let loanEditModalSource = ''
let loanCreateModalSource = ''
let paginationSource = ''

describe('M-009: page.jsx — invariantes de paginación y sesión', () => {
  beforeAll(() => {
    source = fs.readFileSync(pagePath, 'utf8')
    loanEditModalSource = fs.readFileSync(loanEditModalPath, 'utf8')
    loanCreateModalSource = fs.readFileSync(loanCreateModalPath, 'utf8')
    paginationSource = fs.readFileSync(paginationHookPath, 'utf8')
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
    expect(loanCreateModalSource).toContain('max-w-3xl')
    expect(loanCreateModalSource).toContain('Datos principales')
    expect(loanCreateModalSource).toContain('Cálculos y montos')
    expect(loanCreateModalSource).toContain('Condiciones de pago')
    expect(loanCreateModalSource).toContain('Resumen financiero')
    expect(loanCreateModalSource).toContain('Generar Contrato')
    expect(loanCreateModalSource).toContain('tabular-nums')
    expect(loanCreateModalSource).toContain('sm:grid-cols-2')
  })

  it('envía el producto DINERO al registrar y oculta los productos sin stock', () => {
    // El alta no excluye los ítems de dinero: su stock se descuenta igual que
    // el de cualquier producto físico y la tabla se refresca después del POST.
    expect(source).toContain('productId: productItems[0]?.productId || null')
    expect(source).toContain('items: productItems.map(item => ({ productId: item.productId')
    expect(source).toContain('const availableProducts = products.filter(p => (Number(p.stock) || 0) > 0)')
    expect(source).toContain('fetchAllData();')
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
    expect(source).toContain("handleLeadDecision(lead, 'approve')")
    expect(source).toContain("handleLeadDecision(lead, 'reject')")
    expect(source).toContain("fetch('/api/lead-requests'")
    expect(source).toContain('leadId: lead.id')
    expect(source).toContain('leadId: draft.leadId || null')
    expect(source).toContain('${window.location.origin}/solicitar')
    expect(source).toContain('Nuevas solicitudes de financiamiento')
  })

  it('preselecciona al solicitante aprobado resolviendo el cliente persistido', () => {
    expect(source).toContain("import { resolveApprovedClient } from '@/shared/lib/client-preselection.js'")
    expect(source).toContain('const freshData = await fetchAllData()')
    expect(source).toContain('return { clients: Array.isArray(resClients?.clients) ? resClients.clients : [] }')
    expect(source).toContain('const preselectedClient = resolveApprovedClient(approvedClient, freshData?.clients, lead.dni)')
    expect(source).toContain("clientId: preselectedClient?.id || approvedClient?.id || lead.clientId || ''")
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
    expect(source).toContain("'Copiado' : 'Copiar'")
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
})
