/**
 * Purpose: HTTP routes for making new secrets: which services installed widgets take secrets for, and the test every
 *          new secret must pass before it can be saved.
 * Responsibilities: GET /api/admin/secrets/kinds lists the pairs (service and secret type) enabled, approved
 *                   widgets take (for "Add a secret"); POST /api/admin/secrets/test tries a not-yet-saved credential
 *                   with a widget that takes its pair (ServiceTester; every value of a template's list) and, when it
 *                   works, returns a token for exactly that service, credential and address, which POST
 *                   /api/admin/secrets requires.
 * Public APIs: SecretTestController, SecretKind
 * Dependencies: @nestjs/common, zod, ../../validation/parse-input, ../../permissions, ../../secrets, ./widget-packages.service,
 *               ./service-tester, ./service-kinds, ./service-target, ./widget-admin.service (the entry address rules)
 * Notes: Needs Manage secrets, like saving one. The credential travels only in this request: it's never stored, logged
 *        or audited, and the token holds no part of it.
 */
import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { z } from "zod";
import { InvalidInputError } from "../../errors/app-errors.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { baseAddressOf, credentialInputSchema, type CredentialInput } from "../../secrets/secret-schemas.js";
import { SecretTestTokens, type TestedSubject } from "../../secrets/secret-test-tokens.js";
import { parseInput } from "../../validation/parse-input.js";
import { ServiceTester, testServicePlan } from "./service-tester.js";
import { WidgetAdminService } from "./widget-admin.service.js";
import type { Credential } from "./service-credentials.js";
import { serviceSlugOf, urlTypeOf, type SecretSpec, type UrlType } from "./service-kinds.js";
import { checkTemplateAddress, fixedOriginOf } from "./service-target.js";
import type { WidgetManifest } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";

/** A pair (service and secret type) installed widgets take, as "Add a secret" offers it. */
export interface SecretKind {
  readonly service: string;
  readonly type: SecretSpec["type"];
  /** The service's name, as the first widget declaring it says ("Sonarr"). */
  readonly label: string;
  /** How it signs in, from that widget's manifest (the credential's label, help and a template's fields). */
  readonly secret: SecretSpec;
  readonly url: UrlType;
  /** Titles of the widgets that take it. */
  readonly widgets: readonly string[];
}

const testSchema = z.object({
  service: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  /** Where a key or login is tried (a template is its own address). */
  address: z.string().trim().max(2000).default(""),
  credential: credentialInputSchema,
}).strict();

/** A template's fields, as text, so pairs whose templates differ aren't offered as one. */
function shapeOf(secret: SecretSpec): string {
  return secret.type === "template" ? JSON.stringify(secret.fields.map((field) => [field.label, field.list === true])) : "";
}

/** The credentials a test tries: one, or one per value of a template's list. */
function credentialsOf(input: CredentialInput): Credential[] {
  if (input.type !== "template") {
    return [input];
  }
  const list = input.values.findIndex((item) => Array.isArray(item));
  const choices = list < 0 ? [undefined] : (input.values[list] as string[]);
  return choices.map((choice) => ({ type: "template", address: input.address, values: input.values.map((item, index) => (index === list ? (choice ?? "") : (item as string))) }));
}

@Controller("api/admin/secrets")
@RequirePermission(Permissions.secretsManage)
export class SecretTestController {
  public constructor(
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(ServiceTester) private readonly tester: ServiceTester,
    @Inject(SecretTestTokens) private readonly tokens: SecretTestTokens,
  ) {}

  @Get("kinds")
  public async kinds(): Promise<SecretKind[]> {
    const pairs = new Map<string, SecretKind>();
    for (const view of (await this.packages.list()).filter((candidate) => candidate.enabled && !candidate.needsApproval)) {
      for (const [name, kind] of Object.entries(view.manifest.services)) {
        const service = serviceSlugOf(name, kind);
        const key = `${service}|${kind.secret.type}|${shapeOf(kind.secret)}`;
        const known = pairs.get(key);
        pairs.set(key, known === undefined ? { service, type: kind.secret.type, label: kind.label, secret: kind.secret, url: urlTypeOf(kind), widgets: [view.manifest.title] }
          : { ...known, widgets: [...new Set([...known.widgets, view.manifest.title])] });
      }
    }
    return [...pairs.values()].sort((left, right) => left.label.localeCompare(right.label));
  }

  @Post("test")
  @HttpCode(200)
  public async test(@Body() body: unknown): Promise<{ readonly ok: true; readonly token: string; readonly expiresAt: string }> {
    const input = parseInput(testSchema, body);
    const credential = input.credential;
    const found = await this.kindFor(input.service, credential);
    // A template is fetched from its own site; a key or login from the address typed.
    const template = credential.type === "template";
    const entryUrl = template ? (fixedOriginOf(checkTemplateAddress(credential.address, credential.values.length)) ?? WidgetAdminService.entryAddress("")) : WidgetAdminService.entryAddress(input.address);
    for (const tried of credentialsOf(credential)) {
      await this.tester.test(found.manifest, found.kind, entryUrl, tried, `secret-test#${input.service}#${entryUrl}`);
    }
    const subject: TestedSubject = { service: input.service, address: template ? "" : baseAddressOf(entryUrl), credential };
    return { ok: true, ...this.tokens.issue(subject) };
  }

  /** An approved, enabled widget's service kind for this pair (a template's with as many fields as values given). */
  private async kindFor(service: string, credential: CredentialInput): Promise<{ readonly manifest: WidgetManifest; readonly kind: string }> {
    for (const view of (await this.packages.list()).filter((candidate) => candidate.enabled && !candidate.needsApproval)) {
      const manifest = await this.packages.approvedManifest(view.manifest.id);
      for (const [name, kind] of Object.entries(manifest.services)) {
        const fits = serviceSlugOf(name, kind) === service && kind.secret.type === credential.type
          && (kind.secret.type !== "template" || (credential.type === "template" && kind.secret.fields.length === credential.values.length));
        if (fits && testServicePlan(manifest, name) !== undefined) {
          return { manifest, kind: name };
        }
      }
    }
    throw new InvalidInputError("No installed widget takes this kind of secret.", [], [{ path: "service", code: "invalid" }]);
  }
}
