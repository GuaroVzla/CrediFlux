import 'server-only';
import { randomUUID } from 'crypto';
import { isSupabaseConfigured } from '@/server/supabase/env';
import { getSupabaseAdminClientOrNull } from '@/server/supabase/admin';
import { getAppState, saveAppStateWithResult } from '@/server/persistence/persistence.js';
import { digitsOnly } from '@/shared/lib/contact-masks.js';

type AnyRecord = Record<string, any>;

const CANONICAL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrRandom(value: unknown): string {
  const id = String(value || '');
  return CANONICAL_UUID_RE.test(id) ? id.toLowerCase() : randomUUID();
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
}

/**
 * Resumen público de un financiamiento. No expone notas internas ni identidad
 * completa del cliente: sólo lo necesario para que el cliente reconozca su
 * préstamo y reporte el pago.
 */
export function summarizeLoan(loan: AnyRecord, installments: AnyRecord[] = []) {
  const pending = (installments || [])
    .filter((i) => !i?.paid)
    .slice()
    .sort((a, b) => Number(a.number) - Number(b.number));
  const next = pending[0] || null;
  const pendingBalance = round(pending.reduce((sum, i) => sum + Math.max(0, num(i.amount)), 0));
  const isCash = loan?.type === 'dinero';
  const remainingPrincipal = isCash
    ? round(Math.max(0, num(loan?.remainingPrincipal ?? loan?.financedAmount ?? loan?.principal)))
    : null;

  return {
    id: String(loan.id),
    type: isCash ? 'dinero' : 'producto',
    productName: String(loan.productName || ''),
    status: String(loan.status || ''),
    interestRate: num(loan.interestRate),
    nextInstallment: next
      ? { number: Number(next.number), dueDate: next.dueDate || null, amount: round(num(next.amount)) }
      : null,
    pendingInstallments: pending.length,
    totalInstallments: Array.isArray(installments) ? installments.length : 0,
    pendingBalance,
    pendingList: pending.slice(0, 24).map((i) => ({
      number: Number(i.number),
      dueDate: i.dueDate || null,
      amount: round(num(i.amount)),
    })),
    remainingPrincipal,
    startDate: loan.startDate || null,
  };
}

export function isActiveLoan(loan: AnyRecord, installments: AnyRecord[] = []): boolean {
  if (!loan) return false;
  if (loan.archived) return false;
  if (['completado', 'archivado'].includes(String(loan.status || ''))) return false;
  const pending = (installments || []).filter((i) => !i?.paid);
  const isCash = loan.type === 'dinero';
  const remainingPrincipal = num(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal);
  return pending.length > 0 || (isCash && remainingPrincipal > 0);
}

async function loadLegacyContext(ownerId: string) {
  const state = await getAppState();
  const users = Array.isArray(state.users) ? state.users : [];
  const owner = users.find((u: AnyRecord) => String(u?.id) === ownerId);
  if (!owner || owner.isActive === false) {
    throw new Error('El enlace de pago no es válido');
  }
  const own = (record: AnyRecord) => !record?.userId || String(record.userId) === ownerId;
  return {
    client: null,
    clients: (Array.isArray(state.clients) ? state.clients : []).filter(own),
    loans: (Array.isArray(state.loans) ? state.loans : []).filter(own),
  };
}

