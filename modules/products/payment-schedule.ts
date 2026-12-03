// Calendario de pago de un producto: frecuencia y día(s) de cobro.
// Se comparte entre la UI, el endpoint de productos y la persistencia para que
// las reglas de negocio no diverjan entre capas.

export const PAYMENT_FREQUENCIES = [
  { value: 'semanal', label: 'Semanal' },
  { value: 'quincenal', label: 'Quincenal' },
  { value: 'mensual', label: 'Mensual' },
] as const;

export type PaymentFrequency = (typeof PAYMENT_FREQUENCIES)[number]['value'];

export const PAYMENT_FREQUENCY_VALUES: PaymentFrequency[] = PAYMENT_FREQUENCIES.map(
  (frequency) => frequency.value
);

/** Días ISO 1–7: Lunes = 1 … Domingo = 7. */
export const PAYMENT_WEEKDAYS = [
  { value: 1, label: 'Lunes' },
  { value: 2, label: 'Martes' },
  { value: 3, label: 'Miércoles' },
  { value: 4, label: 'Jueves' },
  { value: 5, label: 'Viernes' },
  { value: 6, label: 'Sábado' },
  { value: 7, label: 'Domingo' },
] as const;

export function isPaymentFrequency(value: unknown): value is PaymentFrequency {
  return PAYMENT_FREQUENCY_VALUES.includes(String(value) as PaymentFrequency);
}

export function normalizePaymentFrequency(value: unknown): PaymentFrequency | null {
  const raw = String(value ?? '').trim().toLowerCase();
  return isPaymentFrequency(raw) ? raw : null;
}

export function normalizePaymentWeekday(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 7) return null;
  return parsed;
}

export function normalizePaymentDays(value: unknown): number[] {
  const source = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  const days: number[] = [];
  for (const item of source) {
    if (item === null || item === undefined || item === '') continue;
    const parsed = Number(item);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 31) continue;
    if (!days.includes(parsed)) days.push(parsed);
  }
  return days;
}

/**
 * Limpia los campos que dejan de aplicar al cambiar de frecuencia.
 * Evita persistir días residuales de una selección anterior.
 */
export function normalizePaymentSchedule(
  frequency: unknown,
  weekday: unknown,
  days: unknown
): { paymentFrequency: PaymentFrequency | null; paymentWeekday: number | null; paymentDays: number[] } {
  const normalizedFrequency = normalizePaymentFrequency(frequency);
  if (normalizedFrequency === 'semanal') {
    return {
      paymentFrequency: normalizedFrequency,
      paymentWeekday: normalizePaymentWeekday(weekday),
      paymentDays: [],
    };
  }
  if (normalizedFrequency === 'quincenal' || normalizedFrequency === 'mensual') {
    return {
      paymentFrequency: normalizedFrequency,
      paymentWeekday: null,
      paymentDays: normalizePaymentDays(days),
    };
  }
  return { paymentFrequency: null, paymentWeekday: null, paymentDays: [] };
}

/** Valida la combinación frecuencia + día(s). Devuelve un mensaje de error o null. */
export function validatePaymentSchedule(
  frequency: unknown,
  weekday: unknown,
  days: unknown
): string | null {
  const normalizedFrequency = normalizePaymentFrequency(frequency);

  // La frecuencia es opcional para no romper productos sin configurar.
  if (!normalizedFrequency) return null;

  if (normalizedFrequency === 'semanal') {
    if (normalizePaymentWeekday(weekday) === null) {
      return 'Selecciona el día de la semana para el cobro semanal.';
    }
    return null;
  }

  const rawDays = Array.isArray(days) ? days : days === null || days === undefined ? [] : [days];

  if (normalizedFrequency === 'mensual') {
    const day = normalizePaymentDays(rawDays);
    if (day.length !== 1) {
      return 'Selecciona un día del mes (1–31) para el cobro mensual.';
    }
    return null;
  }

  // quincenal
  if (rawDays.length !== 2) {
    return 'Selecciona los dos días del mes (1–31) para el cobro quincenal.';
  }
  const parsedDays = rawDays.map((day) => {
    if (day === null || day === undefined || day === '') return null;
    const parsed = Number(day);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 31 ? parsed : null;
  });
  if (parsedDays.some((day) => day === null)) {
    return 'Ambos días de cobro deben ser números enteros entre 1 y 31.';
  }
  if (parsedDays[0] === parsedDays[1]) {
    return 'Los dos días de cobro quincenal deben ser diferentes.';
  }
  return null;
}

/** Último día del mes indicado (month 1–12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Ajusta un día de cobro al último día real del mes.
 * Un día 31 en febrero se cobra el 28/29; un día 31 en abril, el 30.
 */
export function clampPaymentDayToMonth(day: number, year: number, month: number): number {
  const parsed = Number(day);
  if (!Number.isFinite(parsed)) return 1;
  const lastDay = daysInMonth(year, month);
  return Math.min(Math.max(1, Math.trunc(parsed)), lastDay);
}

/** Fecha efectiva (año, mes y día ajustado) para un cobro en un mes concreto. */
export function resolvePaymentDate(
  day: number,
  year: number,
  month: number
): { year: number; month: number; day: number } {
  return { year, month, day: clampPaymentDayToMonth(day, year, month) };
}
