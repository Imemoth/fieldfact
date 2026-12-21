-- FieldFact alapséma (Supabase / Postgres). Leírás: docs/VERCEL-SUPABASE.md
--
-- Hozzáférés három szinten:
--   * anon: semmi. Az ügyféllinkes foglalás is a szerveren (/api) keresztül megy.
--   * authenticated (böngésző): olvasás RLS szerint; írás csak a törzsadatokra, oszlopszintű joggal.
--   * fieldfact_app (Vercel-függvények): minden üzleti írás; saját, minimális jogú adatbázis-szerepkör.

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------- munkatársak
create table public.users (
  id text primary key default gen_random_uuid()::text,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  display_name text not null,
  email text,
  roles text[] not null default '{}' check (roles <@ array['admin', 'dispatcher', 'technician', 'viewer']),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.users is 'Munkatársak. auth_user_id üres, amíg a munkatárs nem állított be jelszót (vagy nincs e-mail-címe).';
create unique index users_email_key on public.users (lower(email)) where email is not null and email <> '';

create table public.technicians (
  id text primary key references public.users (id) on delete cascade,
  display_name text not null,
  active boolean not null default true,
  is_technician boolean not null default true,
  area_ids text[] not null default '{}',
  skill_ids text[] not null default '{}',
  working_hours jsonb not null default '{}',
  absences jsonb not null default '[]',
  minicrm_user_id text not null default '',
  home_town text,
  home_geo jsonb,
  updated_at timestamptz not null default now()
);
create unique index technicians_minicrm_user_key on public.technicians (minicrm_user_id) where minicrm_user_id <> '';

-- ---------------------------------------------------------------- beállítások
create table public.skills (
  id text primary key default gen_random_uuid()::text,
  name text not null check (char_length(name) between 1 and 80)
);
create table public.areas (
  id text primary key default gen_random_uuid()::text,
  name text not null check (char_length(name) between 1 and 80),
  postal_codes text[] not null default '{}' check (cardinality(postal_codes) <= 500)
);
create table public.services (
  id text primary key default gen_random_uuid()::text,
  name text not null check (char_length(name) between 1 and 200),
  duration_minutes integer not null check (duration_minutes between 15 and 600),
  travel_buffer_minutes integer not null default 0 check (travel_buffer_minutes between 0 and 240),
  required_skill_ids text[] not null default '{}',
  active boolean not null default true,
  source text
);

-- ---------------------------------------------------------------- ügyféltörzs
create table public.customers (
  id text primary key default gen_random_uuid()::text,
  name text not null check (name <> ''),
  tax_number text not null default '',
  notes text not null default '',
  search_text text not null default '',
  source text,
  updated_at timestamptz not null default now()
);
create table public.sites (
  id text primary key default gen_random_uuid()::text,
  customer_id text not null references public.customers (id),
  customer_name text not null default '',
  name text not null check (name <> ''),
  postal_code text not null default '',
  city text not null default '',
  street text not null default '',
  access_notes text not null default '',
  search_text text not null default '',
  source text,
  geo jsonb,
  geo_status text check (geo_status in ('ok', 'manual', 'not_found')),
  geo_query text,
  geo_label text,
  geo_at timestamptz,
  updated_at timestamptz not null default now()
);
create index sites_customer_idx on public.sites (customer_id);
create table public.contacts (
  id text primary key default gen_random_uuid()::text,
  customer_id text not null references public.customers (id),
  name text not null check (name <> ''),
  email text not null default '',
  phone text not null default '',
  role text not null default ''
);
create index contacts_customer_idx on public.contacts (customer_id);

-- ---------------------------------------------------------------- munkaszervezés
create table public.work_orders (
  id text primary key default gen_random_uuid()::text,
  number text not null unique,
  status text not null check (status in ('unscheduled', 'scheduled', 'in_progress', 'completed', 'cancelled')),
  customer_id text not null references public.customers (id),
  site_id text not null references public.sites (id),
  service_id text not null references public.services (id),
  contact_id text references public.contacts (id),
  description text not null default '',
  snapshot jsonb not null,
  active_visit_id text,
  active_visit_start timestamptz,
  active_technician_id text references public.technicians (id),
  active_technician_name text,
  access_technician_ids text[] not null default '{}',
  started_technician_ids text[] not null default '{}',
  visit_count integer not null default 0,
  booking_link_expires_at timestamptz,
  external jsonb,
  created_at timestamptz not null default now(),
  created_by text,
  created_by_name text not null default '',
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  updated_at timestamptz not null default now(),
  -- Aktív kiszállása pontosan az ütemezett / folyamatban lévő munkának van.
  constraint work_orders_active_visit check ((status in ('scheduled', 'in_progress')) = (active_visit_id is not null))
);
create index work_orders_created_idx on public.work_orders (created_at desc);
create index work_orders_site_idx on public.work_orders (site_id, created_at desc);
create index work_orders_customer_idx on public.work_orders (customer_id, created_at desc);
create index work_orders_service_idx on public.work_orders (service_id);
create index work_orders_contact_idx on public.work_orders (contact_id);
create index work_orders_active_tech_idx on public.work_orders (active_technician_id);
create index work_orders_access_idx on public.work_orders using gin (access_technician_ids);
create index work_orders_external_project_idx on public.work_orders ((external ->> 'projectId')) where external is not null;
create index work_orders_updated_idx on public.work_orders (updated_at);

create table public.visits (
  id text primary key default gen_random_uuid()::text,
  work_order_id text not null references public.work_orders (id) on delete cascade deferrable initially deferred,
  work_order_number text not null,
  site_id text not null references public.sites (id),
  customer_id text not null references public.customers (id),
  postal_code text not null default '',
  technician_id text not null references public.technicians (id),
  technician_name text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  travel_buffer_minutes integer not null default 0,
  local_date date not null,
  status text not null check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  outcome text check (outcome in ('done', 'followup_required')),
  started_at timestamptz,
  finished_at timestamptz,
  work_done text,
  customer_note text,
  internal_note text,
  followup_reason text,
  snapshot jsonb not null,
  previous_visits jsonb not null default '[]',
  source text,
  created_at timestamptz not null default now(),
  created_by jsonb,
  cancelled_at timestamptz,
  cancelled_by jsonb,
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index visits_tech_day_idx on public.visits (technician_id, local_date) where status <> 'cancelled';
create index visits_day_idx on public.visits (local_date);
create index visits_start_idx on public.visits (start_at);
create index visits_tech_start_idx on public.visits (technician_id, start_at);
create index visits_work_order_idx on public.visits (work_order_id);
create index visits_site_idx on public.visits (site_id, start_at desc);
create index visits_customer_idx on public.visits (customer_id);
-- Egy munkalapnak egyszerre legfeljebb egy élő kiszállása lehet.
create unique index visits_one_active_per_work_order on public.visits (work_order_id) where status in ('scheduled', 'in_progress');

create table public.events (
  id text primary key default gen_random_uuid()::text,
  -- Szándékosan nincs idegen kulcs: a napló a munkalap törlése után is megmarad.
  work_order_id text,
  site_id text,
  customer_id text,
  visit_id text,
  type text not null,
  message text not null,
  at timestamptz not null default now(),
  actor jsonb not null,
  data jsonb
);
create index events_work_order_idx on public.events (work_order_id, at);
create index events_site_idx on public.events (site_id, at desc);

-- ---------------------------------------------------------------- csak szerveroldali táblák
create table public.booking_links (
  id text primary key,
  work_order_id text not null references public.work_orders (id) on delete cascade,
  contact_email text not null default '',
  contact_name text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by jsonb
);
comment on column public.booking_links.id is 'A link tokenjének SHA-256 lenyomata; a nyers token sehol nincs tárolva.';
create index booking_links_work_order_idx on public.booking_links (work_order_id);

create table public.setup_tokens (
  id text primary key,
  user_id text not null references public.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
comment on table public.setup_tokens is 'Egyszer használható jelszóbeállító linkek (a token SHA-256 lenyomata).';
create index setup_tokens_user_idx on public.setup_tokens (user_id);

create table public.signup_allowlist (
  id text primary key,
  expires_at timestamptz not null
);
comment on table public.signup_allowlist is 'Egyszeri, percekig élő engedély belépési fiók létrehozására (e-mail-cím); a private.block_public_signup trigger használja fel.';

create table public.account_tickets (
  id text primary key,
  expires_at timestamptz not null
);
comment on table public.account_tickets is 'Egyszeri hívóigazolás az account Edge Functionhöz (véletlen token SHA-256 lenyomata, percekig él).';

create table public.mail (
  id text primary key default gen_random_uuid()::text,
  kind text not null,
  "to" text not null,
  subject text not null,
  text text not null,
  html text not null,
  work_order_id text,
  attachments jsonb,
  created_at timestamptz not null default now()
);
comment on table public.mail is 'Levélnézet a helyi teszteléshez. Éles üzemben üres: a FieldFact nem küld levelet (MAIL_ENABLED).';
create index mail_created_idx on public.mail (created_at desc);

create table public.counters (
  id text primary key,
  year integer not null,
  next integer not null
);
create table public.minicrm_deleted (
  id text primary key,
  project_id text not null default '',
  number text,
  deleted_at timestamptz not null default now(),
  deleted_by jsonb
);
create table public.travel_cache (
  id text primary key,
  seconds double precision not null,
  at timestamptz not null default now()
);
create table public.sync_state (
  id text primary key,
  running_until timestamptz,
  trigger text,
  last_finished_at timestamptz
);
create table public.sync_runs (
  id text primary key default gen_random_uuid()::text,
  trigger text not null,
  actor_name text not null default '',
  project_id text,
  started_at timestamptz not null,
  finished_at timestamptz,
  duration_ms integer not null default 0,
  created integer not null default 0,
  updated integer not null default 0,
  unchanged integer not null default 0,
  cancelled integer not null default 0,
  locked integer not null default 0,
  projects integer not null default 0,
  warnings text[] not null default '{}',
  errors text[] not null default '{}',
  ok boolean not null default true
);
create index sync_runs_started_idx on public.sync_runs (started_at desc);

-- ---------------------------------------------------------------- triggerek
create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger touch before insert or update on public.users for each row execute function private.touch_updated_at();
create trigger touch before insert or update on public.technicians for each row execute function private.touch_updated_at();
create trigger touch before insert or update on public.customers for each row execute function private.touch_updated_at();
create trigger touch before insert or update on public.sites for each row execute function private.touch_updated_at();
create trigger touch before insert or update on public.work_orders for each row execute function private.touch_updated_at();
create trigger touch before insert or update on public.visits for each row execute function private.touch_updated_at();

-- Az objektumon tárolt ügyfélnév mindig az ügyféltörzsből jön, a böngésző nem írhatja felül.
create function private.site_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.customer_name := coalesce((select c.name from public.customers c where c.id = new.customer_id), new.customer_name);
  if tg_op = 'UPDATE' and current_user = 'authenticated' then
    if new.customer_id is distinct from old.customer_id then
      raise exception 'Az objektum ügyfele nem módosítható.' using errcode = '42501';
    end if;
    -- Új címhez a régi (akár kézi) koordináta már nem érvényes: újra kell keresni.
    if (new.postal_code, new.city, new.street) is distinct from (old.postal_code, old.city, old.street) then
      new.geo := null; new.geo_status := null; new.geo_query := null; new.geo_label := null; new.geo_at := null;
    end if;
  end if;
  return new;
end $$;
create trigger site_before_write before insert or update on public.sites for each row execute function private.site_before_write();

create function private.customer_renamed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.sites set customer_name = new.name where customer_id = new.id;
  return null;
end $$;
create trigger customer_renamed after update of name on public.customers
  for each row when (old.name is distinct from new.name) execute function private.customer_renamed();

-- Nyilvános regisztráció tiltása: belépési fiók csak akkor jöhet létre, ha a szerver közvetlenül előtte
-- (érvényes jelszóbeállító link beváltásakor) egyszeri engedélyt adott az e-mail-címre.
create function private.block_public_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.signup_allowlist a where a.id = lower(new.email) and a.expires_at > clock_timestamp();
  if not found then
    raise exception 'A regisztráció nem engedélyezett.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger fieldfact_block_public_signup before insert on auth.users for each row execute function private.block_public_signup();

-- ---------------------------------------------------------------- jogosultság-segédek
-- A szerepkör forrása a users sor (nem a JWT), ezért a szerepkör elvétele és a letiltás azonnal hat.
create function private.staff_id() returns text
language sql stable security definer set search_path = '' as $$
  select u.id from public.users u where u.auth_user_id = (select auth.uid()) and u.active
$$;
create function private.has_role(variadic wanted text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users u where u.auth_user_id = (select auth.uid()) and u.active and u.roles && wanted)
$$;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.staff_id(), private.has_role(text[]) to authenticated;

-- ---------------------------------------------------------------- alkalmazás-szerepkör (Vercel)
-- Jelszó nélkül jön létre; a bejelentkezést a telepítés állítja be (docs/VERCEL-SUPABASE.md).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'fieldfact_app') then
    create role fieldfact_app nologin noinherit;
  end if;
end $$;

-- ---------------------------------------------------------------- jogok és RLS
revoke all on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant usage on schema public to fieldfact_app;
grant select, insert, update, delete on all tables in schema public to fieldfact_app;
-- Az account Edge Function (service_role) csak a hívóigazolást váltja be.
grant select, delete on public.account_tickets to service_role;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy app_all on public.%I for all to fieldfact_app using (true) with check (true)', t);
  end loop;
end $$;

grant select on public.users, public.technicians, public.skills, public.areas, public.services, public.customers, public.sites,
  public.contacts, public.work_orders, public.visits, public.events, public.sync_runs to authenticated;

-- Olvasás
create policy staff_read on public.users for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select private.has_role('admin', 'dispatcher', 'viewer')));
create policy staff_read on public.technicians for select to authenticated
  using (id = (select private.staff_id()) or (select private.has_role('admin', 'dispatcher', 'viewer')));
