import { describe, expect, it } from 'vitest';
import {
  PAYMENT_FREQUENCIES,
  PAYMENT_WEEKDAYS,
  clampPaymentDayToMonth,
  daysInMonth,
  isPaymentFrequency,
  normalizePaymentDays,
  normalizePaymentSchedule,
  resolvePaymentDate,
  validatePaymentSchedule,
} from './payment-schedule';

describe('modules/products/payment-schedule', () => {
  it('expone las frecuencias solicitadas', () => {
    expect(PAYMENT_FREQUENCIES.map((f) => f.label)).toEqual(['Semanal', 'Quincenal', 'Mensual']);
    expect(isPaymentFrequency('semanal')).toBe(true);
    expect(isPaymentFrequency('diario')).toBe(false);
  });

  it('lista los días de la semana completos y sin errores ortográficos', () => {
    expect(PAYMENT_WEEKDAYS.map((d) => d.label)).toEqual([
      'Lunes',
      'Martes',
      'Miércoles',
      'Jueves',
      'Viernes',
      'Sábado',
      'Domingo',
    ]);
  });

  describe('validatePaymentSchedule', () => {
    it('permite omitir la frecuencia', () => {
      expect(validatePaymentSchedule('', '', [])).toBeNull();
      expect(validatePaymentSchedule(null, null, null)).toBeNull();
    });

    it('exige el día de la semana en frecuencia semanal', () => {
      expect(validatePaymentSchedule('semanal', '', [])).toMatch(/semana/i);
      expect(validatePaymentSchedule('semanal', 3, [12, 25])).toBeNull();
    });

    it('exige dos días distintos dentro de 1–31 en frecuencia quincenal', () => {
      expect(validatePaymentSchedule('quincenal', '', [''])).toMatch(/dos días/i);
      expect(validatePaymentSchedule('quincenal', '', [5, 5])).toMatch(/diferentes/i);
      expect(validatePaymentSchedule('quincenal', '', [0, 20])).toMatch(/entre 1 y 31/i);
      expect(validatePaymentSchedule('quincenal', '', [32, 20])).toMatch(/entre 1 y 31/i);
      expect(validatePaymentSchedule('quincenal', '', [5, 20])).toBeNull();
    });

    it('exige un día dentro de 1–31 en frecuencia mensual', () => {
      expect(validatePaymentSchedule('mensual', '', [''])).toMatch(/mensual/i);
      expect(validatePaymentSchedule('mensual', '', [0])).toMatch(/mensual/i);
      expect(validatePaymentSchedule('mensual', '', [31])).toBeNull();
    });
  });

  describe('normalizePaymentSchedule', () => {
    it('elimina los días residuales al cambiar de frecuencia', () => {
      expect(normalizePaymentSchedule('semanal', 2, [10, 25])).toEqual({
        paymentFrequency: 'semanal',
        paymentWeekday: 2,
        paymentDays: [],
      });
      expect(normalizePaymentSchedule('quincenal', 4, ['10', '25'])).toEqual({
        paymentFrequency: 'quincenal',
        paymentWeekday: null,
        paymentDays: [10, 25],
      });
      expect(normalizePaymentSchedule('mensual', null, [15])).toEqual({
        paymentFrequency: 'mensual',
        paymentWeekday: null,
        paymentDays: [15],
      });
      expect(normalizePaymentSchedule('', 3, [1])).toEqual({
        paymentFrequency: null,
        paymentWeekday: null,
        paymentDays: [],
      });
    });

    it('normaliza días inválidos, duplicados y fuera de rango', () => {
      expect(normalizePaymentDays(['5', 5, 0, 32, 20, 'abc'])).toEqual([5, 20]);
    });
  });

  describe('ajuste de fin de mes', () => {
    it('calcula el último día real del mes', () => {
      expect(daysInMonth(2026, 2)).toBe(28);
      expect(daysInMonth(2024, 2)).toBe(29);
      expect(daysInMonth(2026, 4)).toBe(30);
    });

    it('ajusta días 29–31 cuando el mes es más corto', () => {
      expect(clampPaymentDayToMonth(31, 2026, 2)).toBe(28);
      expect(clampPaymentDayToMonth(31, 2024, 2)).toBe(29);
      expect(clampPaymentDayToMonth(31, 2026, 4)).toBe(30);
      expect(clampPaymentDayToMonth(31, 2026, 1)).toBe(31);
      expect(resolvePaymentDate(30, 2026, 2)).toEqual({ year: 2026, month: 2, day: 28 });
    });
  });
});
