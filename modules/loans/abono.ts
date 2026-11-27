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
 * Aplica un abono desde la primera cuota pendiente, marcando como pagadas las
 * cuotas que cubre íntegramente y restando el resto de la cuota parcial.
 */
export function computeAbono(input: AbonoInput): AbonoCalculation {
  const { normalized, currentBalance, requested, applied, settled: settledAll } =
    validatePaymentAmount(input.installments, input.amount, 'abono');

  const distribution: AbonoDistributionItem[] = [];
  let remaining = applied;

  for (const inst of normalized) {
    if (inst.paid || remaining <= 0) continue;

    const before = inst.amount;
    const appliedHere = roundMoney(Math.min(before, remaining));
    const after = roundMoney(before - appliedHere);

    distribution.push({
      number: inst.number,
      before,
      after,
      applied: appliedHere,
      settled: after <= 0,
      partial: after > 0 && appliedHere > 0,
    });

    if (after <= 0) {
      inst.paid = true;
      inst.paidDate = input.paidDate || inst.paidDate || null;
      inst.receiptRef = input.reference || inst.receiptRef || null;
    } else {
      inst.amount = after;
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
  recalculatedInterestTotal: number;
}

/**
 * Abono solo intereses para préstamos en efectivo:
 * el capital adeudado permanece intacto y se registra el pago de interés.
 */
export function computeCashInterestOnlyPayment(input: CashPaymentInput): CashPaymentCalculation {
  const normalized = normalizeInstallments(input.installments);
  const pending = normalized.filter((inst) => !inst.paid);
  if (pending.length === 0) {
    throw new Error('El financiamiento no tiene cuotas pendientes');
  }
  const value = roundMoney(finiteNumber(input.amount, 0));
  if (value <= 0) {
    throw new Error('El monto de interés debe ser mayor que cero');
  }
  const currentBalance = roundMoney(pending.reduce((sum, inst) => sum + inst.amount, 0));
  const target = pending[0];
  const distribution: AbonoDistributionItem[] = [
    {
      number: target.number,
      before: target.amount,
      after: target.amount,
      applied: value,
      settled: false,
      partial: false,
    },
  ];
  return {
    requestedAmount: value,
    appliedAmount: value,
    currentBalance,
    newBalance: currentBalance,
    remainingInstallments: pending.length,
    settledInstallments: 0,
    partialInstallment: null,
    installmentAmount: target.amount,
    settled: false,
    installments: normalized,
    distribution,
    newRemainingPrincipal: roundMoney(Math.max(0, finiteNumber(input.remainingPrincipal, 0))),
    recalculatedInterestTotal: roundMoney(Math.max(0, finiteNumber(input.remainingPrincipal, 0) * (finiteNumber(input.interestRate, 0) / 100))),
  };
}

/**
 * Abono a capital para préstamos en efectivo:
 * descuenta el pago directamente del saldo de capital pendiente y recalcula
 * automáticamente el interés de las cuotas restantes sobre el nuevo saldo.
 */
export function computeCashCapitalPayment(input: CashPaymentInput): CashPaymentCalculation {
  const normalized = normalizeInstallments(input.installments);
  const pending = normalized.filter((inst) => !inst.paid);
  if (pending.length === 0) {
    throw new Error('El financiamiento no tiene cuotas pendientes');
  }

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
  const recalculatedInterestTotal = roundMoney(newRemainingPrincipal * (rate / 100));
  const newTotalPending = roundMoney(newRemainingPrincipal + recalculatedInterestTotal);

  const distribution: AbonoDistributionItem[] = [];
  if (newRemainingPrincipal <= 0) {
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
    const perInstallment = roundMoney(newTotalPending / pending.length);
    let distributed = 0;
    pending.forEach((inst, idx) => {
      const before = inst.amount;
      const nextAmount =
        idx === pending.length - 1
          ? roundMoney(Math.max(0, newTotalPending - distributed))
          : perInstallment;
      distributed = roundMoney(distributed + nextAmount);
      inst.amount = nextAmount;
      distribution.push({
        number: inst.number,
        before,
        after: nextAmount,
        applied: idx === 0 ? applied : 0,
        settled: false,
        partial: false,
      });
    });
  }

  const remainingPending = normalized.filter((inst) => !inst.paid);
  return {
    requestedAmount: value,
    appliedAmount: applied,
    currentBalance,
    newBalance: newTotalPending,
    remainingInstallments: remainingPending.length,
    settledInstallments: newRemainingPrincipal <= 0 ? pending.length : 0,
    partialInstallment: null,
    installmentAmount: remainingPending[0]?.amount ?? 0,
    settled: newRemainingPrincipal <= 0,
    installments: normalized,
    distribution,
    newRemainingPrincipal,
    recalculatedInterestTotal,
  };
}

/**
 * Abono libre para financiamientos de productos:
 * descuenta el monto abonado del saldo pendiente y redistribuye
 * el nuevo saldo restante entre las cuotas pendientes.
 */
export function computeProductFreeAbono(input: AbonoInput): AbonoCalculation {
  const { normalized, currentBalance, requested, applied, settled } = validatePaymentAmount(
    input.installments,
    input.amount,
    'abono',
  );
  const pending = normalized.filter((inst) => !inst.paid);
  const newBalance = roundMoney(Math.max(0, currentBalance - applied));
  const distribution: AbonoDistributionItem[] = [];

  if (settled || newBalance <= 0) {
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
    const perInstallment = roundMoney(newBalance / pending.length);
    let distributed = 0;
    pending.forEach((inst, idx) => {
      const before = inst.amount;
      const nextAmount =
        idx === pending.length - 1
          ? roundMoney(Math.max(0, newBalance - distributed))
          : perInstallment;
      distributed = roundMoney(distributed + nextAmount);
      inst.amount = nextAmount;
      distribution.push({
        number: inst.number,
        before,
        after: nextAmount,
        applied: idx === 0 ? applied : 0,
        settled: false,
        partial: false,
      });
    });
  }

  const remainingPending = normalized.filter((inst) => !inst.paid);
  return {
    requestedAmount: requested,
    appliedAmount: applied,
    currentBalance,
    newBalance,
    remainingInstallments: remainingPending.length,
    settledInstallments: settled ? pending.length : 0,
    partialInstallment: null,
    installmentAmount: remainingPending[0]?.amount ?? 0,
    settled,
    installments: normalized,
    distribution,
  };
}
