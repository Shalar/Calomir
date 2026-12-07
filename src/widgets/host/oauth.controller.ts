/**
 * Purpose: OAuth routes: where people come back after allowing Calomir at a provider, and the apps admins register.
 * Responsibilities: GET /api/oauth/callback (signed in: finishes the person's own browser flow and shows a short page
 *                   saying how it went); GET/PUT/DELETE /api/admin/widgets/:widgetId/oauth-clients[/:entryId]
 *                   (widgets.manage: the redirect address to register, the client ids, and saving one after the
 *                   provider accepted it). Audited.
 * Public APIs: OAuthController, OAuthClientsController
 * Dependencies: @nestjs/common, express, zod, ../../audit, ../../auth/principal-resolver, ../../email/email-settings,
 *               ../../permissions, ./sign-ins.service, ./oauth-clients.service, ./oauth, ./service-http, ./widget-store,
 *               ./widget-packages.service, ./outbound-call.service, ./widget-manifest
 * Notes: The callback's page is plain text in HTML with every value escaped. The client secret is never returned or
 *        audited; it goes only to the manifest's token endpoint (for the check) and, later, its revoke endpoint.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put, Query, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { EmailSettingsStore } from "../../email/email-settings.js";
import { InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import { RequirePermission, RequireSignIn } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { OAuth, type OAuthSpec } from "./oauth.js";
import { OAuthClientsService, type OAuthClientView } from "./oauth-clients.service.js";
import { OutboundCallService } from "./outbound-call.service.js";
import { ServiceHttp } from "./service-http.js";
import { SignInsService } from "./sign-ins.service.js";
import { serviceEntriesOf } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore } from "./widget-store.js";

const id = z.uuid();
const callbackQuery = z.object({ state: z.string().min(1).max(200), code: z.string().min(1).max(4000).optional(), error: z.string().max(200).optional() }).loose();
const clientInput = z.object({ clientId: z.string().trim().min(1).max(500), clientSecret: z.string().min(1).max(2000).nullable().optional() }).strict();

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

@Controller("api/oauth")
export class OAuthController {
  public constructor(
    @Inject(SignInsService) private readonly signIns: SignInsService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
  ) {}

  /** Where a provider sends the person back. Finishes their own flow and says how it went. */
  @Get("callback")
  @RequireSignIn()
  public async callback(@Query() query: unknown, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const input = parseInput(callbackQuery, query);
    const message = await this.signIns.completeCallback(await this.principals.resolve(request), input.state, input.code, input.error);
    response.status(200).type("html").send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Calomir</title></head><body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem;"><p>${escapeHtml(message)}</p><p><a href="/">Calomir</a></p></body></html>`);
  }
}

@Controller("api/admin/widgets/:widgetId/oauth-clients")
@RequirePermission(Permissions.widgetsManage)
export class OAuthClientsController {
  public constructor(
    @Inject(OAuthClientsService) private readonly clients: OAuthClientsService,
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(EmailSettingsStore) private readonly emailSettings: EmailSettingsStore,
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  /** The redirect address to register at providers (none until Calomir's public address is set), and the clients. */
  @Get()
  public async list(@Param("widgetId") widgetId: string): Promise<{ readonly redirectUri: string | null; readonly clients: readonly OAuthClientView[] }> {
    const publicUrl = (await this.emailSettings.view()).publicUrl;
    return { redirectUri: publicUrl === "" ? null : `${publicUrl}/api/oauth/callback`, clients: await this.clients.list(parseInput(id, widgetId)) };
  }

  /** Saves a service's client, once its provider accepted the id (and secret). Leaving the secret out keeps it. */
  @Put(":entryId")
  @HttpCode(204)
  public async save(@Param("widgetId") widgetId: string, @Param("entryId") entryId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const widget = parseInput(id, widgetId);
    const entry = parseInput(id, entryId);
    const input = parseInput(clientInput, body);
    const { spec, label } = await this.specOf(widget, entry);
    const secret = input.clientSecret === undefined ? (await this.clients.clientFor(widget, entry))?.clientSecret : input.clientSecret ?? undefined;
    await new OAuth(this.http, label).checkClient(spec, { clientId: input.clientId, ...(secret === undefined ? {} : { clientSecret: secret }) });
    await this.clients.save(widget, entry, input.clientId, input.clientSecret);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "widget.oauthClient.set", target: widgetId, details: { serviceEntryId: entry, clientId: input.clientId } });
  }

  @Delete(":entryId")
  @HttpCode(204)
  public async remove(@Param("widgetId") widgetId: string, @Param("entryId") entryId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.clients.remove(parseInput(id, widgetId), parseInput(id, entryId));
    await this.audit.record({ actor: await this.principals.resolve(request), action: "widget.oauthClient.remove", target: widgetId, details: { serviceEntryId: entryId } });
  }

  /** The manifest's OAuth endpoints for one of the widget's services. */
  private async specOf(widgetId: string, entryId: string): Promise<{ readonly spec: OAuthSpec; readonly label: string }> {
    const widget = await this.store.get(widgetId);
    const manifest = await this.packages.approvedManifest(widget.type);
    const entry = serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).find((candidate) => candidate.id === entryId);
    if (entry === undefined) {
      throw new NotFoundError("That service isn't one of this widget's. Save the widget first.");
    }
    const kind = manifest.services[entry.kind];
    if (kind?.oauth === undefined) {
      throw new InvalidInputError("That service doesn't sign in with OAuth.");
    }
    return { spec: kind.oauth, label: kind.label };
  }
}
