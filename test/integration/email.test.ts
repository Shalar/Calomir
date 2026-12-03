/**
 * Purpose: Integration tests for email: settings, confirming an address, changing it, and password reset, on every
 *          database. A capturing transport stands in for the mail server.
 * Responsibilities: The SMTP password is write-only; the test email reaches the admin; a confirmation link confirms
 *                   once; an admin's edit makes the address unconfirmed again; changing one's own address needs the
 *                   current password and a confirmation, and tells the old one; "forgot" answers the same for
 *                   unknown accounts and sends only to confirmed addresses; a reset applies the policy, ends other
 *                   sessions and is single-use; links use the configured public address.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, src/email/email-transport
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MailMessage, MailTransport } from "../../src/email/email-transport.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit", email: "ann@example.com" };
const SETTINGS = { enabled: true, host: "smtp.example.com", port: 587, security: "starttls", username: "mailer", password: "smtp-secret-value", from: "calomir@example.com", publicUrl: "https://dash.example.com/" };

describe(`email on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let annId = "";
  const sent: { to: string; subject: string; text: string; host: string }[] = [];
  const transport: MailTransport = {
    send: async (config, message: MailMessage): Promise<void> => { sent.push({ ...message, host: config.host }); return Promise.resolve(); },
  };
  const linkTo = (address: string, path: string): string => {
    const message = [...sent].reverse().find((mail) => mail.to === address);
    const match = new RegExp(`https://dash\\.example\\.com${path}\\?token=([A-Za-z0-9_%-]+)`).exec(message?.text ?? "");
    if (match?.[1] === undefined) {
      throw new Error(`no ${path} link sent to ${address}`);
    }
    return decodeURIComponent(match[1]);
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ mailTransport: transport });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    annId = ((await admin.post("/api/admin/users").send(ANN)).body as { id: string }).id;
    ann = instance.agent();
    expect((await ann.post("/api/auth/login").send({ username: ANN.username, password: ANN.password })).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("stores settings with a write-only password", async () => {
    expect((await admin.get("/api/admin/email")).body).toMatchObject({ enabled: false, host: "", hasPassword: false });
    const saved = await admin.put("/api/admin/email").send(SETTINGS);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toEqual({ ...SETTINGS, password: undefined, publicUrl: "https://dash.example.com", hasPassword: true });
    expect(JSON.stringify((await admin.get("/api/admin/email")).body)).not.toContain("smtp-secret-value");
    expect(JSON.stringify((await admin.get("/api/admin/audit")).body)).not.toContain("smtp-secret-value");
    expect((await ann.get("/api/admin/email")).status).toBe(403);
  });

  it("sends a test email to the admin's own address", async () => {
    expect((await admin.post("/api/admin/email/test").send({})).status).toBe(409); // no address yet
    expect((await admin.patch("/api/admin/users/" + ((await admin.get("/api/me")).body as { principal: { id: string } }).principal.id).send({ email: "admin@example.com" })).status).toBe(204);
    expect((await admin.post("/api/admin/email/test").send({})).status).toBe(204);
    expect(sent.at(-1)).toMatchObject({ to: "admin@example.com", host: "smtp.example.com" });
  });

  it("confirms an address once, and an admin's change makes it unconfirmed again", async () => {
    expect((await ann.get("/api/me/profile")).body).toMatchObject({ email: "ann@example.com", emailVerified: false });
    expect((await ann.post("/api/me/email/verify").send({})).status).toBe(204);
    const token = linkTo("ann@example.com", "/confirm-email");
    expect((await instance.agent().post("/api/auth/email/confirm").send({ token })).status).toBe(204);
    expect((await ann.get("/api/me/profile")).body).toMatchObject({ emailVerified: true });
    expect((await instance.agent().post("/api/auth/email/confirm").send({ token })).status).toBe(422);
    expect((await admin.patch(`/api/admin/users/${annId}`).send({ email: "ann2@example.com" })).status).toBe(204);
    expect((await ann.get("/api/me/profile")).body).toMatchObject({ email: "ann2@example.com", emailVerified: false });
    expect((await admin.patch(`/api/admin/users/${annId}`).send({ email: "ann@example.com" })).status).toBe(204);
    expect((await ann.post("/api/me/email/verify").send({})).status).toBe(204);
    expect((await instance.agent().post("/api/auth/email/confirm").send({ token: linkTo("ann@example.com", "/confirm-email") })).status).toBe(204);
  });

  it("changes one's own address with the current password and a confirmation, telling the old one", async () => {
    expect((await ann.put("/api/me/email").send({ email: "new@example.com", currentPassword: "wrong" })).status).toBe(422);
    expect((await ann.put("/api/me/email").send({ email: "admin@example.com", currentPassword: ANN.password })).status).toBe(409);
    expect((await ann.put("/api/me/email").send({ email: "new@example.com", currentPassword: ANN.password })).status).toBe(204);
    expect(sent.some((mail) => mail.to === "ann@example.com" && mail.text.includes("new@example.com"))).toBe(true);
    expect((await ann.get("/api/me/profile")).body).toMatchObject({ email: "ann@example.com" }); // not until confirmed
    expect((await instance.agent().post("/api/auth/email/confirm").send({ token: linkTo("new@example.com", "/confirm-email") })).status).toBe(204);
    expect((await ann.get("/api/me/profile")).body).toMatchObject({ email: "new@example.com", emailVerified: true });
  });

  it("sends a reset link only to a confirmed address, and answers the same for anyone", async () => {
    const before = sent.length;
    for (const login of ["nobody", "nobody@example.com"]) {
      const response = await instance.agent().post("/api/auth/password/forgot").send({ login });
      expect(response.status).toBe(202);
      expect(response.body).toEqual({ sent: true });
    }
    expect(sent.length).toBe(before);
    expect((await instance.agent().post("/api/auth/password/forgot").send({ login: "NEW@example.com" })).status).toBe(202);
    expect(sent.at(-1)?.to).toBe("new@example.com");
  });

  it("resets the password once, applying the policy and ending other sessions", async () => {
    const token = linkTo("new@example.com", "/reset-password");
    const weak = await instance.agent().post("/api/auth/password/reset").send({ token, password: "x" });
    expect(weak.status).toBe(400);
    // A refused password leaves the link usable.
    expect((await instance.agent().post("/api/auth/password/reset").send({ token, password: "a brand new long password" })).status).toBe(204);
    expect((await instance.agent().post("/api/auth/password/reset").send({ token, password: "another long password here" })).status).toBe(422);
    expect((await ann.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    expect((await instance.agent().post("/api/auth/login").send({ username: "ann", password: "a brand new long password" })).status).toBe(200);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: unknown }[];
    expect(audit.some((event) => event.action === "auth.password.reset")).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it("throttles repeated reset requests", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      statuses.push((await instance.agent().post("/api/auth/password/forgot").send({ login: "throttled@example.com" })).status);
    }
    expect(statuses).toContain(429);
  });
});
