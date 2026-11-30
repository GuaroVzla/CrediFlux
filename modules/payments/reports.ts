import { applyLoanPayment } from '@/modules/loans/apply';
import {
  computeAbono,
  computeCashCapitalPayment,
  computeCashInterestOnlyPayment,
  computeProductFreeAbono,
} from '@/modules/loans/abono';
import { computeInstallmentPayment } from '@/modules/loans/installment';
import { computeLoanProgress } from '@/modules/loans/progress';
import type { PaymentCalculation } from '@/modules/loans/abono';

type AnyRecord = Record<string, any>;

/**
 * Construye el pago que corresponde a un reporte enviado desde /pago.
 *
 * Reutiliza exactamente los mismos cálculos que el registro manual de pagos,
 * de modo que el movimiento aprobado por el administrador es idéntico al que
 * se habría registrado desde la caja.
 */
export function buildPaymentFromReport(params: {
  loan: AnyRecord;
  report: AnyRecord;
  userId: string;
}): { calculation: PaymentCalculation; payment: AnyRecord; kind: 'cuota' | 'abono' } {
  const { loan, report, userId } = params;
  const isCashLoan = loan?.type === 'dinero';
  const paymentType = String(report?.paymentType || '').toLowerCase();
  const amount = Number(report?.amount);
  const payDate = String(report?.reportedDate || new Date().toISOString().slice(0, 10));

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('El monto reportado no es válido');
  }

  let calculation: PaymentCalculation;
  if (isCashLoan && paymentType === 'interest_only') {
    calculation = computeCashInterestOnlyPayment({
      installments: loan.installments || [],
      amount,
      remainingPrincipal: Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0),
      interestRate: Number(loan.interestRate) || 0,
      paidDate: payDate,
    });
  } else if (isCashLoan && paymentType === 'capital') {
    calculation = computeCashCapitalPayment({
      installments: loan.installments || [],
      amount,
      remainingPrincipal: Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0),
      interestRate: Number(loan.interestRate) || 0,
      paidDate: payDate,
    });
  } else if (paymentType === 'abono') {
    const abonoFn = isCashLoan ? computeAbono : computeProductFreeAbono;
    calculation = abonoFn({
      installments: loan.installments || [],
      amount,
      paidDate: payDate,
    });
  } else {
    const next = (loan.installments || [])
      .filter((i: AnyRecord) => !i.paid)
      .sort((a: AnyRecord, b: AnyRecord) => Number(a.number) - Number(b.number))[0];
    if (!next) throw new Error('El financiamiento no tiene cuotas pendientes');
    calculation = computeInstallmentPayment({
      installments: loan.installments || [],
      installmentNumber: next.number,
      amount,
      paidDate: payDate,
    });
  }

  const paidNumbers = calculation.distribution
    .filter((d: AnyRecord) => d.settled)
    .map((d: AnyRecord) => d.number);
  const kind: 'cuota' | 'abono' = isCashLoan || paymentType === 'abono' ? 'abono' : 'cuota';
  const receiptRef = `${kind === 'abono' ? 'ABONO' : 'CUOTA'}-${Math.floor(1000 + Math.random() * 9000)}`;
  const partialNote = calculation.partialInstallment
    ? ` • cuota #${calculation.partialInstallment.number} queda en $${calculation.partialInstallment.remaining.toFixed(2)}`
    : '';
  const cashCalculation = calculation as PaymentCalculation & {
    newRemainingPrincipal?: number;
    recalculatedInterestTotal?: number | null;
  };
  const notes = paymentType === 'capital'
    ? `Abono a capital reportado por el cliente${cashCalculation.newRemainingPrincipal != null ? ` • capital pendiente $${cashCalculation.newRemainingPrincipal.toFixed(2)}` : ''}`
    : paymentType === 'interest_only'
      ? `Pago de intereses reportado por el cliente sobre ${paidNumbers.length || 1} cuota(s)${partialNote}`
      : kind === 'abono'
        ? `Abono reportado por el cliente sobre ${paidNumbers.length} cuota(s)${partialNote}`
        : `Pago de cuota #${paidNumbers[0]} reportado por el cliente`;

  const progress = computeLoanProgress({ ...loan, installments: calculation.installments });
  const payment: AnyRecord = {
    id: `pay_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
    userId: loan.userId || userId,
    loanId: loan.id,
    clientId: loan.clientId || null,
    clientName: loan.clientName,
    kind,
    installmentNumber: kind === 'cuota' ? paidNumbers[0] : null,
    installmentNumbers: paidNumbers,
    amount: calculation.appliedAmount,
    amountBs: null,
    bcvRate: null,
    date: payDate,
    method: kind === 'abono' ? 'Abono' : 'Pago de cuota',
    reference: receiptRef,
    notes,
    metadata: {
      kind,
      source: 'payment_report',
      paymentReportId: report.id,
      reportedReceiptUrl: report.receiptUrl || null,
      reportedWithoutReceipt: !report.receiptUrl,
      reportedAmountBs: report.paidAmountBs == null ? null : Number(report.paidAmountBs),
      balanceBefore: calculation.currentBalance,
      balanceAfter: calculation.newBalance,
      appliedAmount: calculation.appliedAmount,
      previousInstallmentAmount: Number(loan.installmentAmount) || 0,
      previousInstallments: calculation.distribution.map((d: AnyRecord) => ({ number: d.number, amount: d.before })),
      appliedToInstallments: calculation.distribution,
      nextInstallments: calculation.installments
        .filter((i: AnyRecord) => !i.paid)
        .map((i: AnyRecord) => ({ number: i.number, amount: i.amount })),
      settledInstallments: calculation.settledInstallments,
      partialInstallment: calculation.partialInstallment,
      settled: calculation.settled,
      ...(isCashLoan ? {
        cashPaymentType: paymentType === 'interest_only' || paymentType === 'capital' ? paymentType : null,
        previousRemainingPrincipal: Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0),
        previousInstallmentCount: Array.isArray(loan.installments) ? loan.installments.length : 0,
        newRemainingPrincipal: cashCalculation.newRemainingPrincipal
          ?? Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0),
        recalculatedInterestTotal: cashCalculation.recalculatedInterestTotal ?? null,
      } : {}),
      ...progress,
    },
    createdAt: new Date().toISOString(),
  };

  return { calculation, payment, kind };
}

/** Aplica el pago al financiamiento usando la misma ruta atómica que /api/payments. */
export async function registerReportedPayment(params: {
  request: Request;
  db: AnyRecord;
  loan: AnyRecord;
  report: AnyRecord;
  userId: string;
}) {
  const { request, db, loan, report, userId } = params;
  if (!Array.isArray(db.payments)) db.payments = [];
  const { calculation, payment } = buildPaymentFromReport({ loan, report, userId });
  return applyLoanPayment({ request, db, loan, calculation, payment });
}
