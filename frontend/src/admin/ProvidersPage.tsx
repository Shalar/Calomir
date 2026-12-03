/**
 * Purpose: Settings → System → Single sign-on: OIDC providers and their group mappings.
 * Responsibilities: Order the sign-in methods (SignInOrderCard); list providers with the addresses to register at
 *                   the provider (redirect, back-channel logout, post-logout redirect); add and edit them in a dialog;
 *                   delete after a confirmation; edit provider-group → Calomir-group mappings on each card.
 * Public APIs: ProvidersPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../app/types, ../ui (Dialog, ConfirmDialog,
 *               PasswordInput, Field, use-form-errors)
 * Notes: Linking by verified email is opt-in per provider (see IdpAccountSync). The client secret is write-only: the
 *        server only says whether one is stored, and leaving the field empty on edit keeps it.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import type { FieldIssue } from "../api/field-issues.js";
import type { GroupSummary, OidcProviderView } from "../app/types.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { NO_ERRORS } from "../ui/form-errors.js";
import { useFormErrors, type Failure } from "../ui/use-form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { SignInOrderCard } from "./SignInOrderCard.js";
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
  trustEmails: boolean;
}

const EMPTY: ProviderForm = {
  slug: "", displayName: "", issuer: "", clientId: "", clientSecret: "", scopes: "openid profile email",
  groupsClaim: "groups", usernameClaim: "preferred_username", enabled: true, allowInsecureHttp: false,
  linkByVerifiedEmail: false, trustEmails: false,
};

function formFor(provider: OidcProviderView): ProviderForm {
  return {
    slug: provider.slug, displayName: provider.displayName, issuer: provider.issuer, clientId: provider.clientId, clientSecret: "",
    scopes: provider.scopes, groupsClaim: provider.groupsClaim, usernameClaim: provider.usernameClaim, enabled: provider.enabled,
    allowInsecureHttp: provider.allowInsecureHttp, linkByVerifiedEmail: provider.linkByVerifiedEmail,
    trustEmails: provider.trustEmails,
  };
}

async function loadAll(): Promise<{ providers: OidcProviderView[]; groups: GroupSummary[] }> {
  const [providers, groups] = await Promise.all([getJson<OidcProviderView[]>("/api/admin/oidc-providers"), getJson<GroupSummary[]>("/api/admin/groups").catch(() => [])]);
  return { providers, groups };
}

export function ProvidersPage(): JSX.Element {
  const { t } = useTranslation();
  const resource = useResource(useCallback(loadAll, []));
  const [editing, setEditing] = useState<{ id: string | undefined; form: ProviderForm } | undefined>(undefined);
  const [deleting, setDeleting] = useState<OidcProviderView | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  /** Bumped after every change to the providers, so the sign-in order card reloads. */
  const [changes, setChanges] = useState(0);
  const data = resource.data;
  const close = (): void => { setEditing(undefined); setDeleting(undefined); setError(undefined); setFailure(undefined); };

  const save = async (): Promise<void> => {
    if (editing === undefined) {
      return;
    }
    const { clientSecret, ...rest } = editing.form;
    const body = clientSecret === "" ? rest : { ...rest, clientSecret };
    const failed = await resource.tryRun(() => (editing.id === undefined ? postJson("/api/admin/oidc-providers", body) : putJson(`/api/admin/oidc-providers/${editing.id}`, body)));
    setFailure(failed);
    if (failed === undefined) {
      setEditing(undefined);
      setChanges((count) => count + 1);
    }
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.providers")}</h1>
      <p className="muted">{t("settings.providers.intro")}</p>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      <SignInOrderCard reloadKey={changes} />
      <div className="row"><button type="button" onClick={() => { setEditing({ id: undefined, form: { ...EMPTY } }); }}>{t("settings.providers.add")}</button></div>
      {data?.providers.length === 0 ? <p className="muted">{t("settings.providers.none")}</p> : null}
      {(data?.providers ?? []).map((provider) => (
        <article key={provider.id} className="card wide" aria-label={t("settings.providers.cardLabel", { name: provider.displayName })}>
          <h2>{provider.displayName} <span className="muted">({provider.slug}{provider.enabled ? "" : `, ${t("settings.providers.off")}`})</span></h2>
          <p className="muted">{[
            t("settings.providers.issuer", { issuer: provider.issuer }), t("settings.providers.client", { client: provider.clientId }),
            provider.hasClientSecret ? t("settings.providers.secretStored") : t("settings.providers.publicClient"),
            ...(provider.allowInsecureHttp ? [t("settings.providers.insecure")] : []), ...(provider.linkByVerifiedEmail ? [t("settings.providers.links")] : []),
          ].join(" · ")}</p>
          <p>{t("settings.providers.redirectUri")} <code>{`${window.location.origin}/api/auth/oidc/${provider.slug}/callback`}</code><br />
            {t("settings.providers.logoutUri")} <code>{`${window.location.origin}/api/auth/oidc/${provider.slug}/backchannel-logout`}</code><br />
            {t("settings.providers.postLogoutUri")} <code>{`${window.location.origin}/signin?signed_out`}</code></p>
          <Mappings provider={provider} groups={data?.groups ?? []} act={resource.act} />
          <div className="row">
            <button type="button" className="secondary" aria-label={t("settings.providers.editProvider", { name: provider.displayName })} onClick={() => { setEditing({ id: provider.id, form: formFor(provider) }); }}>{t("common.edit")}</button>
            <button type="button" className="secondary" aria-label={t("settings.providers.deleteProvider", { name: provider.displayName })} onClick={() => { setDeleting(provider); }}>{t("common.delete")}</button>
          </div>
        </article>
      ))}
      {editing === undefined ? null : (
        <ProviderDialog form={editing.form} isNew={editing.id === undefined} failure={failure} onChange={(form) => { setEditing({ ...editing, form }); }}
          onSave={() => { void save(); }} onCancel={close} />
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t("settings.providers.deleteTitle", { name: deleting.displayName })} message={t("settings.providers.deleteText")}
          confirmLabel={t("common.delete")} error={error} onCancel={close}
          onConfirm={async () => {
            const failed = await resource.attempt(() => deleteJson(`/api/admin/oidc-providers/${deleting.id}`));
            setError(failed);
            if (failed === undefined) {
              setDeleting(undefined);
              setChanges((count) => count + 1);
            }
            return failed === undefined;
          }} />
      )}
    </section>
  );
}

