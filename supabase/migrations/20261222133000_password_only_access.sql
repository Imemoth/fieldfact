-- Adatot csak jelszóval belépett munkatárs érhet el: az e-mailes belépő- vagy visszaállító linkkel (Supabase Auth
-- beépített lehetőségei) szerzett munkamenet nem ad jogot. Az „amr” a token aláírt adata, a kliens nem írhatja át.
create or replace function private.password_session() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() -> 'amr', '[]'::jsonb) @> '[{"method":"password"}]'::jsonb
$$;
revoke all on function private.password_session() from public, anon, authenticated;

create or replace function private.staff_id() returns text
language sql stable security definer set search_path = '' as $$
  select u.id from public.users u where u.auth_user_id = (select auth.uid()) and u.active and (select private.password_session())
$$;
create or replace function private.has_role(variadic wanted text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users u where u.auth_user_id = (select auth.uid()) and u.active and u.roles && wanted and (select private.password_session()))
$$;

-- A saját users sor is csak így olvasható (letiltott munkatárs a saját sorát továbbra is látja, hogy a felület jelezni tudja).
alter policy staff_read on public.users using (
  (auth_user_id = (select auth.uid()) and coalesce((select auth.jwt()) -> 'amr', '[]'::jsonb) @> '[{"method":"password"}]'::jsonb)
  or (select private.has_role('admin', 'dispatcher', 'viewer'))
);

-- A Supabase által létrehozott segédfüggvény (eseménytrigger) ne legyen hívható az API-n.
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
