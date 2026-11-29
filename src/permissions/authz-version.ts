/**
 * Purpose: The counter that changes whenever anything affecting permissions changes.
 * Responsibilities: A VersionCounter on "authz.version": bumping it serializes graph and membership edits,
 *                   and reading it tells caches and live menu pushes that permissions changed.
 * Public APIs: AuthzVersion
 * Dependencies: ../system/version-counter
 * Notes: Call bumpLocked first in every transaction that changes groups, edges, grants or memberships.
 */
import { VersionCounter, VersionKeys } from "../system/version-counter.js";

export class AuthzVersion extends VersionCounter {
  public constructor() {
    super(VersionKeys.authz);
  }
}
