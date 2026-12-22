-- Egyszer használható jegyek: a pg_cron minden futáskor újat ad, a szerver beváltja (POST /api/cron/minicrm-sync).
create table public.cron_tickets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.cron_tickets enable row level security;
revoke all on public.cron_tickets from anon, authenticated;
grant select, delete on public.cron_tickets to fieldfact_app;
create policy app_all on public.cron_tickets for all to fieldfact_app using (true) with check (true);
