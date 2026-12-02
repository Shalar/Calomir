/**
 * Purpose: The left column of the Groups screen.
 * Responsibilities: Filter and list groups with a short summary, select one, create a new group in a dialog (the key
 *                   is suggested from the name), and open the access check.
 * Public APIs: GroupList
 * Dependencies: react, react-i18next, ../../app/types, ./group-data, ../../ui/Dialog, ../../ui/Field,
 *               ../../ui/use-form-errors
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import type { FieldIssue } from "../../api/field-issues.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { NO_ERRORS } from "../../ui/form-errors.js";
import { useFormErrors, type Failure } from "../../ui/use-form-errors.js";
import type { GroupsData } from "./group-data.js";

interface GroupListProps {
  readonly data: GroupsData;
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
  /** Creates the group; resolves to what failed, or undefined when it worked. */
  readonly onCreate: (key: string, name: string) => Promise<Failure | undefined>;
  readonly onCheckAccess: (() => void) | undefined;
}

const slug = (name: string): string => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

export function GroupList(props: GroupListProps): JSX.Element {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const { errors, check } = useFormErrors({
    name: { required: t("settings.groups.nameRequired") },
    key: { required: t("settings.groups.keyRequired"), invalid_format: t("settings.groups.keyFormat"), duplicate: t("settings.groups.keyTaken") },
  }, failure);
  const shown = props.data.groups.filter((group) => `${group.name} ${group.key}`.toLowerCase().includes(query.trim().toLowerCase()));
  const effectiveKey = key ?? slug(name);
  const close = (): void => { setCreating(false); setName(""); setKey(undefined); setFailure(undefined); };
  const summary = (group: GroupSummary): string => (group.key === "guest" ? t("settings.groups.guestSummary")
    : `${t("settings.groups.members", { count: group.members.length })} · ${group.permissions.length === 0 ? t("settings.groups.noPermissions") : t("settings.groups.permissions", { count: group.permissions.length })}`);
  const create = (): void => {
    const missing: FieldIssue[] = [
      ...(name.trim() === "" ? [{ path: "name", code: "required" } as const] : []),
      ...(effectiveKey === "" ? [{ path: "key", code: "required" } as const] : []),
    ];
    if (check(missing)) {
      void props.onCreate(effectiveKey, name.trim()).then((failed) => { if (failed === undefined) { close(); } else { setFailure(failed); } });
    }
  };
  return (
    <div className="group-list">
      <input type="text" aria-label={t("settings.groups.filter")} placeholder={t("settings.groups.filterPlaceholder")} value={query} onChange={(event) => { setQuery(event.target.value); }} />
      <ul aria-label={t("settings.pages.groups")}>
        {shown.map((group) => (
          <li key={group.id}>
            <button type="button" className={`group-list-item${group.id === props.selectedId ? " selected" : ""}`} aria-current={group.id === props.selectedId ? "true" : undefined}
              onClick={() => { props.onSelect(group.id); }}>
              <span className="group-list-name">{group.name}{group.builtin ? <span className="badge">{t("settings.groups.builtIn")}</span> : null}</span>
              <span className="muted">{summary(group)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="stack">
        <button type="button" onClick={() => { setCreating(true); }}><i className="fa-solid fa-plus" aria-hidden="true" /> {t("settings.groups.new")}</button>
        {props.onCheckAccess === undefined ? null : (
          <button type="button" className="secondary" onClick={props.onCheckAccess}><i className="fa-solid fa-magnifying-glass" aria-hidden="true" /> {t("settings.groups.checkAccess")}</button>
        )}
      </div>
      {creating ? (
        <Dialog title={t("settings.groups.newTitle")} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={close} onSubmit={create}
          actions={<><button type="submit">{t("settings.groups.create")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <Field id="new-group-name" label={t("settings.groups.name")} required error={errors.fields["name"]}>
            {(control) => <input {...control} type="text" value={name} maxLength={128} onChange={(event) => { setName(event.target.value); }} />}
          </Field>
          <Field id="new-group-key" label={t("settings.groups.key")} required help={t("settings.groups.keyHelp")} error={errors.fields["key"]}>
            {(control) => <input {...control} type="text" value={effectiveKey} maxLength={64} onChange={(event) => { setKey(event.target.value); }} />}
          </Field>
        </Dialog>
      ) : null}
    </div>
  );
}
