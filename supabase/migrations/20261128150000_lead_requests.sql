-- =============================================================================
-- CrediFlux - Solicitudes públicas de financiamiento
-- Versión: 2026-11-28
--
-- El enlace público guarda aquí cada solicitud. La frecuencia de pago NO se
-- captura en el formulario: el administrador la elige al aprobar.
-- RLS estricto por usuario; el insert público se hace con service_role desde
-- el servidor (nunca con la sesión del solicitante).
-- =============================================================================

create table if not exists public.lead_requests (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  name                  text not null check (length(trim(name)) > 0),
  dni                   text not null check (length(trim(dni)) > 0),
  phone                 text,
  address               text,
  product_id            uuid,
  product_name          text,
  quantity              integer not null default 1 check (quantity > 0),
  down_payment          numeric(18, 2) not null default 0 check (down_payment >= 0),
  installment_count     integer not null check (installment_count > 0),
  interest_rate         numeric(18, 2) not null default 0 check (interest_rate >= 0),
  principal             numeric(18, 2) not null default 0 check (principal >= 0),
  estimated_total       numeric(18, 2) not null default 0 check (estimated_total >= 0),
  estimated_installment numeric(18, 2) not null default 0 check (estimated_installment >= 0),
  status                text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada')),
  notes                 text,
  decided_at            timestamptz,
  decided_by            uuid references auth.users (id) on delete set null,
  client_id             uuid,
  loan_id               uuid,
  metadata              jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists lead_requests_user_status_idx
  on public.lead_requests (user_id, status, created_at desc);
create index if not exists lead_requests_dni_idx
  on public.lead_requests (user_id, lower(dni));

drop trigger if exists lead_requests_set_updated_at on public.lead_requests;
create trigger lead_requests_set_updated_at
  before update on public.lead_requests
  for each row execute function public.set_updated_at();

alter table public.lead_requests enable row level security;

drop policy if exists "lead_requests_select_own" on public.lead_requests;
create policy "lead_requests_select_own"
  on public.lead_requests for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "lead_requests_insert_own" on public.lead_requests;
create policy "lead_requests_insert_own"
  on public.lead_requests for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "lead_requests_update_own" on public.lead_requests;
create policy "lead_requests_update_own"
  on public.lead_requests for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "lead_requests_delete_own" on public.lead_requests;
create policy "lead_requests_delete_own"
  on public.lead_requests for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.lead_requests to authenticated;
grant all privileges on public.lead_requests to service_role;