create policy staff_read on public.skills for select to authenticated using ((select private.staff_id()) is not null);
create policy staff_read on public.areas for select to authenticated using ((select private.staff_id()) is not null);
create policy staff_read on public.services for select to authenticated using ((select private.staff_id()) is not null);
create policy staff_read on public.customers for select to authenticated using ((select private.has_role('dispatcher', 'viewer')));
create policy staff_read on public.sites for select to authenticated using ((select private.has_role('dispatcher', 'viewer')));
create policy staff_read on public.contacts for select to authenticated using ((select private.has_role('dispatcher', 'viewer')));
create policy staff_read on public.events for select to authenticated using ((select private.has_role('dispatcher', 'viewer')));
create policy staff_read on public.sync_runs for select to authenticated using ((select private.has_role('admin', 'dispatcher', 'viewer')));
create policy staff_read on public.work_orders for select to authenticated
  using ((select private.has_role('dispatcher', 'viewer'))
    or ((select private.has_role('technician')) and access_technician_ids @> array[(select private.staff_id())]));
create policy staff_read on public.visits for select to authenticated
  using ((select private.has_role('dispatcher', 'viewer'))
    or ((select private.has_role('technician')) and technician_id = (select private.staff_id())));

-- Beállítások írása: admin (törlés nincs, mert technikus és szolgáltatás hivatkozhat rá)
grant insert (id, name), update (name) on public.skills to authenticated;
grant insert (id, name, postal_codes), update (name, postal_codes) on public.areas to authenticated;
grant insert (id, name, duration_minutes, travel_buffer_minutes, required_skill_ids, active),
  update (name, duration_minutes, travel_buffer_minutes, required_skill_ids, active) on public.services to authenticated;
