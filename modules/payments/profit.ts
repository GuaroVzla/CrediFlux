/**
 * Ganancia y capital recuperado por pago.
 *
 * Regla de negocio para financiamientos de dinero:
 * - Un pago de intereses es ganancia completa (el capital no forma parte del pago).
 * - Un abono a monto base sólo recupera capital y no genera ganancia.
 * - Los pagos históricos sin `cashPaymentType` conservan el prorrateo anterior
 *   (ganancia proyectada / total del financiamiento) para no alterar cifras.
 */

export interface ProfitLoanLike {
  type?: string;
  totalAmount?: unknown;
  financedAmount?: unknown;
  principal?: unknown;
  downPayment?: unknown;
  stats?: { projectedProfit?: unknown } | null;
}

export interface ProfitPaymentLike {
  amount?: unknown;
  metadata?: { cashPaymentType?: string } | null;
}

/** Efectivo realmente entregado al cliente (base menos enganche/inicial). */
export function loanFinancedUsd(loan: ProfitLoanLike | null | undefined): number {
  if (!loan) return 0;
  if (loan.financedAmount !== null && loan.financedAmount !== undefined) {
    const financed = Number(loan.financedAmount);
    if (Number.isFinite(financed)) return Math.max(0, financed);
  }
  const principal = Number(loan.principal);
  const downPayment = Number(loan.downPayment) || 0;
  return Number.isFinite(principal) ? Math.max(0, principal - downPayment) : 0;
}

/** Ganancia neta realizada por un pago. */
export function paymentRealizedProfitUsd(
  loan: ProfitLoanLike | null | undefined,
  payment: ProfitPaymentLike | null | undefined,
): number {
  const amount = Number(payment?.amount) || 0;
  if (!loan || amount <= 0) return 0;

  if (loan.type === 'dinero') {
    const cashType = payment?.metadata?.cashPaymentType;
    if (cashType === 'capital') return 0;
    if (cashType === 'interest_only') return amount;
  }

  const total = Number(loan.totalAmount) || 0;
  const projected = Number(loan.stats?.projectedProfit) || 0;
  if (total <= 0 || projected <= 0) return 0;
  return amount * (projected / total);
}

/** Capital recuperado por un pago (sólo financiamientos de dinero). */
export function paymentRecoveredCapitalUsd(
  loan: ProfitLoanLike | null | undefined,
  payment: ProfitPaymentLike | null | undefined,
): number {
  if (!loan || loan.type !== 'dinero') return 0;
  const amount = Number(payment?.amount) || 0;
  if (amount <= 0) return 0;

  const cashType = payment?.metadata?.cashPaymentType;
  if (cashType === 'capital') return amount;
  if (cashType === 'interest_only') return 0;

  const total = Number(loan.totalAmount) || 0;
  const disbursed = loanFinancedUsd(loan);
  if (total <= 0 || disbursed <= 0) return 0;
  return amount * (disbursed / total);
}
