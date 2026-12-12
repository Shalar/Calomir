/**
 * Purpose: Settings → Users & Groups → Users.
 * Responsibilities: List users; add a local user, edit a local user's name and email, and set a local password, each
 *                   in a dialog; enable/disable; reset two-factor sign-in and delete, each after a confirmation.
 * Public APIs: UsersPage
 * Dependencies: react, react-i18next, ../i18n/i18n, ../api/http, ./use-resource, ../app/types, ../ui (Dialog, ConfirmDialog,
 *               PasswordInput, StrengthMeter, Field, use-form-errors)
 * Notes: IdP users are created at first sign-in; their name, email and groups come from the IdP, so only local users
 *        can be edited here. Local users' emails are unique, and passwords must meet the user's policy: the server
 *        checks both and its message is shown in the dialog, next to the field it concerns where it names one.
 *        A user holding permissions the viewer doesn't (`locked`) can't be changed by them: their changing actions
 *        are disabled or left out, with a lock note naming what's missing, as the Groups screen locks what you
 *        can't grant. Merging needs both users unlocked. The server refuses these anyway.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/i18n.js";
import { deleteJson, errorText, getJson, patchJson, postJson, putJson } from "../api/http.js";
import type { FieldIssue } from "../api/field-issues.js";
import { startPreview } from "../app/preview.js";
import type { UserView } from "../app/types.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { PersonalSources } from "./PersonalSources.js";
import { Field } from "../ui/Field.js";
import { NO_ERRORS, type FormErrors } from "../ui/form-errors.js";
import { useFormErrors, type Failure } from "../ui/use-form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { MoreMenu } from "../ui/MoreMenu.js";
import { StrengthMeter } from "../ui/StrengthMeter.js";
import { useResource } from "./use-resource.js";

type Open =
  | { readonly kind: "add" }
  | { readonly kind: "edit"; readonly user: UserView }
  | { readonly kind: "password"; readonly user: UserView }
  | { readonly kind: "resetMfa"; readonly user: UserView }
  | { readonly kind: "delete"; readonly user: UserView }
  | { readonly kind: "sources"; readonly user: UserView }
  | { readonly kind: "merge"; readonly user: UserView; readonly into: { readonly id: string; readonly username: string } };

/**
 * `canResetPasswords`: the viewer holds users.manage.passwords (the server checks it too). `selfId`: the viewer, whose
 * own row offers no Disable, Delete or See as (the server refuses the first two anyway).
 */
