/**
 * Purpose: The decisions behind adding a widget in steps, kept pure: which steps a widget has, which widgets the
 *          first step offers and in what state, and which saved secrets fit an address.
 * Responsibilities: List a package's steps (connect only with services, what each group sees only with data filters
 *                   or people views); say which step a server error belongs to; merge installed packages and
 *                   repository offers into one catalog (ready, needs approval, install, update, incompatible), offering
 *                   anything but ready ones only to someone who may install and approve; read an address the way
 *                   secrets list theirs; find the saved secrets that fit a service and allow an address, and the
 *                   addresses saved secrets for it allow.
 * Public APIs: AddStep, stepsFor, stepOfPath, CatalogEntry, CatalogState, catalogOf, addressOf, secretsFor, savedAddresses
 * Dependencies: ../repositories/RepositoryPackages (types), ./exposure, ./widget-admin-types
 * Notes: Unit tested. The server is the authority on all of it (install and approval need widgets.manage; a secret
 *        only goes to an address it allows); this decides what the steps show.
 */
import type { AvailablePackage } from "../repositories/RepositoryPackages.js";
import { allowsAddress } from "./exposure.js";
import { fitsKind, type Manifest, type PackageView, type SecretChoice, type ServiceKind } from "./widget-admin-types.js";

export type AddStep = "choose" | "connect" | "options" | "access" | "filters" | "done";

/** The steps adding this widget takes (before one is chosen: the usual ones, as an outline). */
export function stepsFor(manifest: Manifest | undefined): AddStep[] {
  if (manifest === undefined) {
    return ["choose", "connect", "options", "access", "done"];
  }
  const services = manifest.settings.some((field) => field.type === "services");
  const filters = manifest.actions.some((action) => (action.filters?.length ?? 0) > 0 || action.people !== undefined);
  return ["choose", ...(services ? ["connect" as const] : []), "options", "access", ...(filters ? ["filters" as const] : []), "done"];
}

/** The step showing the field at `path` (a path in the create request), given the services setting's key. */
export function stepOfPath(path: string, servicesKey: string | undefined): AddStep {
  if (servicesKey !== undefined && path.startsWith(`settings.${servicesKey}`)) {
    return "connect";
  }
  if (/^(allow|write|source)(Groups|Users)/.test(path)) {
    return "access";
  }
  return path.startsWith("rules") ? "filters" : "options";
}

export type CatalogState = "ready" | "approval" | "install" | "update" | "incompatible";

export interface CatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** The version it would be added at (the installed one, or the one offered). */
  readonly version: string;
  readonly state: CatalogState;
  /** The installed package, if it is. */
  readonly pkg?: PackageView | undefined;
  /** The repository's offer, for installing or updating. */
  readonly offer?: AvailablePackage | undefined;
  /** For "incompatible": the Calomir version it needs. */
  readonly requires?: string | undefined;
}

const ORDER: readonly CatalogState[] = ["ready", "approval", "update", "install", "incompatible"];

/**
 * What the first step offers. Someone who may install and approve (`canInstall`) sees every installed package and
 * what repositories offer; anyone else only packages ready to add.
 */
export function catalogOf(installed: readonly PackageView[], offers: readonly AvailablePackage[], canInstall: boolean): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  for (const pkg of installed) {
    const ready = pkg.enabled && !pkg.needsApproval;
    if (!ready && !canInstall) {
      continue;
    }
    // Waiting for approval, with a newer version on offer: offer that instead of approving the old one.
    const update = ready ? undefined : offers.find((offer) => offer.id === pkg.manifest.id && offer.state === "update");
    entries.push({
      id: pkg.manifest.id, title: pkg.manifest.title, description: pkg.manifest.description, pkg,
      version: update?.version ?? pkg.manifest.version, state: ready ? "ready" : update === undefined ? "approval" : "update", offer: update,
    });
  }
  if (canInstall) {
    for (const offer of offers) {
      if (installed.some((pkg) => pkg.manifest.id === offer.id) || entries.some((entry) => entry.id === offer.id)) {
        continue;
      }
      if (offer.state === "install" || offer.state === "incompatible") {
        entries.push({
          id: offer.id, title: offer.title, description: offer.description ?? "", version: offer.version, state: offer.state, offer,
          requires: offer.requiresVersion ?? undefined,
        });
      }
    }
  }
  return entries.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.title.localeCompare(b.title));
}

/** An address as secrets list theirs (origin and path, no trailing slash), or undefined if it isn't http(s). */
export function addressOf(text: string): string | undefined {
  try {
    const url = new URL(text.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? `${url.origin}${url.pathname.replace(/\/+$/, "")}` : undefined;
  } catch {
    return undefined;
  }
}

/** The saved secrets that fit a service kind and, given an address, allow it. */
export function secretsFor(secrets: readonly SecretChoice[], name: string, kind: ServiceKind, address?: string): SecretChoice[] {
  return secrets.filter((secret) => fitsKind(secret, name, kind) && (address === undefined || allowsAddress(secret.allowedOrigins, address)));
}

/** The addresses saved secrets for a service kind allow, to suggest. */
export function savedAddresses(secrets: readonly SecretChoice[], name: string, kind: ServiceKind): string[] {
  return [...new Set(secretsFor(secrets, name, kind).flatMap((secret) => secret.allowedOrigins))].sort();
}
