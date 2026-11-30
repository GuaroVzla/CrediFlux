import {
  buildPaymentResult,
  normalizeInstallments,
  roundMoney,
  validatePaymentAmount,
  type AbonoCalculation,
  type AbonoDistributionItem,
  type AbonoInstallment,
} from './abono';

export interface InstallmentPaymentInput {
  installments: AbonoInstallment[];
  /** Número de cuota preseleccionado por el formulario. */
  installmentNumber: unknown;
  /** Monto mostrado al usuario; si se omite se toma el de la cuota. */
  amount?: unknown;
  paidDate?: string;
  reference?: string;
}

/**
 * Registra el pago de una cuota concreta.
 *
 * Regla de pagos parciales:
 * - Si el monto es menor al valor de la cuota actual, la cuota se marca como
 *   `Pagada` y el remanente (`cuota - pago`) se suma a la próxima cuota inmediata.
 * - Si la cuota parcial es la última del cronograma, NO se marca como pagada:
 *   queda pendiente/parcial conservando el saldo restante hasta su liquidación.
 */
export function computeInstallmentPayment(input: InstallmentPaymentInput): AbonoCalculation {
  const normalized = normalizeInstallments(input.installments);
  const number = Math.floor(Number(input.installmentNumber));
  const target = normalized.find((inst) => inst.number === number);

  if (!target) {
    throw new Error(`No se encontró la cuota #${input.installmentNumber}`);
  }
  if (target.paid) {
    throw new Error(`La cuota #${number} ya fue cancelada`);
  }

  const expected = roundMoney(target.amount);
  const requestedRaw = input.amount == null || input.amount === '' ? expected : Number(input.amount);
  if (!Number.isFinite(requestedRaw) || requestedRaw <= 0) {
    throw new Error('El pago debe ser mayor que cero');
  }
  if (requestedRaw > expected + 0.01) {
    throw new Error(`El monto no puede superar la cuota #${number} ($${expected.toFixed(2)})`);
  }

  const requested = roundMoney(Math.min(requestedRaw, expected));
  const { currentBalance, settled: settledAllBalance } = validatePaymentAmount(
    normalized,
    requested,
    'pago',
  );

  const before = target.amount;
  const remainder = roundMoney(Math.max(0, before - requested));
  const pendingAfterCurrent = normalized.filter((inst) => !inst.paid && inst.number !== number);
  const nextInstallment = pendingAfterCurrent[0] || null;
  const isLastPending = !nextInstallment;
  const distribution: AbonoDistributionItem[] = [];

  if (remainder > 0.01 && isLastPending) {
    // Última cuota: se conserva parcial/pendiente con el saldo restante.
    target.amount = remainder;
    target.paid = false;
    target.paidDate = null;
    target.receiptRef = null;
    distribution.push({
      number: target.number,
      before,
      after: remainder,
      applied: requested,
      settled: false,
      partial: true,
    });
  } else {
    // Cuota actual cerrada. Si hay remanente, se arrastra a la siguiente.
    target.paid = true;
    target.paidDate = input.paidDate || target.paidDate || null;
    target.receiptRef = input.reference || target.receiptRef || null;
    target.amount = before;
    distribution.push({
      number: target.number,
      before,
      after: 0,
      applied: requested,
      settled: true,
      partial: false,
    });

    if (remainder > 0.01 && nextInstallment) {
      const nextBefore = nextInstallment.amount;
      nextInstallment.amount = roundMoney(nextBefore + remainder);
      distribution.push({
        number: nextInstallment.number,
        before: nextBefore,
        after: nextInstallment.amount,
        applied: 0,
        settled: false,
        partial: false,
      });
    }
  }

  return buildPaymentResult({
    requested,
    applied: requested,
    currentBalance,
    installments: normalized,
    distribution,
    settledAll: settledAllBalance,
  });
}
