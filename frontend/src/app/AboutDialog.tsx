/**
 * Purpose: The About dialog: what this is, and credit to the work it builds on.
 * Responsibilities: Show the version, the icon sets with their licences (selfh.st requires attribution) and
 *                   the main open-source libraries, in a modal that closes with its button, Escape or a click
 *                   outside it.
 * Public APIs: AboutDialog
 * Dependencies: react, react-i18next
 * Notes: Opened from the account menu (top right), for everyone including signed-out visitors. Uses the native
 *        <dialog> element, which traps focus and returns it when closed. Keep in step with docs/icons.md.
 *        Project names and licence names stay as their projects write them; what they're used for is translated.
 */
import { useEffect, useRef, type JSX } from "react";
import { Trans, useTranslation } from "react-i18next";
import type en from "../i18n/locales/en.json";

interface Credit {
  readonly name: string;
  readonly url: string;
  readonly licence: string;
  /** What Calomir uses it for: a key under about.uses. */
  readonly use: keyof typeof en.about.uses;
}

const ICONS: readonly Credit[] = [
  { name: "selfh.st icons", url: "https://selfh.st/icons/", licence: "CC BY 4.0", use: "selfhst" },
  { name: "dashboard-icons", url: "https://github.com/homarr-labs/dashboard-icons", licence: "Apache-2.0", use: "dashboardIcons" },
  { name: "Material Design Icons", url: "https://pictogrammers.com/library/mdi/", licence: "Apache-2.0", use: "mdi" },
  { name: "Simple Icons", url: "https://simpleicons.org/", licence: "CC0-1.0; brand logos are trademarks of their owners", use: "simpleIcons" },
  { name: "Font Awesome Free", url: "https://fontawesome.com/", licence: "Icons CC BY 4.0, font SIL OFL 1.1, code MIT", use: "fontAwesome" },
];

const LIBRARIES: readonly Credit[] = [
  { name: "React", url: "https://react.dev/", licence: "MIT", use: "react" },
  { name: "React Router", url: "https://reactrouter.com/", licence: "MIT", use: "router" },
  { name: "dnd kit", url: "https://dndkit.com/", licence: "MIT", use: "dndKit" },
  { name: "zxcvbn-ts", url: "https://zxcvbn-ts.github.io/zxcvbn/", licence: "MIT", use: "zxcvbn" },
  { name: "uqr", url: "https://github.com/unjs/uqr", licence: "MIT", use: "uqr" },
  { name: "NestJS", url: "https://nestjs.com/", licence: "MIT", use: "nest" },
  { name: "Express", url: "https://expressjs.com/", licence: "MIT", use: "express" },
  { name: "MikroORM", url: "https://mikro-orm.io/", licence: "MIT", use: "mikroOrm" },
  { name: "openid-client and jose", url: "https://github.com/panva/openid-client", licence: "MIT", use: "openid" },
  { name: "otplib", url: "https://github.com/yeojz/otplib", licence: "MIT", use: "otplib" },
  { name: "argon2", url: "https://github.com/ranisalt/node-argon2", licence: "MIT", use: "argon2" },
  { name: "Zod", url: "https://zod.dev/", licence: "MIT", use: "zod" },
  { name: "RxJS", url: "https://rxjs.dev/", licence: "Apache-2.0", use: "rxjs" },
  { name: "fractional-indexing", url: "https://github.com/rocicorp/fractional-indexing", licence: "CC0-1.0", use: "fractional" },
];

function CreditTable(props: { readonly label: string; readonly credits: readonly Credit[] }): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="table-wrap">
      <table aria-label={props.label}>
        <thead><tr><th>{t("about.project")}</th><th>{t("about.usedFor")}</th><th>{t("about.licence")}</th></tr></thead>
        <tbody>
          {props.credits.map((credit) => (
            <tr key={credit.name}>
              <td><a href={credit.url} target="_blank" rel="noopener noreferrer">{credit.name}</a></td>
              <td>{t(`about.uses.${credit.use}`)}</td>
              <td>{credit.licence}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const external = (href: string): JSX.Element => <a href={href} target="_blank" rel="noopener noreferrer" />;

export function AboutDialog(props: { readonly onClose: () => void }): JSX.Element {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element !== null && !element.open) {
      element.showModal();
    }
  }, []);
  return (
    <dialog ref={dialog} className="about-dialog" aria-labelledby="about-title" onClose={props.onClose}
      onClick={(event) => { if (event.target === dialog.current) { dialog.current.close(); } }}>
      <div className="about-head">
        <h1 id="about-title">{t("about.title")}</h1>
        <button type="button" className="icon-button" aria-label={t("about.close")} onClick={() => { dialog.current?.close(); }}>
          <i className="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </div>
      <p>{t("about.tagline", { version: __CALOMIR_VERSION__ })}</p>
      <p><Trans i18nKey="about.freeSoftware" components={{ licence: external("https://www.gnu.org/licenses/agpl-3.0.html"), repo: external("https://github.com/Shalar/Calomir") }} /></p>
      <article className="card wide" aria-label={t("about.iconCredits")}>
        <h2>{t("about.icons")}</h2>
        <p><Trans i18nKey="about.iconsIntro" components={{ strong: <strong />, site: external("https://selfh.st/icons/") }} /></p>
        <CreditTable label={t("about.iconSets")} credits={ICONS} />
      </article>
      <article className="card wide" aria-label={t("about.openSourceCredits")}>
        <h2>{t("about.openSource")}</h2>
        <p>{t("about.openSourceIntro")}</p>
        <CreditTable label={t("about.libraries")} credits={LIBRARIES} />
        <p className="muted">{t("about.ownLibraries")}</p>
      </article>
    </dialog>
  );
}
