import { NextResponse, type NextRequest } from 'next/server';
import { rateLimit, type RateLimitPolicy } from '@/server/security/rate-limit';

const NO_STORE = 'private, no-store, max-age=0, must-revalidate';

/**
 * Las rutas /api/* devuelven datos específicos de la sesión (o secretos).
 * Marcarlas como no-cacheables en un único punto evita que un CDN o la caché
 * del navegador sirva la respuesta de un usuario a otro. Las respuestas que
 * ya definen su propio Cache-Control (p. ej. /api/admin/reveal-password)
 * conservan el suyo: no sobrescribimos si el header ya existe.
 */
function applyNoStore(response: NextResponse) {
  if (!response.headers.has('Cache-Control')) {
    response.headers.set('Cache-Control', NO_STORE);
  }
  return response;
}

/** Rutas API públicas: no requieren sesión (debe coincidir con middleware.ts). */
const PUBLIC_API_PATHS = new Set([
  '/api/auth',
  '/api/binance-p2p',
  '/api/health',
  '/api/lead-requests',
  '/api/payment-link',
]);

function requiresApiAuth(pathname: string): boolean {
  return (
    pathname.startsWith('/api/') &&
    !PUBLIC_API_PATHS.has(pathname) &&
    !pathname.startsWith('/api/health')
  );
}

function apiUnauthorized() {
  return applyNoStore(
    NextResponse.json(
      { success: false, error: 'No autenticado', code: 'UNAUTHENTICATED' },
      { status: 401 }
    )
  );
}

/**
 * Límites de los endpoints públicos. POST (escrituras/subidas) es mucho más
 * restrictivo que GET para no castigar la carga normal del formulario.
 * `/api/health` queda sin límite para no romper monitoreo.
 */
function rateLimitPolicy(pathname: string, method: string): RateLimitPolicy | null {
  switch (pathname) {
    case '/api/auth':
      return { limit: 20, windowMs: 5 * 60 * 1000 };
    case '/api/lead-requests':
    case '/api/payment-link':
      return method === 'GET'
        ? { limit: 60, windowMs: 60 * 1000 }
        : { limit: 10, windowMs: 10 * 60 * 1000 };
    case '/api/binance-p2p':
      return { limit: 30, windowMs: 60 * 1000 };
    default:
      return null;
  }
}

/** IP del cliente detrás de Vercel (x-forwarded-for) o proxy inverso. */
function clientAddress(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

function rateLimitedResponse(retryAfter: number) {
  const response = NextResponse.json(
    {
      success: false,
      error: 'Demasiadas solicitudes. Inténtalo de nuevo más tarde.',
      code: 'RATE_LIMITED',
    },
    { status: 429 }
  );
  response.headers.set('Retry-After', String(retryAfter));
  return applyNoStore(response);
}

function enforceRateLimit(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  const policy = rateLimitPolicy(pathname, request.method);
  if (!policy) return null;

  const key = `${request.method}:${pathname}:${clientAddress(request)}`;
  const result = rateLimit(key, policy);
  return result.allowed ? null : rateLimitedResponse(result.retryAfter);
}

/**
 * Proxy de Next.js 16 (antes `middleware`): refresca la sesión de Supabase
 * en cada request y bloquea las rutas /api/* sin sesión válida.
 *
 * El módulo de sesión se importa dinámicamente. Un fallo del módulo NO puede
 * dejar pasar una API protegida: en ese caso se devuelve 401 (fail-closed).
 */
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isApi = pathname.startsWith('/api/');
  // El límite se evalúa antes de refrescar la sesión: una petición bloqueada
  // no debe consumir llamadas a Supabase Auth.
  const limited = enforceRateLimit(request);
  if (limited) return limited;
  try {
    const { updateSession } = await import('@/server/supabase/middleware');
    const response = await updateSession(request);
    return isApi ? applyNoStore(response) : response;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[proxy] Error no controlado al validar la sesión: ${detail}`);
    if (requiresApiAuth(pathname)) return apiUnauthorized();
    const response = NextResponse.next({ request });
    return isApi ? applyNoStore(response) : response;
  }
}

export const config = {
  matcher: [
    /*
     * Ejecutar en todas las rutas excepto estáticos de Next, imágenes y favicon.
     * Las rutas de API también pasan por aquí para refrescar la sesión.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|woff|woff2|ttf)$).*)',
  ],
};
