/**
 * Purpose: A tiny Server-Sent Events client for integration tests.
 * Responsibilities: Serve the test instance on an ephemeral port, open an event stream with a session
 *                   cookie, parse events, and wait for the next event matching a predicate.
 * Public APIs: EventStreamClient, sessionCookieOf
 * Dependencies: node:http
 * Notes: Unlike supertest, this reads the response incrementally, which an endless stream needs.
 */
import { createServer, request as httpRequest, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface StreamEvent {
  readonly type: string;
  readonly data: string;
}

/** The "calomir_session=..." pair from a login response, for a Cookie header. */
export function sessionCookieOf(setCookie: unknown): string {
  const match = /calomir_session=[^;]+/.exec(String(setCookie));
  return match?.[0] ?? "";
}

export class EventStreamClient {
  private readonly events: StreamEvent[] = [];
  private readonly waiters: (() => void)[] = [];

  private constructor(private readonly server: Server, private readonly response: IncomingMessage) {
    let buffer = "";
    response.setEncoding("utf8");
    response.on("data", (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        this.push(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf("\n\n");
      }
    });
  }

  public static async open(listener: RequestListener, path: string, cookie: string | undefined): Promise<EventStreamClient> {
    const server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const outgoing = httpRequest({ host: "127.0.0.1", port, path, headers: { accept: "text/event-stream", ...(cookie === undefined ? {} : { cookie }) } }, resolve);
      outgoing.on("error", reject);
      outgoing.end();
    });
    return new EventStreamClient(server, response);
  }

  public get status(): number {
    return this.response.statusCode ?? 0;
  }

  public header(name: string): string | undefined {
    const value = this.response.headers[name.toLowerCase()];
    return Array.isArray(value) ? value.join(", ") : value;
  }

  /** Resolves with the first not-yet-consumed event of `type` that matches; earlier ones are dropped. */
  public async next(type: string, matches: (data: string) => boolean = () => true, timeoutMs = 8_000): Promise<StreamEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.events.findIndex((event) => event.type === type && matches(event.data));
      if (index !== -1) {
        const [found] = this.events.splice(0, index + 1).slice(-1);
        if (found !== undefined) {
          return found;
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`No "${type}" event within ${String(timeoutMs)} ms. Seen: ${this.events.map((event) => event.type).join(", ")}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        this.waiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
  }

  public async close(): Promise<void> {
    this.response.destroy();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => { resolve(); }));
  }

  private push(block: string): void {
    let type = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        type = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        data.push(line.slice(5).trimStart());
      }
    }
    this.events.push({ type, data: data.join("\n") });
    for (const waiter of this.waiters.splice(0)) {
      waiter();
    }
  }
}
