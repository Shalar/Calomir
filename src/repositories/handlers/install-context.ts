/**
 * Purpose: What Calomir passes through @diademwom/repo-client to its bucket handlers on install.
 * Public APIs: InstallContext, InstallOutcome
 */
export interface InstallContext {
  /** The admin installing it (for installedBy and the audit log). */
  readonly actorId: string;
}

export interface InstallOutcome {
  /** Whether it replaced something with the same id. */
  readonly replaced: boolean;
}
