import { describe, expect, it } from 'vitest';
import { buildInstallmentLedger } from './installment-ledger';

const payment = (overrides: Record<string, unknown>) => ({
  loanId: 'loan_1',
  amount: 0,
  metadata: { appliedToInstallments: [] },
  ...overrides,
});

describe('buildInstallmentLedger', () => {
  it('refleja el monto real de una cuota pagada por completo', () => {
    const ledger = buildInstallmentLedger([
      payment({
        amount: 100,
        metadata: {
          appliedToInstallments: [
            { number: 1, before: 100, after: 0, applied: 100, settled: true, partial: false },
          ],
        },
      }),
    ]);

    expect(ledger.get(1)).toEqual({ paid: 100, expected: 100 });
  });

  it('acumula abonos parciales y conserva el monto esperado original', () => {
    const ledger = buildInstallmentLedger([
      payment({
        amount: 40,
        metadata: {
          appliedToInstallments: [
            { number: 1, before: 100, after: 60, applied: 40, settled: false, partial: true },
          ],
        },
      }),
      payment({
        amount: 60,
        metadata: {
          appliedToInstallments: [
            { number: 1, before: 60, after: 0, applied: 60, settled: true, partial: false },
          ],
        },
      }),
    ]);

    expect(ledger.get(1)).toEqual({ paid: 100, expected: 100 });
  });

  it('mantiene en 0 una cuota sin abonos', () => {
    const ledger = buildInstallmentLedger([]);
    expect(ledger.get(1)).toBeUndefined();
  });

  it('excluye abonos a capital de préstamos de dinero', () => {
    const payments = [
      payment({
        amount: 50,
        metadata: {
          cashPaymentType: 'capital',
          appliedToInstallments: [
            { number: 1, before: 100, after: 100, applied: 50, settled: false, partial: false },
          ],
        },
      }),
      payment({
        amount: 30,
        metadata: {
          cashPaymentType: 'interest_only',
          appliedToInstallments: [
            { number: 1, before: 100, after: 70, applied: 30, settled: false, partial: true },
          ],
        },
      }),
    ];

    expect(buildInstallmentLedger(payments, { isCashLoan: true }).get(1)).toEqual({
      paid: 30,
      expected: 100,
    });
    // En un financiamiento de producto no se descarta nada por el flag.
    expect(buildInstallmentLedger(payments, { isCashLoan: false }).get(1)?.paid).toBe(80);
  });

  it('reparte pagos antiguos sin desglose entre sus cuotas', () => {
    const ledger = buildInstallmentLedger([
      { loanId: 'loan_1', amount: 90, installmentNumbers: [1, 2, 3], metadata: null },
    ]);

    expect(ledger.get(1)?.paid).toBe(30);
    expect(ledger.get(2)?.paid).toBe(30);
    expect(ledger.get(3)?.paid).toBe(30);
  });
});
