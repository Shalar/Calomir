/**
 * Purpose: Admin page for OIDC sign-in providers and their group mappings.
 * Responsibilities: List, add, edit, enable/disable and delete providers; edit IdP-group → dashboard-group
 *                   mappings. Shows the callback and back-channel logout URLs to register at the IdP.
 * Public APIs: ProvidersPage
 * Dependencies: ../api/http, ./use-resource, ../app/types
 * Notes: Linking by verified email is opt-in per provider (see IdpAccountSync). The client secret is write-only: the server only says whether one is stored. Leaving the field
 *        empty on edit keeps the stored secret.
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import type { GroupSummary, OidcProviderView } from "../app/types.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { useResource } from "./use-resource.js";

interface ProviderForm {
  slug: string;
  displayName: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  groupsClaim: string;
  usernameClaim: string;
  enabled: boolean;
  allowInsecureHttp: boolean;
  linkByVerifiedEmail: boolean;
}

const EMPTY: ProviderForm = {
  slug: "", displayName: "", issuer: "", clientId: "", clientSecret: "", scopes: "openid profile email",
  groupsClaim: "groups", usernameClaim: "preferred_username", enabled: true, allowInsecureHttp: false,
  linkByVerifiedEmail: false,
};

function formFor(provider: OidcProviderView): ProviderForm {
  return {
    slug: provider.slug, displayName: provider.displayName, issuer: provider.issuer, clientId: provider.clientId, clientSecret: "",
    scopes: provider.scopes, groupsClaim: provider.groupsClaim, usernameClaim: provider.usernameClaim, enabled: provider.enabled,
    allowInsecureHttp: provider.allowInsecureHttp, linkByVerifiedEmail: provider.linkByVerifiedEmail,
  };
}

async function loadAll(): Promise<{ providers: OidcProviderView[]; groups: GroupSummary[] }> {
  const [providers, groups] = await Promise.all([getJson<OidcProviderView[]>("/api/admin/oidc-providers"), getJson<GroupSummary[]>("/api/admin/groups").catch(() => [])]);
  return { providers, groups };
}

export function ProvidersPage(): JSX.Element {
  const resource = useResource(useCallback(loadAll, []));
  const [editing, setEditing] = useState<{ id: string | undefined; form: ProviderForm } | undefined>(undefined);
  const data = resource.data;

  const save = async (): Promise<void> => {
    if (editing === undefined) {
      return;
    }
    const { clientSecret, ...rest } = editing.form;
    const body = clientSecret === "" ? rest : { ...rest, clientSecret };
    const ok = await resource.act(() => (editing.id === undefined ? postJson("/api/admin/oidc-providers", body) : putJson(`/api/admin/oidc-providers/${editing.id}`, body)));
    if (ok) {
      setEditing(undefined);
    }
  };

  return (
    <section className="page">
      <h1>Sign-in providers</h1>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      {editing === undefined
        ? <button type="button" onClick={() => { setEditing({ id: undefined, form: { ...EMPTY } }); }}>Add provider</button>
        : <ProviderEditor form={editing.form} isNew={editing.id === undefined} onChange={(form) => { setEditing({ ...editing, form }); }} onSave={() => { void save(); }} onCancel={() => { setEditing(undefined); }} />}
      {(data?.providers ?? []).map((provider) => (
        <article key={provider.id} className="card wide" aria-label={`Provider ${provider.displayName}`}>
          <h2>{provider.displayName} <span className="muted">({provider.slug}{provider.enabled ? "" : ", off"})</span></h2>
          <p className="muted">Issuer {provider.issuer} · client {provider.clientId} · {provider.hasClientSecret ? "secret stored" : "public client"}{provider.allowInsecureHttp ? " · insecure HTTP allowed" : ""}{provider.linkByVerifiedEmail ? " · links local users by verified email" : ""}</p>
          <p>Redirect URI: <code>{`${window.location.origin}/api/auth/oidc/${provider.slug}/callback`}</code><br />
            Back-channel logout URI: <code>{`${window.location.origin}/api/auth/oidc/${provider.slug}/backchannel-logout`}</code></p>
          <Mappings provider={provider} groups={data?.groups ?? []} act={resource.act} />
          <div className="row">
            <button type="button" className="secondary" onClick={() => {
              setEditing({ id: provider.id, form: formFor(provider) });
            }}>Edit</button>
            <button type="button" className="secondary" onClick={() => { void resource.act(() => deleteJson(`/api/admin/oidc-providers/${provider.id}`)); }}>Delete</button>
          </div>
        </article>
      ))}
    </section>
  );
}

function ProviderEditor(props: { readonly form: ProviderForm; readonly isNew: boolean; readonly onChange: (form: ProviderForm) => void; readonly onSave: () => void; readonly onCancel: () => void }): JSX.Element {
  const { form, onChange } = props;
  const text = (field: keyof ProviderForm, label: string): JSX.Element => (
    <>
      <label htmlFor={`provider-${field}`}>{label}</label>
      <input id={`provider-${field}`} type="text" value={String(form[field])} onChange={(event) => { onChange({ ...form, [field]: event.target.value }); }} />
    </>
  );
  return (
    <form className="card wide" aria-label="Provider settings" onSubmit={(event) => { event.preventDefault(); props.onSave(); }}>
      {props.isNew ? text("slug", "Slug (used in URLs)") : null}
      {text("displayName", "Button label")}
      {text("issuer", "Issuer URL")}
      {text("clientId", "Client ID")}
      <label htmlFor="provider-clientSecret">{props.isNew ? "Client secret (leave empty for a public client)" : "Client secret (leave empty to keep the stored one)"}</label>
      <PasswordInput id="provider-clientSecret" autoComplete="off" value={form.clientSecret} onChange={(clientSecret) => { onChange({ ...form, clientSecret }); }} />
      {text("scopes", "Scopes")}
      {text("groupsClaim", "Groups claim")}
      {text("usernameClaim", "Username claim")}
      <label className="inline"><input type="checkbox" checked={form.enabled} onChange={(event) => { onChange({ ...form, enabled: event.target.checked }); }} /> Enabled</label>
      <label className="inline"><input type="checkbox" checked={form.allowInsecureHttp} onChange={(event) => { onChange({ ...form, allowInsecureHttp: event.target.checked }); }} /> Allow plain HTTP (trusted networks only: tokens travel unencrypted)</label>
      <label className="inline"><input type="checkbox" checked={form.linkByVerifiedEmail} onChange={(event) => { onChange({ ...form, linkByVerifiedEmail: event.target.checked }); }} /> Link to an existing local user with the same verified email</label>
      <p className="muted">At someone's first sign-in with this provider, if it says their email is verified and exactly one local user has that email, they get that account instead of a new one. The account then belongs to the provider: its local password and two-factor sign-in are removed. Only turn this on if you trust this provider's email addresses.</p>
      <div className="row">
        <button type="submit">Save</button>
        <button type="button" className="secondary" onClick={props.onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Mappings(props: { readonly provider: OidcProviderView; readonly groups: readonly GroupSummary[]; readonly act: (work: () => Promise<unknown>) => Promise<boolean> }): JSX.Element {
  const [external, setExternal] = useState("");
  const [groupId, setGroupId] = useState("");
  const save = (mappings: readonly { externalGroup: string; groupId: string }[]): void => {
    void props.act(() => putJson(`/api/admin/oidc-providers/${props.provider.id}/mappings`, { mappings }));
  };
  const nameOf = (id: string): string => props.groups.find((group) => group.id === id)?.name ?? id;
  return (
    <>
      <h3>Group mappings</h3>
      <ul className="chips">
        {props.provider.mappings.map((mapping) => (
          <li key={`${mapping.externalGroup}:${mapping.groupId}`}>
            {mapping.externalGroup} → {nameOf(mapping.groupId)}
            <button type="button" className="link" aria-label={`Remove mapping ${mapping.externalGroup}`} onClick={() => { save(props.provider.mappings.filter((entry) => entry !== mapping)); }}>×</button>
          </li>
        ))}
      </ul>
      <div className="row">
        <input aria-label="IdP group" placeholder="IdP group name" type="text" value={external} onChange={(event) => { setExternal(event.target.value); }} />
        <select aria-label="Dashboard group" value={groupId} onChange={(event) => { setGroupId(event.target.value); }}>
          <option value="">Dashboard group…</option>
          {props.groups.filter((group) => group.key !== "guest").map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
        <button type="button" className="secondary" disabled={external.trim() === "" || groupId === ""} onClick={() => {
          save([...props.provider.mappings, { externalGroup: external.trim(), groupId }]);
          setExternal("");
          setGroupId("");
        }}>Add mapping</button>
      </div>
    </>
  );
}