async function loadSupabaseContext(ownerId: string) {
  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el enlace de pago');

  const { data: profile, error: profileError } = await (admin as any)
    .from('profiles')
    .select('id, is_active')
    .eq('id', ownerId)
    .maybeSingle();
  if (profileError) throw new Error(`No se pudo validar el enlace de pago: ${profileError.message}`);
  if (!profile?.id || profile.is_active === false) throw new Error('El enlace de pago no es válido');

  const [{ data: clients, error: clientsError }, { data: loans, error: loansError }] = await Promise.all([
    (admin as any).from('clients').select('id, user_id, name, dni, phone, is_active').eq('user_id', ownerId),
    (admin as any).from('loans').select('id, user_id, client_id, client_name, type, product_id, product_name, principal, down_payment, financed_amount, interest_rate, total_amount, installment_count, installment_amount, frequency, start_date, status, archived, metadata, created_at').eq('user_id', ownerId),
  ]);
  if (clientsError) throw new Error(`No se pudieron cargar los clientes: ${clientsError.message}`);
  if (loansError) throw new Error(`No se pudieron cargar los financiamientos: ${loansError.message}`);

  const loanIds = (loans || []).map((l: AnyRecord) => l.id);
  let installments: AnyRecord[] = [];
  if (loanIds.length > 0) {
    const { data, error } = await (admin as any)
      .from('loan_installments')
      .select('id, loan_id, installment_number, due_date, amount, paid, paid_date, receipt_ref')
      .in('loan_id', loanIds)
      .order('installment_number', { ascending: true });
    if (error) throw new Error(`No se pudieron cargar las cuotas: ${error.message}`);
    installments = data || [];
  }

  const byLoan = new Map<string, AnyRecord[]>();
  for (const row of installments) {
    const list = byLoan.get(String(row.loan_id)) || [];
    list.push({
      number: Number(row.installment_number),
      dueDate: row.due_date,
      amount: num(row.amount),
      paid: Boolean(row.paid),
      paidDate: row.paid_date,
    });
    byLoan.set(String(row.loan_id), list);
  }

  return {
    clients: (clients || []).map((c: AnyRecord) => ({
      id: String(c.id),
      name: String(c.name || ''),
      dni: String(c.dni || ''),
      phone: String(c.phone || ''),
      isActive: c.is_active !== false,
    })),
    loans: (loans || []).map((l: AnyRecord) => ({
      id: String(l.id),
      clientId: String(l.client_id || ''),
      clientName: String(l.client_name || ''),
      type: l.type === 'dinero' ? 'dinero' : 'producto',
      productName: String(l.product_name || ''),
      principal: num(l.principal),
      financedAmount: num(l.financed_amount),
      remainingPrincipal: l.metadata?.remainingPrincipal == null ? num(l.financed_amount) : num(l.metadata.remainingPrincipal),
      interestRate: num(l.interest_rate),
      installmentAmount: num(l.installment_amount),
      installmentCount: num(l.installment_count),
      startDate: l.start_date,
      status: l.status,
      archived: Boolean(l.archived),
      installments: (byLoan.get(String(l.id)) || []).sort((a, b) => a.number - b.number),
    })),
  };
}

export type PublicPaymentLoan = ReturnType<typeof summarizeLoan> & {
  nextInstallment: { number: number; dueDate: string | null; amount: number } | null;
};

export type PublicPaymentLookup =
  | { found: false }
  | {
      found: true;
      client: { id: string; name: string; dni: string };
      loans: PublicPaymentLoan[];
    };

/**
 * Busca al cliente por cédula dentro del tenant dueño del enlace y devuelve
 * únicamente sus financiamientos activos con el resumen para reportar el pago.
 */
export async function lookupClientForPayment(ownerId: string, dni: string): Promise<PublicPaymentLookup> {
  // Compara solo dígitos: hay clientes antiguos guardados como `25635569` y
  // otros como `V-25.635.569`; ambos deben resolver a la misma cédula.
  const target = digitsOnly(dni);
  if (!target) return { found: false };

  const context = isSupabaseConfigured()
    ? await loadSupabaseContext(ownerId)
    : await loadLegacyContext(ownerId);

  const client = (context.clients || []).find(
    (c: AnyRecord) => c.isActive !== false && digitsOnly(c.dni) === target,
  );
  if (!client) return { found: false };

  const loans = (context.loans || [])
    .filter((loan: AnyRecord) => String(loan.clientId) === String(client.id))
    .filter((loan: AnyRecord) => isActiveLoan(loan, loan.installments || []))
    .map((loan: AnyRecord) => summarizeLoan(loan, loan.installments || []));

  return {
    found: true,
    client: { id: String(client.id), name: String(client.name || ''), dni: String(client.dni || '') },
    loans,
  };
}

