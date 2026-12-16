/**
 * Purpose: Camera streams for widgets (a printer's webcam, a public traffic camera): one connection per camera,
 *          shared by everyone watching, sent on as checked frames to addresses only the viewer was given.
 * Responsibilities: Issue a short-lived signed address for one media action of one widget's service entry (after the
 *                   call path has checked the viewer may use it) and read it back; open the camera with the entry's
 *                   secret as a call would; read an MJPEG stream frame by frame, or poll a camera that only gives single
 *                   images; keep only JPEG and PNG frames, and give each watcher at most its action's frames per second;
 *                   hand each watcher the latest frame at once, then the new ones; close a camera a few seconds after its last watcher
 *                   leaves, and end each watch after MAX_WATCH_MS (the widget asks for a new address).
 * Public APIs: MediaStreamsService, MediaAddress, MEDIA_PATH
 * Dependencies: node:crypto, @nestjs/common, ../../secrets (vault, store), ./media-frames, ./service-target,
 *               ./service-sessions, ./service-http, ./widget-manifest, ./widget-packages.service, ./widget-store
 * Notes: An address is a capability: whoever holds it may watch until it runs out (it starts a watch only within
 *        ADDRESS_MS of being given, and a watch lasts at most MAX_WATCH_MS). It names a widget, entry, action and
 *        request, and is signed with a key derived from the master key, so it can't be made up or changed. Nothing
 *        the camera sends reaches a browser unless it's an image by its bytes.
 */
import { timingSafeEqual } from "node:crypto";
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { NotFoundError } from "../../errors/app-errors.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { boundaryOf, FrameReader, frameType, MAX_FRAME_BYTES } from "./media-frames.js";
import { joinUrl } from "./service-http.js";
import { requestTarget, ServiceSessions } from "./service-sessions.js";
import { serviceTarget } from "./service-target.js";
import { serviceEntriesOf, serviceSlugOf, settingsSchemaFor, type ServiceEntry, type WidgetAction, type WidgetManifest } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore } from "./widget-store.js";

/** Where media addresses are served: "/api/widget-media/<token>". */
export const MEDIA_PATH = "/api/widget-media/";
/** How long an address may start a watch. */
const ADDRESS_MS = 2 * 60_000;
/** How long one watch lasts at most. */
const MAX_WATCH_MS = 15 * 60_000;
/** How long a camera stays open after its last watcher leaves. */
const IDLE_MS = 5000;
const CONNECT_TIMEOUT_MS = 10_000;
const RETRY_MS = 5000;

/** What an address lets its holder watch. */
interface MediaGrant {
  readonly expires: number;
  readonly widget: string;
  readonly entry: string;
  readonly action: string;
  readonly path: string;
  readonly query: string;
}

/** An address for a widget, and until when it can start a watch. */
export interface MediaAddress {
  readonly url: string;
  readonly expiresAt: string;
}

interface Camera {
  readonly watchers: Set<(frame: Uint8Array) => void>;
  latest: Uint8Array | undefined;
  stop: () => void;
  idle: ReturnType<typeof setTimeout> | undefined;
}

@Injectable()
export class MediaStreamsService implements OnModuleDestroy {
  private readonly logger = new Logger(MediaStreamsService.name);
  private readonly cameras = new Map<string, Camera>();

  public constructor(
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(WidgetStore) private readonly store: WidgetStore,
  ) {}

  /** An address for this (already checked) request: the widget puts it in an <img>. */
  public address(widget: string, entry: string, action: string, path: string, query: URLSearchParams, now = Date.now()): MediaAddress {
    const grant: MediaGrant = { expires: now + ADDRESS_MS, widget, entry, action, path, query: query.toString() };
    const payload = Buffer.from(JSON.stringify(grant)).toString("base64url");
    return { url: `${MEDIA_PATH}${payload}.${this.sign(payload)}`, expiresAt: new Date(grant.expires).toISOString() };
  }

