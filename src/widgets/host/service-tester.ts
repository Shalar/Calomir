/**
 * Purpose: Tries a service with a credential before anyone relies on it: the check behind "Test" in the widget editor
 *          and the one every new secret must pass.
 * Responsibilities: Pick how to test a service kind (testServicePlan): its testPath, or else one of its own read
 *                   actions that needs no item id, called with safe defaults (a date range of the next week, an enum's
 *                   first value, an integer's minimum, false). Run it (ServiceTester) through the same target
 *                   (service-target), sign-in sessions and parsers as real calls, and turn a 401 or 403 into "refused
 *                   this credential".
 * Public APIs: ServiceTester, testServicePlan, TestPlan
 * Dependencies: @nestjs/common, ./widget-manifest, ./service-http, ./service-sessions, ./service-target, ./call-params,
 *               ./feed-request, ../../errors/app-errors
 * Notes: Only the outcome comes back, never the answer. widget-manifest.ts refuses services that have nothing to
 *        test with, so every service has a plan.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ServiceCallError } from "../../errors/app-errors.js";
import { buildBody, buildQuery, buildXml } from "./call-params.js";
import { FEED_ACCEPT, feedEntries, feedEvents, METRICS_ACCEPT, metricSamples, XML_ACCEPT, xmlAnswer } from "./feed-request.js";
import type { Credential } from "./service-credentials.js";
import { joinUrl, ServiceHttp, ServiceRejectedError } from "./service-http.js";
import { serviceTarget } from "./service-target.js";
import { requestTarget, ServiceSessions } from "./service-sessions.js";
import { isRunnableAction, type WidgetAction, type WidgetManifest } from "./widget-manifest.js";
import { checkWidgetImage, DEFAULT_IMAGE_TYPES, MAX_IMAGE_BYTES } from "./widget-images.js";

/** How a kind is tested: its testPath, or one of its read actions. */
export type TestPlan =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "action"; readonly action: WidgetAction };

/** The test for a service kind, or undefined when it has none (the manifest check makes that impossible). */
export function testServicePlan(manifest: WidgetManifest, kindName: string): TestPlan | undefined {
  const kind = manifest.services[kindName];
  if (kind === undefined) {
    return undefined;
  }
  if (kind.testPath !== undefined) {
    return { kind: "path", path: kind.testPath };
  }
  const action = manifest.actions.find((candidate) => candidate.service === kindName && isRunnableAction(candidate));
  return action === undefined ? undefined : { kind: "action", action };
}

/** Safe values for an action's typed parameters: the next week for date-times, the first choice, the minimum (whole or decimal), false. */
export function safeDefaults(params: WidgetAction["query"]): Record<string, unknown> {
  const now = Date.now();
  let dates = 0;
  const values: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(params)) {
    if (spec.type === "datetime") {
      values[name] = new Date(now + (dates === 0 ? 0 : 7 * 86_400_000)).toISOString();
      dates += 1;
    } else if (spec.type === "enum") {
      values[name] = spec.values[0];
    } else if (spec.type === "integer" || spec.type === "number") {
      values[name] = spec.min;
    } else if (spec.type === "boolean") {
      values[name] = false;
    }
  }
  return values;
}

@Injectable()
export class ServiceTester {
  public constructor(
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
  ) {}

  /**
   * Whether a service people sign in to themselves answers at `url` at all (there's no shared credential to try):
   * a GET of the address, whose answer is never read. Throws ServiceCallError when nothing answers below 500.
   */
  public async reachable(url: string, label: string): Promise<void> {
    const status = await this.http.status({ baseUrl: url, path: "", query: new URLSearchParams(), headers: {} });
    if (!status.up) {
      throw new ServiceCallError(status.status === null ? `${label} didn't answer at that address.` : `${label} answered with HTTP ${String(status.status)}.`);
    }
  }

