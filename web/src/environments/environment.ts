/** Helyi futtatás: `supabase start` + `npm run serve` (docs/VERCEL-SUPABASE.md). */
export const environment = {
  local: true,
  supabaseUrl: 'http://127.0.0.1:54321',
  /** A Supabase CLI minden gépen azonos, helyi próbakulcsa (nem titok). */
  supabaseKey: 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
  organizationName: 'Multi Alarm Zrt.',
  /** MiniCRM-rendszer címe a közvetlen linkekhez (munkalap: #Project-71/{id}). */
  minicrmUrl: 'https://r3.minicrm.hu/77784',
  features: {
    /** Ügyféllinkes időpontfoglalás (levélben). MiniCRM-mel összekötött éles üzemben ki van kapcsolva. */
    customerLinks: true,
  },
};
