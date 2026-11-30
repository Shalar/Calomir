/**
 * Purpose: Settings → Users & Groups → Users.
 * Responsibilities: List users; add a local user, edit a local user's name and email, and set a local password, each
 *                   in a dialog; enable/disable; reset two-factor sign-in and delete, each after a confirmation.
 * Public APIs: UsersPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../app/types, ../ui (Dialog, ConfirmDialog,
 *               PasswordInput, StrengthMeter)
 * Notes: IdP users are created at first sign-in; their name, email and groups come from the IdP, so only local users
 *        can be edited here. Local users' emails are unique, and passwords must meet the user's policy: the server
 *        checks both and its message is shown in the dialog.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, patchJson, postJson, putJson } from "../api/http.js";
import type { UserView } from "../app/types.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { StrengthMeter } from "../ui/StrengthMeter.js";
import { useResource } from "./use-resource.js";

type Open =
  | { readonly kind: "add" }
  | { readonly kind: "edit"; readonly user: UserView }
  | { readonly kind: "password"; readonly user: UserView }
  | { readonly kind: "resetMfa"; readonly user: UserView }
  | { readonly kind: "delete"; readonly user: UserView };

/** `canResetPasswords`: the viewer holds users.manage.passwords (the server checks it too). */
export function UsersPage(props: { readonly canResetPasswords: boolean }): JSX.Element {
  const { t } = useTranslation();
  const users = useResource(useCallback(() => getJson<UserView[]>("/api/admin/users"), []));
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const close = (): void => { setOpen(undefined); setError(undefined); };
  /** Runs a dialog's action: closes it when it worked, otherwise shows the error inside it. */
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    const failed = await users.attempt(work);
    setError(failed);
    if (failed === undefined) {
      setOpen(undefined);
    }
    return failed === undefined;
  };
  const signIn = (user: UserView): string => (user.disabled ? t("settings.users.disabled")
    : [user.hasPassword ? t("settings.users.hasPassword") : t("settings.users.noPassword"), user.mfaEnabled ? t("settings.users.mfa") : null].filter(Boolean).join(", "));

  return (
    <section className="page">
      <h1>{t("settings.pages.users")}</h1>
      <p className="muted">{t("settings.users.intro")}</p>
      {users.error === undefined ? null : <p className="error" role="alert">{users.error}</p>}
      <div className="row"><button type="button" onClick={() => { setOpen({ kind: "add" }); }}>{t("settings.users.add")}</button></div>
      <div className="table-wrap">
        <table className="stack-on-phone">
          <thead><tr><th scope="col">{t("settings.users.user")}</th><th scope="col">{t("settings.users.source")}</th><th scope="col">{t("settings.users.signIn")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
          <tbody>
            {(users.data ?? []).map((user) => (
              <tr key={user.id}>
                <td><strong>{user.displayName}</strong> <span className="muted">{user.username}{user.email === null ? "" : ` · ${user.email}`}</span></td>
                <td>{user.source === "local" ? t("settings.users.local") : user.source}</td>
                <td>{signIn(user)}</td>
                <td>
                  <div className="row">
                    {user.source !== "local" ? null : <button type="button" className="secondary" aria-label={t("settings.users.editUser", { name: user.username })} onClick={() => { setOpen({ kind: "edit", user }); }}>{t("common.edit")}</button>}
                    <button type="button" className="secondary" onClick={() => { void users.act(() => patchJson(`/api/admin/users/${user.id}`, { disabled: !user.disabled })); }}>
                      {user.disabled ? t("settings.users.enable") : t("settings.users.disable")}
                    </button>
                    {user.source !== "local" || !props.canResetPasswords ? null : <button type="button" className="secondary" aria-label={t("settings.users.setPasswordFor", { name: user.username })} onClick={() => { setOpen({ kind: "password", user }); }}>{t("settings.users.setPassword")}</button>}
                    {!user.mfaEnabled || !props.canResetPasswords ? null : <button type="button" className="secondary" onClick={() => { setOpen({ kind: "resetMfa", user }); }}>{t("settings.users.resetMfa")}</button>}
                    <button type="button" className="secondary" aria-label={t("settings.users.deleteUser", { name: user.username })} onClick={() => { setOpen({ kind: "delete", user }); }}>{t("common.delete")}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open?.kind === "add" ? <AddUserDialog error={error} onCancel={close} onSave={(body) => run(() => postJson("/api/admin/users", body))} /> : null}
      {open?.kind === "edit" ? <EditUserDialog user={open.user} error={error} onCancel={close} onSave={(body) => run(() => patchJson(`/api/admin/users/${open.user.id}`, body))} /> : null}
      {open?.kind === "password" ? <SetPasswordDialog user={open.user} error={error} onCancel={close} onSave={(password) => run(() => putJson(`/api/admin/users/${open.user.id}/password`, { password }))} /> : null}
      {open?.kind === "resetMfa" ? (
        <ConfirmDialog title={t("settings.users.resetMfaTitle", { name: open.user.displayName })} message={t("settings.users.resetMfaText")}
          confirmLabel={t("settings.users.resetMfa")} error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/users/${open.user.id}/mfa`))} />
      ) : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog title={t("settings.users.deleteTitle", { name: open.user.displayName })} message={t("settings.users.deleteText")}
          confirmLabel={t("common.delete")} error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/users/${open.user.id}`))} />
      ) : null}
    </section>
  );
}

