/**
 * Purpose: Decides whether an IP address is private, including IPv4 addresses carried inside IPv6 ones.
 * Responsibilities: Expand an IPv6 address to its eight words and pull out any IPv4 address it carries
 *                   (IPv4-mapped ::ffff:a.b.c.d and ::ffff:0:a.b.c.d, IPv4-compatible ::a.b.c.d, NAT64 64:ff9b::/96,
 *                   6to4 2002::/16, Teredo 2001::/32), then judge every address found: loopback, private, link-local,
 *                   CGNAT, benchmarking (198.18.0.0/15), unspecified, multicast and reserved IPv4; loopback,
 *                   unique-local, link-local, site-local and multicast IPv6, and the local-use NAT64 prefix.
 * Public APIs: isPrivateIp
 * Dependencies: node:net
 * Notes: The URL parser writes [::ffff:127.0.0.1] as ::ffff:7f00:1, so matching the dotted form alone lets it
 *        through; this works on the words instead. Anything that isn't an IP address counts as private.
 */
import { isIP } from "node:net";

/** True for addresses public fetches must not reach (anything that isn't an IP address included). */
export function isPrivateIp(address: string): boolean {
  const text = address.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(text) === 4) {
    return isPrivateIpv4(text.split(".").map(Number));
  }
  if (isIP(text) !== 6) {
    return true;
  }
  const words = ipv6Words(text);
  if (words === undefined) {
    return true;
  }
  return isPrivateIpv6(words) || embeddedIpv4(words).some(isPrivateIpv4);
}

function isPrivateIpv4(octets: readonly number[]): boolean {
  const [a = 0, b = 0] = octets;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
    || (a === 192 && b === 0 && octets[2] === 0) || a >= 224;
}

function isPrivateIpv6(words: readonly number[]): boolean {
  const first = words[0] ?? 0;
  const zeros = (from: number, to: number): boolean => words.slice(from, to).every((word) => word === 0);
  return (zeros(0, 7) && (words[7] ?? 0) <= 1) // :: and ::1
    || (first & 0xfe00) === 0xfc00 // fc00::/7 unique-local
    || (first & 0xffc0) === 0xfe80 // fe80::/10 link-local
    || (first & 0xffc0) === 0xfec0 // fec0::/10 site-local (deprecated, still routed by some stacks)
    || (first & 0xff00) === 0xff00 // ff00::/8 multicast
    || (first === 0x64 && words[1] === 0xff9b && words[2] === 1); // 64:ff9b:1::/48 local-use NAT64
}

/** The IPv4 addresses an IPv6 address carries, as octets. */
function embeddedIpv4(words: readonly number[]): number[][] {
  const octets = (high: number, low: number): number[] => [high >> 8, high & 0xff, low >> 8, low & 0xff];
  const zeros = (from: number, to: number): boolean => words.slice(from, to).every((word) => word === 0);
  const [w0 = 0, w1 = 0, w2 = 0, w3 = 0, w4 = 0, w5 = 0, w6 = 0, w7 = 0] = words;
  const found: number[][] = [];
  if (zeros(0, 5) && (w5 === 0xffff || w5 === 0)) {
    found.push(octets(w6, w7)); // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible)
  }
  if (zeros(0, 4) && w4 === 0xffff && w5 === 0) {
    found.push(octets(w6, w7)); // ::ffff:0:a.b.c.d (translated)
  }
  if (w0 === 0x64 && w1 === 0xff9b && zeros(2, 6)) {
    found.push(octets(w6, w7)); // 64:ff9b::/96 NAT64
  }
  if (w0 === 0x2002) {
    found.push(octets(w1, w2)); // 2002::/16 6to4
  }
  if (w0 === 0x2001 && w1 === 0) {
    found.push(octets(w2, w3), octets(~w6 & 0xffff, ~w7 & 0xffff)); // Teredo: server, and the client (inverted)
  }
  return found;
}

/** The eight 16-bit words of a valid IPv6 address (a trailing dotted IPv4 part included). */
function ipv6Words(address: string): number[] | undefined {
  let text = address;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted !== null) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) {
    return undefined;
  }
  const part = (half: string | undefined): string[] => (half === undefined || half === "" ? [] : half.split(":"));
  const head = part(halves[0]);
  const tail = part(halves[1]);
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const words = [...head, ...new Array<string>(Math.max(fill, 0)).fill("0"), ...tail];
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) {
    return undefined;
  }
  return words.map((word) => Number.parseInt(word, 16));
}
