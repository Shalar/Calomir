/**
 * Purpose: Decorators that declare who may call a route, read by the global guards.
 * Responsibilities: @Public(), @RequireSignIn(), @RequirePermission(name) and @RequireSetupToken(), plus a reader
 *                   that returns a route's declaration (method first, then controller).
 * Public APIs: Public, RequireSignIn, RequirePermission, RequireSetupToken, readRouteAccess, RouteAccess,
 *              AllowWhileActionsPending, allowsWhileActionsPending
 * Dependencies: @nestjs/common SetMetadata, node Reflect metadata (reflect-metadata)
 * Notes: A route with no declaration is denied, and test/unit/route-declarations.test.ts fails.
 */
import { SetMetadata } from "@nestjs/common";
import type { PermissionName } from "./permission-catalog.js";

const ROUTE_ACCESS_KEY = "calomir:route-access";

export type RouteAccess =
  | { readonly kind: "public" }
  | { readonly kind: "signedIn" }
  | { readonly kind: "permission"; readonly permission: PermissionName }
  | { readonly kind: "setupToken" };

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_ACCESS_KEY, { kind: "public" } satisfies RouteAccess);

/** Any signed-in user (not Guest), e.g. for managing one's own account. */
export const RequireSignIn = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_ACCESS_KEY, { kind: "signedIn" } satisfies RouteAccess);

export const RequirePermission = (permission: PermissionName): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_ACCESS_KEY, { kind: "permission", permission } satisfies RouteAccess);

export const RequireSetupToken = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_ACCESS_KEY, { kind: "setupToken" } satisfies RouteAccess);

const PENDING_KEY = "calomir:allow-while-actions-pending";

/**
 * Marks routes a signed-in user may still call while they must change their password or set up two-factor
 * sign-in: signing in and out, "who am I", and the routes that complete those actions.
 */
export const AllowWhileActionsPending = (): MethodDecorator & ClassDecorator => SetMetadata(PENDING_KEY, true);

const PREVIEW_KEY = "calomir:allow-during-preview";

/** Marks state-changing routes still allowed while previewing ("See as"): stopping the preview and signing out. */
export const AllowDuringPreview = (): MethodDecorator & ClassDecorator => SetMetadata(PREVIEW_KEY, true);

export function allowsDuringPreview(handler: object, controller: object): boolean {
  return Reflect.getMetadata(PREVIEW_KEY, handler) === true || Reflect.getMetadata(PREVIEW_KEY, controller) === true;
}

export function allowsWhileActionsPending(handler: object, controller: object): boolean {
  return Reflect.getMetadata(PENDING_KEY, handler) === true || Reflect.getMetadata(PENDING_KEY, controller) === true;
}

/** The declaration on the handler, or else on its controller, or undefined if neither has one. */
export function readRouteAccess(handler: object, controller: object): RouteAccess | undefined {
  const fromHandler: unknown = Reflect.getMetadata(ROUTE_ACCESS_KEY, handler);
  const value: unknown = fromHandler ?? Reflect.getMetadata(ROUTE_ACCESS_KEY, controller);
  return isRouteAccess(value) ? value : undefined;
}

function isRouteAccess(value: unknown): value is RouteAccess {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const kind = (value as { kind?: unknown }).kind;
  return kind === "public" || kind === "signedIn" || kind === "permission" || kind === "setupToken";
}
