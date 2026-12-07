/**
 * Purpose: Custom error classes used across the server.
 * Responsibilities: Give each failure kind its own class so callers narrow with instanceof.
 * Public APIs: AppError and subclasses
 * Dependencies: none
 * Notes: Messages are safe to show to the client; never put secrets in them.
 */
export abstract class AppError extends Error {
  public abstract readonly httpStatus: number;
  public abstract readonly code: string;

  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/**
 * What is wrong with one field, as a code the interface translates (never shown as validator text).
 * required: missing or empty; too_short / too_long: text or list length (limit = the bound); too_small /
 * too_big: a number (limit = the bound); invalid_url, invalid_email, invalid_format: text of the wrong shape;
 * invalid_choice: not one of the allowed values; unknown_field: not expected here; duplicate: already used;
 * invalid: anything else.
 */
export type FieldIssueCode =
  | "required" | "too_short" | "too_long" | "too_small" | "too_big" | "invalid_url" | "invalid_email" | "invalid_format"
  | "invalid_choice" | "unknown_field" | "duplicate" | "invalid";

export interface FieldIssue {
  /** Dotted path into the request body, e.g. "settings.services.0.name"; "" for the body as a whole. */
  readonly path: string;
  readonly code: FieldIssueCode;
  readonly limit?: number;
}

export class InvalidInputError extends AppError {
  public readonly httpStatus = 400;
  public readonly code = "invalid_input";

  public constructor(
    message: string,
    public readonly issues: readonly string[] = [],
    /** Machine-readable issues per field, for forms to show next to the field in the user's language. */
    public readonly fields: readonly FieldIssue[] = [],
  ) {
    super(message);
  }
}

export class UnauthenticatedError extends AppError {
  public readonly httpStatus = 401;
  public readonly code = "unauthenticated";
}

export class ForbiddenError extends AppError {
  public readonly httpStatus = 403;
  public readonly code = "forbidden";
}

/** A signed-in user must change their password or set up two-factor sign-in before doing anything else. */
export class ActionRequiredError extends AppError {
  public readonly httpStatus = 403;
  public readonly code = "action_required";
}

export class NotFoundError extends AppError {
  public readonly httpStatus = 404;
  public readonly code = "not_found";
}

export class ConflictError extends AppError {
  public readonly httpStatus = 409;
  public readonly code = "conflict";

  public constructor(
    message: string,
    /** The field the conflict is about, if any (e.g. a name that is already used), for forms to point at. */
    public readonly fields: readonly FieldIssue[] = [],
  ) {
    super(message);
  }
}

/** An optimistic-concurrency check failed; `current` is the up-to-date state to send back. */
export class StaleWriteError extends AppError {
  public readonly httpStatus = 409;
  public readonly code = "stale";

  public constructor(message: string, public readonly current: unknown) {
    super(message);
  }
}

export class VerificationFailedError extends AppError {
  public readonly httpStatus = 422;
  public readonly code = "verification_failed";
}

export class TooManyRequestsError extends AppError {
  public readonly httpStatus = 429;
  public readonly code = "too_many_requests";
}

/** An outside service (Sonarr, Radarr) couldn't be reached or answered with an error. Never carries keys or URLs. */
/** The service needs the viewer's own sign-in, which they haven't given (or a visitor, who can't). */
export class SignInNeededError extends AppError {
  public readonly httpStatus = 403;
  public readonly code = "sign_in_needed";
}

/** A widget's storage write would go over a cap; nothing was written. `limit` says which. */
export class StorageFullError extends AppError {
  public readonly httpStatus = 409;
  public readonly code = "storage_full";

  public constructor(message: string, public readonly limit: "perUser" | "total") {
    super(message);
  }
}

export class ServiceCallError extends AppError {
  public readonly httpStatus = 502;
  public readonly code = "service_error";
}

/**
 * Why a gemstone repository couldn't be used: @diademwom/repo-client's RepoFailure reasons that reach the interface
 * as repository_<reason> (the others become NotFoundError, ConflictError or InvalidInputError). The interface words
 * each reason.
 */
export type RepositoryFailure =
  | "unreachable" | "http_status" | "redirect" | "too_big" | "bad_index" | "bad_signature" | "expired" | "rollback"
  | "id_changed" | "checksum" | "incompatible" | "no_handler" | "disabled";
/** Reasons that are about this Calomir, not the repository: answered 409 instead of 502. */
const LOCAL_FAILURES: ReadonlySet<RepositoryFailure> = new Set(["incompatible", "no_handler", "disabled"]);
/** A gemstone repository couldn't be read, trusted or used. The message never carries the repository's response. */
export class RepositoryError extends AppError {
  public readonly httpStatus: number;
  public readonly code: `repository_${RepositoryFailure}`;
  public constructor(public readonly reason: RepositoryFailure, message: string) {
    super(message);
    this.code = `repository_${reason}`;
    this.httpStatus = LOCAL_FAILURES.has(reason) ? 409 : 502;
  }
}

/** The saved configuration file exists but is unreadable or invalid. */
export class ConfigFileError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ConfigFileError";
  }
}

/** An environment variable has an invalid value. Startup stops and prints only this message. */
export class InvalidEnvironmentError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "InvalidEnvironmentError";
  }
}

/** The database was made by a Calomir whose migrations this one doesn't have (one from before its fresh start). */
export class IncompatibleDatabaseError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "IncompatibleDatabaseError";
  }
}
