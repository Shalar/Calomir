/**
 * Purpose: The one modal dialog every add/edit form uses.
 * Responsibilities: Show a card over the page, labelled by its title; close on Escape; move focus into the dialog
 *                   (the first field, or an element marked data-autofocus), keep Tab inside it, and give focus back to
 *                   whatever had it when the dialog closes. As a form, submit runs onSubmit.
 * Public APIs: Dialog
 * Dependencies: react, react-dom (createPortal), ./dialog-host
 * Notes: The caller renders the dialog only while it's open, and supplies the buttons (actions). Errors are shown
 *        inside the dialog, above the fields, so they're seen without scrolling the page. After a failed save
 *        (a new `failure` object), focus moves to the first field marked aria-invalid. It renders through a portal into
 *        its page's dialog host (see dialog-host.tsx), outside any card; React events still bubble to its opener.
 */
import { useEffect, useId, useRef, type JSX, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialogHost } from "./dialog-host.js";

interface DialogProps {
  readonly title: string;
  readonly onCancel: () => void;
  /** Makes the dialog a form; called on submit (Enter or a submit button). */
  readonly onSubmit?: () => void;
  readonly error?: string | undefined;
  /** A new object on each failed save (e.g. the form's FormErrors): focus moves to the first invalid field. */
  readonly failure?: object | undefined;
  /** Buttons along the bottom, e.g. Save and Cancel. */
  readonly actions: ReactNode;
  /** Extra class, e.g. "widget-dialog" for a wider one. */
  readonly className?: string;
  /** Accessible name when it should differ from the visible title. */
  readonly label?: string;
  readonly children?: ReactNode;
}

const FOCUSABLE = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])";

export function Dialog(props: DialogProps): JSX.Element {
  const titleId = useId();
  const box = useRef<HTMLFormElement & HTMLDivElement>(null);
  const cancel = useRef(props.onCancel);
  cancel.current = props.onCancel;
  const host = useDialogHost();

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = box.current;
    const target = root?.querySelector<HTMLElement>("[data-autofocus]") ?? root?.querySelector(".dialog-body")?.querySelector<HTMLElement>(FOCUSABLE) ?? root?.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();
    return (): void => { opener?.focus(); };
  }, []);

  useEffect(() => {
    if (props.failure === undefined) {
      return;
    }
    const invalid = [...(box.current?.querySelectorAll<HTMLElement>("[aria-invalid='true']") ?? [])].find((item) => item.offsetParent !== null);
    invalid?.focus();
  }, [props.failure]);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      cancel.current();
      return;
    }
    if (event.key !== "Tab" || box.current === null) {
      return;
    }
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);
    const first = items[0];
    const last = items.at(-1);
    if (first === undefined || last === undefined) {
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const content = (
    <>
      <h2 id={titleId}>{props.title}</h2>
      {props.error === undefined ? null : <p className="error" role="alert">{props.error}</p>}
      <div className="dialog-body">{props.children}</div>
      <div className="row dialog-actions">{props.actions}</div>
    </>
  );
  const common = {
    ref: box, className: `card dialog${props.className === undefined ? "" : ` ${props.className}`}`, role: "dialog", "aria-modal": true,
    "aria-labelledby": props.label === undefined ? titleId : undefined, "aria-label": props.label,
  } as const;
  // Rendered at its page's end: a dialog opened from inside a card (a widget's Sources) mustn't be confined by anything
  // the card does, such as a frosted card's backdrop filter, which would trap the fixed overlay inside it.
  return createPortal(
    <div className="overlay" onKeyDown={onKeyDown}>
      {props.onSubmit === undefined
        ? <div {...common}>{content}</div>
        : <form {...common} onSubmit={(event) => { event.preventDefault(); props.onSubmit?.(); }}>{content}</form>}
    </div>,
    host,
  );
}
