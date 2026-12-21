-- Bemutatóadatok (minden név és cím fiktív). ÜRES adatbázisba való; belépési fiókot nem hoz létre.
-- A kiszállások a futtatás napjához igazodnak (16 óra után a következő naphoz): az előző munkanaptól a következő hétig.
begin;

insert into public.skills (id, name) values
  ('fire', 'Tűzjelző rendszer'), ('hvac', 'Klíma és szellőzés'), ('cctv', 'Kamerarendszer'), ('access', 'Beléptető rendszer'), ('alarm', 'Riasztórendszer');
insert into public.areas (id, name, postal_codes) values
  ('budapest', 'Budapest', '{1011,1051,1052,1055,1061,1071,1082,1095,1117,1133,1138,1145}'),
  ('pecs', 'Pécs és környéke', (select array_agg(g::text) from generate_series(7621, 7635) g)),
  ('gyor', 'Győr', (select array_agg(g::text) from generate_series(9021, 9030) g));
insert into public.services (id, name, duration_minutes, travel_buffer_minutes, required_skill_ids) values
  ('fire-maintenance', 'Tűzjelző rendszer éves karbantartása', 60, 30, '{fire}'),
  ('hvac-service', 'Klímaberendezés szervize', 90, 30, '{hvac}'),
  ('cctv-extension', 'Kamerarendszer bővítése beléptetővel', 120, 45, '{cctv,access}'),
  ('alarm-fault', 'Riasztóhiba elhárítása', 60, 30, '{alarm}'),
  ('alarm-check', 'Riasztó gyorsellenőrzés', 15, 15, '{alarm}');

insert into public.users (id, display_name, roles) values
  ('demo-szervezo', 'Szervező Szilvia (demó)', '{dispatcher}'), ('demo-kovacs', 'Kovács Kristóf (demó)', '{technician}'), ('demo-toth', 'Tóth Tamás (demó)', '{technician}'),
  ('demo-nagy', 'Nagy Noémi (demó)', '{technician}'), ('demo-szabo', 'Szabó Sándor (demó)', '{technician}'), ('demo-farkas', 'Farkas Fanni (demó)', '{technician}');
insert into public.technicians (id, display_name, area_ids, skill_ids, working_hours, home_town, home_geo)
select u.id, u.display_name, t.areas, t.skills, (select jsonb_object_agg(d::text, '[{"start":"08:00","end":"16:00"}]'::jsonb) from generate_series(1, 5) d), t.town, t.geo::jsonb
from (values
  ('demo-kovacs', '{budapest}'::text[], '{fire,hvac,alarm}'::text[], 'Érd', '{"lat":47.39,"lng":18.91}'),
  ('demo-toth', '{pecs}', '{fire,hvac,alarm}', 'Pécs', '{"lat":46.07,"lng":18.23}'),
  ('demo-nagy', '{pecs}', '{cctv,access,alarm}', 'Komló', '{"lat":46.19,"lng":18.26}'),
  ('demo-szabo', '{budapest,gyor}', '{fire,cctv,access}', 'Tatabánya', '{"lat":47.57,"lng":18.40}'),
  ('demo-farkas', '{budapest}', '{hvac,cctv,access,alarm}', 'Budapest', '{"lat":47.50,"lng":19.04}')
) t (id, areas, skills, town, geo) join public.users u on u.id = t.id;

insert into public.customers (id, name, tax_number, notes, search_text) values
  ('c-pelda', 'Példa Üzletlánc Kft.', '12345678-2-02', 'Fiktív országos üzlethálózat.', 'pelda uzletlanc kft. 12345678-2-02'),
  ('c-minta', 'Minta Irodaház Zrt.', '87654321-2-41', 'Fiktív irodaház-üzemeltető.', 'minta irodahaz zrt. 87654321-2-41');
insert into public.contacts (id, customer_id, name, email, phone, role) values
  ('k-kiss', 'c-pelda', 'Kiss Katalin', 'kiss.katalin@pelda-uzletlanc.example.test', '+36 30 000 0001', 'Üzletvezető'),
  ('k-varga', 'c-minta', 'Varga Vilma', 'varga.vilma@minta-irodahaz.example.test', '+36 30 000 0003', 'Létesítményüzemeltető');
