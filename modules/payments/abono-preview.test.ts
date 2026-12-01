import { describe, expect, it } from 'vitest';
import { computeAbonoPreview } from './abono-preview';

const TODAY = '2026-11-30';
const pending = [
  { number: 1, amount: 100, dueDate: '2026-11-15' }, // vencida
  { number: 2, amount: 50, dueDate: '2026-12-15' }, // vigente
];

describe('computeAbonoPreview', () => {
  it('proyecta un abono que cubre una cuota completa y parte de la siguiente', () => {
    const preview = computeAbonoPreview(pending, '120', TODAY);

    expect(preview.requested).toBe(120);
    expect(preview.applied).toBe(120);
    expect(preview.resultingBalance).toBe(30);
    expect(preview.covered).toBe(1);
    expect(preview.partial).toEqual({ number: 2, remaining: 30 });
    expect(preview.appliedToOverdue).toBe(100);
    expect(preview.appliedToUpcoming).toBe(20);
    expect(preview.rows[0].status).toBe('pagada');
    expect(preview.rows[1]).toMatchObject({ applied: 20, remaining: 30, status: 'parcial' });
  });

  it('mantiene el saldo intacto con monto vacío, cero o inválido', () => {
    for (const value of ['', '0', 'abc', null, undefined]) {
      const preview = computeAbonoPreview(pending, value, TODAY);
      expect(preview.requested).toBe(0);
      expect(preview.applied).toBe(0);
      expect(preview.resultingBalance).toBe(150);
      expect(preview.partial).toBeNull();
      expect(preview.rows.every((row) => row.applied === 0)).toBe(true);
    }
  });

  it('limita el abono al saldo pendiente cuando el monto lo supera', () => {
    const preview = computeAbonoPreview(pending, '500', TODAY);

    expect(preview.applied).toBe(150);
    expect(preview.excess).toBe(350);
    expect(preview.exceedsBalance).toBe(true);
    expect(preview.resultingBalance).toBe(0);
    expect(preview.covered).toBe(2);
    expect(preview.partial).toBeNull();
  });

  it('no genera NaN con cuotas sin monto o lista vacía', () => {
    const preview = computeAbonoPreview([{ number: 1, amount: null, dueDate: null }], '25', TODAY);
    expect(preview.currentBalance).toBe(0);
    expect(preview.applied).toBe(0);
    expect(preview.excess).toBe(25);
    expect(Number.isNaN(preview.resultingBalance)).toBe(false);
    expect(computeAbonoPreview(null, 'x', TODAY).resultingBalance).toBe(0);
  });
});
