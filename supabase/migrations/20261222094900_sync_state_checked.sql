-- A teljes MiniCRM-szinkron körforgásos sorrendje: adatlap-azonosító → utolsó ellenőrzés (epoch ms).
alter table public.sync_state add column checked jsonb not null default '{}';
