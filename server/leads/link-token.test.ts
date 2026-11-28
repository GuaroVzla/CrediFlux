import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { createLeadLinkToken, resolveLeadLinkToken, requireLeadLinkOwner, LeadLinkError } from './link-token'

describe('enlaces públicos por usuario', () => {
  it('genera el mismo token para el mismo usuario y distinto para otro', () => {
    const first = createLeadLinkToken('usr_1')
    expect(createLeadLinkToken('usr_1')).toBe(first)
    expect(createLeadLinkToken('usr_2')).not.toBe(first)
  })

  it('recupera el user_id sólo de un token bien firmado', () => {
    const token = createLeadLinkToken('usr_123')
    expect(resolveLeadLinkToken(token)).toBe('usr_123')
    expect(resolveLeadLinkToken(`${token}x`)).toBeNull()
    expect(resolveLeadLinkToken(token.replace(/.$/, 'A'))).toBeNull()
    expect(resolveLeadLinkToken('cf1.bad.signature')).toBeNull()
    expect(resolveLeadLinkToken('')).toBeNull()
  })

  it('requireLeadLinkOwner permite ausencia pero falla con token inválido', () => {
    expect(requireLeadLinkOwner(null)).toBeNull()
    expect(requireLeadLinkOwner('')).toBeNull()
    expect(requireLeadLinkOwner(createLeadLinkToken('usr_9'))).toBe('usr_9')
    expect(() => requireLeadLinkOwner('bad')).toThrow(LeadLinkError)
  })
})