insert into public.sites (id, customer_id, name, postal_code, city, street, access_notes, search_text, geo, geo_status) values
  ('s-pecs', 'c-pelda', 'Példa Üzletlánc – Pécs, Belváros', '7621', 'Pécs', 'Minta utca 1.', 'Szervizbejárat az udvar felől.', 'pelda uzletlanc pecs belvaros 7621 minta utca 1.', '{"lat":46.0763,"lng":18.2281}', 'manual'),
  ('s-pecs-2', 'c-pelda', 'Példa Üzletlánc – Pécs, Uránváros', '7632', 'Pécs', 'Kertváros utca 8.', 'A biztonsági szolgálatnál kell jelentkezni.', 'pelda uzletlanc pecs uranvaros 7632 kertvaros utca 8.', '{"lat":46.0450,"lng":18.2090}', 'manual'),
  ('s-budapest', 'c-pelda', 'Példa Üzletlánc – Budapest, Újlipótváros', '1133', 'Budapest', 'Teszt sugárút 12.', '', 'pelda uzletlanc budapest ujlipotvaros 1133 teszt sugarut 12.', '{"lat":47.5230,"lng":19.0590}', 'manual'),
  ('s-gyor', 'c-pelda', 'Példa Üzletlánc – Győr, Pláza', '9024', 'Győr', 'Próba körút 5.', '', 'pelda uzletlanc gyor plaza 9024 proba korut 5.', '{"lat":47.6780,"lng":17.6250}', 'manual'),
  ('s-minta', 'c-minta', 'Minta Irodaház – Budapest', '1117', 'Budapest', 'Demo út 3.', 'Mélygarázs, B szint.', 'minta irodahaz budapest 1117 demo ut 3.', '{"lat":47.4740,"lng":19.0590}', 'manual');

-- day: hányadik munkanap a mostanihoz képest (0 = ma vagy a következő munkanap); üres technikus = várólista
create temp table demo_plan on commit drop as
with days as (
  select d::date as d, row_number() over (order by d) - 1 as n
  from generate_series((now() at time zone 'Europe/Budapest' + interval '8 hours')::date, (now() at time zone 'Europe/Budapest' + interval '8 hours')::date + 21, interval '1 day') d where extract(isodow from d) < 6
), prev as (
  select max(d)::date as d from generate_series((now() at time zone 'Europe/Budapest' + interval '8 hours')::date - 4, (now() at time zone 'Europe/Budapest' + interval '8 hours')::date - 1, interval '1 day') d where extract(isodow from d) < 6
)
select p.no, p.site, p.service, p.tech, p.descr, case when p.day < 0 then prev.d else days.d end as d, p.at::time as at
from (values
  (1, 's-budapest', 'fire-maintenance', 'demo-kovacs', -1, '09:00', 'Negyedéves tűzjelző szemle.'),
  (2, 's-pecs', 'alarm-fault', 'demo-toth', -1, '10:30', 'A riasztó téves jelzéseket ad.'),
  (3, 's-minta', 'hvac-service', 'demo-kovacs', 0, '09:00', 'A tárgyaló klímája zajos.'),
  (4, 's-budapest', 'alarm-fault', 'demo-kovacs', 0, '12:00', 'Kezelőegység cseréje.'),
  (5, 's-pecs', 'fire-maintenance', 'demo-toth', 0, '08:30', 'Éves tűzjelző karbantartás.'),
  (6, 's-pecs-2', 'cctv-extension', 'demo-nagy', 0, '10:00', 'Két új kamera és egy olvasó felszerelése.'),
  (7, 's-gyor', 'fire-maintenance', 'demo-szabo', 0, '11:00', 'Éves tűzjelző karbantartás.'),
  (8, 's-minta', 'cctv-extension', 'demo-farkas', 0, '13:00', 'Mélygarázs kameráinak bővítése.'),
  (9, 's-budapest', 'alarm-check', 'demo-farkas', 1, '09:00', 'Rövid ellenőrzés a javítás után.'),
  (10, 's-gyor', 'cctv-extension', 'demo-szabo', 1, '10:00', 'Raktári kamera áthelyezése.'),
  (11, 's-pecs-2', 'hvac-service', 'demo-toth', 1, '13:00', 'Szűrőcsere és tisztítás.'),
  (12, 's-minta', 'fire-maintenance', 'demo-kovacs', 2, '08:00', 'Féléves tűzjelző szemle.'),
  (13, 's-pecs', 'cctv-extension', 'demo-nagy', 3, '09:30', 'Hibás beléptető olvasó cseréje.'),
  (14, 's-budapest', 'hvac-service', 'demo-farkas', 4, '10:30', 'A kültéri egység leáll.'),
  (15, 's-pecs-2', 'alarm-fault', null, null, null, 'A riasztó a 3. zónában szabotázsjelzést ad.'),
  (16, 's-gyor', 'fire-maintenance', null, null, null, 'Éves tűzjelző karbantartás.'),
  (17, 's-minta', 'alarm-check', null, null, null, 'Akkumulátorhiba-jelzés a központon.'),
  (18, 's-budapest', 'cctv-extension', null, null, null, 'Pénztártér kamerázása.')
) p (no, site, service, tech, day, at, descr) left join days on days.n = p.day cross join prev;

