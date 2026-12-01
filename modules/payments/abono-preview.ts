/**
 * Proyección de un abono sobre el cronograma pendiente de un financiamiento.
 *
 * Se usa en el enlace público `/pago` para mostrar, mientras el cliente
 * escribe el monto, cuánto se aplicaría a cada cuota y cómo quedaría el saldo.
 * Es una función pura y tolerante a valores vacíos, cero, NaN o montos que
 * superan el saldo pendiente.
 */
export interface PendingInstallmentInput {
  number?: unknown;
  amount?: unknown;
  dueDate?: string | null;
}

export interface AbonoPreviewRow {
  number: number;
  dueDate: string | null;
  expected: number;
  applied: number;
  remaining: number;
  status: 'pagada' | 'parcial' | 'pendiente';
}

export interface AbonoPreview {
  /** Monto solicitado ya saneado (0 si vacío/inválido). */
  requested: number;
  /** Monto que realmente se puede aplicar al saldo pendiente. */
  applied: number;
  /** Excedente cuando el monto supera el saldo pendiente. */
  excess: number;
  exceedsBalance: boolean;
  /** Saldo pendiente antes del abono. */
  currentBalance: number;
  /** Saldo proyectado después del abono. */
  resultingBalance: number;
  covered: number;
  partial: { number: number; remaining: number } | null;
  appliedToOverdue: number;
  appliedToUpcoming: number;
  rows: AbonoPreviewRow[];
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

const toNumber = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function isOverdue(dueDate: string | null, today: string): boolean {
  if (!dueDate) return false;
  const match = String(dueDate).match(/^\d{4}-\d{2}-\d{2}/);
  return Boolean(match) && match![0] < today;
}

/**
 * @param pendingList Cuotas pendientes del financiamiento (en orden).
 * @param amountRaw Valor crudo del input de monto.
 * @param today Fecha ISO de referencia para separar vencidas/vigentes.
 */
export function computeAbonoPreview(
  pendingList: PendingInstallmentInput[] | null | undefined,
  amountRaw: unknown,
  today: string = new Date().toISOString().slice(0, 10),
): AbonoPreview {
  const requested = round2(Math.max(0, toNumber(amountRaw)));

  const rows: AbonoPreviewRow[] = (Array.isArray(pendingList) ? pendingList : []).map((inst) => {
    const dueDate = inst?.dueDate ? String(inst.dueDate) : null;
    return {
      number: toNumber(inst?.number),
      dueDate,
      expected: round2(Math.max(0, toNumber(inst?.amount))),
      applied: 0,
      remaining: round2(Math.max(0, toNumber(inst?.amount))),
      status: 'pendiente' as const,
    };
  });

  const currentBalance = round2(rows.reduce((sum, row) => sum + row.expected, 0));
  const applied = round2(Math.min(requested, currentBalance));
  const excess = round2(Math.max(0, requested - currentBalance));

  let pending = applied;
  for (const row of rows) {
    if (pending <= 0) break;
    const appliedHere = round2(Math.min(row.expected, pending));
    row.applied = appliedHere;
    row.remaining = round2(row.expected - appliedHere);
    row.status = row.remaining <= 0 ? 'pagada' : 'parcial';
    pending = round2(pending - appliedHere);
  }

  const partialRow = rows.find((row) => row.applied > 0 && row.remaining > 0) || null;

  return {
    requested,
    applied,
    excess,
    exceedsBalance: excess > 0,
    currentBalance,
    resultingBalance: round2(Math.max(0, currentBalance - applied)),
    covered: rows.filter((row) => row.status === 'pagada').length,
    partial: partialRow ? { number: partialRow.number, remaining: partialRow.remaining } : null,
    appliedToOverdue: round2(
      rows.filter((row) => isOverdue(row.dueDate, today)).reduce((sum, row) => sum + row.applied, 0),
    ),
    appliedToUpcoming: round2(
      rows.filter((row) => !isOverdue(row.dueDate, today)).reduce((sum, row) => sum + row.applied, 0),
    ),
    rows,
  };
}