  /**
   * Starts a watch for the holder of `token`: `send` gets each frame (the latest one first) until `stop()` or
   * MAX_WATCH_MS, and `ended` once it's over. Refused (not found) for an address that's wrong, changed or run out.
   */
  public async watch(token: string, send: (frame: Uint8Array) => void, ended: () => void, now = Date.now()): Promise<{ stop(): void }> {
    const grant = this.grantOf(token, now);
    const widget = await this.store.get(grant.widget).catch(() => undefined);
    const manifest = widget === undefined ? undefined : await this.packages.approvedManifest(widget.type).catch(() => undefined);
    const settings = widget === undefined || manifest === undefined ? undefined : settingsSchemaFor(manifest).safeParse(widget.settings);
    const entry = manifest === undefined || settings?.success !== true ? undefined : serviceEntriesOf(manifest, settings.data).find((candidate) => candidate.id === grant.entry);
    const action = manifest?.actions.find((candidate) => candidate.name === grant.action);
    if (widget === undefined || manifest === undefined || entry === undefined || action?.format !== "media" || action.service !== entry.kind) {
      throw new NotFoundError("That camera can't be watched here any more.");
    }
    const key = [entry.url, entry.secretId ?? "", entry.choice ?? "", grant.path, grant.query].join("|");
    const current = this.cameras.get(key) ?? this.open(key, manifest, entry, action, grant);
    clearTimeout(current.idle);
    current.idle = undefined;
    // Each watcher gets at most its action's frames a second. An allowance (refilled as time passes, holding up to
    // two frames) rather than a strict gap, so a frame arriving a little early, as camera frames do, isn't dropped.
    const gap = 1000 / (action.maxFps ?? 10);
    let allowance = 1;
    let last = Date.now();
    const watcher = (frame: Uint8Array): void => {
      const now = Date.now();
      allowance = Math.min(2, allowance + (now - last) / gap);
      last = now;
      if (allowance >= 1) {
        allowance -= 1;
        send(frame);
      }
    };
    current.watchers.add(watcher);
    if (current.latest !== undefined) {
      send(current.latest);
    }
    let done = false;
    const stop = (): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(limit);
      current.watchers.delete(watcher);
      if (current.watchers.size === 0) {
        current.idle = setTimeout(() => { current.stop(); this.cameras.delete(key); }, IDLE_MS);
      }
      ended();
    };
    const limit = setTimeout(stop, MAX_WATCH_MS);
    return { stop };
  }

  public onModuleDestroy(): void {
    for (const camera of this.cameras.values()) {
      clearTimeout(camera.idle);
      camera.stop();
    }
    this.cameras.clear();
  }

  private sign(payload: string): string {
    return this.vault.keyedHash("widget-media", payload).toString("base64url");
  }

  private grantOf(token: string, now: number): MediaGrant {
    const [payload = "", signature = ""] = token.split(".");
    const expected = this.sign(payload);
    if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      throw new NotFoundError("Not found.");
    }
    const grant = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as MediaGrant;
    if (!(typeof grant.expires === "number" && grant.expires > now)) {
      throw new NotFoundError("This camera address has run out: the widget asks for a new one.");
    }
    return grant;
  }

  /** Opens a camera and keeps it open (reconnecting) until stopped; frames go to its watchers. */
  private open(key: string, manifest: WidgetManifest, entry: ServiceEntry, action: WidgetAction, grant: MediaGrant): Camera {
    // A camera giving single images is asked for as often as the action that opened it allows (twice a second at most).
    const gap = 1000 / (action.maxFps ?? 10);
    const camera: Camera = { watchers: new Set(), latest: undefined, stop: () => undefined, idle: undefined };
    this.cameras.set(key, camera);
    const aborter = new AbortController();
    const state: { stopped: boolean; retry?: ReturnType<typeof setTimeout> } = { stopped: false };
    camera.stop = (): void => { state.stopped = true; clearTimeout(state.retry); aborter.abort(); };
    const frame = (image: Uint8Array): void => {
      camera.latest = image;
      camera.watchers.forEach((watcher) => { watcher(image); });
    };
    // Read through a function: the camera can be stopped while a read is under way.
    const stopped = (): boolean => state.stopped;
    const run = async (): Promise<void> => {
      while (!stopped()) {
        try {
          const request = await this.request(manifest, entry, action, grant);
          // A camera giving single images is asked again at once (read() waited the frame gap).
          if (await this.read(request, aborter.signal, gap, frame) === "again") {
            continue;
          }
        } catch (error: unknown) {
          if (!stopped()) {
            this.logger.warn(`Camera "${action.name}" of ${entry.name}: ${error instanceof Error ? error.message : "it failed"}; trying again.`);
          }
        }
        if (!stopped()) {
          await new Promise<void>((resolve) => { state.retry = setTimeout(resolve, RETRY_MS); });
        }
      }
    };
    void run();
    return camera;
  }

  /** The camera's address and headers, from the entry's secret, as a call would. */
  private async request(manifest: WidgetManifest, entry: ServiceEntry, action: WidgetAction, grant: MediaGrant): Promise<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }> {
    const kind = manifest.services[action.service];
    if (kind === undefined || entry.secretId === undefined) {
      throw new Error("its service has no secret");
    }
    const credential = await this.secrets.credentialFor(entry.secretId, entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), ...(entry.choice === undefined ? {} : { choice: entry.choice }) });
    const target = serviceTarget(kind, entry.url, credential, grant.path, entry.name);
    const query = new URLSearchParams(grant.query);
    Object.entries(target.query).forEach(([name, value]) => { query.set(name, value); });
    const url = joinUrl(target.baseUrl, target.path, query);
    const source = `${entry.url}#${entry.secretId}${entry.choice === undefined ? "" : `#${entry.choice}`}`;
    const headers = await this.sessions.run(source, kind.secret, credential, target.baseUrl, entry.name, (session) => Promise.resolve({ ...target.headers, ...session }), false, requestTarget("GET", url));
    return { url, headers };
  }

  /**
   * Reads the camera until it ends or `signal` aborts: an MJPEG stream frame by frame, or (a camera that answers with
   * one image) that image, then the next after `gap`, and so on.
   */
  private async read(request: { readonly url: string; readonly headers: Readonly<Record<string, string>> }, signal: AbortSignal, gap: number, frame: (image: Uint8Array) => void): Promise<"again" | "ended"> {
    // The timeout covers only the camera's first answer: a stream then runs for as long as it's watched.
    const connecting = new AbortController();
    const timeout = setTimeout(() => { connecting.abort(); }, CONNECT_TIMEOUT_MS);
    const response = await fetch(request.url, { headers: { ...request.headers, Accept: "multipart/x-mixed-replace, image/jpeg, image/png" }, redirect: "error", signal: AbortSignal.any([signal, connecting.signal]) })
      .finally(() => { clearTimeout(timeout); });
    if (!response.ok || response.body === null) {
      throw new Error(`it answered ${String(response.status)}`);
    }
    const boundary = boundaryOf(response.headers.get("content-type"));
    if (boundary === undefined) {
      // A single image: keep it if it is one, then ask again after the gap (at most twice a second).
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_FRAME_BYTES || frameType(bytes) === undefined) {
        throw new Error("it didn't answer with a JPEG or PNG image, or an MJPEG stream");
      }
      frame(bytes);
      await new Promise<void>((resolve) => { setTimeout(resolve, Math.max(gap, 500)); });
      return "again";
    }
    const reader = new FrameReader(boundary);
    const stream = response.body as unknown as AsyncIterable<Uint8Array>;
    for await (const chunk of stream) {
      reader.push(chunk).forEach(frame);
      if (reader.broken) {
        throw new Error("its stream isn't one Calomir can read");
      }
    }
    return "ended";
  }
}
