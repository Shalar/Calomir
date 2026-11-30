/**
 * Purpose: A page made of sections, each with its own pages: a row of section tabs (with icons), then a row of page
 *          tabs for the chosen section. Each page has its own address (/<base>/<section>/<page>).
 * Responsibilities: Show both tab rows and render the chosen page; send /<base>, /<base>/<section> and unknown or
 *                   unavailable addresses to the first page that exists; redirect older one-level addresses.
 * Public APIs: SectionedTabs, TabGroup
 * Dependencies: react, react-router, @diademwom/react-icon-resolver, ./TabbedArea
 * Notes: Used by Settings. Which sections and pages exist is the caller's decision (by permission); the server checks
 *        every request anyway. Must be mounted on a splat route (e.g. /settings/*).
 */
import { Icon } from "@diademwom/react-icon-resolver";
import type { JSX } from "react";
import { Link, Navigate, useParams } from "react-router";
import type { TabSection } from "./TabbedArea.js";

export interface TabGroup {
  readonly key: string;
  readonly label: string;
  /** Icon resolver string, e.g. "fa-users". */
  readonly icon: string;
  readonly pages: readonly TabSection[];
}

interface SectionedTabsProps {
  readonly groups: readonly TabGroup[];
  /** For example "/settings". */
  readonly basePath: string;
  /** Accessible names of the two tab rows. */
  readonly sectionsLabel: string;
  readonly pagesLabel: string;
  /** Older one-level addresses: key → "section/page". */
  readonly legacy?: Readonly<Record<string, string>>;
  /** Shown when there are no sections at all. */
  readonly empty?: JSX.Element;
}

export function SectionedTabs(props: SectionedTabsProps): JSX.Element {
  const [sectionKey, pageKey] = (useParams()["*"] ?? "").split("/").filter((part) => part !== "");
  const groups = props.groups.filter((group) => group.pages.length > 0);
  const first = groups[0];
  if (first === undefined) {
    return props.empty ?? <section className="page" />;
  }
  const group = groups.find((candidate) => candidate.key === sectionKey);
  if (group === undefined) {
    const moved = sectionKey === undefined ? undefined : props.legacy?.[sectionKey];
    const [movedSection, movedPage] = moved?.split("/") ?? [];
    const target = groups.find((candidate) => candidate.key === movedSection)?.pages.some((page) => page.key === movedPage) === true
      ? `${props.basePath}/${moved ?? ""}`
      : `${props.basePath}/${first.key}/${first.pages[0]?.key ?? ""}`;
    return <Navigate to={target} replace />;
  }
  const page = group.pages.find((candidate) => candidate.key === pageKey);
  if (page === undefined) {
    return <Navigate to={`${props.basePath}/${group.key}/${group.pages[0]?.key ?? ""}`} replace />;
  }
  return (
    <div className="tabbed-area sectioned">
      <nav className="tabs section-tabs" aria-label={props.sectionsLabel}>
        {groups.map((candidate) => (
          <Link key={candidate.key} to={`${props.basePath}/${candidate.key}/${candidate.pages[0]?.key ?? ""}`}
            className={`section-tab${candidate.key === group.key ? " active" : ""}`} aria-current={candidate.key === group.key ? "page" : undefined}>
            <Icon value={candidate.icon} size={16} />
            <span>{candidate.label}</span>
          </Link>
        ))}
      </nav>
      <nav className="tabs page-tabs" aria-label={props.pagesLabel}>
        {group.pages.map((candidate) => (
          <Link key={candidate.key} to={`${props.basePath}/${group.key}/${candidate.key}`}
            className={`tab${candidate.key === page.key ? " active" : ""}`} aria-current={candidate.key === page.key ? "page" : undefined}>{candidate.label}</Link>
        ))}
      </nav>
      {page.render()}
    </div>
  );
}
