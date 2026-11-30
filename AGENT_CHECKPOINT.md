# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PAGO-LOOKUP-DNI-PREFIX` (la búsqueda en reporte de pago no encontraba clientes con cédula guardada sin `V-`)
- **Actualizado:** 2026-11-30T13:05:00-04:00 · **Modelo/agente:** Big Pickle (opencode/big-pickle)
- **Estado general:** `en_progreso`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Reproducir y diagnosticar con datos reales de Supabase | completado | Cliente `maria perozo` tiene `dni = "25635569"` (sin prefijo) y préstamo activo con 2 cuotas; `normalizeDni` conservaba la `v` y no coincidía con `V-25.635.569` |
| 2 | Agregar prueba de regresión | completado | `server/payments/reports.test.ts` (falla sin el fix, pasa con él) |
| 3 | Comparar cédulas solo por dígitos en `lookupClientForPayment` | completado | `server/payments/reports.ts` usa `digitsOnly` de `shared/lib/contact-masks.js` |
| 4 | Validar con la API local y datos reales | completado | `/api/payment-link` ahora devuelve `found: true` y el préstamo con sus cuotas |
| 5 | Ejecutar tests y build | completado | 44 archivos / 310 pruebas OK; build Next.js 16.4.6 OK |
| 6 | Commit, push y verificación en producción | en_progreso | — |

## Decisiones clave y contexto
- La causa no era RLS ni el tenant: el cliente y el préstamo pertenecen al admin `47c75765-…` dueño del token.
- Datos legados/migrados guardan la cédula sin `V-`; los nuevos usan `formatDni`. Comparar por dígitos unifica ambos formatos.
- El POST de reportes usa la misma función, así que también queda corregido.
- Task previa `CREDIFLUX-PAGO-DNI-MASK` completada (commit `4857f`, deploy `crediflux-lm7cfecsf…`).

## Próximo paso inmediato (Next Action)
- Confirmar `npm test -- --run` y `npm run build`, luego commit/push (Vercel despliega desde `main`).
