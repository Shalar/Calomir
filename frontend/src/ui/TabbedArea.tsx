/**
 * Purpose: A page made of tabs, one per section, each at its own address (/<base>/<key>).
 * Responsibilities: Show the tab strip, render the chosen section, and send /<base> (or an unknown or
 *                   unavailable tab) to the first section.
 * Public APIs: TabbedArea, TabSection
 * Dependencies: react, react-router
 * Notes: Used by Settings (admin sections) and Account (the user's own sections). Which sections exist is the
 *        caller's decision; the server checks every request anyway.
 */
import type { JSX } from "react";
import { Link, Navigate, useParams } from "react-router";

export interface TabSection {
  readonly key: string;
  readonly label: string;
  readonly render: () => JSX.Element;
}

interface TabbedAreaProps {
  readonly sections: readonly TabSection[];
  /** For example "/settings"; tabs live at `${basePath}/${key}`. */
  readonly basePath: string;
  /** The tab strip's accessible name. */
  readonly label: string;
  /** Shown when there are no sections at all. */
  readonly empty?: JSX.Element;
}

export function TabbedArea(props: TabbedAreaProps): JSX.Element {
  const { tab } = useParams();
  const current = props.sections.find((section) => section.key === tab);
  const first = props.sections[0];
  if (current === undefined) {
    return first === undefined
      ? (props.empty ?? <section className="page" />)
      : <Navigate to={`${props.basePath}/${first.key}`} replace />;
  }
  return (
    <div className="tabbed-area">
      <nav className="tabs" aria-label={props.label}>
        {props.sections.map((section) => (
          <Link key={section.key} to={`${props.basePath}/${section.key}`} className={`tab${section.key === current.key ? " active" : ""}`}
            aria-current={section.key === current.key ? "page" : undefined}>{section.label}</Link>
        ))}
      </nav>
      {current.render()}
    </div>
  );
}
