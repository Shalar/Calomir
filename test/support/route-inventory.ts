/**
 * Purpose: Lists every HTTP route a NestJS module tree registers, with its access declaration.
 * Responsibilities: Walk a DynamicModule's controllers and imports, read Nest route metadata (path and method), and
 *                   pair each handler with readRouteAccess().
 * Public APIs: listRoutes, RouteEntry
 * Dependencies: @nestjs/common constants, ../../src/permissions/route-access
 * Notes: Used by the test that fails when any route lacks @Public/@RequirePermission/@RequireSetupToken.
 */
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { RequestMethod, type DynamicModule, type Type } from "@nestjs/common";
import { readRouteAccess, type RouteAccess } from "../../src/permissions/route-access.js";

export interface RouteEntry {
  readonly controller: string;
  readonly handler: string;
  readonly path: string;
  /** GET, POST, PUT, DELETE, PATCH… */
  readonly method: string;
  readonly access: RouteAccess | undefined;
}

type ModuleLike = DynamicModule | Type;

export function listRoutes(root: ModuleLike): RouteEntry[] {
  const seen = new Set<unknown>();
  const routes: RouteEntry[] = [];
  const visit = (module: ModuleLike): void => {
    if (seen.has(module)) {
      return;
    }
    seen.add(module);
    const dynamic = "module" in module ? module : undefined;
    const controllers: Type[] = [...(dynamic?.controllers ?? []), ...metadataList<Type>("controllers", dynamic?.module ?? module)];
    for (const controller of controllers) {
      routes.push(...routesOf(controller));
    }
    const imports = [...(dynamic?.imports ?? []), ...metadataList<ModuleLike>("imports", dynamic?.module ?? module)];
    for (const imported of imports) {
      if (typeof imported === "function" || (typeof imported === "object" && "module" in imported)) {
        visit(imported);
      }
    }
  };
  visit(root);
  return routes;
}

function routesOf(controller: Type): RouteEntry[] {
  const prefix = String(Reflect.getMetadata(PATH_METADATA, controller) ?? "");
  const prototype = controller.prototype as Record<string, unknown>;
  const entries: RouteEntry[] = [];
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const handler = prototype[name];
    if (name === "constructor" || typeof handler !== "function" || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) {
      continue;
    }
    entries.push({
      controller: controller.name,
      handler: name,
      path: `/${prefix}/${String(Reflect.getMetadata(PATH_METADATA, handler) ?? "")}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1"),
      method: RequestMethod[Number(Reflect.getMetadata(METHOD_METADATA, handler))] ?? "GET",
      access: readRouteAccess(handler, controller),
    });
  }
  return entries;
}

function metadataList<T>(key: string, target: unknown): T[] {
  const value: unknown = Reflect.getMetadata(key, target as object);
  return Array.isArray(value) ? (value as T[]) : [];
}
