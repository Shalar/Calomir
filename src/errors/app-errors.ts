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

export class InvalidInputError extends AppError {
  public readonly httpStatus = 400;
  public readonly code = "invalid_input";

  public constructor(
    message: string,
    public readonly issues: readonly string[] = [],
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
export class ServiceCallError extends AppError {
  public readonly httpStatus = 502;
  public readonly code = "service_error";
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
