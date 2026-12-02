/**
 * Purpose: Stores OIDC providers and their IdP-group mappings.
 * Responsibilities: Create, update, list and delete providers with validated input; encrypt client
 *                   secrets; expose settings for the client factory and safe views for the admin UI.
 * Public APIs: OidcProviderService, OidcProviderInput, OidcProviderView, providerInputSchema
 * Dependencies: zod, ../../db, ../../secrets/secret-vault, ./oidc-client
 * Notes: Views report only whether a secret is set, never the secret.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { z } from "zod";
import { DatabaseHandle } from "../../db/database-handle.js";
import { Group, IdpGroupMapping, OidcProvider } from "../../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { AuthzVersion } from "../../permissions/authz-version.js";
import type { EffectivePermissions } from "../../permissions/effective-permissions.js";
import { assertActorHolds, permissionsCarriedBy } from "../../permissions/permission-delegation.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { BUILTIN_GROUP_KEYS } from "../../system/builtin-groups.js";
import type { OidcProviderSettings } from "./oidc-client.js";

const claimName = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_:.\-/]+$/);

export const providerInputSchema = z.object({
  slug: z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/, "Use lowercase letters, digits and '-'."),
  displayName: z.string().trim().min(1).max(128),
  issuer: z.url({ protocol: /^https?$/ }).max(512),
  clientId: z.string().trim().min(1).max(256),
  /** Omit to keep the stored secret; null to remove it (public client). */
  clientSecret: z.string().min(1).max(1024).nullable().optional(),
  scopes: z.string().trim().max(512).regex(/(^|\s)openid(\s|$)/, "Scopes must include openid.").default("openid profile email"),
  groupsClaim: claimName.default("groups"),
  usernameClaim: claimName.default("preferred_username"),
  enabled: z.boolean().default(true),
  allowInsecureHttp: z.boolean().default(false),
  linkByVerifiedEmail: z.boolean().default(false),
  trustEmails: z.boolean().default(false),
}).strict();

export type OidcProviderInput = z.infer<typeof providerInputSchema>;

export interface OidcProviderView {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly scopes: string;
  readonly groupsClaim: string;
  readonly usernameClaim: string;
  readonly enabled: boolean;
  readonly allowInsecureHttp: boolean;
  readonly linkByVerifiedEmail: boolean;
  readonly trustEmails: boolean;
  readonly mappings: readonly { readonly externalGroup: string; readonly groupId: string }[];
}

@Injectable()
export class OidcProviderService {
  private readonly version = new AuthzVersion();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public async list(): Promise<OidcProviderView[]> {
    const em = this.database.fork();
    const providers = await em.find(OidcProvider, {}, { orderBy: { displayName: "asc" } });
    const mappings = await em.find(IdpGroupMapping, {});
    return providers.map((provider) => this.view(provider, mappings));
  }

  /** Enabled providers for the sign-in screen: slug and name only. */
  public async publicList(): Promise<{ slug: string; displayName: string }[]> {
    const providers = await this.database.fork().find(OidcProvider, { enabled: true }, { orderBy: { displayName: "asc" } });
    return providers.map((provider) => ({ slug: provider.slug, displayName: provider.displayName }));
  }

  public async findBySlug(slug: string): Promise<OidcProvider> {
    const provider = await this.database.fork().findOne(OidcProvider, { slug });
    if (provider === null) {
      throw new NotFoundError("Unknown sign-in provider.");
    }
    return provider;
  }

  public async findById(id: string): Promise<OidcProvider> {
    const provider = await this.database.fork().findOne(OidcProvider, { id });
    if (provider === null) {
      throw new NotFoundError("Unknown sign-in provider.");
    }
    return provider;
  }

  public settingsFor(provider: OidcProvider): OidcProviderSettings {
    const secret = provider.clientSecretCiphertext ?? null;
    return {
      id: provider.id,
      issuer: provider.issuer,
      clientId: provider.clientId,
      clientSecret: secret === null ? undefined : this.vault.decrypt(secret, OidcProviderService.secretContext(provider.id)),
      scopes: provider.scopes,
      allowInsecureHttp: provider.allowInsecureHttp,
      revision: provider.updatedAt.toISOString(),
    };
  }

  public async create(input: OidcProviderInput): Promise<string> {
    const id = randomUUID();
    const now = new Date();
    await this.uniqueSlug(async () => {
      await this.database.fork().insert(OidcProvider, {
        id,
        ...OidcProviderService.columns(input),
        clientSecretCiphertext: input.clientSecret == null ? null : this.vault.encrypt(input.clientSecret, OidcProviderService.secretContext(id)),
        createdAt: now,
        updatedAt: now,
      });
    });
    return id;
  }

