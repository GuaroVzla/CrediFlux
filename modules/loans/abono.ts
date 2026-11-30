/**
 * Cálculo puro de pagos aplicados al cronograma de un financiamiento.
 *
 * Regla de negocio:
 * - `Pago de cuota` marca como liquidada la cuota seleccionada.
 * - `Abono` se aplica en orden desde la primera cuota pendiente: liquida las
 *   cuotas que cubre por completo y reduce el saldo de la cuota parcialmente
 *   cubierta. El número total de cuotas nunca se modifica.
 *
 * El módulo no accede a base de datos: lo usa el formulario para la
 * previsualización y el servidor para validar y aplicar el movimiento.
 */

export interface AbonoInstallment {
  number: number;
  dueDate?: string;
  amount: number;
  paid?: boolean;
  paidDate?: string | null;
  receiptRef?: string | null;
  id?: string;
}

export type PaymentInstallment = AbonoInstallment;

export interface AbonoInput {
  installments: AbonoInstallment[];
  /** Monto tecleado por el usuario (se valida y se limita al saldo). */
  amount: unknown;
  paidDate?: string;
  reference?: string;
}

export interface AbonoDistributionItem {
  number: number;
  before: number;
  after: number;
  /** Monto del abono aplicado a esta cuota. */
  applied: number;
  /** La cuota quedó liquidada con este movimiento. */
  settled: boolean;
  /** La cuota recibió abono pero sigue pendiente. */
  partial: boolean;
}

export type PaymentDistributionItem = AbonoDistributionItem;

export interface AbonoCalculation {
  requestedAmount: number;
  appliedAmount: number;
  currentBalance: number;
  newBalance: number;
  /** Cuotas que siguen pendientes tras aplicar el movimiento. */
  remainingInstallments: number;
  /** Cuotas liquidadas por este movimiento. */
  settledInstallments: number;
  /** Cuota con abono parcial, si la hay. */
  partialInstallment: { number: number; remaining: number } | null;
  /** Saldo de la próxima cuota pendiente (0 si ya no hay). */
  installmentAmount: number;
  settled: boolean;
  installments: AbonoInstallment[];
  distribution: AbonoDistributionItem[];
}

export type PaymentCalculation = AbonoCalculation;

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function finiteNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Saldo pendiente con precisión de centavos. */
export function pendingBalance(installments: AbonoInstallment[]): number {
  const pending = Array.isArray(installments) ? installments.filter((i) => !i?.paid) : [];
  return roundMoney(pending.reduce((sum, i) => sum + Math.max(0, finiteNumber(i?.amount)), 0));
}

export function normalizeInstallments(installments: AbonoInstallment[]): AbonoInstallment[] {
  return (Array.isArray(installments) ? installments : [])
    .map((inst) => ({
      ...inst,
      number: Math.floor(finiteNumber(inst?.number, 0)),
      amount: roundMoney(Math.max(0, finiteNumber(inst?.amount))),
    }))
    .sort((a, b) => a.number - b.number);
}

/** Envuelve el resultado con la validación común de montos y saldo. */
export function validatePaymentAmount(
  installments: AbonoInstallment[],
  requested: unknown,
  label: 'abono' | 'pago',
): { normalized: AbonoInstallment[]; currentBalance: number; requested: number; applied: number; settled: boolean } {
  const normalized = normalizeInstallments(installments);
  const pending = normalized.filter((inst) => !inst.paid);

  if (pending.length === 0) {
    throw new Error('El financiamiento no tiene cuotas pendientes');
  }

  const currentBalance = roundMoney(pending.reduce((sum, inst) => sum + inst.amount, 0));
  if (currentBalance <= 0) {
    throw new Error('El financiamiento no tiene saldo pendiente');
  }

  const value = Number(requested);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`El ${label} debe ser mayor que cero`);
  }
  if (value > currentBalance + 0.01) {
    throw new Error(
      `El ${label} ($${value.toFixed(2)}) supera el saldo pendiente ($${currentBalance.toFixed(2)})`,
    );
  }

  let applied = Math.min(roundMoney(value), currentBalance);
  let newBalance = roundMoney(currentBalance - applied);
  const settled = newBalance <= 0 || newBalance < pending.length * 0.01 - 0.001;

  if (settled) {
    applied = currentBalance;
    newBalance = 0;
  }

  return { normalized, currentBalance, requested: value, applied, settled };
}

