/**
 * Purpose: Turns thrown errors into consistent JSON responses.
 * Responsibilities: Map AppError subclasses to their status, NestJS HttpExceptions to theirs, and
 *                   everything else to a generic 500 that is logged but not shown.
 * Public APIs: AppErrorFilter, ErrorResponseBody
 * Dependencies: @nestjs/common, express, ../errors/app-errors
 * Notes: Unknown errors never leak messages to the client, since they may contain secrets.
 */
import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Response } from "express";
import { AppError, ConflictError, InvalidInputError, StaleWriteError, type FieldIssue } from "../errors/app-errors.js";

export interface ErrorResponseBody {
  readonly error: {
    readonly code: string; readonly message: string; readonly issues?: readonly string[];
    /** Invalid input or a conflict: what is wrong with each field, as codes the interface translates. */
    readonly fields?: readonly FieldIssue[];
  };
  /** Present on stale writes: the current state the client should switch to. */
  readonly current?: unknown;
}

@Catch()
export class AppErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(AppErrorFilter.name);

  public catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof AppError) {
      const issues = exception instanceof InvalidInputError && exception.issues.length > 0 ? { issues: exception.issues } : {};
      const fieldIssues = exception instanceof InvalidInputError || exception instanceof ConflictError ? exception.fields : [];
      const fields = fieldIssues.length > 0 ? { fields: fieldIssues } : {};
      const current = exception instanceof StaleWriteError ? { current: exception.current } : {};
      response.status(exception.httpStatus).json({ error: { code: exception.code, message: exception.message, ...issues, ...fields }, ...current } satisfies ErrorResponseBody);
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = status === 404 ? "not_found" : "http_error";
      const message = status === 404 ? "Not found." : "The request could not be handled.";
      response.status(status).json({ error: { code, message } } satisfies ErrorResponseBody);
      return;
    }
    this.logger.error(exception instanceof Error ? (exception.stack ?? exception.message) : "Unknown error");
    response.status(500).json({ error: { code: "internal", message: "Something went wrong." } } satisfies ErrorResponseBody);
  }
}
