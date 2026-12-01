/**
 * Purpose: The order of sign-in methods: the enabled single sign-on providers plus "Local accounts".
 * Responsibilities: List the methods in order (for the sign-in page and Settings); say which providers are tried
 *                   automatically (those above Local accounts, or all of them in single-sign-on-only mode) and which
 *                   comes next in that chain; move a method, as the menu and widgets do (fractional positions).
 * Public APIs: SignInOrderService, SignInMethod, LOCAL_METHOD_ID
 * Dependencies: @nestjs/common, fractional-indexing, zod, ../../db, ../../system/system-state-store, ../identity-mode
 * Notes: Providers keep their place in calomir_oidc_provider.position; Local accounts' place is a system-state value.
 *        Until the order is first changed, Local accounts comes first and providers follow by name, so nothing is
 *        tried automatically; a provider added later also starts at the end. The first move gives every method a key,
 *        then places the moved one between its neighbours.
 */
import { Inject, Injectable } from "@nestjs/common";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { z } from "zod";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { OidcProvider } from "../../db/entities/index.js";
import { InvalidInputError } from "../../errors/app-errors.js";
import { SystemStateStore } from "../../system/system-state-store.js";
import { IdentityModeStore, type IdentityMode } from "../identity-mode.js";

/** The id that stands for Local accounts in the order and in move requests. */
export const LOCAL_METHOD_ID = "local";
const LOCAL_POSITION_KEY = "signIn.localPosition";

export type SignInMethod =
  | { readonly kind: "provider"; readonly id: string; readonly slug: string; readonly displayName: string }
  | { readonly kind: "local" };

interface Placed {
  readonly method: SignInMethod;
  readonly key: string | null;
  readonly name: string;
}

@Injectable()
export class SignInOrderService {
  private readonly state = new SystemStateStore();
  private readonly modes = new IdentityModeStore();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** The methods people can use, in order. Local accounts is left out in single-sign-on-only mode, providers in local mode. */
  public async methods(em: Em = this.database.fork()): Promise<SignInMethod[]> {
    return (await this.ordered(em, await this.modes.read(em))).map((entry) => entry.method);
  }

  /** The providers tried automatically, in order: those above Local accounts (all of them in single-sign-on-only mode). */
  public async automatic(em: Em = this.database.fork()): Promise<{ readonly id: string; readonly slug: string }[]> {
    const result: { id: string; slug: string }[] = [];
    for (const method of await this.methods(em)) {
      if (method.kind === "local") {
        break;
      }
      result.push({ id: method.id, slug: method.slug });
    }
    return result;
  }

  /** The automatic provider after `slug` (or the first one when `slug` is undefined), if any. */
  public async nextAutomatic(slug: string | undefined): Promise<string | undefined> {
    const chain = await this.automatic();
    if (slug === undefined) {
      return chain[0]?.slug;
    }
    const index = chain.findIndex((entry) => entry.slug === slug);
    return index < 0 ? undefined : chain[index + 1]?.slug;
  }

  /** Moves a method (a provider id, or "local") to just after `afterId` (null: to the top). */
  public async move(id: string, afterId: string | null): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      const mode = await this.modes.read(em);
      const entries = await this.ordered(em, mode, true);
      const idOf = (entry: Placed): string => (entry.method.kind === "local" ? LOCAL_METHOD_ID : entry.method.id);
      if (!entries.some((entry) => idOf(entry) === id)) {
        throw new InvalidInputError("That sign-in method isn't in the list.");
      }
      // Give every method a key first, keeping today's order, so the move has neighbours to go between.
      if (entries.some((entry) => entry.key === null)) {
        const keys = generateNKeysBetween(null, null, entries.length);
        for (const [index, entry] of entries.entries()) {
          await this.store(em, idOf(entry), keys[index] ?? null);
        }
      }
      const keyed = (await this.ordered(em, mode, true)).filter((entry) => idOf(entry) !== id);
      const index = afterId === null ? -1 : keyed.findIndex((entry) => idOf(entry) === afterId);
      if (afterId !== null && index < 0) {
        throw new InvalidInputError("The method to move after isn't in the list.");
      }
      await this.store(em, id, generateKeyBetween(keyed[index]?.key ?? null, keyed[index + 1]?.key ?? null));
    });
  }

  /** Enabled providers and Local accounts, sorted: keyed entries by key, then an unkeyed Local, then unkeyed providers by name. */
  private async ordered(em: Em, mode: IdentityMode, includeAllForMove = false): Promise<Placed[]> {
    const providers = mode === "local" && !includeAllForMove ? [] : await em.find(OidcProvider, { enabled: true });
    const entries: Placed[] = providers.map((provider) => ({
      method: { kind: "provider", id: provider.id, slug: provider.slug, displayName: provider.displayName },
      key: provider.position ?? null,
      name: provider.displayName,
    }));
    if (mode !== "idp" || includeAllForMove) {
      entries.push({ method: { kind: "local" }, key: (await this.state.read(em, LOCAL_POSITION_KEY, z.string().max(255))) ?? null, name: "" });
    }
    const rank = (entry: Placed): number => (entry.key !== null ? 0 : entry.method.kind === "local" ? 1 : 2);
    return entries.sort((a, b) => rank(a) - rank(b)
      || (a.key !== null && b.key !== null ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.name.localeCompare(b.name)));
  }

  private async store(em: Em, id: string, key: string | null): Promise<void> {
    if (id === LOCAL_METHOD_ID) {
      await this.state.write(em, LOCAL_POSITION_KEY, key);
    } else {
      await em.nativeUpdate(OidcProvider, { id }, { position: key, updatedAt: new Date() });
    }
  }
}
