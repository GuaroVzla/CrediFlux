# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-OPERATING-CAPITAL-KPI-3` (chip "E-commerce" y e-commerce solo aporta pérdidas: `min(0, ganancia neta)`)
- **Actualizado:** 2026-11-29T11:32:11-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `completado` (commit y push ejecutados a petición del usuario; sin deploy)

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Leer checkpoint, docs de Next.js y ubicar el helper, el KPI y las invariantes | completado | `05-server-and-client-components.md`; `operating-capital.ts:60-72`; `page.jsx:2485-2512,2660-2675,2861,2874-2879`; `page.test.ts:151-175` |
| 2 | Limitar el componente e-commerce a `min(0, ganancia neta)` en helper y pruebas | completado | `operating-capital.ts`: `Math.min(0, signed(...))`; `.test.ts`: utilidad → 0, pérdida conservada (8 casos) |
| 3 | Renombrar chip a "E-commerce" y ajustar descripciones de fórmula en `page.jsx` | completado | chip "E-commerce" (gris con 0, rojo con pérdida); textos "e-commerce solo si hay pérdida" en KPI y bloque de capital |
| 4 | Actualizar invariantes, correr `npm test` + `npm run build`, cerrar checkpoint | completado | `npm test`: 40/40 archivos, 292/292 pruebas OK; `npm run build` OK (Next 16.4.6) |

## Último paso ejecutado / punto exacto de corte
- KPI ajustado: "Capital operativo disponible" descuenta e-commerce sólo cuando hay pérdida; con utilidad el componente es `$0.00` y el chip se muestra en gris. El usuario pidió commit y push de todo el trabajo pendiente.

## Decisiones clave y contexto
- Fórmula final: `disponible = netCapital − max(0, desembolsos − recuperaciones) − inventario + min(0, Σ ventas USD − Σ compras USD)`.
- Se mantiene `Σ ventas − Σ compras` (equivalente a `grossNetUSD`), sin restar `assignedCapital` (ya está en `netCapital`; sería doble conteo).
- Insumos acumulados, sin filtro de período. `netCapital` intacto para ROI y límite de retiros.
- Etiqueta visible exacta: **E-commerce** (sin "Ganancia"). Colores: rojo con pérdida, gris con 0.
- No se hicieron cambios en Supabase ni commit/push/deploy.

## Archivos modificados en esta tarea
- `modules/capital/operating-capital.ts`, `modules/capital/operating-capital.test.ts`, `app/page.jsx`, `app/page.test.ts`, `AGENT_CHECKPOINT.md`.

## Próximo paso inmediato (Next Action)
- Ninguno: tarea cerrada. Si el usuario lo pide: commit/push/deploy u otro ajuste de fórmula.
