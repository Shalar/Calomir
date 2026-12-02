/**
 * Purpose: Unit tests for parseInput's machine-readable field issues.
 * Responsibilities: Each kind of zod failure maps to its FieldIssueCode with the right path and limit; nested
 *                   parts get a prefix; the readable issue text stays; inputs never appear in the error.
 * Dependencies: vitest, zod, src/validation/parse-input, src/errors/app-errors
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { InvalidInputError } from "../../src/errors/app-errors.js";
import { parseInput } from "../../src/validation/parse-input.js";

const schema = z.object({
  name: z.string().trim().min(1).max(8),
  code: z.string().min(3).optional(),
  url: z.url().optional(),
  email: z.email().optional(),
  count: z.number().int().min(1).max(10).optional(),
  mode: z.enum(["a", "b"]).optional(),
  every: z.union([z.literal(1), z.literal(24)]).optional(),
  tags: z.array(z.string()).min(1).optional(),
  services: z.array(z.object({ name: z.string().min(1) })).optional(),
}).strict();

function failure(value: unknown, prefix: readonly string[] = []): InvalidInputError {
  try {
    parseInput(schema, value, prefix);
  } catch (caught: unknown) {
    if (caught instanceof InvalidInputError) {
      return caught;
    }
    throw caught;
  }
  throw new Error("expected the input to be refused");
}

describe("parseInput field issues", () => {
  it("calls missing and empty values required", () => {
    expect(failure({}).fields).toEqual([{ path: "name", code: "required" }]);
    expect(failure({ name: "   " }).fields).toEqual([{ path: "name", code: "required" }]);
    expect(failure({ name: "ok", tags: [] }).fields).toEqual([{ path: "tags", code: "required" }]);
    expect(failure({ name: "ok", url: "" }).fields).toEqual([{ path: "url", code: "required" }]);
  });

  it("reports length and number bounds with their limit", () => {
    expect(failure({ name: "much too long" }).fields).toEqual([{ path: "name", code: "too_long", limit: 8 }]);
    expect(failure({ name: "ok", code: "ab" }).fields).toEqual([{ path: "code", code: "too_short", limit: 3 }]);
    expect(failure({ name: "ok", count: 0 }).fields).toEqual([{ path: "count", code: "too_small", limit: 1 }]);
    expect(failure({ name: "ok", count: 11 }).fields).toEqual([{ path: "count", code: "too_big", limit: 10 }]);
  });

  it("names formats, choices, wrong types and unknown fields", () => {
    expect(failure({ name: "ok", url: "not a url" }).fields).toEqual([{ path: "url", code: "invalid_url" }]);
    expect(failure({ name: "ok", email: "nope" }).fields).toEqual([{ path: "email", code: "invalid_email" }]);
    expect(failure({ name: "ok", mode: "c" }).fields).toEqual([{ path: "mode", code: "invalid_choice" }]);
    expect(failure({ name: "ok", every: 5 }).fields).toEqual([{ path: "every", code: "invalid_choice" }]);
    expect(failure({ name: 42 }).fields).toEqual([{ path: "name", code: "invalid" }]);
    expect(failure({ name: "ok", extra: true }).fields).toEqual([{ path: "", code: "unknown_field" }]);
  });

  it("gives nested paths, with a prefix for parts validated on their own", () => {
    expect(failure({ name: "ok", services: [{ name: "a" }, { name: "" }] }, ["settings"]).fields)
      .toEqual([{ path: "settings.services.1.name", code: "required" }]);
  });

  it("keeps the readable issues and never includes the input", () => {
    const error = failure({ name: "secret-value-123" });
    expect(error.issues[0]).toMatch(/^name: /);
    expect(JSON.stringify({ issues: error.issues, fields: error.fields })).not.toContain("secret-value-123");
  });
});