  public async update(id: string, input: OidcProviderInput): Promise<void> {
    await this.findById(id);
    const secret = input.clientSecret === undefined
      ? {}
      : { clientSecretCiphertext: input.clientSecret === null ? null : this.vault.encrypt(input.clientSecret, OidcProviderService.secretContext(id)) };
    await this.uniqueSlug(async () => {
      await this.database.fork().nativeUpdate(OidcProvider, { id }, { ...OidcProviderService.columns(input), ...secret, updatedAt: new Date() });
    });
  }

  public async delete(id: string): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await em.nativeDelete(OidcProvider, { id });
    });
  }

  /**
   * Replaces a provider's mappings from IdP group names to dashboard groups. A mapping hands out its group's
   * permissions, so every added or removed mapping needs the actor to hold everything that group carries.
   */
  public async setMappings(providerId: string, mappings: readonly { readonly externalGroup: string; readonly groupId: string }[], actor: EffectivePermissions): Promise<void> {
    await this.findById(providerId);
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      const groupIds = [...new Set(mappings.map((mapping) => mapping.groupId))];
      const groups = await em.find(Group, { id: { $in: groupIds } });
      if (groups.length !== groupIds.length) {
        throw new NotFoundError("A mapped group doesn't exist.");
      }
      if (groups.some((group) => group.key === BUILTIN_GROUP_KEYS.guest)) {
        throw new InvalidInputError("IdP groups can't map to Guest: Guest is only for signed-out visitors.");
      }
      const pair = (externalGroup: string, groupId: string): string => `${externalGroup}\u0000${groupId}`;
      const before = await em.find(IdpGroupMapping, { provider: providerId });
      const beforeKeys = new Set(before.map((mapping) => pair(mapping.externalGroup, mapping.group)));
      const afterKeys = new Set(mappings.map((mapping) => pair(mapping.externalGroup, mapping.groupId)));
      const touched = new Set([
        ...mappings.filter((mapping) => !beforeKeys.has(pair(mapping.externalGroup, mapping.groupId))).map((mapping) => mapping.groupId),
        ...before.filter((mapping) => !afterKeys.has(pair(mapping.externalGroup, mapping.group))).map((mapping) => mapping.group),
      ]);
      for (const groupId of touched) {
        assertActorHolds(actor, await permissionsCarriedBy(em, groupId), "map sign-in provider groups to groups carrying");
      }
      await em.nativeDelete(IdpGroupMapping, { provider: providerId });
      const unique = new Map(mappings.map((mapping) => [pair(mapping.externalGroup, mapping.groupId), mapping]));
      for (const mapping of unique.values()) {
        await em.insert(IdpGroupMapping, { id: randomUUID(), provider: providerId, externalGroup: mapping.externalGroup, group: mapping.groupId });
      }
    });
  }

  public static secretContext(providerId: string): string {
    return `oidc-provider:${providerId}:client-secret`;
  }

  private view(provider: OidcProvider, mappings: readonly IdpGroupMapping[]): OidcProviderView {
    return {
      id: provider.id,
      slug: provider.slug,
      displayName: provider.displayName,
      issuer: provider.issuer,
      clientId: provider.clientId,
      hasClientSecret: (provider.clientSecretCiphertext ?? null) !== null,
      scopes: provider.scopes,
      groupsClaim: provider.groupsClaim,
      usernameClaim: provider.usernameClaim,
      enabled: provider.enabled,
      allowInsecureHttp: provider.allowInsecureHttp,
      linkByVerifiedEmail: provider.linkByVerifiedEmail,
      trustEmails: provider.trustEmails,
      mappings: mappings.filter((mapping) => mapping.provider === provider.id).map((mapping) => ({ externalGroup: mapping.externalGroup, groupId: mapping.group })),
    };
  }

  private static columns(input: OidcProviderInput): Omit<OidcProviderInput, "clientSecret"> {
    return {
      slug: input.slug,
      displayName: input.displayName,
      issuer: input.issuer,
      clientId: input.clientId,
      scopes: input.scopes,
      groupsClaim: input.groupsClaim,
      usernameClaim: input.usernameClaim,
      enabled: input.enabled,
      allowInsecureHttp: input.allowInsecureHttp,
      linkByVerifiedEmail: input.linkByVerifiedEmail,
      trustEmails: input.trustEmails,
    };
  }

  private async uniqueSlug(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError("Another provider already uses that slug.", [{ path: "slug", code: "duplicate" }]);
      }
      throw error;
    }
  }
}
