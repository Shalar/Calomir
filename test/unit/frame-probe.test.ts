/**
 * Purpose: Unit tests for the server-side frame check against real local HTTP servers.
 * Responsibilities: A page's own framing headers decide the verdict, also after a same-host redirect; a redirect
 *                   to another host (a forward-auth sign-in page) gives "unknown" whatever that page sends.
 * Dependencies: node:http, ../../src/menu/frame-probe
 * Notes: The two servers listen on different ports, so they are different hosts to the probe.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpFrameProbe } from "../../src/menu/frame-probe.js";

const DASHBOARD = "https://dash.home.lan";

let signIn: Server;
let app: Server;
let signInBase = "";
let appBase = "";

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
  });
}

beforeAll(async () => {
  signIn = createServer((_request, response) => {
    response.writeHead(200, { "Content-Security-Policy": "frame-ancestors 'self' https://other.home.lan" }).end("sign in");
  });
  signInBase = await listen(signIn);
  app = createServer((request, response) => {
    if (request.url === "/protected") {
      response.writeHead(302, { Location: `${signInBase}/login` }).end();
    } else if (request.url === "/moved") {
      response.writeHead(302, { Location: "/denied" }).end();
    } else if (request.url === "/denied") {
      response.writeHead(200, { "X-Frame-Options": "DENY" }).end("denied");
    } else {
      response.writeHead(200).end("app");
    }
  });
  appBase = await listen(app);
});

afterAll(() => {
  signIn.close();
  app.close();
});

describe("frame probe", () => {
  const probe = new HttpFrameProbe();

  it("allows a page with no framing headers", async () => {
    expect(await probe.check(`${appBase}/`, DASHBOARD)).toBe("allowed");
  });

  it("judges the final page after a same-host redirect", async () => {
    expect(await probe.check(`${appBase}/moved`, DASHBOARD)).toBe("blocked");
  });

  it("gives unknown when a redirect leaves for another host, such as a forward-auth sign-in page", async () => {
    expect(await probe.check(`${appBase}/protected`, DASHBOARD)).toBe("unknown");
  });
});
