import { beforeEach, describe, expect, it, vi } from 'vitest'

const envState = vi.hoisted(() => ({ legacy: false }))
const authMock = vi.hoisted(() => ({ resolveRequestAuth: vi.fn() }))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}))

vi.mock('@/server/auth/request-auth', () => ({
  resolveRequestAuth: authMock.resolveRequestAuth,
}))

vi.mock('@/server/supabase/env', () => ({
  isLegacyAuthAllowed: () => envState.legacy,
}))

import { GET } from './route'

function binanceResponse() {
  return {
    ok: true,
    json: async () => ({
      data: [{ adv: { price: '100', surplusAmount: '10' } }],
    }),
  }
}

describe('/api/binance-p2p', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    envState.legacy = false
    authMock.resolveRequestAuth.mockResolvedValue({ userId: null, supabase: null })
    vi.stubGlobal('fetch', vi.fn(async () => binanceResponse()))
  })

  it('rechaza force=1 sin sesión en producción', async () => {
    const res: any = await GET(new Request('http://localhost/api/binance-p2p?force=1'))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.code).toBe('UNAUTHENTICATED')
    expect(authMock.resolveRequestAuth).toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('permite force=1 con sesión verificada', async () => {
    authMock.resolveRequestAuth.mockResolvedValue({ userId: 'usr_1', supabase: {} })

    const res: any = await GET(new Request('http://localhost/api/binance-p2p?force=1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('no exige sesión en modo legado (dev/test)', async () => {
    envState.legacy = true

    const res: any = await GET(new Request('http://localhost/api/binance-p2p?force=1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(authMock.resolveRequestAuth).not.toHaveBeenCalled()
  })
})