/** Construye el resultado común a partir del cronograma ya mutado. */
export function buildPaymentResult(params: {
  requested: number;
  applied: number;
  currentBalance: number;
  installments: AbonoInstallment[];
  distribution: AbonoDistributionItem[];
  settledAll: boolean;
}): AbonoCalculation {
  const next = params.installments.filter((inst) => !inst.paid);
  const newBalance = pendingBalance(params.installments);
  const partial = params.distribution.find((item) => item.partial && !item.settled);

  return {
    requestedAmount: params.requested,
    appliedAmount: params.applied,
    currentBalance: params.currentBalance,
    newBalance,
    remainingInstallments: next.length,
    settledInstallments: params.distribution.filter((item) => item.settled).length,
    partialInstallment: partial ? { number: partial.number, remaining: partial.after } : null,
    installmentAmount: next.length > 0 ? next[0].amount : 0,
    settled: params.settledAll || newBalance <= 0,
    installments: params.installments,
    distribution: params.distribution,
  };
}

/**
 * Aplica un abono desde la primera cuota pendiente.
 *
 * Regla de pagos parciales:
 * - Las cuotas cubiertas íntegramente se marcan como pagadas.
 * - Si el abono cubre parcialmente la cuota actual, la cuota se marca como
 *   `Pagada` y el remanente se suma a la próxima cuota inmediata.
 * - Si la cuota parcial es la última del cronograma, queda pendiente/parcial
 *   conservando el saldo restante (no se marca como pagada).
 */
export function computeAbono(input: AbonoInput): AbonoCalculation {
  const { normalized, currentBalance, requested, applied, settled: settledAll } =
    validatePaymentAmount(input.installments, input.amount, 'abono');

  const distribution: AbonoDistributionItem[] = [];
  let remaining = applied;

  for (let idx = 0; idx < normalized.length; idx += 1) {
    const inst = normalized[idx];
    if (inst.paid || remaining <= 0) continue;

    const before = inst.amount;
    const appliedHere = roundMoney(Math.min(before, remaining));
    const after = roundMoney(before - appliedHere);
    const nextPending = normalized.slice(idx + 1).find((candidate) => !candidate.paid) || null;

    if (after <= 0) {
      distribution.push({
        number: inst.number,
        before,
        after: 0,
        applied: appliedHere,
        settled: true,
        partial: false,
      });
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
    } else if (nextPending) {
      // Parcial con siguiente cuota: cerrar actual y arrastrar remanente.
      distribution.push({
        number: inst.number,
        before,
        after: 0,
        applied: appliedHere,
        settled: true,
        partial: false,
      });
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
      const nextBefore = nextPending.amount;
      nextPending.amount = roundMoney(nextBefore + after);
      distribution.push({
        number: nextPending.number,
        before: nextBefore,
        after: nextPending.amount,
        applied: 0,
        settled: false,
        partial: false,
      });
    } else {
      // Última cuota: conservar parcial/pendiente.
      distribution.push({
        number: inst.number,
        before,
        after,
        applied: appliedHere,
        settled: false,
        partial: true,
      });
      inst.amount = after;
      inst.paid = false;
      inst.paidDate = null;
      inst.receiptRef = null;
    }

    remaining = roundMoney(remaining - appliedHere);
  }

  return buildPaymentResult({ requested, applied, currentBalance, installments: normalized, distribution, settledAll });
}

export interface CashPaymentInput {
  installments: AbonoInstallment[];
  amount: unknown;
  remainingPrincipal: number;
  interestRate: number;
  paidDate?: string;
  reference?: string;
}

export interface CashPaymentCalculation extends AbonoCalculation {
  newRemainingPrincipal: number;
  /** Interés que se cobrará en el siguiente período sobre el capital restante. */
  recalculatedInterestTotal: number;
  /** Alias explícito: interés por cuota = capital restante × tasa / 100. */
  periodInterest: number;
}

