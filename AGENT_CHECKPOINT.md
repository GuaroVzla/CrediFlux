# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PERF-ROUND2` (lecturas dirigidas, caché de URLs firmadas, memoización del dashboard) + pendientes: migración remota e historial server-side
- **Actualizado:** 2026-12-01T00:30:00-04:00 · **Modelo/agente:** DeepSeek V4.1 Flash Free (opencode)
- **Estado general:** `completado`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Lectura acotada de reportes de pago (sondeo 20 s) | completado | `supabase-store.getPaymentReportsForRequest` + `app/api/payment-reports/route.js` |
| 2 | Evitar re-render si el sondeo no cambia | completado | `modules/payments/reports-diff.ts` + `app/page.jsx` |
| 3 | Índice de polling | completado | `supabase/migrations/20261201000100_payment_reports_polling_index.sql` aplicado al remoto (`npx supabase db push --remote --yes`) |
| 4 | Carga diferida de modales de préstamo | completado | `next/dynamic` en `app/page.jsx` |
| 5 | 2.2 Lecturas dirigidas por módulo | completado | `getScopedState(auth, only?)` + `getPartialStateForRequest` en `server/persistence/supabase-store.ts`; GET parciales en endpoints de módulo |
| 6 | 3.1 Caché de URLs firmadas | completado | `server/services/signed-url-cache.ts` + integración en `server/services/uploads.js` |
| 7 | 4.1 Memoización del dashboard | completado | `modules/dashboard/metrics.ts` (`computeDashboardMetrics`) + `useMemo` en `app/page.jsx` |
| 8 | Historial de pagos server-side (paginación/ventana/búsqueda) | completado | `GET /api/payments` con `page`, `pageSize`, `search`, `from/to`, `months`; UI en modal historial con selector de ventana y totales del subconjunto |
| 9 | Pruebas y verificación | completado | 50 archivos / 348 tests; `tsc --noEmit`, `next build`, 3 E2E Playwright OK |

## Decisiones clave y contexto
- `GET /api/payments` sin params mantiene contrato histórico; con params pagina/filtra y devuelve `summary` + `pagination`.
- Historial en el modal usa datos server-side (ventana por meses o todo). La carga inicial del dashboard sigue trayendo `payments` completo para KPIs/otros módulos.
- Migración del índice de polling (`20261201000100`) aplicada al proyecto remoto vinculado (`vcsfrmmntmljeikidbkh`) vía Supabase CLI.

## Próximo paso inmediato (Next Action)
- Ninguno. Si se desea, optimizar más el modal de historial (cargarlo bajo demanda sin depender del `payments` del bootstrap) o añadir índice/consulta para la ventana temporal en DB.
