/**
 * Purpose: Builds a NestJS application on its own Express instance without listening on a port.
 * Responsibilities: Create and init the app with shared settings (body limits, trust proxy) and
 *                   return its request handler, so the AppHost can swap apps at runtime.
 * Public APIs: NestAppFactory, MountedApp, CreatedApp
 * Dependencies: @nestjs/core, @nestjs/platform-express, express
 * Notes: The outer server (AppHost) owns the port; inner apps only handle requests passed to them.
 */
import { ICON_UPLOAD_PATH } from "../icons/custom-icons.controller.js";
import { THEME_BUNDLE_PATH } from "../themes/appearance-admin.controller.js";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter, type NestExpressApplication } from "@nestjs/platform-express";
import type { DynamicModule, LoggerService, LogLevel } from "@nestjs/common";
import express, { type Express, type Request } from "express";
import type { PageContext } from "../http/page-renderer.js";
import { PACKAGE_UPLOAD_PATH } from "../widgets/host/widget-schemas.js";

export interface MountedApp {
  readonly handler: Express;
  close(): Promise<void>;
  /** The theme, mode and title for a page request (normal mode only; setup pages use the defaults). */
  readonly pageContext?: (request: Request) => Promise<PageContext>;
}

/** A NestJS app before it's handed to the host, with access to its providers. */
export interface CreatedApp extends MountedApp {
  get<T>(token: abstract new (...args: never[]) => T): T;
}

export class NestAppFactory {
  public constructor(
    private readonly trustProxy: readonly string[],
    private readonly logger: LoggerService | LogLevel[] | false,
  ) {}

  public async create(module: DynamicModule): Promise<CreatedApp> {
    const instance = express();
    instance.set("trust proxy", this.trustProxy.length > 0 ? [...this.trustProxy] : false);
    instance.disable("x-powered-by");
    // Widget package uploads (a zip as base64 in JSON) need more than the usual limit; this parser runs first for
    // that path only, and the general one below then skips the already-parsed body.
    instance.use(PACKAGE_UPLOAD_PATH, express.json({ limit: "4mb" }));
    // Icon uploads too (an image up to 1 MB, as base64).
    instance.use(ICON_UPLOAD_PATH, express.json({ limit: "2mb" }));
    // And theme bundles (a zip up to 6 MiB, as base64).
    instance.use(THEME_BUNDLE_PATH, express.json({ limit: "9mb" }));
    // Nest types its options as a class, but its API takes a plain object.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    const app = await NestFactory.create<NestExpressApplication>(module, new ExpressAdapter(instance), {
      logger: this.logger,
      bodyParser: false,
    });
    app.useBodyParser("json", { limit: "256kb" });
    // Only the OIDC back-channel logout endpoint receives form posts (from the IdP, server to server).
    app.useBodyParser("urlencoded", { limit: "32kb", extended: false });
    await app.init();
    return { handler: instance, close: () => app.close(), get: <T>(token: abstract new (...args: never[]) => T): T => app.get<T>(token) };
  }
}
