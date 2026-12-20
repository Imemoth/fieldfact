import { errorMessage } from '@shared';
import { AppError } from './ports';
import { environment } from '../../environments/environment';

/** Bármilyen hibát magyar, felhasználóbarát üzenetté alakít. */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const err = e as { code?: string; message?: string; details?: { code?: string } };
  const domainCode = err?.details?.code;
  if (domainCode) return new AppError(err.message && !/^internal$/i.test(err.message) ? err.message : errorMessage(domainCode), domainCode);
  switch (err?.code) {
    case 'permission-denied':
    case 'functions/permission-denied':
      return new AppError(errorMessage('PERMISSION_DENIED'), 'PERMISSION_DENIED');
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return new AppError('Hibás e-mail-cím vagy jelszó.', 'INVALID_CREDENTIAL');
    case 'auth/user-disabled':
      return new AppError('Ez a fiók le van tiltva. Fordulj az adminisztrátorhoz.', 'USER_DISABLED');
    case 'auth/too-many-requests':
      return new AppError('Túl sok sikertelen próbálkozás. Próbáld újra később.', 'TOO_MANY');
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return new AppError('A jelszóbeállító link érvénytelen vagy lejárt. Kérj új meghívót.', 'INVALID_LINK');
    case 'auth/weak-password':
      return new AppError('A jelszó legalább 8 karakter legyen.', 'WEAK_PASSWORD');
    case 'unavailable':
    case 'functions/unavailable':
    case 'auth/network-request-failed':
      return new AppError(
        environment.useEmulators
          ? 'A szerver nem érhető el. Ellenőrizd, hogy fut-e az alkalmazás (emulátor), majd próbáld újra.'
          : 'A szerver most nem válaszolt időben. Ellenőrizd az internetkapcsolatot, majd próbáld újra.',
        'UNAVAILABLE',
      );
    default:
      return new AppError(errorMessage('INTERNAL'), 'INTERNAL');
  }
}

export function errorText(e: unknown): string {
  return toAppError(e).message;
}
