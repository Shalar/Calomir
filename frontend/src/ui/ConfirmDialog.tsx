/**
 * Purpose: The one confirmation every delete or remove asks through.
 * Responsibilities: Say what is about to be removed and what happens then; Cancel has focus first, and the confirm
 *                   button is red. While the action runs, both buttons wait; an error keeps the dialog open.
 * Public APIs: ConfirmDialog
 * Dependencies: react, react-i18next, ./Dialog
 * Notes: onConfirm resolves to true when it worked (the caller then closes the dialog) or false to stay open.
 */
import { useState, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "./Dialog.js";

interface ConfirmDialogProps {
  readonly title: string;
  /** What happens if the user goes ahead. */
  readonly message?: ReactNode;
  readonly confirmLabel: string;
  readonly onConfirm: () => Promise<boolean>;
  readonly onCancel: () => void;
  readonly error?: string | undefined;
}

export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={props.title} onCancel={props.onCancel} error={props.error} className="confirm-dialog"
      actions={(
        <>
          <button type="button" className="danger" disabled={busy} onClick={() => {
            setBusy(true);
            void props.onConfirm().finally(() => { setBusy(false); });
          }}>{props.confirmLabel}</button>
          <button type="button" className="secondary" data-autofocus disabled={busy} onClick={props.onCancel}>{t("common.cancel")}</button>
        </>
      )}>
      {props.message === undefined ? null : <p>{props.message}</p>}
    </Dialog>
  );
}
