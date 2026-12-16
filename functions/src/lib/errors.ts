import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import { DomainError, ERROR_MESSAGES, type ErrorCode } from '../../../shared/src/errors';

const HTTP_CODE: Partial<Record<ErrorCode, FunctionsErrorCode>> = {
  PERMISSION_DENIED: 'permission-denied',
  UNAUTHENTICATED: 'unauthenticated',
  NOT_FOUND: 'not-found',
  VALIDATION: 'invalid-argument',
  ALREADY_EXISTS: 'already-exists',
  LINK_NOT_FOUND: 'not-found',
  INTERNAL: 'internal',
};

export function fail(code: ErrorCode, message?: string, details?: Record<string, unknown>): never {
  throw new HttpsError(HTTP_CODE[code] ?? 'failed-precondition', message ?? ERROR_MESSAGES[code], { code, ...details });
}

/** Ismeretlen hibát HttpsError-rá alakít, a belső részleteket naplózza. */
export function toHttpsError(e: unknown): HttpsError {
  if (e instanceof HttpsError) return e;
  if (e instanceof DomainError) {
    return new HttpsError(HTTP_CODE[e.code] ?? 'failed-precondition', e.message, { code: e.code, ...e.details });
  }
  console.error(e);
  return new HttpsError('internal', ERROR_MESSAGES.INTERNAL, { code: 'INTERNAL' });
}
