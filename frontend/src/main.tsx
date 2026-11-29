/**
 * Purpose: Frontend entry point.
 * Responsibilities: Ask the server which mode it's in and render the setup wizard or the dashboard, inside
 *                   the translation provider (./i18n) and the icon resolver provider (same configuration as the
 *                   server: src/icons/icon-config.ts).
 * Public APIs: none
 * Dependencies: react-dom, ./setup/SetupApp, ./app/MainApp, Font Awesome Free CSS (UI icons and fa- menu icons)
 * Notes: The server decides the mode; this only reflects it.
 */
import { StrictMode, useEffect, useState, type JSX } from "react";
import { createRoot } from "react-dom/client";
import { IconResolverProvider } from "@diademwom/react-icon-resolver";
import { I18nextProvider } from "react-i18next";
import { createIconResolver } from "../../src/icons/icon-config.js";
import { getJson } from "./api/http.js";
import { i18n } from "./i18n/i18n.js";
import { MainApp } from "./app/MainApp.js";
import { SetupApp } from "./setup/SetupApp.js";
import "@fortawesome/fontawesome-free/css/all.min.css";
import "./styles.css";

type Mode = "setup" | "normal";

function Root(): JSX.Element {
  const [mode, setMode] = useState<Mode | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getJson<{ mode: Mode }>("/api/mode").then((result) => { setMode(result.mode); }, () => { setFailed(true); });
  }, []);

  if (failed) {
    return <main className="center"><p>The server isn't answering. Reload to try again.</p></main>;
  }
  if (mode === undefined) {
    return <main className="center" aria-busy="true" />;
  }
  return mode === "setup" ? <SetupApp onComplete={() => { setMode("normal"); }} /> : <MainApp />;
}

const container = document.getElementById("root");
if (container !== null) {
  const icons = createIconResolver();
  createRoot(container).render(<StrictMode><I18nextProvider i18n={i18n}><IconResolverProvider resolver={icons}><Root /></IconResolverProvider></I18nextProvider></StrictMode>);
}
