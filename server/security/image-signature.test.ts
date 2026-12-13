import { describe, expect, it } from 'vitest'
import {
  normalizeImageMime,
  sniffImageMime,
  validateImageBuffer,
} from './image-signature'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])

describe('image-signature', () => {
  it('normaliza image/jpg a image/jpeg', () => {
    expect(normalizeImageMime('image/jpg')).toBe('image/jpeg')
    expect(normalizeImageMime('IMAGE/PNG')).toBe('image/png')
    expect(normalizeImageMime('image/svg+xml')).toBeNull()
    expect(normalizeImageMime('text/html')).toBeNull()
  })

  it('detecta PNG, JPEG y WebP por sus bytes de cabecera', () => {
    expect(sniffImageMime(PNG)).toBe('image/png')
    expect(sniffImageMime(JPEG)).toBe('image/jpeg')
    expect(sniffImageMime(WEBP)).toBe('image/webp')
  })

  it('rechaza contenido que no es imagen aunque declare un MIME permitido', () => {
    const html = new TextEncoder().encode('<script>alert(1)</script>')
    const result = validateImageBuffer(html, 'image/png')
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/no es una imagen/i)
  })

  it('rechaza SVG y tipos declarados no permitidos', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    expect(validateImageBuffer(svg, 'image/svg+xml').ok).toBe(false)
    expect(validateImageBuffer(PNG, 'text/html').ok).toBe(false)
  })

  it('acepta imágenes válidas y devuelve la extensión real', () => {
    expect(validateImageBuffer(PNG, 'image/png')).toEqual({ ok: true, mime: 'image/png', extension: 'png' })
    expect(validateImageBuffer(JPEG, 'image/jpeg')).toEqual({ ok: true, mime: 'image/jpeg', extension: 'jpg' })
    expect(validateImageBuffer(WEBP, 'image/webp')).toEqual({ ok: true, mime: 'image/webp', extension: 'webp' })
  })

  it('deduce el MIME de los bytes cuando el cliente no lo envía', () => {
    expect(validateImageBuffer(PNG, '')).toEqual({ ok: true, mime: 'image/png', extension: 'png' })
  })
})
