-- =============================================================================
-- CrediFlux - Reportes de pago enviados desde el enlace público /pago
-- Versión: 2026-11-30
--
-- El cliente busca por cédula, elige un financiamiento activo y reporta un pago
-- con su comprobante. El administrador lo revisa y lo aprueba o rechaza desde la
-- misma bandeja de solicitudes pendientes.
--
-- RLS estricto por usuario; el insert público se hace con service_role desde el
-- servidor (nunca con la sesión del cliente).
-- =============================================================================

create table if not exists public.payment_reports (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  client_id      uuid,
  client_name    text not null check (length(trim(client_name)) > 0),
  dni            text not null check (length(trim(dni)) > 0),
  loan_id        uuid not null,
  loan_type      text not null check (loan_type in ('producto', 'dinero')),
  product_name   text,
  payment_type   text not null check (payment_type in ('cuota', 'abono', 'interest_only', 'capital')),
  amount         numeric(18, 2) not null check (amount > 0),
  reported_date  date not null default current_date,
  receipt_url    text not null,
  receipt_mime   text,
  status         text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado')),
  notes          text,
  metadata       jsonb not null default '{}'::jsonb,
  decided_at     timestamptz,
  decided_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists payment_reports_user_status_idx
  on public.payment_reports (user_id, status, created_at desc);
create index if not exists payment_reports_loan_idx
  on public.payment_reports (loan_id, created_at desc);

drop trigger if exists payment_reports_set_updated_at on public.payment_reports;
create trigger payment_reports_set_updated_at
  before update on public.payment_reports
  for each row execute function public.set_updated_at();

alter table public.payment_reports enable row level security;

drop policy if exists "payment_reports_select_own" on public.payment_reports;
create policy "payment_reports_select_own"
  on public.payment_reports for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "payment_reports_update_own" on public.payment_reports;
create policy "payment_reports_update_own"
  on public.payment_reports for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "payment_reports_delete_own" on public.payment_reports;
create policy "payment_reports_delete_own"
  on public.payment_reports for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, update, delete on public.payment_reports to authenticated;
grant all privileges on public.payment_reports to service_role;
