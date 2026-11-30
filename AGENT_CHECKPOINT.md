# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PAGO-SIN-COMPROBANTE` (reporte de pago sin comprobante con monto en Bs)
- **Actualizado:** 2026-11-30T15:20:00-04:00 · **Modelo/agente:** iceman-free (opencode/iceman-free)
- **Estado general:** `completado`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Migración: `receipt_url` nullable + `paid_amount_bs` | completado | `supabase/migrations/20261130000150_payment_reports_no_receipt.sql` aplicada en producción (`db push --remote --yes`) |
| 2 | Backend público: aceptar `withoutReceipt` + `paidAmountBs` | completado | `app/api/payment-link/route.js` |
| 3 | Persistencia y mapeo del nuevo campo | completado | `server/payments/reports.ts`, `server/persistence/supabase-store.ts`, `modules/payments/reports.ts` |
| 4 | UI `/pago`: checkbox + input Bs + validación | completado | `app/pago/page.jsx` (checkbox "No cuento con comprobante de pago", input Bs, adjunto oculto al marcar) |
| 5 | Bandeja admin: mostrar Bs y "sin comprobante" | completado | `app/page.jsx` (chip "Sin comprobante", monto Bs, preview deshabilitado sin comprobante, copy del link) |
| 6 | Pruebas de regresión | completado | `app/api/payment-link/route.test.ts`, `app/pago/page.test.jsx` |
| 7 | Suite completa y build | completado | `npm test -- --run`: 44 archivos / 313 pruebas OK; `npm run build`: OK (Next.js 16.4.6) |
| 8 | Commit, push y verificación en producción | completado | commit `a29bd` en `main`; Vercel desplegado; Playwright en `/pago` confirmó checkbox, input Bs visible y adjunto oculto |

## Decisiones clave y contexto
- Checkbox "No cuento con comprobante de pago" junto al botón de adjuntar; al marcarlo se oculta el archivo y se pide **Monto cancelado en bolívares (Bs)** (> 0).
- Sin comprobante se guarda `receipt_url = null` y `paid_amount_bs`; con comprobante el flujo no cambia.
- El admin puede aprobar igualmente: el pago se calcula con el monto USD validado; el monto en Bs queda como referencia en `metadata.reportedAmountBs/reportedWithoutReceipt`.
- El mapper devuelve `receiptUrl: ''` cuando es NULL, de modo que `resolveUploadUrls` y el botón de vista previa lo toleran.
- Producción: https://crediflux-app.vercel.app (deploy desde `main`).

## Próximo paso inmediato (Next Action)
- Ninguno. Tarea completada y desplegada.
