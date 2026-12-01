/**
 * Caché en memoria de URLs firmadas de Storage.
 *
 * Cada lectura del dashboard firma de nuevo todos los comprobantes, aunque el
 * token anterior siga vigente. Guardar la URL hasta poco antes de su expiración
 * evita repetir la llamada a Supabase Storage en cargas sucesivas.
 *
 * Es deliberadamente pequeño y con expiración: no sustituye a la fuente de
 * verdad ni cachea contenido, sólo tokens de lectura.
 */
export interface SignedUrlCache {
  get(key: string): string | null;
  set(key: string, url: string): void;
  clear(): void;
  readonly size: number;
}

export interface SignedUrlCacheOptions {
  ttlMs: number;
  maxEntries?: number;
  now?: () => number;
}

export function createSignedUrlCache(options: SignedUrlCacheOptions): SignedUrlCache {
  const ttlMs = Math.max(0, Number(options.ttlMs) || 0);
  const maxEntries = Math.max(1, Number(options.maxEntries) || 1);
  const now = options.now || (() => Date.now());
  const store = new Map<string, { url: string; expiresAt: number }>();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= now()) {
        store.delete(key);
        return null;
      }
      return entry.url;
    },

    set(key, url) {
      if (!key || !url) return;
      if (!store.has(key) && store.size >= maxEntries) {
        // Map conserva el orden de inserción: se descarta la entrada más vieja.
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, { url, expiresAt: now() + ttlMs });
    },

    clear() {
      store.clear();
    },

    get size() {
      return store.size;
    },
  };
}
