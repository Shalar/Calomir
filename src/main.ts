/**
 * Purpose: Process entry point for the dashboard server.
 * Responsibilities: Load reflect-metadata, set an owner-only umask, read the environment, boot, listen,
 *                   and shut down cleanly on signals.
 * Public APIs: none (run with `node dist/server/main.js`)
 * Dependencies: reflect-metadata, ./config/runtime-settings, ./kernel/boot
 * Notes: Exits non-zero if startup fails, so the container restarts and the failure is visible.
 */
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { readRuntimeSettings } from "./config/runtime-settings.js";
import { IncompatibleDatabaseError, InvalidEnvironmentError } from "./errors/app-errors.js";
import { MasterKeyMismatchError } from "./secrets/vault-check.js";
import { Boot } from "./kernel/boot.js";

const logger = new Logger("Main");

async function main(): Promise<void> {
  // Files the server creates (SQLite database, config, keys) are readable by the app's user only.
  process.umask(0o077);
  const settings = readRuntimeSettings(process.env);
  const server = await new Boot({ settings }).start();
  await server.host.listen(settings.port, settings.host);
  logger.log(`Listening on http://${settings.host}:${String(settings.port)} (${server.mode()} mode)`);

  const shutdown = (signal: string): void => {
    logger.log(`${signal} received, shutting down.`);
    server.close().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error(error instanceof Error ? error.message : "Shutdown failed.");
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", () => { shutdown("SIGINT"); });
  process.once("SIGTERM", () => { shutdown("SIGTERM"); });
}

main().catch((error: unknown) => {
  // A bad environment variable is the operator's to fix: the message says which and how, a stack trace wouldn't help.
  // Problems an admin fixes (a bad variable, the wrong key, an old database) print only their message.
  const plain = error instanceof InvalidEnvironmentError || error instanceof MasterKeyMismatchError || error instanceof IncompatibleDatabaseError;
  logger.error(plain ? error.message : error instanceof Error ? (error.stack ?? error.message) : "Startup failed.");
  process.exit(1);
});
