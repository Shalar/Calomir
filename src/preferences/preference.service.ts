/**
 * Purpose: Reads and writes preferences for users and for Guest, whose preferences are the instance defaults.
 * Responsibilities: A user's own values, Guest's values (cached), the instance defaults (Guest's, else built in),
 *                   setting or clearing values, and replacing a value everywhere (a removed theme).
 * Public APIs: PreferenceService, StoredPreferences
 * Dependencies: @nestjs/common, ../db, ./preference-catalog
 * Notes: Admins change the instance defaults by changing Guest's preferences (the UI calls them "defaults").
 *        Stored values are validated on read; one that no longer validates (e.g. a removed language) is ignored.
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Preference } from "../db/entities/index.js";
import { GUEST_PREFERENCE_OWNER } from "../db/entities/preference.entity.js";
import { BUILTIN_PREFERENCES, PREFERENCE_KEYS, PREFERENCES, type PreferenceKey, type PreferenceValues } from "./preference-catalog.js";

/** The values an owner has set; unset keys are missing. */
export type StoredPreferences = { -readonly [K in PreferenceKey]?: PreferenceValues[K] };

function isKey(key: string): key is PreferenceKey {
  return (PREFERENCE_KEYS as string[]).includes(key);
}

@Injectable()
export class PreferenceService {
  private readonly logger = new Logger(PreferenceService.name);
  private guestCache: StoredPreferences | undefined;

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** What `owner` (a user id) has set. */
  public async stored(owner: string): Promise<StoredPreferences> {
    const rows = await this.database.fork().find(Preference, { owner });
    const values: StoredPreferences = {};
    for (const row of rows) {
      if (!isKey(row.key)) {
        continue;
      }
      const parsed = PREFERENCES[row.key].schema.safeParse(row.value);
      if (parsed.success) {
        Object.assign(values, { [row.key]: parsed.data });
      } else {
        this.logger.warn(`Ignoring an invalid stored "${row.key}" preference.`);
      }
    }
    return values;
  }

  /** Guest's own values: the instance defaults admins have set. */
  public async guest(): Promise<StoredPreferences> {
    this.guestCache ??= await this.stored(GUEST_PREFERENCE_OWNER);
    return this.guestCache;
  }

  /** The instance defaults: Guest's values, else the built-in ones. */
  public async defaults(): Promise<PreferenceValues> {
    return { ...BUILTIN_PREFERENCES, ...(await this.guest()) };
  }

  /** Sets (or, with null, clears) values for a user or for Guest. Values are validated first. */
  public async set(owner: string, values: { readonly [K in PreferenceKey]?: PreferenceValues[K] | null }): Promise<void> {
    const em = this.database.fork();
    for (const key of PREFERENCE_KEYS) {
      const value = values[key];
      if (value === undefined) {
        continue;
      }
      if (value === null) {
        await em.nativeDelete(Preference, { owner, key });
      } else {
        await em.upsert(Preference, { owner, key, value: PREFERENCES[key].schema.parse(value), updatedAt: new Date() });
      }
    }
    if (owner === GUEST_PREFERENCE_OWNER) {
      this.guestCache = undefined;
    }
  }

  /** Sets `key` to `to` for every owner (Guest included) whose value is `from`. */
  public async replaceValue(key: PreferenceKey, from: string, to: PreferenceValues[PreferenceKey]): Promise<void> {
    const em = this.database.fork();
    const rows = (await em.find(Preference, { key })).filter((row) => row.value === from);
    for (const row of rows) {
      row.value = PREFERENCES[key].schema.parse(to);
    }
    await em.flush();
    if (rows.some((row) => row.owner === GUEST_PREFERENCE_OWNER)) {
      this.guestCache = undefined;
    }
  }

  /** Users (never Guest) whose own `key` is `value`. */
  public async usersWith(key: PreferenceKey, value: string): Promise<string[]> {
    const rows = await this.database.fork().find(Preference, { key });
    return rows.filter((row) => row.owner !== GUEST_PREFERENCE_OWNER && row.value === value).map((row) => row.owner);
  }
}
