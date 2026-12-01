-- =============================================================================
-- CrediFlux - Índice para el sondeo de reportes de pago
-- Versión: 2026-12-01
--
-- `GET /api/payment-reports` se ejecuta cada 20 s desde el dashboard y ordena
-- por `created_at desc` filtrando por `user_id`. El índice existente
-- (user_id, status, created_at) no puede resolver ese ORDER BY sin ordenar en
-- memoria. Este índice es adicional, idempotente y no cambia datos ni RLS.
-- =============================================================================

create index if not exists payment_reports_user_created_idx
  on public.payment_reports (user_id, created_at desc);

analyze public.payment_reports;
