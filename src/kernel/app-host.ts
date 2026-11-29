/**
 * Purpose: Owns the HTTP server and the NestJS app currently serving API requests.
 * Responsibilities: Route /api and /health to the active app, serve the built frontend (themed by
 *                   PageRenderer) for everything else, and swap the active app (setup mode to normal mode) without a restart.
 * Public APIs: AppHost
 * Dependencies: node:http, express, cookie-parser, ./nest-app-factory, ../http/request-safety
 * Notes: The new app is fully initialized before the swap, then the old one is closed.
 */
import { createServer, type Server } from "node:http";
import { resolve } from "node:path";
import cookieParser from "cookie-parser";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { PageContext, PageRenderer } from "../http/page-renderer.js";
import { crossSiteProtection, securityHeaders } from "../http/request-safety.js";
import type { MountedApp } from "./nest-app-factory.js";

export class AppHost {
  private readonly outer: Express;
  private readonly server: Server;
  private active: MountedApp | undefined;
  private retiring: Promise<void> = Promise.resolve();

  public constructor(trustProxy: readonly string[], webRoot: string, pages: PageRenderer) {
    this.outer = express();
    this.outer.set("trust proxy", trustProxy.length > 0 ? [...trustProxy] : false);
    this.outer.disable("x-powered-by");
    this.outer.use(securityHeaders);
    this.outer.use(cookieParser());
    this.outer.use(crossSiteProtection);
    this.outer.use((request: Request, response: Response, next: NextFunction) => {
      this.dispatch(request, response, next);
    });
    this.serveFrontend(this.outer, resolve(webRoot), pages);
    this.server = createServer(this.outer);
  }

  /** The request listener, for tests that drive the host without a port. */
  public get requestListener(): Express {
    return this.outer;
  }

  /**
   * Makes `next` the active app. The previous app is closed shortly afterwards rather than at once,
   * because the request that triggered the swap (e.g. the last setup step) is still running inside it.
   */
  public swap(next: MountedApp): void {
    const previous = this.active;
    this.active = next;
    if (previous !== undefined) {
      this.retiring = this.retiring.then(() => AppHost.closeLater(previous));
    }
  }

  public async listen(port: number, host: string): Promise<void> {
    await new Promise<void>((resolveListen) => this.server.listen(port, host, resolveListen));
  }

  public async close(): Promise<void> {
    if (this.server.listening) {
      const closed = new Promise<void>((resolveClose) => this.server.close(() => { resolveClose(); }));
      // Event streams never end on their own; without this, close() would wait for them forever.
      this.server.closeAllConnections();
      await closed;
    }
    await this.retiring;
    await this.active?.close();
    this.active = undefined;
  }

  private static async closeLater(app: MountedApp): Promise<void> {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    try {
      await app.close();
    } catch {
      // The retired app has no port and no shared resources; a failed close is harmless.
    }
  }

  private dispatch(request: Request, response: Response, next: NextFunction): void {
    const isApi = request.path === "/health" || request.path.startsWith("/api/");
    if (!isApi) {
      next();
      return;
    }
    if (this.active === undefined) {
      response.status(503).json({ error: { code: "starting", message: "The server is starting." } });
      return;
    }
    this.active.handler(request, response, next);
  }

  /** The active app's view of who's asking (theme, mode, title); the defaults if it has none or it fails. */
  private async pageContext(request: Request): Promise<PageContext | undefined> {
    const resolve = this.active?.pageContext;
    if (resolve === undefined) {
      return undefined;
    }
    try {
      return await resolve(request);
    } catch {
      // The page still loads with the default look; the app's own API calls will surface the real problem.
      return undefined;
    }
  }

  private serveFrontend(app: Express, webRoot: string, pages: PageRenderer): void {
    app.use(express.static(webRoot, { index: false, maxAge: "1h" }));
    app.get(/.*/, (request: Request, response: Response, next: NextFunction) => {
      // A missing built file (e.g. a page from before a rebuild asking for an old script) is a plain 404:
      // answering with the page would leave the browser with an HTML "script" it refuses to run, and a blank screen.
      if (request.path.startsWith("/api/") || request.path.startsWith("/assets/") || !pages.available) {
        response.status(404).json({ error: { code: "not_found", message: "Not found." } });
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      void this.pageContext(request)
        .then((context) => { response.type("html").send(pages.render(context)); })
        .catch((error: unknown) => { next(error); });
    });
  }
}