export function UsersPage(props: { readonly canResetPasswords: boolean; readonly selfId: string }): JSX.Element {
  const { t } = useTranslation();
  const users = useResource(useCallback(() => getJson<UserView[]>("/api/admin/users"), []));
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const [previewError, setPreviewError] = useState<string | undefined>(undefined);
  const error = failure === undefined ? undefined : errorText(failure.caught);
  const close = (): void => { setOpen(undefined); setFailure(undefined); };
  /** Runs a dialog's action: closes it when it worked, otherwise shows the error inside it. */
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    const failed = await users.tryRun(work);
    setFailure(failed);
    if (failed === undefined) {
      setOpen(undefined);
    }
    return failed === undefined;
  };
  const rows = users.data ?? [];
  /** Permissions the viewer lacks to change these users (merging touches two). */
  const lockedOf = (...ids: readonly string[]): string[] =>
    [...new Set(rows.filter((row) => ids.includes(row.id)).flatMap((row) => row.locked))].sort();
  const permissionName = (name: string): string => {
    const key = `permissions.${name.replace(/\./g, "_")}.title`;
    const translate = i18n.t as unknown as (key: string) => string;
    return i18n.exists(key) ? translate(key) : name;
  };
  const signIn = (user: UserView): string => (user.disabled ? t("settings.users.disabled")
    : [user.hasPassword ? t("settings.users.hasPassword") : t("settings.users.noPassword"), user.mfaEnabled ? t("settings.users.mfa") : null].filter(Boolean).join(", "));

  return (
    <section className="page">
      <h1>{t("settings.pages.users")}</h1>
      <p className="muted">{t("settings.users.intro")}</p>
      {users.error === undefined ? null : <p className="error" role="alert">{users.error}</p>}
      {previewError === undefined ? null : <p className="error" role="alert">{previewError}</p>}
      <div className="row"><button type="button" onClick={() => { setOpen({ kind: "add" }); }}>{t("settings.users.add")}</button></div>
      <div className="table-wrap">
        <table className="stack-on-phone">
          <thead><tr><th scope="col">{t("settings.users.user")}</th><th scope="col">{t("settings.users.source")}</th><th scope="col">{t("settings.users.signIn")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
          <tbody>
            {rows.map((user) => {
              const locked = user.locked.length > 0;
              const mergeLocked = user.sameEmailAs === null || lockedOf(user.id, user.sameEmailAs.id).length > 0;
              return (
              <tr key={user.id}>
                <td>
                  <strong>{user.displayName}</strong> <span className="muted">{user.username}{user.email === null ? "" : ` · ${user.email}`}</span>
                  {user.sameEmailAs === null ? null : <span className="detail-line warning-text">{t("settings.users.sameEmailAs", { name: user.sameEmailAs.username })}</span>}
                  {user.sameEmailAs === null || !mergeLocked || locked ? null : (
                    <span className="detail-line muted"><i className="fa-solid fa-lock" aria-hidden="true" /> {t("settings.users.locked", { permissions: lockedOf(user.id, user.sameEmailAs.id).map(permissionName).join(", ") })}</span>
                  )}
                  {locked ? <span className="detail-line muted"><i className="fa-solid fa-lock" aria-hidden="true" /> {t("settings.users.locked", { permissions: user.locked.map(permissionName).join(", ") })}</span> : null}
                </td>
                <td data-label={t("settings.users.source")}>{user.source === "local" ? t("settings.users.local") : t("settings.users.provider")}</td>
                <td data-label={t("settings.users.signIn")}>{signIn(user)}</td>
                <td>
                  <div className="row">
                    {user.source !== "local" ? null : <button type="button" className="secondary" disabled={locked} aria-label={t("settings.users.editUser", { name: user.username })} onClick={() => { setOpen({ kind: "edit", user }); }}>{t("common.edit")}</button>}
                    {user.source !== "local" || !props.canResetPasswords ? null : <button type="button" className="secondary" disabled={locked} aria-label={t("settings.users.setPasswordFor", { name: user.username })} onClick={() => { setOpen({ kind: "password", user }); }}>{t("settings.users.setPassword")}</button>}
                    {!user.mfaEnabled || !props.canResetPasswords ? null : <button type="button" className="secondary" disabled={locked} onClick={() => { setOpen({ kind: "resetMfa", user }); }}>{t("settings.users.resetMfa")}</button>}
                    {user.sameEmailAs === null ? null : (
                      <button type="button" className="secondary" disabled={mergeLocked} onClick={() => { if (user.sameEmailAs !== null) { setOpen({ kind: "merge", user, into: user.sameEmailAs }); } }}>
                        {t("settings.users.mergeInto", { name: user.sameEmailAs.username })}
                      </button>
                    )}
                    {user.id === props.selfId ? null : (
                      <button type="button" className="secondary" disabled={locked} aria-label={t("preview.seeAsUserNamed", { name: user.username })}
                        onClick={() => { void startPreview({ kind: "user", id: user.id }).then(setPreviewError); }}>{t("preview.seeAsUser")}</button>
                    )}
                    {/* The rarer actions: not on your own account or a locked one, except widget sources. */}
                    <MoreMenu label={t("common.more")} accessibleName={t("settings.users.moreFor", { name: user.username })} items={[
                      ...(user.id === props.selfId || locked ? [] : [{ label: user.disabled ? t("settings.users.enable") : t("settings.users.disable"), onSelect: (): void => { void users.act(() => patchJson(`/api/admin/users/${user.id}`, { disabled: !user.disabled })); } }]),
                      { label: t("settings.users.widgetSources"), onSelect: (): void => { setOpen({ kind: "sources", user }); } },
                      ...(user.id === props.selfId || locked ? [] : [{ label: t("common.delete"), danger: true, onSelect: (): void => { setOpen({ kind: "delete", user }); } }]),
                    ]} />
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {open?.kind === "add" ? <AddUserDialog failure={failure} onCancel={close} onSave={(body) => run(() => postJson("/api/admin/users", body))} /> : null}
      {open?.kind === "sources" ? (
        <Dialog title={t("settings.users.widgetSourcesTitle", { name: open.user.displayName })} onCancel={close} onSubmit={close}
          actions={<button type="button" className="secondary" onClick={close}>{t("common.close")}</button>}>
          <PersonalSources from={`/api/admin/users/${open.user.id}/widget-sources`} removeAt={(id) => `/api/admin/users/${open.user.id}/widget-sources/${id}`} everyone={false} />
        </Dialog>
      ) : null}
      {open?.kind === "edit" ? <EditUserDialog user={open.user} failure={failure} onCancel={close} onSave={(body) => run(() => patchJson(`/api/admin/users/${open.user.id}`, body))} /> : null}
      {open?.kind === "password" ? <SetPasswordDialog user={open.user} failure={failure} onCancel={close} onSave={(password) => run(() => putJson(`/api/admin/users/${open.user.id}/password`, { password }))} /> : null}
      {open?.kind === "resetMfa" ? (
        <ConfirmDialog title={t("settings.users.resetMfaTitle", { name: open.user.displayName })} message={t("settings.users.resetMfaText")}
          confirmLabel={t("settings.users.resetMfa")} error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/users/${open.user.id}/mfa`))} />
      ) : null}
      {open?.kind === "merge" ? (
        <ConfirmDialog title={t("settings.users.mergeTitle", { from: open.user.username, into: open.into.username })} message={t("settings.users.mergeText", { from: open.user.username, into: open.into.username })}
          confirmLabel={t("settings.users.merge")} error={error} onCancel={close}
          onConfirm={() => run(() => postJson(`/api/admin/users/${open.user.id}/merge`, { intoUserId: open.into.id }))} />
      ) : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog title={t("settings.users.deleteTitle", { name: open.user.displayName })} message={t("settings.users.deleteText")}
          confirmLabel={t("common.delete")} error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/users/${open.user.id}`))} />
      ) : null}
    </section>
  );
}

/** Dialog's focus cue: the errors object, unless there are none. */
const failureOf = (errors: FormErrors): FormErrors | undefined => (errors === NO_ERRORS ? undefined : errors);

interface DialogProps<T> {
  /** The last save's failure (a new object each time). */
  readonly failure: Failure | undefined;
  readonly onCancel: () => void;
  readonly onSave: (value: T) => Promise<boolean>;
}

function AddUserDialog(props: DialogProps<{ username: string; password: string; displayName?: string; email?: string }>): JSX.Element {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { errors, check } = useFormErrors({
    username: { required: t("settings.users.usernameRequired"), invalid_format: t("settings.users.usernameFormat"), duplicate: t("settings.users.usernameTaken") },
    displayName: {}, email: { duplicate: t("settings.users.emailTaken") }, password: { required: t("settings.users.passwordRequired") },
  }, props.failure);
  const submit = (): void => {
    const missing: FieldIssue[] = [
      ...(username.trim() === "" ? [{ path: "username", code: "required" } as const] : []),
      ...(password === "" ? [{ path: "password", code: "required" } as const] : []),
    ];
    if (check(missing)) {
      void props.onSave({ username: username.trim(), password, ...(displayName.trim() === "" ? {} : { displayName: displayName.trim() }), ...(email.trim() === "" ? {} : { email: email.trim() }) });
    }
  };
  return (
    <Dialog title={t("settings.users.addTitle")} error={errors.general} failure={failureOf(errors)} onCancel={props.onCancel} onSubmit={submit}
      actions={<><button type="submit">{t("settings.users.add")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <Field id="user-username" label={t("settings.users.username")} required error={errors.fields["username"]}>
        {(control) => <input {...control} type="text" autoComplete="off" value={username} onChange={(event) => { setUsername(event.target.value); }} />}
      </Field>
      <Field id="user-display-name" label={t("settings.users.displayName")} optional error={errors.fields["displayName"]}>
        {(control) => <input {...control} type="text" value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} />}
      </Field>
      <Field id="user-email" label={t("settings.users.email")} optional error={errors.fields["email"]}>
        {(control) => <input {...control} type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); }} />}
      </Field>
      <Field id="user-password" label={t("settings.users.password")} required error={errors.fields["password"]}>
        {(control) => <PasswordInput control={control} autoComplete="new-password" value={password} onChange={setPassword} />}
      </Field>
      <StrengthMeter password={password} userInputs={[username, displayName, email]} />
      <p className="muted">{t("settings.users.addPolicyNote")}</p>
    </Dialog>
  );
}

