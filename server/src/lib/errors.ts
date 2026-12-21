import { DomainError, ERROR_MESSAGES, type ErrorCode } from '../../../shared/src/errors';

/** A hívható műveletek hibaállapotai és HTTP-kódjuk (a felület ezekre és a `details.code` értékre épít). */
const HTTP_STATUS = {
  'invalid-argument': 400,
  'failed-precondition': 400,
  unauthenticated: 401,
  'permission-denied': 403,
  'not-found': 404,
  'already-exists': 409,
  internal: 500,
  unavailable: 503,
} as const;
export type ApiStatus = keyof typeof HTTP_STATUS;

export class ApiError extends Error {
  constructor(
    readonly status: ApiStatus,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get httpStatus(): number {
    return HTTP_STATUS[this.status];
  }
  toJSON() {
    return { status: this.status, message: this.message, details: this.details };
  }
}

const STATUS_OF: Partial<Record<ErrorCode, ApiStatus>> = {
  PERMISSION_DENIED: 'permission-denied',
  UNAUTHENTICATED: 'unauthenticated',
  NOT_FOUND: 'not-found',
  VALIDATION: 'invalid-argument',
  ALREADY_EXISTS: 'already-exists',
  LINK_NOT_FOUND: 'not-found',
  INTERNAL: 'internal',
};

export function fail(code: ErrorCode, message?: string, details?: Record<string, unknown>): never {
  throw new ApiError(STATUS_OF[code] ?? 'failed-precondition', message ?? ERROR_MESSAGES[code], { code, ...details });
}

/** Ismeretlen hibát ApiError-rá alakít; a belső részleteket csak naplózza, a hívó nem látja. */
export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof DomainError) return new ApiError(STATUS_OF[e.code] ?? 'failed-precondition', e.message, { code: e.code, ...e.details });
  console.error(e);
  return new ApiError('internal', ERROR_MESSAGES.INTERNAL, { code: 'INTERNAL' });
}
