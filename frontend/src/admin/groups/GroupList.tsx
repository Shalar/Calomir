/**
 * Purpose: The left column of the Groups screen.
 * Responsibilities: Filter and list groups with a short summary, select one, create a new group in a dialog (the key
 *                   is suggested from the name), and open the access check.
 * Public APIs: GroupList
 * Dependencies: react, react-i18next, ../../app/types, ./group-data, ../../ui/Dialog
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import type { GroupsData } from "./group-data.js";

interface GroupListProps {
  readonly data: GroupsData;
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
  /** Creates the group; resolves to an error message, or undefined when it worked. */
  readonly onCreate: (key: string, name: string) => Promise<string | undefined>;
  readonly onCheckAccess: (() => void) | undefined;
}

const slug = (name: string): string => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

export function GroupList(props: GroupListProps): JSX.Element {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const shown = props.data.groups.filter((group) => `${group.name} ${group.key}`.toLowerCase().includes(query.trim().toLowerCase()));
  const effectiveKey = key ?? slug(name);
  const close = (): void => { setCreating(false); setName(""); setKey(undefined); setError(undefined); };
  const summary = (group: GroupSummary): string => (group.key === "guest" ? t("settings.groups.guestSummary")
    : `${t("settings.groups.members", { count: group.members.length })} · ${group.permissions.length === 0 ? t("settings.groups.noPermissions") : t("settings.groups.permissions", { count: group.permissions.length })}`);
  const valid = name.trim() !== "" && effectiveKey !== "";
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
        <Dialog title={t("settings.groups.newTitle")} error={error} onCancel={close}
          onSubmit={() => {
            if (valid) {
              void props.onCreate(effectiveKey, name.trim()).then((failed) => { if (failed === undefined) { close(); } else { setError(failed); } });
            }
          }}
          actions={<><button type="submit" disabled={!valid}>{t("settings.groups.create")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <label htmlFor="new-group-name">{t("settings.groups.name")}</label>
          <input id="new-group-name" type="text" value={name} maxLength={128} onChange={(event) => { setName(event.target.value); }} />
          <label htmlFor="new-group-key">{t("settings.groups.key")} <span className="muted">{t("settings.groups.keyHelp")}</span></label>
          <input id="new-group-key" type="text" value={effectiveKey} maxLength={64} onChange={(event) => { setKey(event.target.value); }} />
        </Dialog>
      ) : null}
    </div>
  );
}
