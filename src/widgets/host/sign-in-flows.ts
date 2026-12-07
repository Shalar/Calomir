/**
 * Purpose: Sign-ins where a person never types a password into Calomir: they approve Calomir at the service itself,
 *          and Calomir receives a token for them.
 * Responsibilities: "plex": ask plex.tv for a PIN, send the person to Plex's own approval page, and poll the PIN for
 *                   their Plex token. "jellyfin": start Quick Connect at the admin's Jellyfin address, show the person
 *                   its code to enter in a Jellyfin app they're signed in to, and poll it, then exchange it for an
 *                   access token. Each returns the token once approved; the caller tries it and saves it.
 * Public APIs: SignInFlows, FlowStart, FlowResult, PendingFlow, PLEX_TV_URL
 * Dependencies: @nestjs/common, zod, ../../config/app-version, ../../errors/app-errors, ../../secrets/secret-vault,
 *               ./service-http
 * Notes: The endpoints are fixed here, not in manifests: a widget only names the flow. Calomir's Plex client id and
 *        each person's Jellyfin device id are keyed hashes, stable but meaningless outside Calomir; a person's own
 *        device id keeps Jellyfin from ending one person's session when another signs in. Every answer is checked.
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";
import { appVersion } from "../../config/app-version.js";
import { ServiceCallError } from "../../errors/app-errors.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { ServiceHttp, ServiceRejectedError } from "./service-http.js";
import type { SignInFlow } from "./service-kinds.js";

/** Where plex.tv is (tests point it at a fake). */
export const PLEX_TV_URL = Symbol("PlexTvUrl");
const PLEX_TV = "https://plex.tv";
const PLEX_APP = "https://app.plex.tv/auth#?";

/** What the person is shown: a page to approve Calomir on (Plex), or a code to enter (Jellyfin). */
export interface FlowStart {
  readonly url?: string;
  readonly code?: string;
}

/** What Calomir keeps (in memory) while it waits for the person: never sent to the browser. */
export type PendingFlow = { readonly flow: "plex"; readonly pin: number } | { readonly flow: "jellyfin"; readonly url: string; readonly secret: string; readonly deviceId: string };

const plexPin = z.object({ id: z.number().int(), code: z.string().min(1).max(64), authToken: z.string().max(200).nullable().optional() });
const quickConnect = z.object({ Secret: z.string().min(1).max(200), Code: z.string().min(1).max(32), Authenticated: z.boolean().optional() });
const jellyfinAuth = z.object({ AccessToken: z.string().min(1).max(200), User: z.object({ Id: z.string().min(1).max(255) }).optional() });
const plexUser = z.object({ id: z.number().int() });

/** What an approved flow gives: the token, and the account it signed in (for linking), when the service says. */
export interface FlowResult {
  readonly token: string;
  readonly accountId?: string;
}

/** The service's answer, checked; anything else is the service's fault, said plainly. */
function answer<T>(schema: z.ZodType<T>, service: string, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ServiceCallError(`${service} answered with something Calomir didn't expect.`);
  }
  return parsed.data;
}

@Injectable()
export class SignInFlows {
  private readonly plexTv: string;

  public constructor(
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Optional() @Inject(PLEX_TV_URL) plexTv: string | undefined,
  ) {
    this.plexTv = plexTv ?? PLEX_TV;
  }

  /** Starts `flow` for one person's sign-in (`seed` names it: widget, service entry and person) at the admin's `url`. */
  public async start(flow: SignInFlow, url: string, seed: string): Promise<{ readonly shown: FlowStart; readonly pending: PendingFlow }> {
    if (flow === "plex") {
      const pin = answer(plexPin, "Plex", await this.http.requestJson({ service: "Plex", method: "POST", baseUrl: this.plexTv, path: "/api/v2/pins", query: new URLSearchParams({ strong: "true" }), headers: this.plexHeaders() }));
      const page = new URLSearchParams({ clientID: this.plexClient(), code: pin.code, "context[device][product]": "Calomir" });
      return { shown: { url: `${PLEX_APP}${page.toString()}` }, pending: { flow: "plex", pin: pin.id } };
    }
    const deviceId = this.vault.keyedHash("jellyfin-device", seed).toString("hex").slice(0, 32);
    try {
      const started = answer(quickConnect, "Jellyfin", await this.http.requestJson({ service: "Jellyfin", method: "POST", baseUrl: url, path: "/QuickConnect/Initiate", query: new URLSearchParams(), headers: SignInFlows.jellyfinHeaders(deviceId) }));
      return { shown: { code: started.Code }, pending: { flow: "jellyfin", url, secret: started.Secret, deviceId } };
    } catch (error: unknown) {
      if (error instanceof ServiceRejectedError && (error.status === 401 || error.status === 403 || error.status === 400)) {
        throw new ServiceCallError("Jellyfin's Quick Connect is turned off. An admin can turn it on in Jellyfin (Dashboard → General), or sign in with a key instead.");
      }
      throw error;
    }
  }

  /** The token (and account) once the person approved, or undefined while Calomir is still waiting. Throws if the flow ended. */
  public async poll(pending: PendingFlow): Promise<FlowResult | undefined> {
    if (pending.flow === "plex") {
      try {
        const pin = answer(plexPin, "Plex", await this.http.requestJson({ service: "Plex", method: "GET", baseUrl: this.plexTv, path: `/api/v2/pins/${String(pending.pin)}`, query: new URLSearchParams(), headers: this.plexHeaders() }));
        if (pin.authToken === null || pin.authToken === undefined) {
          return undefined;
        }
        // Their Plex account: the user id Plex's own services (and Tautulli) know them by.
        const user = answer(plexUser, "Plex", await this.http.requestJson({ service: "Plex", method: "GET", baseUrl: this.plexTv, path: "/api/v2/user", query: new URLSearchParams(), headers: { ...this.plexHeaders(), "X-Plex-Token": pin.authToken } }));
        return { token: pin.authToken, accountId: String(user.id) };
      } catch (error: unknown) {
        if (error instanceof ServiceRejectedError && error.status === 404) {
          throw new ServiceCallError("The Plex sign-in ran out of time. Start again.");
        }
        throw error;
      }
    }
    const headers = SignInFlows.jellyfinHeaders(pending.deviceId);
    const state = answer(quickConnect, "Jellyfin", await this.http.requestJson({ service: "Jellyfin", method: "GET", baseUrl: pending.url, path: "/QuickConnect/Connect", query: new URLSearchParams({ secret: pending.secret }), headers }));
    if (state.Authenticated !== true) {
      return undefined;
    }
    const signedIn = answer(jellyfinAuth, "Jellyfin", await this.http.requestJson({ service: "Jellyfin", method: "POST", baseUrl: pending.url, path: "/Users/AuthenticateWithQuickConnect", query: new URLSearchParams(), headers, body: { Secret: pending.secret } }));
    return { token: signedIn.AccessToken, ...(signedIn.User === undefined ? {} : { accountId: signedIn.User.Id }) };
  }

  private plexClient(): string {
    return this.vault.keyedHash("plex-client-id", "calomir").toString("hex").slice(0, 32);
  }

  private plexHeaders(): Record<string, string> {
    return { "X-Plex-Product": "Calomir", "X-Plex-Client-Identifier": this.plexClient() };
  }

  private static jellyfinHeaders(deviceId: string): Record<string, string> {
    return { Authorization: `MediaBrowser Client="Calomir", Device="Calomir", DeviceId="${deviceId}", Version="${appVersion().replace(/[^0-9A-Za-z.-]/g, "")}"` };
  }
}