function EditUserDialog(props: DialogProps<{ displayName: string; email: string | null }> & { readonly user: UserView }): JSX.Element {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(props.user.displayName);
  const [email, setEmail] = useState(props.user.email ?? "");
  const { errors, check } = useFormErrors({
    displayName: { required: t("settings.users.displayNameRequired") }, email: { duplicate: t("settings.users.emailTaken") },
  }, props.failure);
  const submit = (): void => {
    if (check(displayName.trim() === "" ? [{ path: "displayName", code: "required" }] : [])) {
      void props.onSave({ displayName: displayName.trim(), email: email.trim() === "" ? null : email.trim() });
    }
  };
  return (
    <Dialog title={t("settings.users.editTitle", { name: props.user.username })} error={errors.general} failure={failureOf(errors)} onCancel={props.onCancel} onSubmit={submit}
      actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <Field id="user-display-name" label={t("settings.users.displayName")} required error={errors.fields["displayName"]}>
        {(control) => <input {...control} type="text" value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} />}
      </Field>
      <Field id="user-email" label={t("settings.users.email")} optional error={errors.fields["email"]}>
        {(control) => <input {...control} type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); }} />}
      </Field>
    </Dialog>
  );
}

function SetPasswordDialog(props: DialogProps<string> & { readonly user: UserView }): JSX.Element {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const { errors, check } = useFormErrors({ password: { required: t("settings.users.passwordRequired") } }, props.failure);
  const submit = (): void => {
    if (check(password === "" ? [{ path: "password", code: "required" }] : [])) {
      void props.onSave(password);
    }
  };
  return (
    <Dialog title={t("settings.users.setPasswordTitle", { name: props.user.username })} error={errors.general} failure={failureOf(errors)} onCancel={props.onCancel} onSubmit={submit}
      actions={<><button type="submit">{t("settings.users.setPassword")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <Field id="user-new-password" label={t("settings.users.newPassword")} required error={errors.fields["password"]}>
        {(control) => <PasswordInput control={control} autoComplete="new-password" value={password} onChange={setPassword} />}
      </Field>
      <StrengthMeter password={password} userInputs={[props.user.username, props.user.displayName, props.user.email ?? ""]} />
      <p className="muted">{t("settings.users.policyNote")}</p>
    </Dialog>
  );
}
