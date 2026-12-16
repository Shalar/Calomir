/**
 * Purpose: The dialog for adding a secret from Settings → Widgets → Secrets (and over the widget editor when a
 *          service's "Enter a new one…" is chosen).
 * Responsibilities: Hold the secret form (./SecretForm: what it's for, its name, credential and address) in a dialog
 *                   whose next step is Test until a test passes, then Save; give the saved secret to the opener.
 * Public APIs: NewSecretDialog, SavedSecret
 * Dependencies: react-i18next, ../../ui/Dialog, ./SecretForm, ./widget-admin-types
 * Notes: Adding a widget shows the same form inline under each service instead (ServiceConnect).
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "../../ui/Dialog.js";
import { NO_ERRORS } from "../../ui/form-errors.js";
import { SecretFormFields, useSecretForm, type SavedSecret } from "./SecretForm.js";
import type { SecretKind } from "./widget-admin-types.js";

export type { SavedSecret } from "./SecretForm.js";

interface Props {
  /** The pairs to choose from; one means it's fixed (opened for a service). */
  readonly kinds: readonly SecretKind[];
  /** A starting name, e.g. the service entry's. */
  readonly name?: string;
  /** A starting address, e.g. the service entry's. */
  readonly address?: string;
  readonly onSaved: (saved: SavedSecret) => void;
  readonly onCancel: () => void;
}

export function NewSecretDialog(props: Props): JSX.Element {
  const { t } = useTranslation();
  const form = useSecretForm({ kinds: props.kinds, name: props.name, address: props.address });
  const save = async (): Promise<void> => {
    const saved = await form.save();
    if (saved !== undefined) {
      props.onSaved(saved);
    }
  };
  const untested = form.token === undefined;
  return (
    <Dialog title={t("settings.newSecret.title")} className="secret-dialog" error={form.errors.general} failure={form.errors === NO_ERRORS ? undefined : form.errors}
      onCancel={props.onCancel} onSubmit={() => { void (untested ? form.runTest() : save()); }}
      actions={<>
        {/* Test is the step to take until it passes; then Save is. Enter does whichever is next. */}
        <button type={untested ? "submit" : "button"} className={untested ? undefined : "secondary"} onClick={untested ? undefined : (): void => { void form.runTest(); }}>{t("settings.widgetEditor.test")}</button>
        <button type={untested ? "button" : "submit"} className={untested ? "secondary" : undefined} disabled={untested} title={untested ? t("settings.newSecret.testFirst") : undefined}>{t("common.save")}</button>
        <button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button>
      </>}>
      <p className="muted">{t("settings.newSecret.intro")}</p>
      <SecretFormFields form={form} idPrefix="new-secret" />
    </Dialog>
  );
}