create temp table demo_work on commit drop as
select 'wo-demo-' || p.no as id, 'v-demo-' || p.no as visit_id, 'FF-' || extract(year from now()) || '-' || lpad(p.no::text, 4, '0') as number,
  p.*, s.customer_id, s.postal_code, k.id as contact_id, u.display_name as tech_name, sv.travel_buffer_minutes as buffer,
  (p.d + p.at) at time zone 'Europe/Budapest' as start_at, (p.d + p.at + make_interval(mins => sv.duration_minutes)) at time zone 'Europe/Budapest' as end_at,
  case when p.tech is null then 'unscheduled' when p.no <= 2 then 'completed' else 'scheduled' end as status,
  jsonb_build_object('customerName', s.customer_name, 'siteName', s.name, 'siteAddress', s.postal_code || ' ' || s.city || ', ' || s.street, 'postalCode', s.postal_code, 'accessNotes', s.access_notes,
    'serviceName', sv.name, 'durationMinutes', sv.duration_minutes, 'travelBufferMinutes', sv.travel_buffer_minutes, 'requiredSkillIds', to_jsonb(sv.required_skill_ids),
    'contactName', k.name, 'contactEmail', k.email, 'contactPhone', k.phone, 'description', p.descr) as snapshot
from demo_plan p join public.sites s on s.id = p.site join public.services sv on sv.id = p.service join public.contacts k on k.customer_id = s.customer_id left join public.users u on u.id = p.tech;

insert into public.work_orders (id, number, status, customer_id, site_id, service_id, contact_id, description, snapshot, active_visit_id, active_visit_start, active_technician_id, active_technician_name,
  access_technician_ids, started_technician_ids, visit_count, created_at, created_by, created_by_name, completed_at)
select id, number, status, customer_id, site, service, contact_id, descr, snapshot,
  case when status = 'scheduled' then visit_id end, case when status = 'scheduled' then start_at end, case when status = 'scheduled' then tech end, case when status = 'scheduled' then tech_name end,
  case when tech is null then '{}' else array[tech] end, case when status = 'completed' then array[tech] else '{}' end, (tech is not null)::int,
  now() - interval '6 days' + make_interval(hours => no), 'demo-szervezo', 'Szervező Szilvia (demó)', case when status = 'completed' then end_at end
from demo_work;
insert into public.visits (id, work_order_id, work_order_number, site_id, customer_id, postal_code, technician_id, technician_name, start_at, end_at, travel_buffer_minutes, local_date, status, outcome,
  started_at, finished_at, work_done, customer_note, snapshot)
select visit_id, id, number, site, customer_id, postal_code, tech, tech_name, start_at, end_at, buffer, d, status, case when status = 'completed' then 'done' end,
  case when status = 'completed' then start_at end, case when status = 'completed' then end_at end,
  case when status = 'completed' then 'Az ellenőrzés és a szükséges javítás megtörtént, a rendszer működik.' end, case when status = 'completed' then 'Az ügyfél tájékoztatva.' end, snapshot
from demo_work where tech is not null;
insert into public.events (work_order_id, site_id, customer_id, visit_id, type, message, at, actor)
select id, site, customer_id, null, 'WORK_ORDER_CREATED', 'Munkalap létrehozva: ' || number, now() - interval '6 days' + make_interval(hours => no), '{"type":"user","uid":"demo-szervezo","name":"Szervező Szilvia (demó)"}'::jsonb from demo_work
union all
select id, site, customer_id, visit_id, 'VISIT_SCHEDULED', 'Kiszállás foglalva, technikus: ' || tech_name, now() - interval '5 days' + make_interval(hours => no), '{"type":"user","uid":"demo-szervezo","name":"Szervező Szilvia (demó)"}'::jsonb from demo_work where tech is not null;
insert into public.counters (id, year, next) select 'workOrders', extract(year from now())::int, max(no) + 1 from demo_work;

commit;
