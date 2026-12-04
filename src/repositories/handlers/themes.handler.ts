/**
 * Purpose: The "themes" bucket: theme bundles from gemstone repositories.
 * Responsibilities: Report installed themes (the repository and version each came from, built in or not); install
 *                   a verified bundle through the same theme checks as an upload, under the entry's id.
 * Public APIs: ThemesHandler
 * Dependencies: @diademwom/repo-client (types), @diademwom/theme-engine/bundle (DEFAULT_BUNDLE_LIMITS),
 *               ../../themes/appearance.service, ../../errors, ./install-context
 * Notes: A bundle that fails the theme engine's checks is refused with its reasons, like an upload.
 */
import type { GemstoneHandler, InstalledGemstone, VerifiedGemstone } from "@diademwom/repo-client";
import { DEFAULT_BUNDLE_LIMITS } from "@diademwom/theme-engine/bundle";
import { InvalidInputError } from "../../errors/app-errors.js";
import type { AppearanceService } from "../../themes/appearance.service.js";
import type { InstallContext, InstallOutcome } from "./install-context.js";

export class ThemesHandler implements GemstoneHandler<InstallContext, InstallOutcome> {
  public readonly bucket = "themes";
  /** The theme engine's bundle limit, which installBundle applies too. */
  public readonly maxBytes = DEFAULT_BUNDLE_LIMITS.maxBundleBytes;

  public constructor(private readonly appearance: AppearanceService) {}

  public async installed(): Promise<ReadonlyMap<string, InstalledGemstone>> {
    const sources = await this.appearance.themeSources();
    return new Map((await this.appearance.installedThemes()).map((theme) => {
      const source = sources.get(theme.name);
      return [theme.name, { version: source?.version ?? null, repositoryId: source?.repository ?? null, builtin: theme.builtin }];
    }));
  }

  public async install(gemstone: VerifiedGemstone, context: InstallContext): Promise<InstallOutcome> {
    const result = await this.appearance.installBundle(gemstone.entry.id, gemstone.bytes, context.actorId, { repository: gemstone.repository.id, version: gemstone.entry.version });
    if (!result.ok) {
      throw new InvalidInputError("The theme from the repository doesn't pass the theme checks.", result.errors.map((error) => error.message));
    }
    return { replaced: result.replaced };
  }
}
