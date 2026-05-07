/**
 * Ortak hata siniflari. Backend ve client'lar bu siniflari paylasarak ayni
 * sekilde error response'lari uretir/parse eder.
 */

export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'AGENT_STARTUP_FAILED'
  | 'AGENT_RUN_FAILED'
  | 'BUS_TIMEOUT'
  | 'BUS_UNAUTHORIZED'
  | 'INTERNAL_ERROR';

export class OrkestraError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: unknown;
  public readonly retryable: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      statusCode?: number;
      details?: unknown;
      retryable?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = 'OrkestraError';
    this.code = code;
    this.statusCode = options.statusCode ?? defaultStatus(code);
    this.details = options.details;
    this.retryable = options.retryable ?? false;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }

  toJSON(): {
    error: { code: ErrorCode; message: string; details?: unknown; retryable: boolean };
  } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
        retryable: this.retryable,
      },
    };
  }
}

function defaultStatus(code: ErrorCode): number {
  switch (code) {
    case 'AUTH_REQUIRED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'VALIDATION_ERROR':
      return 400;
    case 'CONFLICT':
      return 409;
    case 'RATE_LIMITED':
      return 429;
    case 'BUS_UNAUTHORIZED':
      return 401;
    case 'BUS_TIMEOUT':
      return 504;
    case 'AGENT_STARTUP_FAILED':
    case 'AGENT_RUN_FAILED':
    case 'INTERNAL_ERROR':
      return 500;
    default:
      return 500;
  }
}

/**
 * Cursor SDK CursorAgentError -> OrkestraError donustur.
 * SDK trap: startup hatalari (auth, config, network) ile run hatalarini ayri tut.
 */
export function fromCursorAgentError(err: {
  message: string;
  isRetryable?: boolean;
  cause?: unknown;
}): OrkestraError {
  return new OrkestraError('AGENT_STARTUP_FAILED', err.message, {
    retryable: Boolean(err.isRetryable),
    cause: err.cause,
  });
}
