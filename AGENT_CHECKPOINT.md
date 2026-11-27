# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `VERCEL-FUNCTION-STORAGE` — Diagnóstico y reducción de almacenamiento de funciones en Vercel (9.43 GB / 10 GB)
- **Actualizado:** 2026-11-26T21:16:56-04:00 · **Modelo/agente:** Gemini 4 Hydrogen (Medium)
- **Estado general:** `en_progreso`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Verificar estado Git y crear punto de respaldo | en_progreso | `git status`, rama/commit |
| 2 | Auditar tamaño de funciones serverless (`.next/server`, `node_modules`, `next.config.mjs`, `.vercelignore`, `vercel.json`) | pendiente | diagnóstico de los 9.43 GB |
| 3 | Aplicar optimizaciones (exclusiones de tracing, `.vercelignore`, dependencias/archivos pesados) | pendiente | `next.config.mjs`, `.vercelignore`, etc. |
| 4 | Verificar build, tamaño de `.next/server` / nft y pruebas (`npm test`, `npm run build`) | pendiente | reducción medible |
| 5 | Sincronizar Local -> GitHub -> Vercel y verificar despliegue | pendiente | commit, push, Vercel CLI/check |

## Último paso ejecutado / punto exacto de corte
- **Inicio de tarea:** checkpoint creado antes de auditar o modificar archivos.

## Decisiones clave y contexto
- El límite de 10 GB en Vercel corresponde a "Serverless Function Storage" (acumulación de deployments o tamaño de funciones/tracing por deployment).

## Próximo paso inmediato (Next Action)
- Verificar `git status`, `package.json`, `next.config.mjs`, `.vercelignore`, `vercel.json` y auditar qué pesa en `.next/server` y `node_modules`.
