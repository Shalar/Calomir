/**
 * Purpose: MikroORM entity for an installed widget package and whether an admin has approved it.
 * Responsibilities: Define calomir_widget_package: id and version (from the manifest), the validated manifest,
 *                   whether it's built in, enabled, which version was approved and by whom, and where it came from.
 * Public APIs: WidgetPackage, WidgetPackageSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: Package code is untrusted: it runs only in a sandboxed iframe and reaches services only through the
 *        manifest's declared actions. Built-in packages (the calendar) have a row too, for enable/approval; their
 *        files come from dist/widgets. sourceRepo is the id of the repository it was installed from (null for an
 *        upload); both record the zip's sha256.
 */
import { defineEntity, p } from "@mikro-orm/core";

export const WidgetPackageSchema = defineEntity({
  name: "WidgetPackage",
  tableName: "calomir_widget_package",
  properties: {
    id: p.string().length(64).primary(),
    version: p.string().length(32),
    manifest: p.json<unknown>(),
    builtin: p.boolean().default(false),
    enabled: p.boolean().default(false),
    approvedVersion: p.string().length(32).nullable(),
    approvedBy: p.uuid().nullable(),
    approvedAt: p.datetime().nullable(),
    installedBy: p.uuid().nullable(),
    installedAt: p.datetime().onCreate(() => new Date()),
    sourceRepo: p.string().length(500).nullable(),
    sha256: p.string().length(64).nullable(),
  },
});

export class WidgetPackage extends WidgetPackageSchema.class {}
WidgetPackageSchema.setClass(WidgetPackage);
