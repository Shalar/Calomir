/**
 * Purpose: Frontend entry point.
 * Responsibilities: Ask the server which mode it's in and render the setup wizard or the dashboard.
 * Public APIs: none
 * Dependencies: react-dom, ./setup/SetupApp, ./app/MainApp
 * Notes: The server decides the mode; this only reflects it.
 */
import { StrictMode, useEffect, useState, type JSX } from "react";
import { createRoot } from "react-dom/client";
import { getJson } from "./api/http.js";
import { MainApp } from "./app/MainApp.js";
import { SetupApp } from "./setup/SetupApp.js";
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
  createRoot(container).render(<StrictMode><Root /></StrictMode>);
}
