/**
 * Purpose: fetch for people's own sources: reaches public addresses only.
 * Responsibilities: Resolve each connection's host name and refuse it if any address is private (loopback, private,
 *                   link-local, CGNAT, unique-local, and IPv4 inside IPv6), at the moment of connecting, so a name can't
 *                   resolve to something public for a check and private for the request (DNS rebinding); refuse
 *                   private IP literals too. Also answer whether an address is public, for a check at saving.
 * Public APIs: publicFetch, isPublicAddress, isPrivateConnectionError
 * Dependencies: undici (Agent, fetch), node:dns, node:net, ./private-address
 * Notes: Only personal sources on addresses their widget's admin didn't list use this; admin-configured services may
 *        reach the local network by design. Redirects stay refused by the callers.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup as dnsLookupAsync } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { isPrivateIp } from "./private-address.js";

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
    if (addresses.length === 0 || addresses.some((entry) => isPrivateIp(entry.address))) {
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
  if (isIP(host) !== 0 && isPrivateIp(host)) {
    throw new TypeError("fetch failed", { cause: privateError(host) });
  }
  return (await undiciFetch(url, { ...(init as object), dispatcher: agent })) as unknown as Response;
}

/** Whether the URL's host is a public IP address or a name whose every address is public (false if it won't resolve). */
export async function isPublicAddress(url: URL): Promise<boolean> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) {
    return !isPrivateIp(host);
  }
  try {
    const addresses = await dnsLookupAsync(host, { all: true, order: "verbatim" });
    return addresses.length > 0 && !addresses.some((entry) => isPrivateIp(entry.address));
  } catch {
    return false;
  }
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
