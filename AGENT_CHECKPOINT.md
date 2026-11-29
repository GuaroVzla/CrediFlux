# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-OPERATING-CAPITAL-KPI-3` (chip "E-commerce" y e-commerce solo aporta pérdidas: `min(0, ganancia neta)`)
- **Actualizado:** 2026-11-29T11:52:29-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `completado` (commit, push y deploy en producción ejecutados a petición del usuario)

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Leer checkpoint, docs de Next.js y ubicar el helper, el KPI y las invariantes | completado | `05-server-and-client-components.md`; `operating-capital.ts:60-72`; `page.jsx:2485-2512,2660-2675,2861,2874-2879`; `page.test.ts:151-175` |
| 2 | Limitar el componente e-commerce a `min(0, ganancia neta)` en helper y pruebas | completado | `operating-capital.ts`: `Math.min(0, signed(...))`; `.test.ts`: utilidad → 0, pérdida conservada (8 casos) |
| 3 | Renombrar chip a "E-commerce" y ajustar descripciones de fórmula en `page.jsx` | completado | chip "E-commerce" (gris con 0, rojo con pérdida); textos "e-commerce solo si hay pérdida" en KPI y bloque de capital |
| 4 | Actualizar invariantes, correr `npm test` + `npm run build`, cerrar checkpoint | completado | `npm test`: 40/40 archivos, 292/292 pruebas OK; `npm run build` OK (Next 16.4.6) |

## Último paso ejecutado / punto exacto de corte
- Deploy verificado en producción: el push de `ec8bc` disparó el deployment de Vercel, el check `Vercel` terminó en `success` y `/api/health` responde `ok: true` en ambos dominios.

## Commit / push / deploy
- Commit `ec8bc`: `feat: ajustar capital operativo y consolidar flujos pendientes` (31 archivos). Push `d7440..ec8bc  main -> main` OK.
- Vercel (integración GitHub, proyecto `crediflux-app`): commit `ec8bcb8ce98a22eacf104482cc44802fc36517ce` → deployment `FeAwWc6zBPeV3EWU2wJqwQtqxiWn`, estado `Deployment has completed`.
- Verificación: `GET https://crediflux-app.vercel.app/` → 200; `/api/health` → `ok: true`, `mode: supabase`, `encryptionAtRest: true`; alias secundario `proyectoricardo.vercel.app` también saludable.

## Decisiones clave y contexto
- Fórmula final: `disponible = netCapital − max(0, desembolsos − recuperaciones) − inventario + min(0, Σ ventas USD − Σ compras USD)`.
- Se mantiene `Σ ventas − Σ compras` (equivalente a `grossNetUSD`), sin restar `assignedCapital` (ya está en `netCapital`; sería doble conteo).
- Insumos acumulados, sin filtro de período. `netCapital` intacto para ROI y límite de retiros.
- Etiqueta visible exacta: **E-commerce** (sin "Ganancia"). Colores: rojo con pérdida, gris con 0.
- No se hicieron cambios nuevos en Supabase durante el deploy; las migraciones pendientes ya estaban aplicadas previamente.

## Archivos modificados en esta tarea
- `modules/capital/operating-capital.ts`, `modules/capital/operating-capital.test.ts`, `app/page.jsx`, `app/page.test.ts`, `AGENT_CHECKPOINT.md`.

## Próximo paso inmediato (Next Action)
- Ninguno: tarea cerrada, pusheada y desplegada. Si el usuario lo pide: otro ajuste de fórmula.
