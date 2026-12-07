/**
 * Purpose: People views: whether a viewer sees the names of the people in a widget's answer (who watched what), only
 *          their own, or none, applied by Calomir on every read (issue #32).
 * Responsibilities: The manifest's `people` on a read action (where the rows are, which fields identify the person,
 *                   and optionally the action listing the service's accounts, for linking) and its checks; the view
 *                   rules ("<entry>:people~anonymous|self|everyone") and which one a viewer gets; and rewriting an
 *                   answer for a view: everyone else's id and names become a pseudonym, their images and other
 *                   identifying fields null.
 * Public APIs: peopleSchema, PeopleSpec, PeopleView, PEOPLE_VIEWS, PEOPLE_SECTION, viewScope, peopleViewFor,
 *              applyPeopleView, peopleIssues
 * Dependencies: node:crypto, zod, ./data-filters (valueAt), ./pseudonyms
 * Notes: Fails closed: a group with no choice gets "anonymous", a viewer with no linked account on the service gets
 *        "anonymous" where their group may see "self", and a row whose id can't be read is someone else's. A
 *        viewer's view is the most open one any of their groups (or they) is given. Pseudonyms are fresh for every
 *        answer, so they can't be followed from one answer to the next, but the same person is the same pseudonym
 *        within one (top lists still add up). Other fields of the rows stay as they are.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { valueAt } from "./data-filters.js";
import { pseudonymFromHash } from "./pseudonyms.js";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const fieldPath = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z][A-Za-z0-9_-]*)*$/, "Field paths look like series.title.");

export const peopleSchema = z.object({
  /** Where the rows are (lists on the way are walked: "response.data.rows" for Tautulli's home stats); the answer itself when absent. */
  items: fieldPath.optional(),
  /** The person's account id in the row, matched against the viewer's linked account. */
  id: fieldPath,
  /** Fields holding the person's name: replaced by a pseudonym. */
  names: z.array(fieldPath).max(10).default([]),
  /** Fields holding the person's picture: emptied. */
  images: z.array(fieldPath).max(10).default([]),
  /** Other fields that identify the person (an address, an email): emptied. */
  hidden: z.array(fieldPath).max(20).default([]),
  /**
   * The read action listing the service's accounts, so admins pick an account to link instead of typing its id; with
   * `email`, admins can also link people whose email matches an account's.
   */
  accounts: z.object({ action: key, items: fieldPath.optional(), id: fieldPath, label: fieldPath.optional(), email: fieldPath.optional() }).strict().optional(),
}).strict();

export type PeopleSpec = z.infer<typeof peopleSchema>;

export const PEOPLE_VIEWS = ["anonymous", "self", "everyone"] as const;
export type PeopleView = (typeof PEOPLE_VIEWS)[number];

/** The section name people views use in a service entry's rules (no data filter may take it). */
export const PEOPLE_SECTION = "people";

export function viewScope(entryId: string, view: PeopleView): string {
  return `${entryId}:${PEOPLE_SECTION}~${view}`;
}

/** The most open view any of the viewer's rule sets gives them on `entryId`; "anonymous" when none does. */
export function peopleViewFor(entryId: string, grants: readonly ReadonlySet<string>[]): PeopleView {
  const given = (view: PeopleView): boolean => grants.some((set) => set.has(viewScope(entryId, view)));
  return given("everyone") ? "everyone" : given("self") ? "self" : "anonymous";
}

type Change = (value: unknown) => unknown;

/** A copy of `value` with `change` applied at `path`, walking lists on the way; missing fields stay missing. */
function changeAt(value: unknown, path: readonly string[], change: Change): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => changeAt(item, path, change));
  }
  const [segment, ...rest] = path;
  if (segment === undefined) {
    return change(value);
  }
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, segment)) {
    return value;
  }
  const copy: Record<string, unknown> = {};
  for (const [name, inner] of Object.entries(value)) {
    Object.defineProperty(copy, name, { value: name === segment ? changeAt(inner, rest, change) : inner, enumerable: true, writable: true, configurable: true });
  }
  return copy;
}

