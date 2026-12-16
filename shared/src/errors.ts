/** Üzleti hibakódok és magyar üzenetek (docs/UX.md 5. fejezet). */
export const ERROR_MESSAGES = {
  SLOT_TAKEN: 'Ezt az időpontot közben lefoglalták. Válassz másikat – frissítettük a listát.',
  NOT_TECHNICIAN: 'A kiválasztott munkatárs nem technikus.',
  INACTIVE: 'A kiválasztott technikus nem aktív.',
  NOT_ELIGIBLE_AREA: 'A technikus nem dolgozik ezen a területen.',
  NOT_ELIGIBLE_SKILL: 'A technikusnak hiányzik a szükséges kompetencia.',
  OUTSIDE_WORKING_HOURS: 'Az időpont (utazással együtt) kívül esik a technikus munkaidején.',
  ABSENCE: 'A technikus ebben az időszakban távol van.',
  CONFLICT: 'Ütközik egy másik kiszállással, az utazási időt is figyelembe véve.',
  IN_PAST: 'Múltbeli időpontra nem lehet foglalni.',
  OUT_OF_RANGE: 'Ez az időpont nem választható (a foglalható időszakon kívül esik).',
  OFF_GRID: 'Az időpont csak egész vagy fél órára eshet.',
  LINK_EXPIRED: 'A foglalási link lejárt. Kérj új linket a munkaszervezőtől.',
  LINK_REVOKED: 'Ez a foglalási link már nem érvényes.',
  LINK_NOT_FOUND: 'A foglalási link érvénytelen.',
  TOO_LATE: 'A kezdés előtt 24 órán belül már csak telefonon módosítható az időpont.',
  INVALID_STATE: 'A művelet a munkalap jelenlegi állapotában nem végezhető el.',
  PERMISSION_DENIED: 'Nincs jogosultságod ehhez a művelethez.',
  UNAUTHENTICATED: 'A művelethez be kell jelentkezni.',
  NOT_FOUND: 'A keresett elem nem található.',
  VALIDATION: 'Hibás vagy hiányzó adat.',
  ABSENCE_CONFLICT: 'A távollét ütközik meglévő kiszállással. Előbb ütemezd át a kiszállást.',
  HAS_FUTURE_VISITS: 'A technikusnak vannak jövőbeli kiszállásai. Előbb ütemezd át őket.',
  ALREADY_EXISTS: 'Ilyen e-mail-címmel már van munkatárs.',
  INTERNAL: 'Váratlan hiba történt. Próbáld újra.',
} as const;
export type ErrorCode = keyof typeof ERROR_MESSAGES;

export function errorMessage(code: string | undefined | null, fallback?: string): string {
  if (code && code in ERROR_MESSAGES) return ERROR_MESSAGES[code as ErrorCode];
  return fallback ?? ERROR_MESSAGES.INTERNAL;
}

/** Üzleti hiba, amelyet a szerver kóddal és részletes üzenettel ad vissza. */
export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'DomainError';
  }
}