type TextField = "slug" | "displayName" | "issuer" | "clientId" | "scopes" | "groupsClaim" | "usernameClaim";

/** Required text fields (slug only when adding: it can't change). */
const REQUIRED: readonly TextField[] = ["slug", "displayName", "issuer", "clientId"];

function ProviderDialog(props: { readonly form: ProviderForm; readonly isNew: boolean; readonly failure: Failure | undefined; readonly onChange: (form: ProviderForm) => void; readonly onSave: () => void; readonly onCancel: () => void }): JSX.Element {
  const { t } = useTranslation();
  const { form, onChange } = props;
  const { errors, check } = useFormErrors({
    slug: { invalid_format: t("settings.providers.slugFormat"), duplicate: t("settings.providers.slugTaken") },
    displayName: {}, issuer: { invalid_url: t("settings.providers.issuerFormat") }, clientId: {}, clientSecret: {},
    scopes: { invalid_format: t("settings.providers.scopesFormat") }, groupsClaim: {}, usernameClaim: {},
  }, props.failure);
  const text = (field: TextField): JSX.Element => (
    <Field id={`provider-${field}`} label={t(`settings.providers.fields.${field}`)} required={REQUIRED.includes(field)} error={errors.fields[field]}>
      {(control) => <input {...control} type="text" value={form[field]} onChange={(event) => { onChange({ ...form, [field]: event.target.value }); }} />}
    </Field>
  );
  const submit = (): void => {
    const missing: FieldIssue[] = REQUIRED.filter((field) => (props.isNew || field !== "slug") && form[field].trim() === "").map((field) => ({ path: field, code: "required" }));
    if (check(missing)) {
      props.onSave();
    }
  };
  return (
    <Dialog title={props.isNew ? t("settings.providers.addTitle") : t("settings.providers.editTitle", { name: form.displayName })} error={errors.general}
      failure={errors === NO_ERRORS ? undefined : errors} onCancel={props.onCancel} onSubmit={submit}
      actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      {props.isNew ? text("slug") : null}
      {text("displayName")}
      {text("issuer")}
      {text("clientId")}
      <Field id="provider-clientSecret" label={props.isNew ? t("settings.providers.fields.secretNew") : t("settings.providers.fields.secretKeep")} error={errors.fields["clientSecret"]}>
        {(control) => <PasswordInput control={control} autoComplete="off" value={form.clientSecret} onChange={(clientSecret) => { onChange({ ...form, clientSecret }); }} />}
      </Field>
      {text("scopes")}
      {text("groupsClaim")}
      {text("usernameClaim")}
      <label className="inline"><input type="checkbox" checked={form.enabled} onChange={(event) => { onChange({ ...form, enabled: event.target.checked }); }} /> {t("settings.providers.fields.enabled")}</label>
      <label className="inline"><input type="checkbox" checked={form.allowInsecureHttp} onChange={(event) => { onChange({ ...form, allowInsecureHttp: event.target.checked }); }} /> {t("settings.providers.fields.insecure")}</label>
      <label className="inline"><input type="checkbox" checked={form.linkByVerifiedEmail} onChange={(event) => { onChange({ ...form, linkByVerifiedEmail: event.target.checked }); }} /> {t("settings.providers.fields.link")}</label>
      <p className="muted">{t("settings.providers.fields.linkHelp")}</p>
      <label className="inline"><input type="checkbox" disabled={!form.linkByVerifiedEmail} checked={form.trustEmails} onChange={(event) => { onChange({ ...form, trustEmails: event.target.checked }); }} /> {t("settings.providers.fields.trust")}</label>
      <p className="muted">{t("settings.providers.fields.trustHelp")}</p>
    </Dialog>
  );
}

