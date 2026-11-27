/**
 * Purpose: Checks whether a client IP is inside a list of networks (CIDRs or single addresses).
 * Responsibilities: Parse the list once with node:net BlockList, and match IPv4, IPv6 and IPv4-mapped IPv6.
 * Public APIs: NetworkAllowlist, PRIVATE_NETWORKS
 * Dependencies: node:net
 * Notes: Invalid entries throw at construction, so a typo in config fails loudly at startup.
 */
import { BlockList, isIP } from "node:net";

/** Loopback plus private ranges: the default for single-user auto-login. */
export const PRIVATE_NETWORKS: readonly string[] = [
  "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7",
];

export class NetworkAllowlist {
  private readonly list = new BlockList();

  public constructor(entries: readonly string[]) {
    for (const entry of entries) {
      const [address = "", prefixText] = entry.split("/");
      const family = isIP(address);
      if (family === 0) {
        throw new Error(`"${entry}" is not an IP address or CIDR range.`);
      }
      const type = family === 4 ? "ipv4" : "ipv6";
      if (prefixText === undefined) {
        this.list.addAddress(address, type);
      } else {
        const prefix = Number(prefixText);
        if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 4 ? 32 : 128)) {
          throw new Error(`"${entry}" has an invalid prefix length.`);
        }
        this.list.addSubnet(address, prefix, type);
      }
    }
  }

  public contains(ip: string | undefined): boolean {
    if (ip === undefined) {
      return false;
    }
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
    const address = mapped ?? ip;
    const family = isIP(address);
    return family !== 0 && this.list.check(address, family === 4 ? "ipv4" : "ipv6");
  }
}
