/**
 * Purpose: fetch for people's own sources: reaches public addresses only.
 * Responsibilities: Resolve each connection's host name and refuse it if any address is private (loopback, private,
 *                   link-local, CGNAT, unique-local), at the moment of connecting, so a name can't resolve to something
 *                   public for a check and private for the request (DNS rebinding); refuse private IP literals too.
 * Public APIs: publicFetch, isPrivateConnectionError
 * Dependencies: undici (Agent, fetch), node:dns, node:net, @diademwom/icon-resolver/server (isPrivateAddress)
 * Notes: Only personal sources on addresses their widget's admin didn't list use this; admin-configured services may
 *        reach the local network by design. Redirects stay refused by the callers.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { isPrivateAddress } from "@diademwom/icon-resolver/server";
import { Agent, fetch as undiciFetch } from "undici";

const PRIVATE = "CALOMIR_PRIVATE_ADDRESS";

function privateError(host: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`${host} is a private address`);
  error.code = PRIVATE;
  return error;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** dns.lookup that fails for private addresses (the connect hook undici calls for every connection). */
function publicLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true, order: "verbatim" }, (error, addresses) => {
    if (error !== null) {
      callback(error, []);
      return;
    }
    if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
      callback(privateError(hostname), []);
      return;
    }
    if (options.all === true) {
      callback(null, addresses);
    } else {
      const first = addresses[0];
      callback(null, first?.address ?? "", first?.family ?? 4);
    }
  });
}

const agent = new Agent({ connect: { lookup: publicLookup as never } });

/** Like fetch, but only to public addresses. */
export async function publicFetch(url: string, init: RequestInit): Promise<Response> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  // An IP literal never goes through the lookup, so it's checked here.
  if (isIP(host) !== 0 && isPrivateAddress(host)) {
    throw new TypeError("fetch failed", { cause: privateError(host) });
  }
  return (await undiciFetch(url, { ...(init as object), dispatcher: agent })) as unknown as Response;
}

/** Whether a fetch failed because the address is private. */
export function isPrivateConnectionError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if ((current as NodeJS.ErrnoException).code === PRIVATE) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
