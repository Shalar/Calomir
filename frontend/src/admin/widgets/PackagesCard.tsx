/**
 * Purpose: The widget packages section of Settings → Widgets.
 * Responsibilities: List packages with their state; upload a package (zip); show exactly what a package asks for
 *                   (services, the secret header, every call with its method, path, read/write and kept fields)
 *                   before enabling it; enable (approve), disable and remove.
 * Public APIs: PackagesCard
 * Dependencies: react, ../../api/http, ./widget-admin-types
 * Notes: Enabling approves the shown version; an updated package needs approving again before its widgets run.
 */
import { useState, type JSX } from "react";
import { deleteJson, errorText, postJson, putJson } from "../../api/http.js";
import type { PackageView } from "./widget-admin-types.js";

const MAX_BYTES = 2 * 1024 * 1024;

function status(pkg: PackageView): string {
  if (!pkg.enabled) {
    return "Disabled";
  }
  return pkg.needsApproval ? `Needs approving (version ${pkg.manifest.version})` : "Enabled";
}

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function PackagesCard(props: { readonly packages: readonly PackageView[]; readonly onChanged: () => Promise<void> }): JSX.Element {
  const [reviewing, setReviewing] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<{ readonly ok: boolean; readonly text: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<unknown>, done: string): Promise<void> => {
    setBusy(true);
    setMessage(undefined);
    try {
      await work();
      setMessage({ ok: true, text: done });
    } catch (caught: unknown) {
      setMessage({ ok: false, text: errorText(caught) });
    } finally {
      setBusy(false);
      await props.onChanged();
    }
  };
  const upload = (file: File | undefined): void => {
    if (file === undefined) {
      return;
    }
    if (file.size > MAX_BYTES) {
      setMessage({ ok: false, text: "That package is larger than 2 MB." });
      return;
    }
    void act(async () => { await postJson("/api/admin/widget-packages", { data: await base64Of(file) }); }, `Uploaded ${file.name}. Review it, then enable it.`);
  };

  return (
    <div className="card wide" aria-label="Widget packages">
      <h2>Widget packages</h2>
      <p className="muted">A package is a widget's code. It runs sandboxed in the viewer's browser and never sees secrets; it can only make the calls listed below, and Calomir filters what each viewer gets.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Widget</th><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Used</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {props.packages.map((pkg) => (
              <tr key={pkg.manifest.id}>
                <td>{pkg.manifest.title} <code>{pkg.manifest.id}</code>{pkg.builtin ? <span className="badge">Built in</span> : null}</td>
                <td>{pkg.manifest.version}</td>
                <td>{status(pkg)}</td>
                <td>{pkg.widgets}</td>
                <td><button type="button" className="secondary" onClick={() => { setReviewing(reviewing === pkg.manifest.id ? undefined : pkg.manifest.id); }}>{reviewing === pkg.manifest.id ? "Close" : "Review…"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.packages.filter((pkg) => pkg.manifest.id === reviewing).map((pkg) => (
        <div key={pkg.manifest.id} className="package-review" aria-label={`Review ${pkg.manifest.title}`}>
          <h3>{pkg.manifest.title} {pkg.manifest.version}</h3>
          <p>{pkg.manifest.description}</p>
          {pkg.sha256 === null ? null : <p className="muted">SHA-256 <code>{pkg.sha256}</code></p>}
          <h4>Services it talks to</h4>
          <ul>{Object.entries(pkg.manifest.services).map(([kind, service]) => <li key={kind}>{service.label}: Calomir sends the chosen secret in the <code>{service.secretHeader}</code> header</li>)}</ul>
          <h4>Every call it may make</h4>
          <ul className="action-list">
            {pkg.manifest.actions.map((action) => (
              <li key={action.name}>
                <code>{action.method} {action.path}</code> on {pkg.manifest.services[action.service]?.label ?? action.service}
                {action.access === "write" ? <span className="badge warn">Changes data (never for visitors)</span> : <span className="badge">Read only</span>}
                {action.scope === undefined ? null : <span className="badge">Filtered by tag per group</span>}
                <span className="detail-line muted">Keeps: {action.fields.join(", ")}</span>
              </li>
            ))}
          </ul>
          <div className="row">
            {!pkg.enabled || pkg.needsApproval
              ? <button type="button" disabled={busy} onClick={() => { void act(() => putJson(`/api/admin/widget-packages/${pkg.manifest.id}`, { enabled: true }), `Enabled ${pkg.manifest.title} ${pkg.manifest.version}.`); }}>Approve and enable</button>
              : <button type="button" className="secondary" disabled={busy} onClick={() => { void act(() => putJson(`/api/admin/widget-packages/${pkg.manifest.id}`, { enabled: false }), `Disabled ${pkg.manifest.title}.`); }}>Disable</button>}
            {pkg.builtin ? null : <button type="button" className="secondary" disabled={busy || pkg.widgets > 0} title={pkg.widgets > 0 ? "Remove its widgets from Home first" : undefined} onClick={() => { void act(() => deleteJson(`/api/admin/widget-packages/${pkg.manifest.id}`), `Removed ${pkg.manifest.title}.`); setReviewing(undefined); }}>Remove</button>}
          </div>
        </div>
      ))}
      <label htmlFor="package-file">Upload a package (.zip)</label>
      <input id="package-file" type="file" accept=".zip,application/zip" disabled={busy} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ""; }} />
      {message === undefined ? null : <p className={message.ok ? "muted" : "error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
    </div>
  );
}