  /**
   * Tries `kindName` at `url` with `credential`. Resolves when the service answered as the plan expects; throws
   * ServiceCallError (with a plain message naming the service) otherwise. `sessionKey` keys any sign-in session;
   * `publicOnly` keeps a person's own source on public addresses.
   */
  public async test(manifest: WidgetManifest, kindName: string, url: string, credential: Credential, sessionKey: string, publicOnly = false): Promise<void> {
    const kind = manifest.services[kindName];
    const plan = testServicePlan(manifest, kindName);
    if (kind === undefined || plan === undefined) {
      throw new ServiceCallError("This kind of service has no test.");
    }
    const label = kind.label;
    try {
      const path = plan.kind === "path" ? plan.path : plan.action.path;
      const target = serviceTarget(kind, url, credential, path, label);
      // What a Digest answer covers: the request this test sends (an ICS feed's without the action's own query).
      const testQuery = plan.kind === "path" || plan.action.format === "ics" ? new URLSearchParams() : buildQuery(plan.action, safeDefaults(plan.action.query));
      for (const [name, value] of Object.entries(target.query)) {
        testQuery.set(name, value);
      }
      const digestTarget = requestTarget(plan.kind === "path" || plan.action.format === "ics" ? "GET" : plan.action.method, joinUrl(target.baseUrl, target.path, testQuery));
      await this.sessions.run(sessionKey, kind.secret, credential, target.baseUrl, label, async (session) => {
        const headers = { ...target.headers, ...session };
        const sent = (own: URLSearchParams): URLSearchParams => {
          for (const [name, value] of Object.entries(target.query)) {
            own.set(name, value);
          }
          return own;
        };
        if (plan.kind === "path") {
          if (kind.testFormat === "image") {
            // An image server: the answer must be an image, by its bytes (not a sign-in page that answered 200).
            checkWidgetImage(await this.http.requestBytes({ service: label, baseUrl: target.baseUrl, path: target.path, query: sent(new URLSearchParams()), headers, accept: "image/*", maxBytes: MAX_IMAGE_BYTES, publicOnly }), DEFAULT_IMAGE_TYPES, label);
            return;
          }
          await this.http.requestJson({ service: label, method: "GET", baseUrl: target.baseUrl, path: target.path, query: sent(new URLSearchParams()), headers, publicOnly });
          return;
        }
        const action = plan.action;
        const body = action.body === undefined ? undefined : buildBody(action, {});
        const request = { service: label, method: action.method, baseUrl: target.baseUrl, path: target.path, query: sent(buildQuery(action, safeDefaults(action.query))), headers, bodyFormat: action.bodyFormat, publicOnly, rawBody: buildXml(action, {}), fixedHeaders: action.headers, ...(body === undefined ? {} : { body }) };
        switch (action.format) {
          case "xml":
            xmlAnswer(await this.http.requestDocument({ ...request, accept: XML_ACCEPT }), action.lists ?? [], label);
            return;
          case "metrics":
            metricSamples(await this.http.requestDocument({ ...request, accept: METRICS_ACCEPT }), action.metrics ?? [], label);
            return;
          case "feed":
            feedEntries(await this.http.requestDocument({ ...request, accept: FEED_ACCEPT }), label);
            return;
          case "ics":
            // As on the dashboard, a feed's range isn't sent on: only what the credential put in the query is.
            feedEvents(await this.http.requestText({ service: label, url: joinUrl(target.baseUrl, target.path, sent(new URLSearchParams())), accept: "text/calendar", headers, publicOnly }), label, new URLSearchParams());
            return;
          default:
            await this.http.requestJson(request);
        }
      }, publicOnly, digestTarget);
    } catch (error: unknown) {
      if (error instanceof ServiceRejectedError && (error.status === 401 || error.status === 403)) {
        throw new ServiceCallError(`${label} refused this credential (HTTP ${String(error.status)}).`);
      }
      throw error;
    }
  }
}
