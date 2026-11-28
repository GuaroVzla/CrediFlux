# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `LEAD-FORM-QUANTITY-DINERO-1`
- **Actualizado:** 2026-11-28T15:48:28-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `en_progreso`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Leer checkpoint y revisar formulario/API/helpers actuales | completado | Guía Next.js `route-handlers.md` leída |
| 2 | Agregar `quantity` a validación, estimado y persistencia de solicitudes | completado | `modules/leads/lead-request.ts`, `app/api/lead-requests/route.js` |
| 3 | Mostrar campo "Cantidad" en `LeadForm` para productos DINERO y recalcular resumen | completado | `components/leads/LeadForm.tsx` |
| 4 | Ajustar pruebas, correr suite y build | en_progreso | 3 archivos de prueba ajustados; 24/24 pruebas focales OK |
| 5 | Commit/push/deploy y verificación en producción | pendiente | — |

## Último paso ejecutado / punto exacto de corte
- `npx vitest run modules/leads/lead-request.test.ts app/api/lead-requests/route.test.ts components/leads/LeadForm.test.tsx`: 24/24 OK.

## Decisiones clave y contexto
- El usuario reportó que falta el control de **Cantidad** en `/solicitar` para productos tipo DINERO.
- `principal = costPrice × quantity`; interés simple sobre ese principal; abono se compara contra el principal multiplicado.
- El campo se muestra sólo si `product.isCash === true`; la API valida entero ≥ 1 y ≤ `stock` para cualquier producto.
- `quantity` se guarda en `lead.quantity` y ya se precarga en el modal de financiamiento desde `app/page.jsx`.
- La columna `quantity` ya existe en Supabase; no requiere migración nueva.

## Próximo paso inmediato (Next Action)
- Ejecutar `npx vitest run` completo y `npm run build`; luego commit/push, deploy y verificación en `/solicitar`.