interface DialogProps<T> {
  readonly error: string | undefined;
  readonly onCancel: () => void;
  readonly onSave: (value: T) => Promise<boolean>;
}

function AddUserDialog(props: DialogProps<{ username: string; password: string; displayName?: string; email?: string }>): JSX.Element {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const valid = username.trim() !== "" && password !== "";
  return (
    <Dialog title={t("settings.users.addTitle")} error={props.error} onCancel={props.onCancel}
      onSubmit={() => {
        if (valid) {
          void props.onSave({ username: username.trim(), password, ...(displayName.trim() === "" ? {} : { displayName: displayName.trim() }), ...(email.trim() === "" ? {} : { email: email.trim() }) });
        }
      }}
      actions={<><button type="submit" disabled={!valid}>{t("settings.users.add")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <label htmlFor="user-username">{t("settings.users.username")}</label>
      <input id="user-username" type="text" autoComplete="off" value={username} onChange={(event) => { setUsername(event.target.value); }} />
      <label htmlFor="user-display-name">{t("common.optional", { label: t("settings.users.displayName") })}</label>
      <input id="user-display-name" type="text" value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} />
      <label htmlFor="user-email">{t("common.optional", { label: t("settings.users.email") })}</label>
      <input id="user-email" type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); }} />
      <label htmlFor="user-password">{t("settings.users.password")}</label>
      <PasswordInput id="user-password" autoComplete="new-password" value={password} onChange={setPassword} />
      <StrengthMeter password={password} userInputs={[username, displayName, email]} />
      <p className="muted">{t("settings.users.policyNote")}</p>
    </Dialog>
  );
}

function EditUserDialog(props: DialogProps<{ displayName: string; email: string | null }> & { readonly user: UserView }): JSX.Element {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(props.user.displayName);
  const [email, setEmail] = useState(props.user.email ?? "");
  return (
    <Dialog title={t("settings.users.editTitle", { name: props.user.username })} error={props.error} onCancel={props.onCancel}
      onSubmit={() => { if (displayName.trim() !== "") { void props.onSave({ displayName: displayName.trim(), email: email.trim() === "" ? null : email.trim() }); } }}
      actions={<><button type="submit" disabled={displayName.trim() === ""}>{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <label htmlFor="user-display-name">{t("settings.users.displayName")}</label>
      <input id="user-display-name" type="text" value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} />
      <label htmlFor="user-email">{t("common.optional", { label: t("settings.users.email") })}</label>
      <input id="user-email" type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); }} />
    </Dialog>
  );
}

function SetPasswordDialog(props: DialogProps<string> & { readonly user: UserView }): JSX.Element {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  return (
    <Dialog title={t("settings.users.setPasswordTitle", { name: props.user.username })} error={props.error} onCancel={props.onCancel}
      onSubmit={() => { if (password !== "") { void props.onSave(password); } }}
      actions={<><button type="submit" disabled={password === ""}>{t("settings.users.setPassword")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <label htmlFor="user-new-password">{t("settings.users.newPassword")}</label>
      <PasswordInput id="user-new-password" autoComplete="new-password" value={password} onChange={setPassword} />
      <StrengthMeter password={password} userInputs={[props.user.username, props.user.displayName, props.user.email ?? ""]} />
      <p className="muted">{t("settings.users.policyNote")}</p>
    </Dialog>
  );
}
