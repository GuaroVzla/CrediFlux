# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PAGO-LOOKUP-DNI-PREFIX` (la búsqueda en reporte de pago no encontraba clientes con cédula guardada sin `V-`)
- **Actualizado:** 2026-11-30T13:10:00-04:00 · **Modelo/agente:** Big Pickle (opencode/big-pickle)
- **Estado general:** `completado`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Reproducir y diagnosticar con datos reales de Supabase | completado | Cliente `maria perozo` con `dni = "25635569"` (sin prefijo) y préstamo activo; `normalizeDni` conservaba la `v` y no coincidía con `V-25.635.569` |
| 2 | Agregar prueba de regresión | completado | `server/payments/reports.test.ts` (falla sin el fix, pasa con él) |
| 3 | Comparar cédulas solo por dígitos en `lookupClientForPayment` | completado | `server/payments/reports.ts` usa `digitsOnly` de `shared/lib/contact-masks.js` |
| 4 | Validar con la API local y datos reales | completado | `/api/payment-link` devuelve `found: true` y el préstamo con sus cuotas |
| 5 | Ejecutar tests y build | completado | 44 archivos / 310 pruebas OK; build Next.js 16.4.6 OK |
| 6 | Commit, push y verificación en producción | completado | commit `aca40`; producción `found: true` para `V-25.635.569` |

## Decisiones clave y contexto
- La causa no era RLS ni el tenant: el cliente y el préstamo pertenecen al admin `47c75765-…` dueño del token.
- Datos legados/migrados guardan la cédula sin `V-`; los nuevos usan `formatDni`. Comparar por dígitos unifica ambos formatos.
- El POST de reportes usa la misma función, así que también queda corregido.
- Los montos del préstamo de prueba son coherentes con el diseño de préstamos de dinero: 2 cuotas de interés de $5 (5% por período) y capital pendiente de $100.
- Task previa `CREDIFLUX-PAGO-DNI-MASK` completada (commit `4857f`).

## Próximo paso inmediato (Next Action)
- Ninguno. Si otro cliente no aparece, revisar que su registro tenga `is_active = true` y un préstamo con cuotas pendientes.
