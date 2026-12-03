// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeDniKey, resolveApprovedClient } from './client-preselection.js'

describe('client-preselection — cliente a preseleccionar tras aprobar una solicitud', () => {
  const clients = [
    { id: 'cli_other', name: 'Otro', dni: 'V-9.999.999' },
    { id: 'uuid-real', name: 'Ana Pérez', dni: 'V-12.345.678' },
  ]

  it('normaliza la cédula igual que el backend', () => {
    expect(normalizeDniKey('V-12.345.678')).toBe('v12345678')
    expect(normalizeDniKey(null)).toBe('')
  })

  it('usa el id exacto cuando coincide con la lista refrescada', () => {
    expect(resolveApprovedClient({ id: 'cli_1', dni: 'V-1' }, clients)).toBeNull()
    expect(resolveApprovedClient({ id: 'uuid-real', dni: 'V-1' }, clients)?.name).toBe('Ana Pérez')
  })

  it('resuelve el UUID persistido por cédula cuando el id devuelto es cli_*', () => {
    const approved = { id: 'cli_1730000000_1234', name: 'Ana Pérez', dni: 'V-12345678' }

    expect(resolveApprovedClient(approved, clients)?.id).toBe('uuid-real')
  })

  it('acepta la cédula de la solicitud como respaldo', () => {
    expect(resolveApprovedClient({ id: 'cli_nuevo' }, clients, ' V-12.345.678 ')?.id).toBe('uuid-real')
    expect(resolveApprovedClient(null, clients, ' V-12.345.678 ')?.id).toBe('uuid-real')
  })

  it('no inventa coincidencias cuando el cliente aún no está en la lista', () => {
    expect(resolveApprovedClient({ id: 'cli_nuevo', dni: 'V-8.888.888' }, clients)).toBeNull()
    expect(resolveApprovedClient(null, clients)).toBeNull()
  })
})
