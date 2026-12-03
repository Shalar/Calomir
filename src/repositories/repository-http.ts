/**
 * Purpose: Fetches a package repository's files (index, signature, zips) with strict limits.
 * Responsibilities: GET over https only, without cookies or credentials and with a generic client name; refuse
 *                   redirects (a repository's files are fetched by their exact address); time out; stop reading past
 *                   a size limit; turn every failure into a RepositoryError that names no response content.
 * Public APIs: RepositoryHttp, REPOSITORY_FETCH, RepositoryFetch, repositoryUrlSchema
 * Dependencies: zod, ../errors/app-errors
 * Notes: Tests replace fetch through REPOSITORY_FETCH. Addresses are set only by admins with settings.manage.
 */
import { z } from "zod";
import { RepositoryError } from "../errors/app-errors.js";

export type RepositoryFetch = (url: string, init: RequestInit) => Promise<Response>;
/** Replaces fetch for repository requests (tests). */
export const REPOSITORY_FETCH = Symbol("RepositoryFetch");

const TIMEOUT_MS = 20_000;

/** An index address: https, no credentials, no fragment, ending in index.json. */
export const repositoryUrlSchema = z.url({ protocol: /^https$/ }).max(500)
  .refine((text) => { const url = new URL(text); return url.username === "" && url.password === "" && url.hash === "" && url.search === "" && url.pathname.endsWith("/index.json"); }, "An https address of an index.json, without credentials.");

export class RepositoryHttp {
  public constructor(private readonly fetchFn: RepositoryFetch = fetch) {}

  /** The file's bytes, refused if larger than `limit`. */
  public async get(url: string, limit: number): Promise<Uint8Array> {
    if (!url.startsWith("https://")) {
      throw new RepositoryError("unreachable", "Repositories are only fetched over https.");
    }
    let response: Response;
    try {
      response = await this.fetchFn(url, { redirect: "manual", credentials: "omit", headers: { "User-Agent": "Calomir-repository" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new RepositoryError("unreachable", "The repository couldn't be reached.");
    }
    if (response.status >= 300 && response.status < 400) {
      throw new RepositoryError("redirect", "The repository answered with a redirect; give the final address instead.");
    }
    if (!response.ok) {
      throw new RepositoryError("http_status", `The repository answered ${String(response.status)}.`);
    }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > limit) {
      throw new RepositoryError("too_big", "A repository file is larger than allowed.");
    }
    return RepositoryHttp.read(response, limit);
  }

  private static async read(response: Response, limit: number): Promise<Uint8Array> {
    if (response.body === null) {
      return new Uint8Array();
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new RepositoryError("too_big", "A repository file is larger than allowed.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
}
