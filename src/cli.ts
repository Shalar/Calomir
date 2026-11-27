/**
 * Purpose: Host-side command-line tool, run inside the container (`node dist/server/cli.js <command>`).
 * Responsibilities: Parse arguments and print results. `recover` prints a one-time admin recovery link
 *                   for when the IdP is down or an admin is locked out.
 * Public APIs: none (process entry point)
 * Dependencies: node:util, zod, ./cli/recovery-command, ./config/runtime-settings
 * Notes: Only someone with a shell on the host can run it. The link goes to stdout only. Unknown errors
 *        (e.g. a database driver's) may echo connection details, so only their class name is printed.
 */
import "reflect-metadata";
import { parseArgs } from "node:util";
import { z } from "zod";
import { RecoveryCommand, RecoveryCommandError } from "./cli/recovery-command.js";
import { readRuntimeSettings } from "./config/runtime-settings.js";
import { AppError, ConfigFileError } from "./errors/app-errors.js";

const USAGE = "Usage: node dist/server/cli.js recover [--user <username>] [--base-url <https://dashboard.example>]";

const recoverOptionsSchema = z.object({
  user: z.string().trim().min(1).max(128).optional(),
  "base-url": z.url({ protocol: /^https?$/ }).optional(),
});

class UsageError extends Error {}

async function recover(args: readonly string[]): Promise<void> {
  let values: Record<string, unknown>;
  try {
    values = parseArgs({
      args: [...args],
      options: { user: { type: "string" }, "base-url": { type: "string" } },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch {
    throw new UsageError(`Unknown or incomplete option. ${USAGE}`);
  }
  const parsed = recoverOptionsSchema.safeParse(values);
  if (!parsed.success) {
    throw new UsageError(`Invalid options. ${USAGE}`);
  }
  const settings = readRuntimeSettings(process.env);
  const link = await new RecoveryCommand(settings).run({
    username: parsed.data.user,
    baseUrl: parsed.data["base-url"] ?? `http://localhost:${String(settings.port)}`,
  });
  process.stdout.write(
    `Recovery link for ${link.username} (single use, expires in ${String(link.expiresInMinutes)} minutes):\n\n  ${link.url}\n\n` +
      "It signs in for one hour. Fix the identity provider settings, then sign out.\n",
  );
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "recover") {
    await recover(rest);
    return;
  }
  throw new UsageError(USAGE);
}

process.umask(0o077);
main(process.argv.slice(2)).then(
  () => process.exit(0),
  (error: unknown) => {
    const known = error instanceof UsageError || error instanceof RecoveryCommandError || error instanceof AppError || error instanceof ConfigFileError;
    process.stderr.write(`${known ? error.message : `The command failed (${error instanceof Error ? error.name : "unknown error"}).`}\n`);
    process.exit(1);
  },
);
