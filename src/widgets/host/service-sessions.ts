/**
 * Purpose: Sign-in sessions for services whose login isn't HTTP Basic on every request (qBittorrent, Deluge,
 *          Transmission, Pi-hole).
 * Responsibilities: Run a request with the session's values (cookies or a header), signing in first when there's no
 *                   session; after a 401 or 403, sign in again once and repeat the request; on a handshake status
 *                   (Transmission's 409), take the new value from that answer and repeat once; after a failed sign-in,
 *                   wait a minute before trying again; share one sign-in among requests made at the same time;
 *                   keep several values from one sign-in (alsoKeep); answer HTTP Digest challenges (digest-auth).
 * Public APIs: ServiceSessions, DigestTarget, requestTarget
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
import { digestAuthorization, parseDigestChallenge, type DigestChallenge } from "./digest-auth.js";
import { basicAuthorization, type Credential } from "./service-credentials.js";
import { ServiceHttp, ServiceRejectedError } from "./service-http.js";
import type { KeepSpec } from "./service-kinds.js";
import type { SecretSpec } from "./widget-manifest.js";

type Session = NonNullable<Extract<SecretSpec, { type: "login" }>["session"]>;
type Held = Readonly<Record<string, string>>;
type SignInAnswer = Awaited<ReturnType<ServiceHttp["signIn"]>>;

/** What a Digest answer covers: the request's method and target (its path and query, as sent). */
export interface DigestTarget {
  readonly method: string;
  readonly uri: string;
}

/** The Digest target of a request to `url`. */
export function requestTarget(method: string, url: string): DigestTarget {
  const parsed = new URL(url);
  return { method, uri: `${parsed.pathname}${parsed.search}` };
}

const RETRY_AFTER_MS = 60_000;
const MAX_SESSIONS = 1000;
const HEADER_TEXT = /^[\x20-\x7E]{1,4096}$/;

/** What a sign-in fills in: a login's username and password, or a key as "{secret}". */
interface SignInValues {
  readonly username: string;
  readonly password: string;
  readonly secret: string;
}

function valuesOf(credential: Credential): SignInValues | undefined {
  if (credential.type === "login") {
    return { username: credential.username, password: credential.password, secret: credential.password };
  }
  return credential.type === "key" ? { username: "", password: "", secret: credential.value } : undefined;
}

function fill(text: string, values: SignInValues): string {
  return text.split("{username}").join(values.username).split("{password}").join(values.password).split("{secret}").join(values.secret);
}

function fillJson(value: unknown, values: SignInValues): unknown {
  if (typeof value === "string") {
    return fill(value, values);
  }
  if (Array.isArray(value)) {
    return value.map((item) => fillJson(item, values));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, fillJson(item, values)]));
  }
  return value;
}

@Injectable()
export class ServiceSessions {
  private readonly sessions = new Map<string, Held>();
  private readonly signingIn = new Map<string, Promise<Held>>();
  private readonly failedAt = new Map<string, number>();
  /** Each source's last Digest challenge, and how often it's been answered. */
  private readonly digests = new Map<string, { readonly challenge: DigestChallenge; nc: number }>();

  public constructor(@Inject(ServiceHttp) private readonly http: ServiceHttp) {}

