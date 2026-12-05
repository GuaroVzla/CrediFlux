import { describe, expect, it } from 'vitest';
import { toLocalIsoDate, todayLocalIso } from '@/shared/lib/local-date.js';

describe('local-date', () => {
  it('usa el calendario local y no el día UTC', () => {
    // 3 de diciembre 2026, 21:30 hora local. En UTC ya sería el 4.
    const night = new Date(2026, 11, 3, 21, 30, 0);
    expect(toLocalIsoDate(night)).toBe('2026-12-03');
  });

  it('devuelve cadena vacía para fechas inválidas', () => {
    expect(toLocalIsoDate(new Date('no-es-fecha'))).toBe('');
  });

  it('todayLocalIso tiene formato YYYY-MM-DD', () => {
    expect(todayLocalIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
