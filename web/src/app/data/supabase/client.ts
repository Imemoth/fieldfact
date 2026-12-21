import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

let instance: SupabaseClient | null = null;

/** A böngésző egyetlen Supabase-kliense. A publishable kulcs nyilvános; a hozzáférést az RLS-szabályok adják. */
export function supabase(): SupabaseClient {
  instance ??= createClient(environment.supabaseUrl, environment.supabaseKey, {
    auth: { storageKey: 'fieldfact-auth', detectSessionInUrl: false },
  });
  return instance;
}
