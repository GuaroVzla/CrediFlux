import { describe, expect, it } from 'vitest';
import { hasPaymentReportsChanged } from './reports-diff';

const base = [
  { id: 'r1', status: 'pendiente', updatedAt: '2026-12-01T10:00:00Z' },
  { id: 'r2', status: 'aprobado', updatedAt: '2026-12-01T09:00:00Z' },
];

describe('hasPaymentReportsChanged', () => {
  it('detecta que no hay cambios aunque cambien las URLs firmadas', () => {
    const next = base.map((report) => ({ ...report, receiptUrl: 'https://signed/nuevo-token' }));
    expect(hasPaymentReportsChanged(base, next)).toBe(false);
  });

  it('detecta un reporte nuevo', () => {
    expect(hasPaymentReportsChanged(base, [...base, { id: 'r3', status: 'pendiente' }])).toBe(true);
  });

  it('detecta un cambio de estado o de updatedAt', () => {
    expect(
      hasPaymentReportsChanged(base, [{ ...base[0], status: 'aprobado' }, base[1]]),
    ).toBe(true);
    expect(
      hasPaymentReportsChanged(base, [{ ...base[0], updatedAt: '2026-12-01T11:00:00Z' }, base[1]]),
    ).toBe(true);
  });

  it('trata listas ausentes o mal formadas como cambio', () => {
    expect(hasPaymentReportsChanged(null, base)).toBe(true);
    expect(hasPaymentReportsChanged(base, null)).toBe(true);
    expect(hasPaymentReportsChanged(base, [null as any, base[1]])).toBe(true);
  });
});
