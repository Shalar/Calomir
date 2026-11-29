/**
 * Purpose: Unit tests for the setup wizard's database URL builder and parser.
 * Responsibilities: Encoding of awkward usernames and passwords, round trips, kind switching, masking.
 * Dependencies: vitest, frontend/src/setup/database-url
 */
import { describe, expect, it } from "vitest";
import { buildDatabaseUrl, fieldsForKind, maskDatabaseUrl, parseDatabaseUrl, type DatabaseFields } from "../../frontend/src/setup/database-url.js";

const BLANK: DatabaseFields = { kind: "sqlite", file: "/data/calomir.db", host: "", port: "", database: "", username: "", password: "", options: "" };

describe("database URL builder", () => {
  it("builds SQLite from a file path", () => {
    expect(buildDatabaseUrl(BLANK)).toBe("sqlite:/data/calomir.db");
    expect(buildDatabaseUrl({ ...BLANK, file: " " })).toBe("");
  });

  it("encodes usernames and passwords and keeps options", () => {
    const fields: DatabaseFields = { ...BLANK, kind: "postgres", host: "db.lan", port: "5432", database: "calomir", username: "cal@mir", password: "p@ss:w/rd#1", options: "sslmode=require" };
    const url = buildDatabaseUrl(fields);
    expect(url).toBe("postgres://cal%40mir:p%40ss%3Aw%2Frd%231@db.lan:5432/calomir?sslmode=require");
    expect(parseDatabaseUrl(url, BLANK)).toEqual(fields);
  });

  it("needs a host and database name for servers", () => {
    expect(buildDatabaseUrl({ ...BLANK, kind: "mariadb", host: "", database: "calomir" })).toBe("");
    expect(buildDatabaseUrl({ ...BLANK, kind: "mariadb", host: "db", database: "calomir" })).toBe("mariadb://db/calomir");
  });

  it("switches kinds with sensible defaults, keeping a custom port", () => {
    const postgres = fieldsForKind(BLANK, "postgres");
    expect(postgres).toMatchObject({ kind: "postgres", host: "localhost", port: "5432", database: "calomir" });
    expect(fieldsForKind(postgres, "mariadb").port).toBe("3306");
    expect(fieldsForKind({ ...postgres, port: "55433" }, "mariadb").port).toBe("55433");
  });

  it("reads pasted URLs, including mysql:// and postgresql://, and refuses others", () => {
    expect(parseDatabaseUrl("mysql://u:p@h:3307/d", BLANK)).toMatchObject({ kind: "mariadb", host: "h", port: "3307", database: "d", username: "u", password: "p" });
    expect(parseDatabaseUrl("postgresql://h/d", BLANK)).toMatchObject({ kind: "postgres", host: "h", database: "d" });
    expect(parseDatabaseUrl("sqlite:/x/y.db", BLANK)).toMatchObject({ kind: "sqlite", file: "/x/y.db" });
    expect(parseDatabaseUrl("https://example.com", BLANK)).toBeUndefined();
    expect(parseDatabaseUrl("nonsense", BLANK)).toBeUndefined();
  });

  it("hides the password when shown", () => {
    expect(maskDatabaseUrl("postgres://u:secret@h:5432/d")).toBe("postgres://u:••••••@h:5432/d");
    expect(maskDatabaseUrl("postgres://u@h/d")).toBe("postgres://u@h/d");
    expect(maskDatabaseUrl("sqlite:/data/x.db")).toBe("sqlite:/data/x.db");
  });
});