  /**
   * Runs `send` with the session's headers for the service entry `key`. Without a session in the manifest, `send`
   * runs once with none.
   */
  public async run<T>(key: string, spec: SecretSpec, credential: Credential, baseUrl: string, service: string, send: (headers: Held) => Promise<T>, publicOnly = false, request: DigestTarget = { method: "GET", uri: "/" }): Promise<T> {
    if (spec.type === "login" && spec.digest === true && credential.type === "login") {
      return this.withDigest(key, credential, request, send);
    }
    const session = spec.type === "login" || spec.type === "key" ? spec.session : undefined;
    const values = valuesOf(credential);
    if (session === undefined || values === undefined || credential.type !== spec.type) {
      return send({});
    }
    let fresh = false;
    let held = this.sessions.get(key);
    if (held === undefined) {
      held = session.signIn === undefined ? {} : await this.signIn(key, session, values, baseUrl, service, publicOnly);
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
        return send(await this.signIn(key, session, values, baseUrl, service, publicOnly));
      }
      throw error;
    }
  }

  /** Forgets one source's session (a person signed out, or signed in again). */
  public forget(key: string): void {
    this.sessions.delete(key);
    this.failedAt.delete(key);
    this.digests.delete(key);
  }

  /**
   * HTTP Digest: answers the server's last challenge for this source (counting its uses), and when the server asks
   * again (a first request, or a stale nonce), answers its new challenge once. The password itself never travels.
   */
  private async withDigest<T>(key: string, credential: Extract<Credential, { type: "login" }>, request: DigestTarget, send: (headers: Held) => Promise<T>): Promise<T> {
    const answer = (state: { readonly challenge: DigestChallenge; nc: number }): Held => {
      state.nc += 1;
      return { Authorization: digestAuthorization(state.challenge, request.method, request.uri, credential.username, credential.password, state.nc) };
    };
    const known = this.digests.get(key);
    try {
      return await send(known === undefined ? {} : answer(known));
    } catch (error: unknown) {
      const challenge = error instanceof ServiceRejectedError && error.status === 401 ? parseDigestChallenge(error.responseHeaders.get("www-authenticate")) : undefined;
      if (challenge === undefined) {
        throw error;
      }
      const state = { challenge, nc: 0 };
      this.digests.set(key, state);
      while (this.digests.size > MAX_SESSIONS) {
        const oldest = this.digests.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        this.digests.delete(oldest);
      }
      return send(answer(state));
    }
  }

  /** Forgets every session (a secret's value or addresses changed). */
  public clear(): void {
    this.sessions.clear();
    this.failedAt.clear();
    this.digests.clear();
  }

  private async signIn(key: string, session: Session, credential: SignInValues, baseUrl: string, service: string, publicOnly: boolean): Promise<Held> {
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

  private async attemptSignIn(session: Session, credential: SignInValues, baseUrl: string, service: string, publicOnly: boolean): Promise<Held> {
    const signIn = session.signIn;
    if (signIn === undefined) {
      return {};
    }
    const answer = await this.http.signIn({
      service, url: `${baseUrl.replace(/\/+$/, "")}${signIn.path}`, publicOnly,
      headers: session.basic === true ? { Authorization: basicAuthorization(credential.username, credential.password) } : {},
      ...(signIn.form === undefined
        ? { json: fillJson(signIn.json, credential) }
        : { form: Object.fromEntries(Object.entries(signIn.form).map(([name, value]) => [name, fill(value, credential)])) }),
    });
    const refused = new ServiceCallError(`${service} refused the sign-in. Check the username and password.`);
    if (answer.status < 200 || answer.status >= 300) {
      throw refused;
    }
    // Every kept value must be there: a sign-in that gives only some of them didn't work.
    const held: Record<string, string> = {};
    for (const keep of [session.keep, ...(session.alsoKeep ?? [])]) {
      const value = ServiceSessions.kept(keep, answer);
      if (value === undefined) {
        throw refused;
      }
      for (const [name, text] of Object.entries(value)) {
        held[name] = name === "Cookie" && held[name] !== undefined ? `${held[name]}; ${text}` : text;
      }
    }
    return held;
  }

  /** One kept value from a sign-in's answer, as the header(s) it's sent back in; undefined if it isn't there. */
  private static kept(keep: KeepSpec, answer: SignInAnswer): Held | undefined {
    switch (keep.from) {
      case "cookie": {
        const pairs = keep.names.map((name) => {
          const cookie = answer.cookies.find((candidate) => candidate.startsWith(`${name}=`));
          const value = cookie?.slice(name.length + 1).split(";")[0] ?? "";
          return /^[\x21-\x7E]{1,4096}$/.test(value) && !value.includes(",") ? `${name}=${value}` : undefined;
        });
        return pairs.some((pair) => pair === undefined) ? undefined : { Cookie: pairs.join("; ") };
      }
      case "header": {
        const value = answer.headers.get(keep.name);
        const sent = value === null ? null : keep.format === undefined ? value : keep.format.replace("{secret}", () => value);
        return sent === null || value === null || !HEADER_TEXT.test(value) || !HEADER_TEXT.test(sent) ? undefined : { [keep.sendAs ?? keep.name]: sent };
      }
      case "json": {
        let parsed: unknown;
        try {
          parsed = JSON.parse(answer.text) as unknown;
        } catch {
          return undefined;
        }
        const value = valueAt(parsed, keep.path);
        const text = typeof value === "number" ? String(value) : value;
        if (typeof text !== "string" || !HEADER_TEXT.test(text)) {
          return undefined;
        }
        const sent = keep.format === undefined ? text : keep.format.replace("{secret}", () => text);
        return HEADER_TEXT.test(sent) ? { [keep.sendAs]: sent } : undefined;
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
