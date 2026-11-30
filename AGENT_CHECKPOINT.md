# AGENT_CHECKPOINT — memoria de ejecución

> Reglas completas: `AGENTS.md` → "Checkpoint de ejecución". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-PAGOS-PARCIALES-CARRYOVER` (pagos parciales: cuota actual pagada, remanente arrastrado a siguiente)
- **Actualizado:** 2026-11-30T16:05:00-04:00 · **Modelo/agente:** iceman-free (opencode/iceman-free)
- **Estado general:** `completado`

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Implementar regla en cálculos JS (installment/abono/productFreeAbono/cash interest) | completado | `modules/loans/installment.ts`, `modules/loans/abono.ts` |
| 2 | Actualizar RPC Supabase `register_loan_abono` con carryover | completado | `supabase/migrations/20261130000200_partial_payment_carryover_rpc.sql` aplicada en prod; `supabase/schema.sql` sincronizado |
| 3 | Ajustar UI de pagos para permitir parcial en cuota y mostrar carryover | completado | `app/page.jsx` (monto editable en cuota, preview de carryover/parcial final) |
| 4 | Actualizar/crear pruebas de la regla | completado | `modules/loans/abono.test.ts`, `modules/loans/cash.test.ts`, `app/api/payments/route.test.ts`, `supabase/schema.test.ts` |
| 5 | Suite completa, build, commit, push | completado | 44 archivos / 315 pruebas OK; build Next.js 16.4.6 OK; migración `db push --remote --yes` OK |

## Decisiones clave y contexto
- Regla: pago < cuota actual => cuota actual `Pagada`, remanente = cuota - pago, remanente se suma a la próxima cuota inmediata. Última cuota: si parcial, no marcar `Pagada`, queda `Parcial/Pendiente` con saldo restante.
- `computeProductFreeAbono` ahora delega a `computeAbono` (carryover) en lugar de redistribución pareja, alineado con la regla.
- RPC Supabase reemplazada por migración 20261130000200; mantiene firma/retorno compatible y aplica carryover transaccional con `FOR UPDATE`.
- UI de cuota ya no es read-only: permite monto parcial hasta el monto de la cuota seleccionada y muestra preview del arrastre.

## Próximo paso inmediato (Next Action)
- Ninguno. Verificar en producción registrando un pago parcial en un financiamiento de prueba.