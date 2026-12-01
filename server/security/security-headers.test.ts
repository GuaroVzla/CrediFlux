import { describe, expect, it } from 'vitest'
import nextConfig from '../../next.config.mjs'

/**
 * Regresión de endurecimiento HTTP. Si alguien elimina `headers()` o
 * `poweredByHeader`, la app vuelve a exponer cabeceras inseguras sin que
 * ninguna prueba funcional lo detecte.
 */
describe('next.config — cabeceras de seguridad', () => {
  it('oculta la firma del framework', () => {
    expect(nextConfig.poweredByHeader).toBe(false)
  })

  it('aplica cabeceras de endurecimiento a todas las rutas', async () => {
    const rules = await nextConfig.headers()
    const all = rules.find((rule: { source: string }) => rule.source === '/:path*')
    expect(all).toBeDefined()

    const headers = Object.fromEntries(
      all.headers.map((header: { key: string; value: string }) => [header.key, header.value]),
    )

    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['X-Frame-Options']).toBe('SAMEORIGIN')
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['Permissions-Policy']).toContain('camera=()')
    expect(headers['Strict-Transport-Security']).toContain('max-age=')
  })
})
