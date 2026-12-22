-- A legutóbbi teljes szinkron kezdete: innen kérdezzük le a MiniCRM-ben azóta módosult adatlapokat (UpdatedSince).
alter table public.sync_state add column updated_since timestamptz;
