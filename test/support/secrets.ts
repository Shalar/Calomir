/**
 * Purpose: Test helper for making secrets the way the interface does: test first, then save with the test's token.
 * Responsibilities: testedSecret (supertest agents) and testedSecretVia (Playwright request contexts) post the
 *                   credential to /api/admin/secrets/test, then /api/admin/secrets, and return the new id.
 * Public APIs: testedSecret, testedSecretVia, SecretDraft
 * Dependencies: supertest types, @playwright/test types
 * Notes: The pair's widget must be installed and enabled, and its service must answer the test (the fakes do). A key
 *        or login is tested at its first allowed address unless `testAt` says otherwise.
 */
import type { APIRequestContext } from "@playwright/test";
import type supertest from "supertest";

export interface SecretDraft {
  readonly name: string;
  /** The pair's service slug, e.g. "sonarr". */
  readonly service: string;
  readonly credential:
    | { readonly type: "key"; readonly value: string }
    | { readonly type: "login"; readonly username: string; readonly password: string }
    | { readonly type: "template"; readonly address: string; readonly values?: readonly (string | readonly string[])[] };
  readonly allowedOrigins?: readonly string[];
  readonly description?: string;
  /** Where a key or login is tested (default: its first allowed address). */
  readonly testAt?: string;
}

function bodies(draft: SecretDraft): { readonly test: Record<string, unknown>; readonly create: (token: string) => Record<string, unknown> } {
  const address = draft.credential.type === "template" ? "" : (draft.testAt ?? draft.allowedOrigins?.[0] ?? "");
  return {
    test: { service: draft.service, address, credential: draft.credential },
    create: (token) => ({
      name: draft.name, service: draft.service, credential: draft.credential, ...(draft.description === undefined ? {} : { description: draft.description }),
      ...(draft.allowedOrigins === undefined ? {} : { allowedOrigins: draft.allowedOrigins }), test: { token, address },
    }),
  };
}

/** Tests and saves a secret through a signed-in supertest agent; fails loudly with the server's answer. */
export async function testedSecret(admin: supertest.Agent, draft: SecretDraft): Promise<string> {
  const { test, create } = bodies(draft);
  const tested = await admin.post("/api/admin/secrets/test").send(test);
  if (tested.status !== 200) {
    throw new Error(`Testing secret "${draft.name}" failed: ${String(tested.status)} ${JSON.stringify(tested.body)}`);
  }
  const created = await admin.post("/api/admin/secrets").send(create((tested.body as { token: string }).token));
  if (created.status !== 201) {
    throw new Error(`Saving secret "${draft.name}" failed: ${String(created.status)} ${JSON.stringify(created.body)}`);
  }
  return (created.body as { id: string }).id;
}

/** The same through a Playwright request context (browser tests). */
export async function testedSecretVia(admin: APIRequestContext, draft: SecretDraft): Promise<string> {
  const { test, create } = bodies(draft);
  const tested = await admin.post("/api/admin/secrets/test", { data: test });
  if (tested.status() !== 200) {
    throw new Error(`Testing secret "${draft.name}" failed: ${String(tested.status())} ${await tested.text()}`);
  }
  const created = await admin.post("/api/admin/secrets", { data: create(((await tested.json()) as { token: string }).token) });
  if (created.status() !== 201) {
    throw new Error(`Saving secret "${draft.name}" failed: ${String(created.status())} ${await created.text()}`);
  }
  return ((await created.json()) as { id: string }).id;
}
