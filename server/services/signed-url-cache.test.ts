import { describe, expect, it } from 'vitest';
import { createSignedUrlCache } from './signed-url-cache';

function makeCache(start = 0, ttlMs = 1000, maxEntries = 2) {
  let current = start;
  const cache = createSignedUrlCache({ ttlMs, maxEntries, now: () => current });
  return { cache, advance: (ms: number) => { current += ms; } };
}

describe('createSignedUrlCache', () => {
  it('devuelve la URL cacheada mientras no expire', () => {
    const { cache, advance } = makeCache();
    cache.set('ref', 'https://signed/1');
    advance(999);
    expect(cache.get('ref')).toBe('https://signed/1');
  });

  it('descarta la entrada al expirar', () => {
    const { cache, advance } = makeCache();
    cache.set('ref', 'https://signed/1');
    advance(1000);
    expect(cache.get('ref')).toBeNull();
    expect(cache.size).toBe(0);
  });

  it('respeta el límite de entradas descartando la más antigua', () => {
    const { cache } = makeCache(0, 1000, 2);
    cache.set('a', 'url-a');
    cache.set('b', 'url-b');
    cache.set('c', 'url-c');
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBe('url-b');
    expect(cache.get('c')).toBe('url-c');
  });

  it('ignora claves o URLs vacías y permite limpiar', () => {
    const { cache } = makeCache();
    cache.set('', 'url');
    cache.set('ref', '');
    expect(cache.size).toBe(0);
    cache.set('ref', 'url');
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