do $$
declare t text;
begin
  foreach t in array array['skills', 'areas', 'services'] loop
    execute format('create policy admin_insert on public.%I for insert to authenticated with check ((select private.has_role(''admin'')))', t);
    execute format('create policy admin_update on public.%I for update to authenticated using ((select private.has_role(''admin''))) with check ((select private.has_role(''admin'')))', t);
  end loop;
end $$;

-- Ügyféltörzs írása: munkaszervező
grant insert (id, name, tax_number, notes, search_text), update (name, tax_number, notes, search_text) on public.customers to authenticated;
create policy dispatcher_insert on public.customers for insert to authenticated
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 160 and char_length(tax_number) <= 40 and char_length(notes) <= 2000 and char_length(search_text) <= 400);
create policy dispatcher_update on public.customers for update to authenticated
  using ((select private.has_role('dispatcher')))
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 160 and char_length(tax_number) <= 40 and char_length(notes) <= 2000 and char_length(search_text) <= 400);

grant insert (id, customer_id, name, postal_code, city, street, access_notes, search_text),
  update (name, postal_code, city, street, access_notes, search_text) on public.sites to authenticated;
create policy dispatcher_insert on public.sites for insert to authenticated
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 160 and postal_code ~ '^[1-9][0-9]{3}$'
    and char_length(city) between 1 and 80 and char_length(street) between 1 and 160 and char_length(access_notes) <= 1000 and char_length(search_text) <= 1000);
