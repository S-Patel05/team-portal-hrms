/** Errors understood by defineAction / defineRoute and mapped to safe client messages. */
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "READ_ONLY"
  | "RATE_LIMITED"
  | "DOMAIN";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;
  constructor(code: ErrorCode, message: string, opts?: { status?: number; fieldErrors?: Record<string, string[]>; cause?: unknown }) {
    super(message, { cause: opts?.cause });
    this.name = "AppError";
    this.code = code;
    this.fieldErrors = opts?.fieldErrors;
    this.status =
      opts?.status ??
      ({
        UNAUTHENTICATED: 401,
        FORBIDDEN: 403,
        NOT_FOUND: 404,
        VALIDATION: 422,
        CONFLICT: 409,
        READ_ONLY: 403,
        RATE_LIMITED: 429,
        DOMAIN: 400,
      } as const)[code];
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Please sign in to continue.") {
    super("UNAUTHENTICATED", message);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to do that.") {
    super("FORBIDDEN", message);
  }
}
export class NotFoundError extends AppError {
  constructor(message = "Not found.") {
    super("NOT_FOUND", message);
  }
}
export class ConflictError extends AppError {
  constructor(message: string) {
    super("CONFLICT", message);
  }
}
export class DomainError extends AppError {
  constructor(message: string, fieldErrors?: Record<string, string[]>) {
    super("DOMAIN", message, { fieldErrors });
  }
}
export class ReadOnlyError extends AppError {
  constructor(message = "You are viewing as another user. Changes are disabled.") {
    super("READ_ONLY", message);
  }
}
export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
