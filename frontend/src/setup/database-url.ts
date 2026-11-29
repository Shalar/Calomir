/**
 * Purpose: Turns the setup wizard's database fields into a connection URL and back.
 * Responsibilities: Build sqlite:/postgres:/mariadb: URLs with the username and password percent-encoded,
 *                   read a pasted URL back into fields, and show a URL with its password hidden.
 * Public APIs: DatabaseKind, DatabaseFields, DEFAULT_PORTS, buildDatabaseUrl, parseDatabaseUrl, maskDatabaseUrl,
 *              fieldsForKind
 * Dependencies: none (pure; unit-tested in test/unit/database-url.test.ts)
 * Notes: The server parses and verifies the URL; this only saves typing it. Query options (e.g. sslmode=require)
 *        are kept as typed.
 */

export type DatabaseKind = "sqlite" | "postgres" | "mariadb";

export interface DatabaseFields {
  readonly kind: DatabaseKind;
  /** SQLite file path. */
  readonly file: string;
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly username: string;
  readonly password: string;
  /** Query string without the "?", e.g. "sslmode=require". */
  readonly options: string;
}

export const DEFAULT_PORTS: Record<Exclude<DatabaseKind, "sqlite">, string> = { postgres: "5432", mariadb: "3306" };

const SCHEMES: Record<string, Exclude<DatabaseKind, "sqlite">> = { postgres: "postgres", postgresql: "postgres", mariadb: "mariadb", mysql: "mariadb" };

/** Fields for a newly chosen kind, keeping what still applies (server details move between Postgres and MariaDB). */
export function fieldsForKind(current: DatabaseFields, kind: DatabaseKind): DatabaseFields {
  if (kind === current.kind) {
    return current;
  }
  const port = current.kind !== "sqlite" && current.port !== DEFAULT_PORTS[current.kind] ? current.port : kind === "sqlite" ? "" : DEFAULT_PORTS[kind];
  return { ...current, kind, port, host: current.host === "" && kind !== "sqlite" ? "localhost" : current.host, database: current.database === "" ? "calomir" : current.database };
}

/** The URL for the fields, or "" while something required is missing. */
export function buildDatabaseUrl(fields: DatabaseFields): string {
  if (fields.kind === "sqlite") {
    const file = fields.file.trim();
    return file === "" ? "" : `sqlite:${file}`;
  }
  const host = fields.host.trim();
  const database = fields.database.trim();
  if (host === "" || database === "") {
    return "";
  }
  const user = fields.username === "" ? "" : encodeURIComponent(fields.username);
  const auth = user === "" ? "" : fields.password === "" ? `${user}@` : `${user}:${encodeURIComponent(fields.password)}@`;
  const port = fields.port.trim() === "" ? "" : `:${fields.port.trim()}`;
  const hostPart = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const options = fields.options.trim().replace(/^\?/, "");
  return `${fields.kind}://${auth}${hostPart}${port}/${encodeURIComponent(database)}${options === "" ? "" : `?${options}`}`;
}

/** Fields read from a URL, or undefined if it isn't one the wizard understands. */
export function parseDatabaseUrl(url: string, base: DatabaseFields): DatabaseFields | undefined {
  const trimmed = url.trim();
  if (trimmed.startsWith("sqlite:")) {
    const file = trimmed.slice("sqlite:".length).replace(/^\/\/(?=\/)/, "");
    return file === "" ? undefined : { ...base, kind: "sqlite", file };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  const kind = SCHEMES[parsed.protocol.replace(/:$/, "")];
  if (kind === undefined || parsed.hostname === "") {
    return undefined;
  }
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return {
    ...base,
    kind,
    host: parsed.hostname.replace(/^\[(.*)\]$/, "$1"),
    port: parsed.port,
    database: decode(parsed.pathname.replace(/^\//, "")),
    username: decode(parsed.username),
    password: decode(parsed.password),
    options: parsed.search.replace(/^\?/, ""),
  };
}

/** The URL with the password replaced by dots, for showing on screen. */
export function maskDatabaseUrl(url: string): string {
  return url.replace(/^([a-z]+:\/\/[^:/@]*:)[^@/]*@/i, "$1••••••@");
}
