/** Üzleti konstansok – lásd docs/DECISIONS.md (D-05, D-07, D-08). */
export const TIME_ZONE = 'Europe/Budapest';
export const LOCALE = 'hu-HU';
/** Időpontrács percben (D-05). */
export const SLOT_STEP_MINUTES = 30;
/** Foglalási link élettartama kiküldéstől (D-07). */
export const LINK_TTL_DAYS = 7;
/** Ügyfél legkorábban ennyi nap múlva foglalhat (1 = holnaptól) (D-08). */
export const CUSTOMER_MIN_DAYS_AHEAD = 1;
/** Ügyfél legfeljebb ennyi napra előre foglalhat (D-08). */
export const CUSTOMER_MAX_DAYS_AHEAD = 21;
/** Ügyfél a kezdés előtt ennyi órán belül nem módosíthat / mondhat le (D-08). */
export const CUSTOMER_CHANGE_CUTOFF_HOURS = 24;
/** Munkaszervezői ajánlás alapértelmezett horizontja napokban. */
export const SUGGESTION_DEFAULT_DAYS = 7;
/** Ajánlások maximális száma egy válaszban. */
export const SUGGESTION_LIMIT = 40;
/** Távollét maximális hossza napokban (DOMAIN 3.5). */
export const ABSENCE_MAX_DAYS = 62;
