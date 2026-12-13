/**
 * Rate limiting en memoria para el proxy de Next.js (Edge/Node).
 *
 * Ventana fija por clave (IP + ruta + método). Es una primera barrera contra
 * abuso automatizado de los endpoints públicos (subida de comprobantes, spam de
 * solicitudes, fuerza bruta de login y `force=1` de Binance). En un despliegue
 * multi-instancia cada instancia mantiene su propio contador; si se necesita un
 * límite global, sustituir el Map por un almacén compartido (Vercel KV/Upstash).
 */

export type RateLimitPolicy = {
  /** Peticiones permitidas dentro de la ventana. */
  limit: number;
  /** Duración de la ventana en milisegundos. */
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  /** Segundos hasta que la ventana se reinicie (0 si la petición pasa). */
  retryAfter: number;
};

type Bucket = {
  count: number;
  reset: number;
};

/** Tope defensivo para que un atacante no agote la memoria del proceso. */
const MAX_BUCKETS = 10_000;

const buckets = new Map<string, Bucket>();

function sweep(now: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.reset <= now) buckets.delete(key);
  }
  // Si sigue lleno (tráfico con ventanas largas), liberar la mitad más antigua.
  if (buckets.size >= MAX_BUCKETS) {
    const target = Math.floor(MAX_BUCKETS / 2);
    let removed = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      removed += 1;
      if (removed >= target) break;
    }
  }
}

export function rateLimit(
  key: string,
  policy: RateLimitPolicy,
  now: number = Date.now()
): RateLimitResult {
  const { limit, windowMs } = policy;
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(windowMs) || windowMs <= 0) {
    return { allowed: true, remaining: 0, retryAfter: 0 };
  }

  let bucket = buckets.get(key);
  if (!bucket || bucket.reset <= now) {
    if (buckets.size >= MAX_BUCKETS) sweep(now);
    bucket = { count: 0, reset: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;

  if (bucket.count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000)),
    };
  }

  return { allowed: true, remaining: limit - bucket.count, retryAfter: 0 };
}

/** Sólo para pruebas: limpia todos los contadores. */
export function resetRateLimits() {
  buckets.clear();
}