function cashPeriodInterest(remainingPrincipal: number, interestRate: number): number {
  return roundMoney(Math.max(0, remainingPrincipal) * (Math.max(0, interestRate) / 100));
}

/** Próximo número disponible para una cuota nueva (continúa el cronograma). */
function nextInstallmentNumber(installments: AbonoInstallment[]): number {
  return installments.reduce((max, inst) => Math.max(max, inst.number), 0) + 1;
}

/**
 * Abono solo intereses para préstamos en efectivo.
 *
 * El capital adeudado permanece intacto. El pago se aplica al cronograma de
 * intereses desde la primera cuota pendiente. Si las cuotas programadas ya se
 * agotaron y todavía queda capital, se extiende el cronograma con nuevas cuotas
 * de interés, de modo que el usuario nunca queda bloqueado para seguir pagando.
 */
export function computeCashInterestOnlyPayment(input: CashPaymentInput): CashPaymentCalculation {
  const normalized = normalizeInstallments(input.installments);
  const currentPrincipal = roundMoney(Math.max(0, finiteNumber(input.remainingPrincipal, 0)));
  const rate = Math.max(0, finiteNumber(input.interestRate, 0));
  const periodInterest = cashPeriodInterest(currentPrincipal, rate);
  const value = roundMoney(finiteNumber(input.amount, 0));

  if (value <= 0) {
    throw new Error('El monto de interés debe ser mayor que cero');
  }
  if (currentPrincipal <= 0) {
    throw new Error('El financiamiento no tiene saldo pendiente');
  }

  let pending = normalized.filter((inst) => !inst.paid);
  const scheduledBalance = roundMoney(pending.reduce((sum, inst) => sum + inst.amount, 0));

  // Si el pago supera el interés ya programado, se agregan cuotas nuevas con el
  // interés del período calculado sobre el capital restante.
  let missing = roundMoney(value - scheduledBalance);
  if (missing > 0.01) {
    const step = periodInterest > 0 ? periodInterest : missing;
    while (missing > 0.01) {
      const amount = roundMoney(Math.min(step, missing));
      normalized.push({
        number: nextInstallmentNumber(normalized),
        dueDate: input.paidDate || undefined,
        amount,
        paid: false,
        paidDate: null,
        receiptRef: null,
      });
      missing = roundMoney(missing - amount);
      if (amount <= 0) break;
    }
    normalized.sort((a, b) => a.number - b.number);
    pending = normalized.filter((inst) => !inst.paid);
  }

  const currentBalance = roundMoney(pending.reduce((sum, inst) => sum + inst.amount, 0));
  if (value > currentBalance + 0.01) {
    throw new Error(
      `El pago de interés ($${value.toFixed(2)}) supera el saldo de intereses pendiente ($${currentBalance.toFixed(2)})`,
    );
  }

  const distribution: AbonoDistributionItem[] = [];
  let remaining = value;
  for (let idx = 0; idx < pending.length; idx += 1) {
    const inst = pending[idx];
    if (remaining <= 0) break;
    const before = inst.amount;
    const appliedHere = roundMoney(Math.min(before, remaining));
    const after = roundMoney(before - appliedHere);
    const nextPending = pending.slice(idx + 1).find((candidate) => !candidate.paid) || null;

    if (after <= 0) {
      distribution.push({
        number: inst.number, before, after: 0, applied: appliedHere, settled: true, partial: false,
      });
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
    } else if (nextPending) {
      distribution.push({
        number: inst.number, before, after: 0, applied: appliedHere, settled: true, partial: false,
      });
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
      const nextBefore = nextPending.amount;
      nextPending.amount = roundMoney(nextBefore + after);
      distribution.push({
        number: nextPending.number, before: nextBefore, after: nextPending.amount, applied: 0, settled: false, partial: false,
      });
    } else {
      distribution.push({
        number: inst.number, before, after, applied: appliedHere, settled: false, partial: true,
      });
      inst.amount = after;
      inst.paid = false;
      inst.paidDate = null;
      inst.receiptRef = null;
    }
    remaining = roundMoney(remaining - appliedHere);
  }

  const applied = roundMoney(value - Math.max(0, remaining));
  const newBalance = pendingBalance(normalized);
  const remainingPending = normalized.filter((inst) => !inst.paid);
  return {
    requestedAmount: value,
    appliedAmount: applied,
    currentBalance,
    newBalance,
    remainingInstallments: remainingPending.length,
    settledInstallments: distribution.filter((item) => item.settled).length,
    partialInstallment: distribution.find((item) => item.partial && !item.settled)
      ? {
        number: distribution.find((item) => item.partial && !item.settled)!.number,
        remaining: distribution.find((item) => item.partial && !item.settled)!.after,
      }
      : null,
    installmentAmount: remainingPending[0]?.amount ?? periodInterest,
    settled: currentPrincipal <= 0 && newBalance <= 0,
    installments: normalized,
    distribution,
    newRemainingPrincipal: currentPrincipal,
    recalculatedInterestTotal: periodInterest,
    periodInterest,
  };
}

