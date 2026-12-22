-- Megyényi területhez 500-nál több irányítószám is kell (pl. „7600–7999, 7300–7399”).
alter table public.areas drop constraint areas_postal_codes_check, add constraint areas_postal_codes_check check (cardinality(postal_codes) <= 3000);
