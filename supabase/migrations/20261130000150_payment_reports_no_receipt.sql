-- =============================================================================
-- CrediFlux - Reportes de pago sin comprobante
-- Versión: 2026-11-30
--
-- Un cliente puede reportar un pago sin adjuntar el comprobante. En ese caso
-- sólo declara el monto cancelado en bolívares, que el administrador usa como
-- referencia al revisar el reporte.
-- =============================================================================

-- El comprobante pasa a ser opcional.
alter table public.payment_reports
  alter column receipt_url drop not null;

-- Monto que el cliente declara haber cancelado en bolívares.
alter table public.payment_reports
  add column if not exists paid_amount_bs numeric(18, 2);

alter table public.payment_reports
  drop constraint if exists payment_reports_paid_amount_bs_check;
alter table public.payment_reports
  add constraint payment_reports_paid_amount_bs_check
  check (paid_amount_bs is null or paid_amount_bs > 0);

comment on column public.payment_reports.receipt_url is
  'Referencia del comprobante; NULL cuando el cliente reporta sin comprobante.';
comment on column public.payment_reports.paid_amount_bs is
  'Monto cancelado en bolívares declarado por el cliente (referencia de revisión).';
