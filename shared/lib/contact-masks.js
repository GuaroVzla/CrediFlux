/**
 * Máscaras compartidas para cédula y teléfono (registro de clientes y link público).
 * El valor guardado/enviado es el mismo que se muestra: con prefijo `V-`, puntos
 * de miles y guion telefónico. La comparación de cédulas sigue usando
 * `normalizeDni`, que ignora estos caracteres de presentación.
 */
export const DNI_PREFIX = 'V-';
export const MIN_DNI_DIGITS = 7;
export const MAX_DNI_DIGITS = 9;
export const MAX_PHONE_DIGITS = 11;

export const DNI_ERROR = `La cédula debe tener entre ${MIN_DNI_DIGITS} y ${MAX_DNI_DIGITS} dígitos (ej. V-19.123.456).`;
export const PHONE_ERROR = `El teléfono debe tener ${MAX_PHONE_DIGITS} dígitos (ej. 0412-1234567).`;

export function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '');
}

/** `5586513` o `V-5.586.513` -> `V-5.586.513`; sin dígitos -> `V-`. */
export function formatDni(value) {
  const digits = digitsOnly(value).slice(0, MAX_DNI_DIGITS);
  if (!digits) return DNI_PREFIX;
  return `${DNI_PREFIX}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/**
 * `04121234567` -> `0412-1234567`. Acepta el prefijo internacional `+58`
 * de registros antiguos y lo convierte al formato local `0...`.
 */
export function formatPhone(value) {
  let digits = digitsOnly(value);
  if (digits.length === 12 && digits.startsWith('58')) {
    digits = `0${digits.slice(2)}`;
  }
  digits = digits.slice(0, MAX_PHONE_DIGITS);
  return digits.length > 4 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : digits;
}

export function isValidDni(value) {
  const count = digitsOnly(value).length;
  return count >= MIN_DNI_DIGITS && count <= MAX_DNI_DIGITS;
}

export function isValidPhone(value) {
  return digitsOnly(value).length === MAX_PHONE_DIGITS;
}
