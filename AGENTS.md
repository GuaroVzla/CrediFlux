<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Checkpoint de ejecución (reanudación entre sesiones/modelos)

**Fuente de verdad:** `AGENT_CHECKPOINT.md` en la raíz del repo. Leerlo siempre antes de analizar o editar código.

### Guardar progreso (durante la tarea)
1. Al recibir una tarea compleja, crear/actualizar `AGENT_CHECKPOINT.md` **antes** de tocar código: ID de tarea, fecha/hora ISO 8601, modelo/agente actual y plan en pasos atómicos con estado `completado` | `en_progreso` | `pendiente` | `bloqueado`.
2. Tras cada subtarea completada —o antes de cerrar un bloque largo o si se agotan los tokens/contexto— actualizar el archivo: último paso ejecutado con el artefacto exacto (archivo, función, endpoint, migración o prueba), decisiones clave y un único **Próximo paso inmediato**.
3. Mantener el checkpoint conciso: sin logs, diffs ni relleno. Si algo se bloquea, marcar `bloqueado` y anotar el impedimento; no registrar avances que no ocurrieron.

### Reanudar con `continuar` / `continua` (o "retoma", "reanuda", "sigue")
1. **Primero** leer `AGENT_CHECKPOINT.md`; no reescanear el repo ni rehacer pasos `completado`.
2. Resumir en 1-2 líneas el punto exacto donde se cortó (último paso + artefacto) y el estado del plan.
3. Ejecutar de inmediato el **Próximo paso inmediato**; apoyarse en "Decisiones clave y contexto" en vez de volver a deducirlas.
4. Actualizar el checkpoint con la nueva fecha/hora y el modelo/agente que ejecuta ahora, marcando el paso realizado como `completado`.
5. Si el ID de tarea del checkpoint no coincide con la petición o está en `IDLE`, preguntar qué tarea retomar en lugar de adivinar.
