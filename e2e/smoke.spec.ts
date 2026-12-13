import { expect, test } from '@playwright/test'

test('la landing renderiza con el título de CrediFlux', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveTitle(/CrediFlux/)
  await expect(page.locator('body')).toBeVisible()
})

test('la respuesta incluye cabeceras de seguridad', async ({ request }) => {
  const response = await request.get('/')
  const headers = response.headers()

  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['x-frame-options']).toBe('SAMEORIGIN')
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(headers['content-security-policy']).toContain("default-src 'self'")
  expect(headers['content-security-policy']).toContain("object-src 'none'")
  expect(headers['x-powered-by']).toBeUndefined()
})

test('/api/health reporta el servicio activo y el estado de Supabase', async ({ request }) => {
  const response = await request.get('/api/health')

  expect(response.ok()).toBeTruthy()

  const body = await response.json()
  expect(body).toMatchObject({ ok: true, service: 'crediflux' })
  expect(typeof body.supabaseConfigured).toBe('boolean')
  expect(body.persistence).toBeTruthy()
  expect(typeof body.timestamp).toBe('string')
})
