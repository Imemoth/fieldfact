import { errorMessage } from '@shared';
import { AppError } from './ports';
import { environment } from '../../environments/environment';

function unavailable(): AppError {
  return new AppError(
    environment.local
      ? 'A szerver nem érhető el. Ellenőrizd, hogy fut-e az alkalmazás és a helyi Supabase, majd próbáld újra.'
      : 'A szerver most nem válaszolt időben. Ellenőrizd az internetkapcsolatot, majd próbáld újra.',
    'UNAVAILABLE',
  );
}

/** Bármilyen hibát magyar, felhasználóbarát üzenetté alakít. */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const err = e as { name?: string; code?: string; message?: string; details?: { code?: string } };
  // A supabase-js hálózati hibája kód nélkül érkezik.
  if (err?.name === 'AuthRetryableFetchError' || /failed to fetch|networkerror|load failed/i.test(err?.message ?? '')) return unavailable();
  const domainCode = err?.details?.code;
  if (domainCode) return new AppError(err.message && !/^internal$/i.test(err.message) ? err.message : errorMessage(domainCode), domainCode);
  switch (err?.code) {
    case 'permission-denied':
    case '42501': // Postgres: hiányzó jog vagy RLS-szabály
      return new AppError(errorMessage('PERMISSION_DENIED'), 'PERMISSION_DENIED');
    case 'unauthenticated':
    case 'PGRST301': // lejárt token
    case 'PGRST303':
      return new AppError(err.message && err.code === 'unauthenticated' ? err.message : errorMessage('UNAUTHENTICATED'), 'UNAUTHENTICATED');
    case 'invalid_credentials':
      return new AppError('Hibás e-mail-cím vagy jelszó.', 'INVALID_CREDENTIAL');
    case 'user_banned':
      return new AppError('Ez a fiók le van tiltva. Fordulj az adminisztrátorhoz.', 'USER_DISABLED');
    case 'over_request_rate_limit':
      return new AppError('Túl sok sikertelen próbálkozás. Próbáld újra később.', 'TOO_MANY');
    case '23514': // Postgres: ellenőrző feltétel
      return new AppError(errorMessage('VALIDATION'), 'VALIDATION');
    case 'unavailable':
      return unavailable();
    default:
      return new AppError(errorMessage('INTERNAL'), 'INTERNAL');
  }
}

export function errorText(e: unknown): string {
  return toAppError(e).message;
}
