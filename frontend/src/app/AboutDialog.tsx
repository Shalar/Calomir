/**
 * Purpose: The About dialog: what this is, and credit to the work it builds on.
 * Responsibilities: Show the version, the icon sets with their licences (selfh.st requires attribution) and
 *                   the main open-source libraries, in a modal that closes with its button, Escape or a click
 *                   outside it.
 * Public APIs: AboutDialog
 * Dependencies: react
 * Notes: Opened from the account menu (top right), for everyone including signed-out visitors. Uses the native
 *        <dialog> element, which traps focus and returns it when closed. Keep in step with docs/icons.md.
 */
import { useEffect, useRef, type JSX } from "react";

interface Credit {
  readonly name: string;
  readonly url: string;
  readonly licence: string;
  readonly use: string;
}

const ICONS: readonly Credit[] = [
  { name: "selfh.st icons", url: "https://selfh.st/icons/", licence: "CC BY 4.0", use: "Icons for self-hosted apps (sh-)" },
  { name: "dashboard-icons", url: "https://github.com/homarr-labs/dashboard-icons", licence: "Apache-2.0", use: "Icons for self-hosted apps (hl-)" },
  { name: "Material Design Icons", url: "https://pictogrammers.com/library/mdi/", licence: "Apache-2.0", use: "General icons (mdi-)" },
  { name: "Simple Icons", url: "https://simpleicons.org/", licence: "CC0-1.0; brand logos are trademarks of their owners", use: "Brand logos (si-)" },
  { name: "Font Awesome Free", url: "https://fontawesome.com/", licence: "Icons CC BY 4.0, font SIL OFL 1.1, code MIT", use: "Interface icons and fa- icons" },
];

const LIBRARIES: readonly Credit[] = [
  { name: "React", url: "https://react.dev/", licence: "MIT", use: "Interface" },
  { name: "React Router", url: "https://reactrouter.com/", licence: "MIT", use: "Page navigation" },
  { name: "dnd kit", url: "https://dndkit.com/", licence: "MIT", use: "Drag and drop in the menu editor" },
  { name: "zxcvbn-ts", url: "https://zxcvbn-ts.github.io/zxcvbn/", licence: "MIT", use: "Password strength" },
  { name: "uqr", url: "https://github.com/unjs/uqr", licence: "MIT", use: "QR codes for two-factor setup" },
  { name: "NestJS", url: "https://nestjs.com/", licence: "MIT", use: "Server framework" },
  { name: "Express", url: "https://expressjs.com/", licence: "MIT", use: "HTTP server" },
  { name: "MikroORM", url: "https://mikro-orm.io/", licence: "MIT", use: "Database access" },
  { name: "openid-client and jose", url: "https://github.com/panva/openid-client", licence: "MIT", use: "Single sign-on (OpenID Connect)" },
  { name: "otplib", url: "https://github.com/yeojz/otplib", licence: "MIT", use: "Two-factor codes" },
  { name: "argon2", url: "https://github.com/ranisalt/node-argon2", licence: "MIT", use: "Password hashing" },
  { name: "Zod", url: "https://zod.dev/", licence: "MIT", use: "Input validation" },
  { name: "RxJS", url: "https://rxjs.dev/", licence: "Apache-2.0", use: "Live updates" },
  { name: "fractional-indexing", url: "https://github.com/rocicorp/fractional-indexing", licence: "CC0-1.0", use: "Menu ordering" },
];

function CreditTable(props: { readonly label: string; readonly credits: readonly Credit[] }): JSX.Element {
  return (
    <div className="table-wrap">
      <table aria-label={props.label}>
        <thead><tr><th>Project</th><th>Used for</th><th>Licence</th></tr></thead>
        <tbody>
          {props.credits.map((credit) => (
            <tr key={credit.name}>
              <td><a href={credit.url} target="_blank" rel="noopener noreferrer">{credit.name}</a></td>
              <td>{credit.use}</td>
              <td>{credit.licence}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AboutDialog(props: { readonly onClose: () => void }): JSX.Element {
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
        <h1 id="about-title">About Calomir</h1>
        <button type="button" className="icon-button" aria-label="Close" onClick={() => { dialog.current?.close(); }}>
          <i className="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </div>
      <p>Calomir {__CALOMIR_VERSION__}: a self-hosted dashboard for your apps and services.</p>
      <p>Calomir is free software under the <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener noreferrer">GNU Affero General Public License 3.0</a> or later. Its source code is at <a href="https://github.com/Shalar/Calomir" target="_blank" rel="noopener noreferrer">github.com/Shalar/Calomir</a>.</p>
      <article className="card wide" aria-label="Icon credits">
        <h2>Icons</h2>
        <p>Menu icons come from these projects. <strong>Icons by <a href="https://selfh.st/icons/" target="_blank" rel="noopener noreferrer">selfh.st/icons</a></strong>, used under CC BY 4.0.</p>
        <CreditTable label="Icon sets" credits={ICONS} />
      </article>
      <article className="card wide" aria-label="Open-source credits">
        <h2>Open-source software</h2>
        <p>Calomir is built on these projects, among others. Thank you to everyone who works on them.</p>
        <CreditTable label="Libraries" credits={LIBRARIES} />
        <p className="muted">Calomir's own libraries: @diademwom/db, @diademwom/icon-resolver, @diademwom/react-icon-resolver and @diademwom/theme-engine. The icon string format follows Dashy's.</p>
      </article>
    </dialog>
  );
}
