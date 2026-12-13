import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/server/supabase/middleware', async () => {
  const { NextResponse } = await import('next/server')
  return { updateSession: vi.fn(async () => NextResponse.json({ ok: true })) }
})

import { proxy } from '../../proxy'
import { resetRateLimits } from './rate-limit'

function makeRequest(path: string, ip: string, method = 'POST') {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'x-forwarded-for': ip },
  })
}

describe('proxy — rate limiting de endpoints públicos', () => {
  beforeEach(() => resetRateLimits())

  it('responde 429 al superar el límite de /api/auth', async () => {
    for (let i = 0; i < 20; i += 1) {
      const res = await proxy(makeRequest('/api/auth', '203.0.113.10'))
      expect(res.status).toBe(200)
    }

    const blocked = await proxy(makeRequest('/api/auth', '203.0.113.10'))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(blocked.headers.get('Cache-Control')).toContain('no-store')

    const body = await blocked.json()
    expect(body).toMatchObject({ success: false, code: 'RATE_LIMITED' })
  })

  it('aísla el contador por IP', async () => {
    for (let i = 0; i < 20; i += 1) {
      await proxy(makeRequest('/api/auth', '198.51.100.1'))
    }

    const other = await proxy(makeRequest('/api/auth', '198.51.100.2'))
    expect(other.status).toBe(200)
  })

  it('no limita /api/health', async () => {
    for (let i = 0; i < 50; i += 1) {
      const res = await proxy(makeRequest('/api/health', '203.0.113.20', 'GET'))
      expect(res.status).toBe(200)
    }
  })
})
