/**
 * Purpose: Runs the built server (dist/server/main.js) as a child process for browser tests.
 * Responsibilities: Pick a free port, use a temp data directory, wait for /health, read the setup
 *                   token from the logs, and stop the process.
 * Public APIs: ServerProcess
 * Dependencies: node:child_process, node:net
 * Notes: Requires `npm run build` first. Reading the token from the logs mirrors what an operator does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export class ServerProcess {
  private output = "";

  private constructor(
    private readonly child: ChildProcess,
    public readonly baseUrl: string,
    public readonly dataDir: string,
  ) {
    child.stdout?.on("data", (chunk: Buffer) => { this.output += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk: Buffer) => { this.output += chunk.toString("utf8"); });
  }

  /** `port` defaults to a free one; OIDC tests pin it because IdP redirect URIs are registered in advance. */
  public static async start(environment: Record<string, string> = {}, port?: number): Promise<ServerProcess> {
    port ??= await ServerProcess.freePort();
    const dataDir = mkdtempSync(join(tmpdir(), "calomir-e2e-"));
    const child = spawn(process.execPath, ["dist/server/main.js"], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, NO_COLOR: "1", ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const server = new ServerProcess(child, `http://127.0.0.1:${String(port)}`, dataDir);
    await server.waitForHealth();
    return server;
  }

  /** The setup token printed in the logs, if the server started in setup mode. */
  public setupToken(): string | undefined {
    return /enter this one-time setup token:\s+(\S+)/.exec(this.output)?.[1];
  }

  public logs(): string {
    return this.output;
  }

  public async stop(): Promise<void> {
    if (this.child.exitCode === null) {
      const exited = new Promise((resolve) => this.child.once("exit", resolve));
      this.child.kill("SIGTERM");
      await exited;
    }
    rmSync(this.dataDir, { recursive: true, force: true });
  }

  private async waitForHealth(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        if ((await fetch(`${this.baseUrl}/health`)).ok) {
          return;
        }
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server didn't become healthy. Logs:\n${this.output}`);
  }

  private static async freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        probe.close(() => { resolve(typeof address === "object" && address !== null ? address.port : 0); });
      });
    });
  }
}
