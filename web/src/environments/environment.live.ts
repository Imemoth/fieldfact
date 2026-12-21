/**
 * Éles környezet: Vercel + Supabase (docs/VERCEL-SUPABASE.md). A cím és a publishable kulcs nyilvános adat,
 * a hozzáférést az adatbázis RLS-szabályai védik.
 */
export const environment = {
  local: false,
  supabaseUrl: 'https://btkhbzqzunuouuuytbri.supabase.co',
  supabaseKey: 'sb_publishable_kBmuupkQNKhJziRqxS-gJw_XGB7XSwM',
  organizationName: 'Multi Alarm Zrt.',
  /** MiniCRM-rendszer címe a közvetlen linkekhez (munkalap: #Project-71/{id}). */
  minicrmUrl: 'https://r3.minicrm.hu/77784',
  features: {
    customerLinks: false,
  },
};
