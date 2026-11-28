# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `LEAD-FORM-PUBLIC-APPROVAL-1`
- **Actualizado:** 2026-11-28T15:37:32-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `en_progreso` (esperando autorización para migración en producción)

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Leer checkpoint y explorar arquitectura | completado | 3 informes de subagentes; guías Next.js leídas |
| 2 | Modelo de persistencia + endpoints | completado | `modules/leads/*`, `server/leads/public-store.ts`, `app/api/lead-requests/route.js`, migración `20261128150000_lead_requests.sql`, whitelist pública, espejo `supabase/schema.sql` |
| 3 | Página pública del formulario + envío validado | completado | `app/solicitar/page.jsx`, `components/leads/LeadForm.tsx`, `components/leads/LeadForm.test.tsx` |
| 4 | Renombrar KPI, mostrar solicitudes y notificación | completado | `app/page.jsx`: KPI "Cobros vencidos y solicitudes", banner, toast por `pendingCount`, copia de enlace |
| 5 | Aprobar/rechazar + alta cliente + modal precargado + frecuencia | completado | `app/page.jsx` (`handleLeadDecision`, `leadId` en payload), `app/api/loans/route.js` (vincula `lead.loanId`) |
| 6 | Pruebas nuevas, suite completa y build | completado | `215/215` tests OK; `npm run build` OK (18 rutas, `/solicitar` y `/api/lead-requests` presentes) |
| 7 | Aplicar migración en Supabase y publicar | en_progreso | CLI linkeada a `vcsfrmmntmljeikidbkh`; dry-run muestra 2 migraciones pendientes; requiere `--yes` (confirmación del usuario) |

## Último paso ejecutado / punto exacto de corte
- **Paso #6** — `npx vitest run` → 215/215; `npm run build` → OK. `npx supabase db push --remote --dry-run` → pendientes `20261126000100_product_installment_rates.sql` y `20261128150000_lead_requests.sql`.

## Decisiones clave y contexto
- `lead.userId` se asigna con `ownerId` del catálogo para que `scopeRecords`/`canAccessRecord` funcionen en modo legado; en Supabase `mapLead`/`leadRow` usan `user_id`.
- Envío público: service_role resolviendo al admin dueño del catálogo; `PATCH` valida sesión/permisos internamente.
- Notificación = toast derivado de incremento de `pendingCount` + banner persistente en el dashboard (no hay colección de notificaciones).
- Rechazo conserva el lead con `status: 'rechazada'`; no crea cliente ni financiamiento.
- `/api/loans` vincula `lead.loanId` cuando el payload trae `leadId`.
- Reglas de dinero publicadas intactas. Árbol publicado = `9dd1e`; todos los cambios actuales sin commitear.
- `SUPABASE_SERVICE_ROLE_KEY` local devuelve 401 en REST; se usa Supabase CLI con access-token para migraciones.

## Próximo paso inmediato (Next Action)
- Obtener confirmación del usuario y ejecutar `npx supabase db push --remote --yes`; luego ofrecer commit/push/deploy si lo solicita.
