import { beforeEach, describe, expect, it } from 'vitest'
import { rateLimit, resetRateLimits } from './rate-limit'

describe('rateLimit', () => {
  beforeEach(() => resetRateLimits())

  it('permite hasta el límite y bloquea el excedente con Retry-After', () => {
    const policy = { limit: 3, windowMs: 60_000 }
    const start = 1_000_000

    expect(rateLimit('k', policy, start).allowed).toBe(true)
    expect(rateLimit('k', policy, start + 1_000).allowed).toBe(true)
    expect(rateLimit('k', policy, start + 2_000).allowed).toBe(true)

    const blocked = rateLimit('k', policy, start + 3_000)
    expect(blocked.allowed).toBe(false)
    expect(blocked.remaining).toBe(0)
    expect(blocked.retryAfter).toBe(57)
  })

  it('reinicia el contador al terminar la ventana', () => {
    const policy = { limit: 1, windowMs: 10_000 }

    expect(rateLimit('k', policy, 0).allowed).toBe(true)
    expect(rateLimit('k', policy, 5_000).allowed).toBe(false)
    expect(rateLimit('k', policy, 10_000).allowed).toBe(true)
  })

  it('aísla los contadores por clave', () => {
    const policy = { limit: 1, windowMs: 60_000 }

    expect(rateLimit('ip-a', policy, 0).allowed).toBe(true)
    expect(rateLimit('ip-b', policy, 0).allowed).toBe(true)
    expect(rateLimit('ip-a', policy, 1).allowed).toBe(false)
  })

  it('no limita si la política es inválida', () => {
    expect(rateLimit('k', { limit: 0, windowMs: 0 }).allowed).toBe(true)
  })
})