export type PaymentReportInput = {
  ownerId: string;
  client: { id: string; name: string; dni: string };
  loan: AnyRecord;
  loanType: 'producto' | 'dinero';
  paymentType: 'cuota' | 'abono' | 'interest_only' | 'capital';
  amount: number;
  reportedDate: string;
  /** Referencia del comprobante; `null` cuando el cliente reporta sin uno. */
  receiptUrl?: string | null;
  receiptMime?: string | null;
  /** Monto cancelado en bolívares declarado por el cliente (solo referencia). */
  paidAmountBs?: number | null;
  notes?: string | null;
  metadata?: AnyRecord;
};

export function paymentReportRow(input: PaymentReportInput): AnyRecord {
  return {
    id: randomUUID(),
    user_id: input.ownerId,
    client_id: uuidOrRandom(input.client.id),
    client_name: input.client.name,
    dni: input.client.dni,
    loan_id: uuidOrRandom(input.loan.id),
    loan_type: input.loanType,
    product_name: text(input.loan.productName),
    payment_type: input.paymentType,
    amount: round(input.amount),
    reported_date: input.reportedDate,
    receipt_url: input.receiptUrl || null,
    receipt_mime: input.receiptMime || null,
    paid_amount_bs: input.paidAmountBs == null ? null : round(input.paidAmountBs),
    status: 'pendiente',
    notes: text(input.notes),
    metadata: input.metadata && typeof input.metadata === 'object' ? input.metadata : {},
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

/** Inserta el reporte con service_role (el cliente no tiene sesión). */
export async function insertPaymentReport(input: PaymentReportInput): Promise<AnyRecord> {
  const row = paymentReportRow(input);

  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    if (!Array.isArray(state.paymentReports)) state.paymentReports = [];
    state.paymentReports.unshift(row);
    const result = await saveAppStateWithResult(state);
    if (!result.ok) throw new Error(result.error || 'No se pudo guardar el reporte de pago');
    return row;
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el enlace de pago');
  const { data, error } = await (admin as any)
    .from('payment_reports')
    .insert(row)
    .select('id')
    .single();
  if (error) throw new Error(`No se pudo guardar el reporte de pago: ${error.message}`);
  return { ...row, id: String(data?.id || row.id) };
}

/** Cambia el estado del reporte (aprobado/rechazado) sin tocar el resto del estado. */
export async function updatePaymentReportDecision(params: {
  ownerId: string;
  reportId: string;
  status: 'aprobado' | 'rechazado';
  decidedBy?: string | null;
  notes?: string | null;
  metadataPatch?: AnyRecord;
}): Promise<void> {
  const { ownerId, reportId, status, decidedBy = null, notes = null, metadataPatch = {} } = params;
  const now = new Date().toISOString();

  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    if (!Array.isArray(state.paymentReports)) state.paymentReports = [];
    const report = state.paymentReports.find((r: AnyRecord) => String(r.id) === String(reportId));
    if (!report) throw new Error('Reporte de pago no encontrado');
    report.status = status;
    report.decidedAt = now;
    report.decidedBy = decidedBy;
    if (notes) report.notes = text(`${report.notes || ''}\n${notes}`.trim());
    report.metadata = { ...(report.metadata || {}), ...metadataPatch };
    report.updatedAt = now;
    const result = await saveAppStateWithResult(state);
    if (!result.ok) throw new Error(result.error || 'No se pudo actualizar el reporte de pago');
    return;
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el reporte de pago');
  const patch: AnyRecord = {
    status,
    decided_at: now,
    decided_by: decidedBy ? uuidOrRandom(decidedBy) : null,
    updated_at: now,
  };
  if (notes) patch.notes = notes;
  if (Object.keys(metadataPatch).length > 0) patch.metadata = metadataPatch;

  const { error } = await (admin as any)
    .from('payment_reports')
    .update(patch)
    .eq('id', reportId)
    .eq('user_id', ownerId);
  if (error) throw new Error(`No se pudo actualizar el reporte de pago: ${error.message}`);
}
