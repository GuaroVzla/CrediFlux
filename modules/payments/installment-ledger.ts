/**
 * Reconstruye, a partir de las transacciones de pago, cuánto se abonó
 * realmente a cada cuota del cronograma.
 *
 * Cada pago guarda en `metadata.appliedToInstallments` la distribución exacta
 * del abono (cuánto se aplicó a cada cuota), incluyendo pagos parciales que
 * dejan una cuota con saldo pendiente. Este helper evita mostrar el monto
 * teórico de la cuota como si ya estuviera pagado.
 *
 * Reglas:
 * - Se suman los `applied` de todas las transacciones por número de cuota.
 * - `expected` conserva el mayor monto previo visto (`before`), útil como
 *   referencia del valor original aunque la cuota ya tenga saldo parcial.
 * - En financiamientos de dinero se excluyen los abonos a capital: no pagan
 *   cuotas de interés (se muestran aparte en el cronograma).
 * - Para pagos antiguos sin desglose se reparte `amount` entre sus cuotas.
 */
export interface InstallmentLedgerEntry {
  /** Monto real abonado a la cuota (suma de transacciones). */
  paid: number;
  /** Monto esperado/original de referencia. */
  expected: number;
}

export type InstallmentLedger = Map<number, InstallmentLedgerEntry>;

interface LedgerPayment {
  loanId?: unknown;
  amount?: unknown;
  installmentNumber?: unknown;
  installmentNumbers?: unknown;
  metadata?: {
    appliedToInstallments?: unknown;
    cashPaymentType?: unknown;
  } | null;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getOrCreate(ledger: InstallmentLedger, number: number): InstallmentLedgerEntry {
  const current = ledger.get(number);
  if (current) return current;
  const entry = { paid: 0, expected: 0 };
  ledger.set(number, entry);
  return entry;
}

/**
 * @param payments Transacciones del financiamiento (ya filtradas por loanId).
 * @param options.isCashLoan Excluye abonos a capital del cronograma de intereses.
 */
export function buildInstallmentLedger(
  payments: LedgerPayment[] | null | undefined,
  options: { isCashLoan?: boolean } = {},
): InstallmentLedger {
  const ledger: InstallmentLedger = new Map();
  const { isCashLoan = false } = options;

  for (const payment of Array.isArray(payments) ? payments : []) {
    if (!payment) continue;
    if (isCashLoan && payment.metadata?.cashPaymentType === 'capital') continue;

    const distribution = Array.isArray(payment.metadata?.appliedToInstallments)
      ? payment.metadata!.appliedToInstallments as Array<Record<string, unknown>>
      : null;

    if (distribution) {
      for (const item of distribution) {
        if (!item) continue;
        const number = Number(item.number);
        if (!Number.isFinite(number)) continue;
        const entry = getOrCreate(ledger, number);
        const applied = toNumber(item.applied);
        if (applied > 0) entry.paid = round2(entry.paid + applied);
        const before = toNumber(item.before);
        if (before > entry.expected) entry.expected = round2(before);
      }
      continue;
    }

    // Compatibilidad con pagos previos al desglose por cuota.
    const numbers = Array.isArray(payment.installmentNumbers)
      ? payment.installmentNumbers.map(Number).filter((n) => Number.isFinite(n))
      : [];
    if (!numbers.length && Number.isFinite(Number(payment.installmentNumber))) {
      numbers.push(Number(payment.installmentNumber));
    }
    if (!numbers.length) continue;

    const amount = toNumber(payment.amount);
    if (amount <= 0) continue;
    const share = round2(amount / numbers.length);
    for (const number of numbers) {
      const entry = getOrCreate(ledger, number);
      entry.paid = round2(entry.paid + share);
    }
  }

  return ledger;
}
