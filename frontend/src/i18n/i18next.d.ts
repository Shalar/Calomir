/**
 * Purpose: Types translation keys from the English catalog, so t("…") with an unknown key fails the typecheck.
 * Dependencies: i18next, ./locales/en.json
 */
import "i18next";
import type en from "./locales/en.json";

declare module "i18next" {
  interface CustomTypeOptions {
    readonly defaultNS: "translation";
    readonly resources: { readonly translation: typeof en };
  }
}
