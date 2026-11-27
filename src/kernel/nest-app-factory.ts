/**
 * Purpose: Builds a NestJS application on its own Express instance without listening on a port.
 * Responsibilities: Create and init the app with shared settings (body limits, trust proxy) and
 *                   return its request handler, so the AppHost can swap apps at runtime.
 * Public APIs: NestAppFactory, MountedApp
 * Dependencies: @nestjs/core, @nestjs/platform-express, express
 * Notes: The outer server (AppHost) owns the port; inner apps only handle requests passed to them.
 */
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter, type NestExpressApplication } from "@nestjs/platform-express";
import type { DynamicModule, LoggerService, LogLevel } from "@nestjs/common";
import express, { type Express } from "express";

export interface MountedApp {
  readonly handler: Express;
  close(): Promise<void>;
}

export class NestAppFactory {
  public constructor(
    private readonly trustProxy: readonly string[],
    private readonly logger: LoggerService | LogLevel[] | false,
  ) {}

  public async create(module: DynamicModule): Promise<MountedApp> {
    const instance = express();
    instance.set("trust proxy", this.trustProxy.length > 0 ? [...this.trustProxy] : false);
    instance.disable("x-powered-by");
    const app = await NestFactory.create<NestExpressApplication>(module, new ExpressAdapter(instance), {
      logger: this.logger,
      bodyParser: false,
    });
    app.useBodyParser("json", { limit: "256kb" });
    // Only the OIDC back-channel logout endpoint receives form posts (from the IdP, server to server).
    app.useBodyParser("urlencoded", { limit: "32kb", extended: false });
    await app.init();
    return { handler: instance, close: () => app.close() };
  }
}
