# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PERINSTALLMENT-FIX-1` (incluye commit/push de todas las tareas pendientes)
- **Actualizado:** 2026-11-29T00:45:00-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `completado` (commit y push realizados; deploy no solicitado)

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Diagnosticar cálculo incorrecto de "Valor estimado por cuota" en Nuevo financiamiento (dinero) | completado | perInstallment = remainingAmount / cuotas daba $416.67 en lugar de $250 |
| 2 | Corregir perInstallment para dinero: mostrar interés por cuota (base × tasa) | completado | `app/page.jsx:7473` - condicional isCashDraft |
| 3 | Ejecutar pruebas y build | completado | `npm test`: 37/37, 251/251 OK; `npm run build` OK |

## Último paso ejecutado / punto exacto de corte
- Corregido `app/page.jsx`: `perInstallment` ahora usa `base * (rate / 100)` cuando `isCashDraft` es true (dinero), mostrando solo el interés por cuota. Para productos se mantiene `remainingAmount / remainingInstallments`.
- Con los valores del usuario (base $1,000, tasa 25%, 6 cuotas, dinero): perInstallment = $250.00 × 6.

## Decisiones clave y contexto
- Opción elegida (2 del usuario): "Valor estimado por cuota" muestra solo el interés por cuota en dinero, no el total dividido por cuotas.
- Para productos físicos no hay cambio: sigue mostrando total restante / cuotas restantes.
- No se necesitaron cambios en LoanCreateModal.tsx (recibe perInstallment como prop).

## Archivos modificados
- `app/page.jsx`: cálculo de perInstallment condicional por tipo de financiamiento

## Commit / publicación
- Commit `2b775` en `main`: `fix: flujo de solicitudes, KPI reactivo, montos e inventario` (16 archivos, 393 inserciones / 87 eliminaciones).
- Commit `e290e`: `docs: actualizar checkpoint con commit y push`.
- Push a `https://github.com/GuaroVzla/CrediFlux.git` OK: `aefbd..e290e  main -> main`.
- Deploy en Vercel **completado**: commit `e290e8ba` → deployment `dpl_7ehNHfzU2iVMQRVRYY1zcDSzBi7A` (`crediflux-qlzl4ln7u-oswaldo-serrano.vercel.app`), estado `READY`, alias `crediflux-app.vercel.app` y `proyectoricardo.vercel.app`.
- GitHub Check `Vercel`: `success` ("Deployment has completed").
- `GET https://crediflux-app.vercel.app/api/health`: `ok: true`, `mode: supabase`, `encryptionAtRest: true`.

## Próximo paso inmediato (Next Action)
- Ninguno: tarea cerrada, commiteada, pusheada y desplegada en producción. Si se solicita una corrección nueva, crear un ID de tarea nuevo.