create policy dispatcher_update on public.sites for update to authenticated
  using ((select private.has_role('dispatcher')))
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 160 and postal_code ~ '^[1-9][0-9]{3}$'
    and char_length(city) between 1 and 80 and char_length(street) between 1 and 160 and char_length(access_notes) <= 1000 and char_length(search_text) <= 1000);

grant insert (id, customer_id, name, email, phone, role), update (name, email, phone, role) on public.contacts to authenticated;
create policy dispatcher_insert on public.contacts for insert to authenticated
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 120 and email ~ '^[^@ ]+@[^@ ]+[.][^@ ]+$' and char_length(email) <= 200
    and char_length(phone) <= 40 and char_length(role) <= 80);
create policy dispatcher_update on public.contacts for update to authenticated
  using ((select private.has_role('dispatcher')))
  with check ((select private.has_role('dispatcher')) and char_length(name) <= 120 and email ~ '^[^@ ]+@[^@ ]+[.][^@ ]+$' and char_length(email) <= 200
    and char_length(phone) <= 40 and char_length(role) <= 80);

-- ---------------------------------------------------------------- élő frissítés
alter publication supabase_realtime add table public.users, public.technicians, public.skills, public.areas, public.services,
  public.customers, public.sites, public.contacts, public.work_orders, public.visits, public.events, public.sync_runs;
