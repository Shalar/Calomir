/**
 * Purpose: The "widgets" bucket: widget packages from gemstone repositories.
 * Responsibilities: Report installed widget packages (version, the repository each came from, built in or not);
 *                   install a verified zip through the same strict reader as an upload, refusing one whose manifest
 *                   isn't the id and version the signed index lists.
 * Public APIs: WidgetsHandler
 * Dependencies: @diademwom/repo-client (types), ../../widgets/host/widget-packages.service,
 *               ../../widgets/host/widget-package-reader (MAX_PACKAGE_BYTES), ./install-context
 * Notes: A widget from a repository lands like an upload: each new version needs approving before it can call
 *        anything.
 */
import type { GemstoneHandler, InstalledGemstone, VerifiedGemstone } from "@diademwom/repo-client";
import { MAX_PACKAGE_BYTES } from "../../widgets/host/widget-package-reader.js";
import type { WidgetPackagesService } from "../../widgets/host/widget-packages.service.js";
import type { InstallContext, InstallOutcome } from "./install-context.js";

export class WidgetsHandler implements GemstoneHandler<InstallContext, InstallOutcome> {
  public readonly bucket = "widgets";
  public readonly maxBytes = MAX_PACKAGE_BYTES;

  public constructor(private readonly packages: WidgetPackagesService) {}

  public async installed(): Promise<ReadonlyMap<string, InstalledGemstone>> {
    return new Map((await this.packages.list()).map((view) => [view.manifest.id, { version: view.manifest.version, repositoryId: view.sourceRepo, builtin: view.builtin }]));
  }

  public async install(gemstone: VerifiedGemstone, context: InstallContext): Promise<InstallOutcome> {
    const result = await this.packages.install(gemstone.bytes, context.actorId, gemstone.repository.id, { id: gemstone.entry.id, version: gemstone.entry.version });
    return { replaced: result.replaced };
  }
}
