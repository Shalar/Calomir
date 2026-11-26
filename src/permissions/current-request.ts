/**
 * Purpose: Parameter decorator that hands a controller the Express request.
 * Responsibilities: Give handlers the request so they can resolve the principal and client info.
 * Public APIs: CurrentRequest
 * Dependencies: @nestjs/common, express types
 * Notes: PrincipalResolver memoizes per request, so resolving again after the guard costs nothing.
 */
import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

export const CurrentRequest = createParamDecorator((_data: unknown, context: ExecutionContext): Request =>
  context.switchToHttp().getRequest<Request>(),
);
