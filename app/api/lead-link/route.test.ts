import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getStateForRequest: vi.fn(),
  checkWritePermission: vi.fn(),
  getRequestUser: vi.fn(),
  normalizeDashboardState: vi.fn(),
}))

vi.mock('server-only', () => ({}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}))

vi.mock('@/modules/leads/service', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    getStateForRequest: mocks.getStateForRequest,
    checkWritePermission: mocks.checkWritePermission,
    getRequestUser: mocks.getRequestUser,
    normalizeDashboardState: mocks.normalizeDashboardState,
  }
})

import { GET, dynamic } from './route'
import { resolveLeadLinkToken } from '@/server/leads/link-token'

describe('/api/lead-link', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getStateForRequest.mockResolvedValue({ users: [] })
    mocks.checkWritePermission.mockReturnValue({ allowed: true, user: { id: 'usr_1', role: 'user' }, isAdmin: false })
    mocks.getRequestUser.mockReturnValue({ id: 'usr_1', role: 'user' })
  })

  it('es dinámico y devuelve un token verificable del usuario autenticado', async () => {
    expect(dynamic).toBe('force-dynamic')
    const res: any = await GET(new Request('http://localhost/api/lead-link'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(resolveLeadLinkToken(body.token)).toBe('usr_1')
    expect(body.path).toMatch(/^\/solicitar\?ref=/)
    expect(body.shortPath).toMatch(/^\/solicitud\?ref=/)
    expect(body.paymentPath).toMatch(/^\/pago\?ref=/)
  })

  it('bloquea a usuarios sin permiso', async () => {
    mocks.checkWritePermission.mockReturnValue({ allowed: false, user: null, error: 'No autenticado' })
    const res: any = await GET(new Request('http://localhost/api/lead-link'))
    expect(res.status).toBe(403)
  })
})
