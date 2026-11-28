import 'server-only';
import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Token público y determinista que identifica al dueño de un enlace de
 * solicitudes. No guarda secreto en la URL: viaja el user_id firmado con HMAC.
 * El formulario es anónimo, así que este token es la única prueba de tenant.
 */

const TOKEN_PREFIX = 'cf1';

export class LeadLinkError extends Error {
  readonly status = 400;
}

function signingSecret(): string {
  const value =
    process.env.LEAD_LINK_SECRET ||
    process.env.SESSION_SIGNING_SECRET ||
    process.env.SETTINGS_ENCRYPTION_KEY ||
    (process.env.NODE_ENV === 'production'
      ? ''
      : 'crediflux-dev-lead-link-secret');

  if (!value) throw new Error('Falta la clave para firmar los enlaces de solicitud');
  return value;
}

function signature(payload: string): string {
  return createHmac('sha256', signingSecret()).update(payload).digest('base64url');
}

/** Genera el mismo token para el mismo usuario; el enlace nunca cambia. */
export function createLeadLinkToken(userId: unknown): string {
  const id = String(userId ?? '').trim();
  if (!id) throw new LeadLinkError('No se pudo generar el enlace del usuario');

  const payload = Buffer.from(id, 'utf8').toString('base64url');
  const unsigned = `${TOKEN_PREFIX}.${payload}`;
  return `${unsigned}.${signature(unsigned)}`;
}

/** Devuelve el user_id del token o null si está mal formado/firmado. */
export function resolveLeadLinkToken(token: unknown): string | null {
  const value = String(token ?? '').trim();
  const parts = value.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) return null;

  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(signature(unsigned), 'utf8');
  const received = Buffer.from(parts[2], 'utf8');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;

  try {
    const userId = Buffer.from(parts[1], 'base64url').toString('utf8').trim();
    return userId && userId.length <= 200 ? userId : null;
  } catch {
    return null;
  }
}

/** Versión estricta para las rutas públicas: responde 400 ante un token inválido. */
export function requireLeadLinkOwner(token: unknown): string | null {
  if (token == null || String(token).trim() === '') return null;
  const userId = resolveLeadLinkToken(token);
  if (!userId) throw new LeadLinkError('El enlace de solicitud no es válido');
  return userId;
}
