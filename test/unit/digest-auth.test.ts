/**
 * Purpose: Unit tests for HTTP Digest: reading challenges, and answers checked against RFC 7616's own examples
 *          (section 3.9.1, MD5 and SHA-256) and RFC 2617's.
 * Dependencies: vitest, ../../src/widgets/host/digest-auth
 */
import { describe, expect, it } from "vitest";
import { digestAuthorization, parseDigestChallenge } from "../../src/widgets/host/digest-auth.js";

const RFC7616 = { realm: "http-auth@example.org", nonce: "7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque: "FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS" };

describe("Digest challenges", () => {
  it("reads realm, nonce, opaque, qop and algorithm, quoted or not", () => {
    expect(parseDigestChallenge(`Digest realm="${RFC7616.realm}", qop="auth, auth-int", algorithm=SHA-256, nonce="${RFC7616.nonce}", opaque="${RFC7616.opaque}"`))
      .toEqual({ ...RFC7616, qop: "auth", algorithm: "SHA-256" });
    expect(parseDigestChallenge('Basic realm="x", Digest realm="a \\"b\\"", nonce=abc')).toEqual({ realm: "a \"b\"", nonce: "abc", algorithm: "MD5" });
  });

  it("refuses what it can't answer", () => {
    expect(parseDigestChallenge(null)).toBeUndefined();
    expect(parseDigestChallenge('Basic realm="x"')).toBeUndefined();
    expect(parseDigestChallenge('Digest realm="x", nonce="n", qop="auth-int"')).toBeUndefined();
    expect(parseDigestChallenge('Digest realm="x", nonce="n", algorithm=SHA-512-256')).toBeUndefined();
    expect(parseDigestChallenge('Digest realm="x"')).toBeUndefined();
  });
});

describe("Digest answers", () => {
  const response = (value: string): string | undefined => /response="([0-9a-f]+)"/.exec(value)?.[1];

  it("match RFC 7616's examples", () => {
    const cnonce = "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ";
    const md5 = digestAuthorization({ ...RFC7616, qop: "auth", algorithm: "MD5" }, "GET", "/dir/index.html", "Mufasa", "Circle of Life", 1, cnonce);
    expect(response(md5)).toBe("8ca523f5e9506fed4657c9700eebdbec");
    const sha = digestAuthorization({ ...RFC7616, qop: "auth", algorithm: "SHA-256" }, "GET", "/dir/index.html", "Mufasa", "Circle of Life", 1, cnonce);
    expect(response(sha)).toBe("753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1");
    expect(sha).toContain('qop=auth, nc=00000001, cnonce="f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ"');
    expect(sha).toContain(`opaque="${RFC7616.opaque}"`);
  });

  it("match RFC 2617's example, and the old form without qop", () => {
    const challenge = { realm: "testrealm@host.com", nonce: "dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque: "5ccc069c403ebaf9f0171e9517f40e41", qop: "auth" as const, algorithm: "MD5" as const };
    expect(response(digestAuthorization(challenge, "GET", "/dir/index.html", "Mufasa", "Circle Of Life", 1, "0a4f113b"))).toBe("6629fae49393a05397450978507c4ef1");
    const old = digestAuthorization({ realm: "r", nonce: "n", algorithm: "MD5" }, "GET", "/", "u", "p", 1);
    expect(old).not.toContain("qop=");
  });

  it("escapes quotes in what it quotes", () => {
    expect(digestAuthorization({ realm: "r", nonce: "n", algorithm: "MD5" }, "GET", "/", 'a"b', "p", 1)).toContain('username="a\\"b"');
  });
});