function Mappings(props: { readonly provider: OidcProviderView; readonly groups: readonly GroupSummary[]; readonly act: (work: () => Promise<unknown>) => Promise<boolean> }): JSX.Element {
  const { t } = useTranslation();
  const [external, setExternal] = useState("");
  const [groupId, setGroupId] = useState("");
  const save = (mappings: readonly { externalGroup: string; groupId: string }[]): void => {
    void props.act(() => putJson(`/api/admin/oidc-providers/${props.provider.id}/mappings`, { mappings }));
  };
  const nameOf = (id: string): string => props.groups.find((group) => group.id === id)?.name ?? id;
  return (
    <>
      <h3>{t("settings.providers.mappings")}</h3>
      {props.provider.mappings.length === 0 ? <p className="muted">{t("settings.providers.noMappings")}</p> : (
        <ul className="chips">
          {props.provider.mappings.map((mapping) => (
            <li key={`${mapping.externalGroup}:${mapping.groupId}`}>
              {mapping.externalGroup} → {nameOf(mapping.groupId)}
              <button type="button" className="link" aria-label={t("settings.providers.removeMapping", { name: mapping.externalGroup })} onClick={() => { save(props.provider.mappings.filter((entry) => entry !== mapping)); }}>×</button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <input aria-label={t("settings.providers.idpGroup")} placeholder={t("settings.providers.idpGroupPlaceholder")} type="text" value={external} onChange={(event) => { setExternal(event.target.value); }} />
        <select aria-label={t("settings.providers.calomirGroup")} value={groupId} onChange={(event) => { setGroupId(event.target.value); }}>
          <option value="">{t("settings.providers.calomirGroupPlaceholder")}</option>
          {props.groups.filter((group) => group.key !== "guest").map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
        <button type="button" className="secondary" disabled={external.trim() === "" || groupId === ""} onClick={() => {
          save([...props.provider.mappings, { externalGroup: external.trim(), groupId }]);
          setExternal("");
          setGroupId("");
        }}>{t("settings.providers.addMapping")}</button>
      </div>
    </>
  );
}
