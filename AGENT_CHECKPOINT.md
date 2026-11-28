# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `LEAD-LINK-TENANT-UI-1`
- **Actualizado:** 2026-11-28T16:36:21-04:00 · **Modelo/agente:** Big Pickle (OpenCode)
- **Estado general:** `completado` · publicado

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Leer checkpoint, guías Next.js y explorar dashboard/API/RLS actuales | completado | 3 informes de subagentes; guías `route-handlers.md` y `server-and-client-components.md` leídas |
| 2 | Definir token único por usuario y resolverlo en el formulario público + API | completado | `server/leads/link-token.ts`, `app/api/lead-link/route.js`, `server/leads/public-store.ts`, `/api/lead-requests` |
| 3 | Agregar botón "Link de Solicitud y Pagos" con modal y copia al portapapeles | completado | `app/page.jsx` |
| 4 | Refactorizar UI pública compacta y aplicar desglose DINERO exacto + nota de fechas | completado | `app/solicitar/page.jsx`, `components/leads/LeadForm.tsx`, `modules/leads/lead-request.ts` |
| 5 | Ajustar pruebas, correr suite y build | completado | `npx vitest run`: 35/35 archivos, 238/238 pruebas OK; `npm run build` OK |
| 6 | Commit/push/deploy y verificación en producción multi-usuario | completado | Commit `1d57a` pusheado; Vercel `dpl_Bh9wjr91nZXhHbWqmbEAtPxRdUcm` READY en `https://crediflux-app.vercel.app`; UI móvil y aislamiento verificados |

## Último paso ejecutado / punto exacto de corte
- Verificación en producción: UI móvil (390×844) con `?ref=` válido mostró cantidad 3, `$0.15` interés/cuota, `$3.00` base, `$3.30` total, `$1.65` cuota, nota de vencimientos y `errors: []`.
- Aislamiento: dos tokens de usuarios distintos devolvieron catálogos disjuntos (solo productos propios; token inválido → HTTP 400). Sin solicitudes de prueba enviadas a producción.

## Decisiones clave y contexto
- **Cálculo DINERO confirmado por el usuario:** tasa por período. Interés por cuota = capital × %; total de intereses = interés por cuota × cuotas; total = capital + intereses − abono. Ej. $1,000 al 5% en 2 cuotas => $50/cuota, $100 intereses, $1,100 total.
- Token HMAC determinista `cf1.<base64url(user_id)>.<firma>` en `/solicitar?ref=...`; sin migración. Secreto: `LEAD_LINK_SECRET` → `SESSION_SIGNING_SECRET` → `SETTINGS_ENCRYPTION_KEY`.
- `getPublicLeadCatalog({ownerId})` valida perfil activo y filtra productos por dueño; `insertPublicLead(lead,{ownerId})` escribe con ese dueño (service_role/RLS intacto).
- Sin `ref`, el flujo legado queda igual (primer administrador activo) para no romper el enlace ya publicado.
- El botón nuevo va junto a "Nuevo Financiamiento" en el tab Financiamientos y abre un modal con la URL + botón "Copiar"/"Copiado".
- Se agregó `.env.example` con `LEAD_LINK_SECRET` opcional; rotarlo invalida los enlaces ya compartidos.
- Scripts temporales de verificación y el archivo de entorno de producción descargado fueron eliminados tras validar.

## Próximo paso inmediato (Next Action)
- Ninguno: tarea cerrada. Si llega una petición nueva, crear un ID de tarea distinto en este archivo antes de tocar código.
