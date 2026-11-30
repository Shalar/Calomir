/**
 * Purpose: Settings → Secrets: the API keys Calomir holds for widgets.
 * Responsibilities: List secrets (name, description, allowed addresses, which widgets use them); add one; edit one
 *                   (its value only if a new one is typed); delete one that nothing uses.
 * Public APIs: SecretsPage
 * Dependencies: react, ../api/http, ./use-resource, ../ui/PasswordInput
 * Notes: Values are write-only: the server never sends them back, so the form can't show them. A widget can send a
 *        secret only to the addresses listed here, whoever configures the widget. Needs secrets.manage.
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { useResource } from "./use-resource.js";

interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  readonly usedBy: readonly string[];
}

interface Draft {
  readonly id: string | undefined;
  readonly name: string;
  readonly description: string;
  readonly value: string;
  readonly origins: string;
}

const EMPTY: Draft = { id: undefined, name: "", description: "", value: "", origins: "" };

export function SecretsPage(): JSX.Element {
  const secrets = useResource(useCallback(() => getJson<SecretView[]>("/api/admin/secrets"), []));
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const [deleting, setDeleting] = useState<string | undefined>(undefined);

  const save = async (current: Draft): Promise<void> => {
    const allowedOrigins = current.origins.split(/\s+/).filter((origin) => origin !== "");
    const body = { name: current.name, description: current.description, allowedOrigins, ...(current.value === "" ? {} : { value: current.value }) };
    const ok = await secrets.act(() => (current.id === undefined ? postJson("/api/admin/secrets", body) : putJson(`/api/admin/secrets/${current.id}`, body)));
    if (ok) {
      setDraft(undefined);
    }
  };

  return (
    <section className="page">
      <h1>Secrets</h1>
      <p className="muted">API keys and similar values that widgets use. Values are encrypted and write-only: nobody can read them back here or through the API. Each secret is only ever sent to the addresses listed for it, whoever configures a widget.</p>
      {secrets.error === undefined ? null : <p className="error" role="alert">{secrets.error}</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Name</th><th scope="col">May be sent to</th><th scope="col">Used by</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {(secrets.data ?? []).map((secret) => (
              <tr key={secret.id}>
                <td>{secret.name}{secret.description === "" ? null : <span className="detail-line muted">{secret.description}</span>}</td>
                <td>{secret.allowedOrigins.map((origin) => <code key={origin} className="origin">{origin}</code>)}</td>
                <td>{secret.usedBy.length === 0 ? <span className="muted">Nothing</span> : secret.usedBy.join(", ")}</td>
                <td>
                  <div className="row">
                    <button type="button" className="secondary" onClick={() => { setDraft({ id: secret.id, name: secret.name, description: secret.description, value: "", origins: secret.allowedOrigins.join("\n") }); }}>Edit</button>
                    {deleting === secret.id
                      ? <button type="button" className="danger" onClick={() => { setDeleting(undefined); void secrets.act(() => deleteJson(`/api/admin/secrets/${secret.id}`)); }}>Confirm delete</button>
                      : <button type="button" className="secondary" disabled={secret.usedBy.length > 0} title={secret.usedBy.length > 0 ? "In use by a widget" : undefined} onClick={() => { setDeleting(secret.id); }}>Delete</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {draft === undefined ? (
        <button type="button" onClick={() => { setDraft(EMPTY); }}>Add a secret</button>
      ) : (
        <form className="card wide" aria-label={draft.id === undefined ? "Add a secret" : "Edit secret"} onSubmit={(event) => { event.preventDefault(); void save(draft); }}>
          <h2>{draft.id === undefined ? "Add a secret" : `Edit ${draft.name}`}</h2>
          <label htmlFor="secret-name">Name</label>
          <input id="secret-name" type="text" maxLength={128} placeholder="for example Anime Sonarr key" value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); }} />
          <label htmlFor="secret-description">Description (optional)</label>
          <input id="secret-description" type="text" maxLength={500} value={draft.description} onChange={(event) => { setDraft({ ...draft, description: event.target.value }); }} />
          <label htmlFor="secret-value">{draft.id === undefined ? "Value" : "New value (leave empty to keep the current one)"}</label>
          <PasswordInput id="secret-value" autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />
          <label htmlFor="secret-origins">May be sent to</label>
          <textarea id="secret-origins" rows={3} spellCheck={false} placeholder="http://sonarr.lan:8989" value={draft.origins} onChange={(event) => { setDraft({ ...draft, origins: event.target.value }); }} />
          <p className="muted">One address per line: scheme, host and port, like http://sonarr.lan:8989. A widget pointed at any other address can't use this secret.</p>
          <div className="row">
            <button type="submit" disabled={draft.name.trim() === "" || draft.origins.trim() === "" || (draft.id === undefined && draft.value === "")}>Save</button>
            <button type="button" className="secondary" onClick={() => { setDraft(undefined); }}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
