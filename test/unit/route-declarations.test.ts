/**
 * Purpose: Fails if any route in either app mode has no access declaration.
 * Responsibilities: Inventory normal-mode and setup-mode routes; check the inventory works on a bad controller.
 * Dependencies: ../support/route-inventory, src app modules
 */
import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import type { DatabaseConnector } from "@diademwom/db";
import { describe, expect, it } from "vitest";
import { NormalModeModule } from "../../src/app/normal-mode.module.js";
import type { OidcClientFactory } from "../../src/auth/oidc/oidc-client.js";
import type { DatabaseHandle } from "../../src/db/database-handle.js";
import { SecretVault } from "../../src/secrets/secret-vault.js";
import { SetupModeModule } from "../../src/setup-http/setup-mode.module.js";
import type { SetupFlow } from "../../src/setup/setup-flow.js";
import { listRoutes } from "../support/route-inventory.js";
import { DEFAULT_SESSION_LIFETIME } from "../../src/config/session-lifetime.js";
import { IconFetcher, MemoryIconStore } from "@diademwom/icon-resolver/server";
import type { ThemeCatalog } from "../../src/themes/theme-catalog.js";

const normalRoutes = listRoutes(
  NormalModeModule.forRoot({
    database: {} as DatabaseHandle,
    connector: {} as DatabaseConnector,
    vault: SecretVault.withKey(Buffer.alloc(32)),
    config: { version: 1, trustedProxies: [] },
    oidcClients: {} as OidcClientFactory,
    sessionLifetime: DEFAULT_SESSION_LIFETIME,
    iconFetcher: new IconFetcher({ store: new MemoryIconStore() }),
    themes: {} as ThemeCatalog,
    widgetsDir: undefined,
  }),
);
const setupRoutes = listRoutes(SetupModeModule.forRoot({} as SetupFlow));

describe("route access declarations", () => {
  it("finds routes in both modes", () => {
    expect(normalRoutes.length).toBeGreaterThan(3);
    expect(setupRoutes.length).toBeGreaterThan(3);
  });

  it.each(normalRoutes.map((route) => [`${route.controller}.${route.handler} ${route.path}`, route] as const))(
    "normal mode: %s declares public, sign-in or a permission",
    (_label, route) => {
      expect(route.access, "missing @Public(), @RequireSignIn() or @RequirePermission()").toBeDefined();
      expect(route.access?.kind, "setup-token routes don't belong in normal mode").not.toBe("setupToken");
    },
  );

  it.each(setupRoutes.map((route) => [`${route.controller}.${route.handler} ${route.path}`, route] as const))(
    "setup mode: %s declares public or the setup token",
    (_label, route) => {
      expect(route.access, "missing @Public() or @RequireSetupToken()").toBeDefined();
      expect(["public", "setupToken"], "normal-mode declarations don't belong in setup mode").toContain(route.access?.kind);
    },
  );

  it("only health and mode are public during setup", () => {
    expect(setupRoutes.filter((route) => route.access?.kind === "public").map((route) => route.path).sort()).toEqual(["/api/mode", "/health"]);
  });

  it("detects an undeclared route", () => {
    @Controller("oops")
    class UndeclaredController {
      @Get()
      public get(): string {
        return "";
      }
    }
    @Module({ controllers: [UndeclaredController] })
    class OopsModule {}
    expect(listRoutes(OopsModule)).toEqual([expect.objectContaining({ handler: "get", access: undefined })]);
  });
});
