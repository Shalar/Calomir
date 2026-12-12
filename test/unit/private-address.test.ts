/**
 * Purpose: Unit tests for the private-address check behind public fetches.
 * Responsibilities: Private IPv4 ranges (198.18.0.0/15 included), private IPv6 ranges, and IPv4 addresses carried
 *                   inside IPv6 (mapped, compatible, translated, NAT64, 6to4, Teredo) in every spelling; public
 *                   addresses pass; anything that isn't an address counts as private.
 * Dependencies: vitest, ../../src/widgets/host/private-address
 */
import { describe, expect, it } from "vitest";
import { isPrivateIp } from "../../src/widgets/host/private-address.js";

describe("isPrivateIp", () => {
  it("refuses private, reserved and benchmarking IPv4", () => {
    for (const address of ["0.0.0.0", "10.1.2.3", "127.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "192.0.0.8", "198.18.0.1", "198.19.255.255", "224.0.0.1", "255.255.255.255"]) {
      expect(isPrivateIp(address), address).toBe(true);
    }
  });

  it("refuses private IPv6", () => {
    for (const address of ["::", "::1", "0:0:0:0:0:0:0:1", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0", "febf::1", "fec0::1", "ff02::1", "64:ff9b:1::1"]) {
      expect(isPrivateIp(address), address).toBe(true);
    }
  });

  it("refuses private IPv4 carried inside IPv6, however it's written", () => {
    for (const address of [
      "::ffff:127.0.0.1", "::ffff:7f00:1", "[::ffff:7f00:1]", "::FFFF:7F00:0001", "0:0:0:0:0:ffff:7f00:1",
      "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "::ffff:10.0.0.1", "::ffff:c612:1",
      "::127.0.0.1", "::7f00:1", "::ffff:0:127.0.0.1", "::ffff:0:7f00:1",
      "64:ff9b::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe",
      "2002:7f00:1::", "2002:a9fe:a9fe::1", "2002:c0a8:101::",
      "2001:0:7f00:1::", "2001:0:4136:e378:8000:63bf:80ff:fffe",
    ]) {
      expect(isPrivateIp(address), address).toBe(true);
    }
  });

  it("lets public addresses through", () => {
    for (const address of ["1.1.1.1", "8.8.8.8", "198.20.0.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:1.1.1.1", "::ffff:101:101", "64:ff9b::808:808", "2002:808:808::1", "2001:4860:4860::8888"]) {
      expect(isPrivateIp(address), address).toBe(false);
    }
  });

  it("counts anything that isn't an IP address as private", () => {
    for (const address of ["", "localhost", "example.com", "1.2.3", "::ffff:1.2.3.400", "1::2::3"]) {
      expect(isPrivateIp(address), address).toBe(true);
    }
  });
});
