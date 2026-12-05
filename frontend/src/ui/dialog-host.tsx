/**
 * Purpose: Where dialogs render: a host element at the end of each canvas page, outside any card.
 * Responsibilities: DialogHost renders its page's children plus an empty host element, and tells the dialogs inside
 *                   it (through context) to render there. useDialogHost gives that element, or <body> outside a host.
 * Public APIs: DialogHost, useDialogHost
 * Dependencies: react
 * Notes: Rendering outside cards keeps a frosted card's backdrop filter from trapping the fixed overlay. Rendering
 *        inside the page (not <body>) keeps a kept pane's dialog hidden while the pane is (an app open over Settings),
 *        and confined to the canvas like the pane itself.
 */
import { createContext, useContext, useState, type JSX, type ReactNode } from "react";

const DialogHostContext = createContext<HTMLElement | null>(null);

export function DialogHost(props: { readonly children: ReactNode }): JSX.Element {
  const [host, setHost] = useState<HTMLElement | null>(null);
  return (
    <DialogHostContext.Provider value={host}>
      {props.children}
      <div className="dialog-host" ref={setHost} />
    </DialogHostContext.Provider>
  );
}

/** The element dialogs render into: the page's host, or <body> outside one. */
export function useDialogHost(): HTMLElement {
  return useContext(DialogHostContext) ?? document.body;
}
