/**
 * Purpose: Sign-in sessions for services whose login isn't HTTP Basic on every request (qBittorrent, Deluge,
 *          Transmission, Pi-hole).
 * Responsibilities: Run a request with the session's values (cookies or a header), signing in first when there's no
 *                   session; after a 401 or 403, sign in again once and repeat the request; on a handshake status
 *                   (Transmission's 409), take the new value from that answer and repeat once; after a failed sign-in,
 *                   wait a minute before trying again; share one sign-in among requests made at the same time.
 * Public APIs: ServiceSessions
 * Dependencies: @nestjs/common, ../../errors/app-errors, ./service-http, ./service-credentials, ./widget-manifest,
 *               ./data-filters (valueAt)
 * Notes: Sessions live in server memory only, per service entry (address and secret), and never reach a widget.
 *        "{username}" and "{password}" are filled in with split/join (no replacement patterns), form-encoded or
 *        JSON-escaped by the request itself, so a password can't change the request's shape. Kept values must be
 *        printable header text. Sign-in answers never appear in errors: wrong passwords and odd answers read alike.
 *        The back-off keeps a wrong password from turning into a burst of sign-ins (qBittorrent bans IPs).
 */
import { Inject, Injectable } from "@nestjs/common";
import { ServiceCallError } from "../../errors/app-errors.js";
import { valueAt } from "./data-filters.js";
import { basicAuthorization, type Credential } from "./service-credentials.js";
import { ServiceHttp, ServiceRejectedError } from "./service-http.js";
import type { SecretSpec } from "./widget-manifest.js";

type Session = NonNullable<Extract<SecretSpec, { type: "login" }>["session"]>;
type Held = Readonly<Record<string, string>>;

const RETRY_AFTER_MS = 60_000;
const MAX_SESSIONS = 1000;
const HEADER_TEXT = /^[\x20-\x7E]{1,4096}$/;

function fill(text: string, username: string, password: string): string {
  return text.split("{username}").join(username).split("{password}").join(password);
}

function fillJson(value: unknown, username: string, password: string): unknown {
  if (typeof value === "string") {
    return fill(value, username, password);
  }
  if (Array.isArray(value)) {
    return value.map((item) => fillJson(item, username, password));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, fillJson(item, username, password)]));
  }
  return value;
}

@Injectable()
export class ServiceSessions {
  private readonly sessions = new Map<string, Held>();
  private readonly signingIn = new Map<string, Promise<Held>>();
  private readonly failedAt = new Map<string, number>();

  public constructor(@Inject(ServiceHttp) private readonly http: ServiceHttp) {}

  /**
   * Runs `send` with the session's headers for the service entry `key`. Without a session in the manifest, `send`
   * runs once with none.
   */
  public async run<T>(key: string, spec: SecretSpec, credential: Credential, baseUrl: string, service: string, send: (headers: Held) => Promise<T>, publicOnly = false): Promise<T> {
    const session = spec.type === "login" ? spec.session : undefined;
    if (session === undefined || credential.type !== "login") {
      return send({});
    }
    let fresh = false;
    let held = this.sessions.get(key);
    if (held === undefined) {
      held = session.signIn === undefined ? {} : await this.signIn(key, session, credential, baseUrl, service, publicOnly);
      fresh = session.signIn !== undefined;
    }
    try {
      return await send(held);
    } catch (error: unknown) {
      if (!(error instanceof ServiceRejectedError)) {
        throw error;
      }
      if (session.handshakeStatus === error.status && session.keep.from === "header") {
        const value = error.responseHeaders.get(session.keep.name);
        if (value === null || !HEADER_TEXT.test(value)) {
          throw error;
        }
        const next = { [session.keep.sendAs ?? session.keep.name]: value };
        this.remember(key, next);
        return send(next);
      }
      if (session.signIn !== undefined && !fresh && (error.status === 401 || error.status === 403)) {
        this.sessions.delete(key);
        return send(await this.signIn(key, session, credential, baseUrl, service, publicOnly));
      }
      throw error;
    }
  }

  /** Forgets one source's session (a person signed out, or signed in again). */
  public forget(key: string): void {
    this.sessions.delete(key);
    this.failedAt.delete(key);
  }

  /** Forgets every session (a secret's value or addresses changed). */
  public clear(): void {
    this.sessions.clear();
    this.failedAt.clear();
  }

  private async signIn(key: string, session: Session, credential: Extract<Credential, { type: "login" }>, baseUrl: string, service: string, publicOnly: boolean): Promise<Held> {
    const failed = this.failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < RETRY_AFTER_MS) {
      throw new ServiceCallError(`${service} refused to sign in a moment ago; Calomir tries again after a minute. Check the username and password.`);
    }
    const running = this.signingIn.get(key);
    if (running !== undefined) {
      return running;
    }
    const attempt = this.attemptSignIn(session, credential, baseUrl, service, publicOnly).then(
      (held) => { this.failedAt.delete(key); this.remember(key, held); return held; },
      (error: unknown) => { this.failedAt.set(key, Date.now()); throw error; },
    ).finally(() => { this.signingIn.delete(key); });
    this.signingIn.set(key, attempt);
    return attempt;
  }

  private async attemptSignIn(session: Session, credential: Extract<Credential, { type: "login" }>, baseUrl: string, service: string, publicOnly: boolean): Promise<Held> {
    const signIn = session.signIn;
    if (signIn === undefined) {
      return {};
    }
    const { username, password } = credential;
    const answer = await this.http.signIn({
      service, url: `${baseUrl.replace(/\/+$/, "")}${signIn.path}`, publicOnly,
      headers: session.basic === true ? { Authorization: basicAuthorization(username, password) } : {},
      ...(signIn.form === undefined
        ? { json: fillJson(signIn.json, username, password) }
        : { form: Object.fromEntries(Object.entries(signIn.form).map(([name, value]) => [name, fill(value, username, password)])) }),
    });
    const refused = new ServiceCallError(`${service} refused the sign-in. Check the username and password.`);
    if (answer.status < 200 || answer.status >= 300) {
      throw refused;
    }
    const keep = session.keep;
    switch (keep.from) {
      case "cookie": {
        const pairs = keep.names.map((name) => {
          const cookie = answer.cookies.find((candidate) => candidate.startsWith(`${name}=`));
          const value = cookie?.slice(name.length + 1).split(";")[0] ?? "";
          return /^[\x21-\x7E]{1,4096}$/.test(value) && !value.includes(",") ? `${name}=${value}` : undefined;
        });
        if (pairs.some((pair) => pair === undefined)) {
          throw refused;
        }
        return { Cookie: pairs.join("; ") };
      }
      case "header": {
        const value = answer.headers.get(keep.name);
        if (value === null || !HEADER_TEXT.test(value)) {
          throw refused;
        }
        return { [keep.sendAs ?? keep.name]: value };
      }
      case "json": {
        let parsed: unknown;
        try {
          parsed = JSON.parse(answer.text) as unknown;
        } catch {
          throw refused;
        }
        const value = valueAt(parsed, keep.path);
        const text = typeof value === "number" ? String(value) : value;
        if (typeof text !== "string" || !HEADER_TEXT.test(text)) {
          throw refused;
        }
        return { [keep.sendAs]: text };
      }
    }
  }

  private remember(key: string, held: Held): void {
    this.sessions.delete(key);
    this.sessions.set(key, held);
    while (this.sessions.size > MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.sessions.delete(oldest);
    }
  }
}
