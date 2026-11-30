# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PAGO-SIN-COMPROBANTE` (reporte de pago sin comprobante con monto en Bs)
- **Actualizado:** 2026-11-30T15:15:00-04:00 · **Modelo/agente:** Big Pickle (opencode/big-pickle)
- **Estado general:** `en_progreso`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Migración: `receipt_url` nullable + `paid_amount_bs` | completado | `supabase/migrations/20261130000150_payment_reports_no_receipt.sql` aplicada en producción |
| 2 | Backend público: aceptar `withoutReceipt` + `paidAmountBs` | completado | `app/api/payment-link/route.js` |
| 3 | Persistencia y mapeo del nuevo campo | completado | `server/payments/reports.ts`, `server/persistence/supabase-store.ts`, `modules/payments/reports.ts` |
| 4 | UI `/pago`: checkbox + input Bs + validación | completado | `app/pago/page.jsx` |
| 5 | Bandeja admin: mostrar Bs y "sin comprobante" | completado | `app/page.jsx` |
| 6 | Pruebas de regresión | completado | `/api/payment-link` (sin Bs y con Bs) y `/pago` (envío sin comprobante); 17 pruebas OK en los 3 archivos |
| 7 | Suite completa y build | en_progreso | — |
| 8 | Commit, push y verificación en producción | pendiente | — |

## Decisiones clave y contexto
- Checkbox "No cuento con comprobante de pago" junto al botón de adjuntar; al marcarlo se oculta el archivo y se pide **Monto cancelado en bolívares (Bs)** (> 0).
- Sin comprobante se guarda `receipt_url = null` y `paid_amount_bs`; con comprobante el flujo no cambia.
- El admin puede aprobar igualmente: el pago se calcula con el monto USD validado; el monto en Bs queda como referencia en `metadata.reportedAmountBs`.
- El mapper devuelve `receiptUrl: ''` cuando es NULL, de modo que `resolveUploadUrls` y el botón de vista previa lo toleran.
- Task previa `CREDIFLUX-PAGO-LOOKUP-DNI-PREFIX` completada (commit `aca40`).

## Próximo paso inmediato (Next Action)
- Ejecutar `npm test -- --run` y `npm run build`; luego commit/push (Vercel despliega desde `main`).
