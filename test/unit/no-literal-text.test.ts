/**
 * Purpose: Keeps Calomir's interface translatable: no user-facing literal text in the React code.
 * Responsibilities: Parse every .tsx file under frontend/src and widgets/ and fail on JSX text with letters, and on
 *                   literal strings in user-facing attributes (aria-label, title, placeholder, alt), outside the
 *                   allow-list below. Text belongs in the catalogs (frontend/src/i18n/locales, en.json first).
 * Dependencies: vitest, typescript (compiler API), node:fs, node:path
 * Notes: ALLOWED_FILES lists what is English by design (see docs/translations.md); ALLOWED_TEXT lists strings that
 *        are the same in every language (product names). Text in <code> and example addresses are allowed too.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "alt"]);

/** Files that stay English for now (documented in docs/translations.md). */
const ALLOWED_FILES: readonly RegExp[] = [/^frontend\/src\/setup\//];

/** Text that reads the same in every language: product and icon set names, a hash's name. */
const ALLOWED_TEXT: ReadonlySet<string> = new Set(["Calomir", "Material Design", "Simple Icons", "dashboard-icons", "selfh.st", "Font Awesome", "SHA-256"]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : tsxFiles(path);
    }
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

function needsTranslation(text: string): boolean {
  const trimmed = text.replace(/\s+/g, " ").trim().replace(/^[,;:.]+|[,;:.]+$/g, "").trim();
  // Example addresses (placeholders) read the same everywhere.
  return /\p{L}{2,}/u.test(trimmed) && !ALLOWED_TEXT.has(trimmed) && !/^https?:\/\//.test(trimmed);
}

/** "file:line: text" for each literal that should come from a catalog. */
function literals(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, text: string): void => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    found.push(`${relative(ROOT, file)}:${String(line)}: ${text.trim()}`);
  };
  const visit = (node: ts.Node): void => {
    // Text inside <code> is something to type (an icon prefix, a command), the same in every language.
    const parent = node.parent as ts.Node | undefined;
    const inCode = parent !== undefined && ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source) === "code";
    if (ts.isJsxText(node) && !inCode && needsTranslation(node.text)) {
      report(node, node.text);
    }
    if (ts.isJsxAttribute(node) && ATTRIBUTES.has(node.name.getText(source)) && node.initializer !== undefined) {
      const value = node.initializer;
      const literal = ts.isStringLiteral(value) ? value
        : ts.isJsxExpression(value) && value.expression !== undefined && (ts.isStringLiteral(value.expression) || ts.isNoSubstitutionTemplateLiteral(value.expression)) ? value.expression
        : undefined;
      if (literal !== undefined && needsTranslation(literal.text)) {
        report(node, `${node.name.getText(source)}="${literal.text}"`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("interface text", () => {
  it("comes from the translation catalogs, not literals in the code", () => {
    const files = [...tsxFiles(join(ROOT, "frontend", "src")), ...tsxFiles(join(ROOT, "widgets"))]
      .filter((file) => !ALLOWED_FILES.some((pattern) => pattern.test(relative(ROOT, file).replaceAll("\\", "/"))));
    expect(files.flatMap(literals)).toEqual([]);
  });
});