/** Pseudonyms for one answer: the same id gets the same one; different ids never share one. */
class AnswerPseudonyms {
  private readonly salt = randomBytes(16);
  private readonly given = new Map<string, string>();
  private readonly used = new Set<string>();

  public of(id: unknown): string {
    const known = typeof id === "string" || typeof id === "number" ? `v:${String(id)}` : `u:${String(this.given.size)}`;
    const found = this.given.get(known);
    if (found !== undefined) {
      return found;
    }
    const base = pseudonymFromHash(createHash("sha256").update(this.salt).update(known).digest());
    let name = base;
    for (let count = 2; this.used.has(name); count += 1) {
      name = `${base} ${String(count)}`;
    }
    this.given.set(known, name);
    this.used.add(name);
    return name;
  }
}

/**
 * The answer as `view` shows it to a viewer whose account on the service is `linked` (if any). "everyone" changes
 * nothing; otherwise every row that isn't the viewer's (all rows, for "anonymous") gets a pseudonym for its id and
 * names, and null for its images and hidden fields.
 */
export function applyPeopleView(specs: readonly PeopleSpec[], data: unknown, view: PeopleView, linked: string | undefined): unknown {
  if (view === "everyone") {
    return data;
  }
  const pseudonyms = new AnswerPseudonyms();
  const self = view === "self" ? linked : undefined;
  let result = data;
  for (const spec of specs) {
    const row: Change = (value) => {
      if (typeof value !== "object" || value === null) {
        return null;
      }
      const id = valueAt(value, spec.id);
      if (self !== undefined && (typeof id === "string" || typeof id === "number") && String(id) === self) {
        return value;
      }
      const name = pseudonyms.of(id);
      let changed: unknown = changeAt(value, spec.id.split("."), () => name);
      spec.names.forEach((path) => { changed = changeAt(changed, path.split("."), () => name); });
      [...spec.images, ...spec.hidden].forEach((path) => { changed = changeAt(changed, path.split("."), () => null); });
      return changed;
    };
    result = spec.items === undefined ? (Array.isArray(result) ? result.map(row) : row(result)) : changeAt(result, spec.items.split("."), (rows) => (Array.isArray(rows) ? rows.map(row) : row(rows)));
  }
  return result;
}

/** What the manifest checks need to know about an action. */
interface PeopleAction {
  readonly name: string;
  readonly service: string;
  readonly access: "read" | "write";
  readonly fields: readonly string[];
  readonly filters?: readonly unknown[] | undefined;
  readonly people?: readonly PeopleSpec[] | undefined;
}

/** The manifest's problems with its people declarations, as sentences. */
export function peopleIssues(actions: readonly PeopleAction[]): string[] {
  const issues: string[] = [];
  const full = (items: string | undefined, path: string): string => (items === undefined ? path : `${items}.${path}`);
  for (const action of actions) {
    const people = action.people ?? [];
    if (people.length > 0 && action.access !== "read") {
      issues.push(`Action "${action.name}" is a write: it can't declare people.`);
    }
    for (const spec of people) {
      for (const path of [spec.id, ...spec.names, ...spec.images, ...spec.hidden].map((one) => full(spec.items, one))) {
        if (!action.fields.includes(path)) {
          issues.push(`Action "${action.name}" declares people at "${path}", which isn't in its fields.`);
        }
      }
      const accounts = spec.accounts;
      if (accounts !== undefined) {
        const source = actions.find((candidate) => candidate.name === accounts.action);
        const needed = [accounts.id, ...(accounts.label === undefined ? [] : [accounts.label]), ...(accounts.email === undefined ? [] : [accounts.email])].map((path) => full(accounts.items, path));
        if (source?.access !== "read" || source.service !== action.service || (source.filters?.length ?? 0) > 0 || (source.people?.length ?? 0) > 0
          || !needed.every((path) => source.fields.includes(path))) {
          issues.push(`Action "${action.name}" lists accounts with "${accounts.action}", which must be an unfiltered read of the same service, without people, keeping ${needed.join(" and ")}.`);
        }
      }
    }
  }
  return issues;
}