/**
 * Abono a capital para préstamos en efectivo.
 *
 * Descuenta el pago del saldo de capital (`remainingPrincipal`) y recalcula
 * dinámicamente el interés de las cuotas pendientes sobre el nuevo capital:
 * interés del período = capital restante × tasa / 100. No incluye capital en
 * las cuotas de interés (el capital vive en `remainingPrincipal`).
 */
export function computeCashCapitalPayment(input: CashPaymentInput): CashPaymentCalculation {
  const normalized = normalizeInstallments(input.installments);
  const pending = normalized.filter((inst) => !inst.paid);

  const currentPrincipal = roundMoney(Math.max(0, finiteNumber(input.remainingPrincipal, 0)));
  const currentBalance = roundMoney(pending.reduce((sum, inst) => sum + inst.amount, 0));
  const value = roundMoney(finiteNumber(input.amount, 0));
  if (value <= 0) {
    throw new Error('El abono a capital debe ser mayor que cero');
  }
  if (value > currentPrincipal + 0.01) {
    throw new Error(
      `El abono a capital ($${value.toFixed(2)}) supera el capital pendiente ($${currentPrincipal.toFixed(2)})`,
    );
  }

  const applied = roundMoney(Math.min(value, currentPrincipal));
  const newRemainingPrincipal = roundMoney(Math.max(0, currentPrincipal - applied));
  const rate = Math.max(0, finiteNumber(input.interestRate, 0));
  const periodInterest = cashPeriodInterest(newRemainingPrincipal, rate);
  const distribution: AbonoDistributionItem[] = [];

  if (newRemainingPrincipal <= 0) {
    // Capital 100% pagado: se cierran las cuotas de interés pendientes.
    for (const inst of pending) {
      distribution.push({
        number: inst.number,
        before: inst.amount,
        after: 0,
        applied: inst.amount,
        settled: true,
        partial: false,
      });
      inst.amount = 0;
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
    }
  } else {
    // El nuevo interés del período se aplica a todas las cuotas pendientes.
    pending.forEach((inst, idx) => {
      const before = inst.amount;
      inst.amount = periodInterest;
      distribution.push({
        number: inst.number,
        before,
        after: periodInterest,
        applied: idx === 0 ? applied : 0,
        settled: false,
        partial: false,
      });
    });
  }

  const remainingPending = normalized.filter((inst) => !inst.paid);
  const newBalance = pendingBalance(normalized);
  return {
    requestedAmount: value,
    appliedAmount: applied,
    currentBalance,
    newBalance,
    remainingInstallments: remainingPending.length,
    settledInstallments: newRemainingPrincipal <= 0 ? pending.length : 0,
    partialInstallment: null,
    installmentAmount: remainingPending[0]?.amount ?? periodInterest,
    settled: newRemainingPrincipal <= 0,
    installments: normalized,
    distribution,
    newRemainingPrincipal,
    recalculatedInterestTotal: periodInterest,
    periodInterest,
  };
}

/**
 * Abono libre para financiamientos de productos.
 *
 * Usa la misma regla de pagos parciales: aplica desde la primera cuota
 * pendiente, cierra cuotas cubiertas, y si hay remanente parcial lo arrastra a
 * la próxima cuota inmediata (o lo deja pendiente si es la última).
 */
export function computeProductFreeAbono(input: AbonoInput): AbonoCalculation {
  return computeAbono(input);
}
