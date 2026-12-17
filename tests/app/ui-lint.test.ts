/**
 * Static BB plugin UI and DOM safety lints across `src/`.
 *
 * 1. No native `<select>` in `src/app/` (use vendored `@bb/select` /
 *    `SelectField`).
 * 2. Every native `<button>` in `src/app/` declares an explicit `type`
 *    attribute (prevents accidental form submission inside `<form>`).
 * 3. No `defaultValue` on native `<input>` or `<textarea>` in `src/app/`
 *    (avoids React 19 `childList` rewrites and uncontrolled-value drift).
 * 4. No `<PopoverTrigger>` wrapping a click-action button (`onClick=` inside
 *    `<PopoverTrigger>...</PopoverTrigger>`); anchor action-button popovers
 *    with `PopoverAnchor`.
 * 5. No `dangerouslySetInnerHTML` in `src/`.
 * 6. No browser-modal globals (`alert`, `confirm`, `prompt`) in `src/app/`.
 * 7. No leftover `console.log` or `console.debug` calls in `src/`.
 * 8. No `target="_blank"` without `rel` containing `noopener` in `src/app/`.
 * 9. No `transition-all` / `transition: all` in `src/app/` (specify explicit
 *    transition properties instead).
 * 10. No native HTML `title=` tooltip attributes (other than `<iframe>`)
 *     in `src/app/`; BB does not display native `title` tooltips, so tooltips
 *     go through `<Hint>` / `@bb/tooltip`.
 * 11. Consistent disclosure chevrons in `src/app/`: no swapping between
 *     `ChevronDown` and `ChevronRight` (rotate one `DisclosureChevron`), no
 *     literal `›` characters used as disclosure arrows inside `<summary>`, and
 *     no `transition-transform` paired with `rotate-90` (Tailwind v4 compiles
 *     `rotate-90` to CSS `rotate`, not `transform`).
 * 12. No conditional, looped, or post-return React hook calls in `src/app/`,
 *     unless explicitly annotated with `react-hooks/rules-of-hooks` for
 *     lifetime-constant host/mount branches.
 * 13. Component-library ratchets in `src/app/`: no import of a retired UI
 *     barrel (`settings/ui`, `prReview/ui`, `page/controls`,
 *     `prReview/submitHold`); no raw `<details>` outside
 *     `postTurn/disclosureMotion.tsx`; no raw `<input type="search">` outside
 *     `primitives/`; no raw `<RadioGroupItem` outside
 *     `primitives/NeutralRadioGroupItem.tsx`; no hand-drawn `×` dismiss SVG
 *     paths (use `<Icon name="X">`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const SRC_ROOT = join(ROOT, "src");
const APP_ROOT = join(SRC_ROOT, "app");

interface LintFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, pattern));
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

/** Replaces comments with spaces while keeping line numbers intact. */
function stripComments(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(
      /(^|[^:"'`\\])\/\/[^\n]*/g,
      (match, lead: string) => lead + blank(match.slice(lead.length)),
    );
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

interface HtmlTag {
  tag: string;
  index: number;
  attrs: string;
}

/**
 * Scans lowercase HTML opening tags in JSX while respecting nested `{...}`
 * expressions (such as arrow functions `=>`) and quoted strings.
 */
function scanHtmlTags(source: string): HtmlTag[] {
  const tags: HtmlTag[] = [];
  const re = /<([a-z][a-z0-9-]*)(?=[\s/>])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const prev = source.slice(Math.max(0, match.index - 24), match.index);
    if (
      /[\w)\]]\s*$/.test(prev) &&
      !/(?:return|=>|\?|:|\(|,|\{|&&|\|\|)\s*$/.test(prev)
    ) {
      continue;
    }
    let cursor = match.index + match[0].length;
    let braceDepth = 0;
    let quote: string | null = null;
    while (cursor < source.length) {
      const ch = source[cursor]!;
      if (quote) {
        if (ch === "\\") {
          cursor += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        if (braceDepth > 0) braceDepth -= 1;
      } else if (ch === ">" && braceDepth === 0) {
        tags.push({
          tag: match[1]!,
          index: match.index,
          attrs: source.slice(match.index + match[0].length, cursor),
        });
        break;
      }
      cursor += 1;
    }
  }
  return tags;
}

function lintJsxSource(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  for (const tag of scanHtmlTags(source)) {
    const line = lineAt(source, tag.index);

    if (tag.tag === "select") {
      findings.push({
        file,
        line,
        rule: "native <select> (use SelectField / @bb/select)",
        snippet: "<select>",
      });
    }

    if (
      tag.tag === "button" &&
      !/(?<![\w-])type\s*=/.test(tag.attrs) &&
      !/\.\.\./.test(tag.attrs)
    ) {
      findings.push({
        file,
        line,
        rule: 'native <button> missing explicit type="button"|"submit"|"reset"',
        snippet: "<button>",
      });
    }

    if (
      (tag.tag === "input" || tag.tag === "textarea") &&
      /(?<![\w-])defaultValue\s*=/.test(tag.attrs)
    ) {
      findings.push({
        file,
        line,
        rule: "defaultValue on native form input (causes React 19 childList mutations / drift)",
        snippet: `<${tag.tag} defaultValue=...>`,
      });
    }

    if (
      /(?<![\w-])target\s*=\s*["']_blank["']/.test(tag.attrs) &&
      !/(?<![\w-])rel\s*=\s*["'][^"']*\bnoopener\b/.test(tag.attrs)
    ) {
      findings.push({
        file,
        line,
        rule: 'target="_blank" without rel="noopener noreferrer"',
        snippet: `<${tag.tag} target="_blank">`,
      });
    }

    if (tag.tag !== "iframe" && /(?<![\w-])title\s*=/.test(tag.attrs)) {
      findings.push({
        file,
        line,
        rule: "native HTML title= tooltip (use <Hint> instead)",
        snippet: `<${tag.tag} title=...>`,
      });
    }
  }

  for (const match of source.matchAll(
    /<PopoverTrigger\b[^>]*>([\s\S]*?)<\/PopoverTrigger>/g,
  )) {
    if (/(?<![\w-])onClick\s*=/.test(match[1]!)) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "PopoverTrigger wrapping an onClick action (use PopoverAnchor instead)",
        snippet: "<PopoverTrigger>...onClick=...</PopoverTrigger>",
      });
    }
  }

  return findings;
}

function lintGlobalSafety(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  for (const match of source.matchAll(/\bdangerouslySetInnerHTML\b/g)) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "dangerouslySetInnerHTML is disallowed",
      snippet: match[0],
    });
  }

  for (const match of source.matchAll(/\bconsole\.(?:log|debug)\s*\(/g)) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "leftover console.log/console.debug",
      snippet: match[0],
    });
  }

  if (file.startsWith("src/app/")) {
    for (const match of source.matchAll(
      /(?<![.\w$])(?:window\.)?(alert|confirm|prompt)\s*\(/g,
    )) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "browser modal dialog global (use @bb/dialog)",
        snippet: `${match[1]}()`,
      });
    }
  }

  return findings;
}

function lintTransitionAll(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];
  for (const match of source.matchAll(
    /\btransition-all\b|transition\s*:\s*all\b/g,
  )) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "transition-all / transition: all (list explicit transition properties)",
      snippet: match[0],
    });
  }
  return findings;
}

function lintDisclosureChevrons(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  // Swapping ChevronDown / ChevronRight instead of rotating one DisclosureChevron.
  for (const match of source.matchAll(
    /name=\{[^}]*["']Chevron(?:Down|Right)["']\s*:\s*["']Chevron(?:Down|Right)["'][^}]*\}/g,
  )) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "chevron icon swap on disclosure (use rotating DisclosureChevron)",
      snippet: match[0],
    });
  }

  // Raw typographic `›` used as a disclosure arrow inside <summary>.
  for (const match of source.matchAll(/<summary\b[\s\S]*?<\/summary>/g)) {
    if (/>\s*›\s*</.test(match[0])) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "raw text `›` disclosure arrow in <summary> (use DisclosureChevron)",
        snippet: "›",
      });
    }
  }

  // Tailwind v4 compiles `rotate-90` to individual CSS `rotate`, not `transform`.
  for (const match of source.matchAll(
    /(?:transition-transform|transition-\[[^\]]*transform[^\]]*\])[^"'\n`]*rotate-90|rotate-90[^"'\n`]*(?:transition-transform|transition-\[[^\]]*transform[^\]]*\])/g,
  )) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "transition-transform paired with rotate-90 (use transition-[color,rotate] / DisclosureChevron)",
      snippet: match[0],
    });
  }

  return findings;
}

function hookNameOf(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  let name: string | null = null;
  if (ts.isIdentifier(node.expression)) {
    name = node.expression.text;
  } else if (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "React"
  ) {
    name = node.expression.name.text;
  }
  return name && /^(?:experimental_)?use[A-Z]/.test(name) ? name : null;
}

/**
 * Flags React hook calls inside branches, loops, short-circuit right-hand
 * operands (`&&`, `||`, `??`), catch clauses, or after an early `return` in
 * the same function body.
 */
function lintConditionalHooks(file: string, rawSource: string): LintFinding[] {
  const lines = rawSource.split("\n");
  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: LintFinding[] = [];

  const isSuppressed = (lineNum: number) =>
    /react-hooks\/rules-of-hooks|workstreams-allow-conditional-hook/.test(
      lines[lineNum - 1] ?? "",
    ) ||
    /react-hooks\/rules-of-hooks|workstreams-allow-conditional-hook/.test(
      lines[lineNum - 2] ?? "",
    );

  const mayReturn = (stmt: ts.Node): boolean => {
    let found = false;
    const walkStmt = (node: ts.Node) => {
      if (found) return;
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isReturnStatement(node)) {
        found = true;
        return;
      }
      ts.forEachChild(node, walkStmt);
    };
    walkStmt(stmt);
    return found;
  };

  const visitBlock = (
    statements: ts.NodeArray<ts.Statement>,
    inBranch: boolean,
    afterReturn: boolean,
  ) => {
    let sawReturn = afterReturn;
    for (const stmt of statements) {
      visit(stmt, inBranch, sawReturn);
      if (mayReturn(stmt)) sawReturn = true;
    }
  };

  const visit = (node: ts.Node, inBranch: boolean, afterReturn: boolean) => {
    if (ts.isFunctionLike(node)) {
      const body =
        "body" in node ? (node.body as ts.ConciseBody | undefined) : undefined;
      if (body) {
        if (ts.isBlock(body)) visitBlock(body.statements, false, false);
        else visit(body, false, false);
      }
      return;
    }

    const hook = hookNameOf(node);
    if (hook && (inBranch || afterReturn)) {
      const lineNum =
        sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if (!isSuppressed(lineNum)) {
        findings.push({
          file,
          line: lineNum,
          rule: inBranch
            ? "conditional or looped React hook call (call hooks unconditionally at top level)"
            : "React hook called after an early return (call hooks before returning)",
          snippet: node.getText(sf).slice(0, 60),
        });
      }
    }

    if (ts.isIfStatement(node)) {
      visit(node.expression, inBranch, afterReturn);
      visit(node.thenStatement, true, afterReturn);
      if (node.elseStatement) visit(node.elseStatement, true, afterReturn);
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visit(node.condition, inBranch, afterReturn);
      visit(node.whenTrue, true, afterReturn);
      visit(node.whenFalse, true, afterReturn);
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      visit(node.left, inBranch, afterReturn);
      visit(node.right, true, afterReturn);
      return;
    }
    if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node) ||
      ts.isSwitchStatement(node) ||
      ts.isCatchClause(node)
    ) {
      ts.forEachChild(node, (child) => visit(child, true, afterReturn));
      return;
    }
    if (ts.isBlock(node)) {
      visitBlock(node.statements, inBranch, afterReturn);
      return;
    }

    ts.forEachChild(node, (child) => visit(child, inBranch, afterReturn));
  };

  visit(sf, false, false);
  return findings;
}

const RETIRED_UI_BARRELS = [
  "settings/ui",
  "prReview/ui",
  "page/controls",
  "prReview/submitHold",
];

const DISMISS_SVG_PATHS = ["M4 4l8 8M12 4l-8 8", "M2.5 2.5l7 7M9.5 2.5l-7 7"];

const RAW_DETAILS_HOME = "src/app/postTurn/disclosureMotion.tsx";
const RAW_RADIO_ITEM_HOME = "src/app/primitives/NeutralRadioGroupItem.tsx";
const RAW_SEARCH_INPUT_HOME = "src/app/primitives/";

/**
 * Wave 5 component-library ratchets: the retired UI barrels stay deleted and
 * each raw control that has a standard wrapper is used only inside that
 * wrapper's own file.
 */
function lintComponentLibraryRatchets(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  for (const match of source.matchAll(
    /(?:\bfrom|\bimport|\bmock|\brequire)\s*\(?\s*(["'])([^"'\n]+)\1/g,
  )) {
    const specifier = match[2]!;
    const resolved = (
      specifier.startsWith(".")
        ? posix.normalize(posix.join(posix.dirname(file), specifier))
        : specifier
    ).replace(/\.tsx?$/, "");
    const barrel = RETIRED_UI_BARRELS.find((name) =>
      new RegExp(`(?:^|/)${name}(?:/index)?$`).test(resolved),
    );
    if (barrel) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: `import of retired UI barrel ${barrel} (import the component from its own module or src/app/primitives)`,
        snippet: specifier,
      });
    }
  }

  for (const tag of scanHtmlTags(source)) {
    const line = lineAt(source, tag.index);

    if (tag.tag === "details" && file !== RAW_DETAILS_HOME) {
      findings.push({
        file,
        line,
        rule: "raw <details> (use Disclosure / ExpandableListRow / JsonDisclosure)",
        snippet: "<details>",
      });
    }

    if (
      tag.tag === "input" &&
      !file.startsWith(RAW_SEARCH_INPUT_HOME) &&
      /(?<![\w-])type\s*=\s*\{?\s*["']search["']/.test(tag.attrs)
    ) {
      findings.push({
        file,
        line,
        rule: 'raw <input type="search"> (use SearchInput)',
        snippet: '<input type="search">',
      });
    }
  }

  if (file !== RAW_RADIO_ITEM_HOME) {
    for (const match of source.matchAll(/<RadioGroupItem(?![\w.])/g)) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "raw <RadioGroupItem (use NeutralRadioGroupItem)",
        snippet: "<RadioGroupItem",
      });
    }
  }

  for (const path of DISMISS_SVG_PATHS) {
    for (let at = source.indexOf(`d="${path}"`); at !== -1;) {
      findings.push({
        file,
        line: lineAt(source, at),
        rule: 'hand-drawn × dismiss SVG path (use <Icon name="X">)',
        snippet: `d="${path}"`,
      });
      at = source.indexOf(`d="${path}"`, at + 1);
    }
  }

  return findings;
}

function formatFinding(f: LintFinding): string {
  return `${f.file}:${f.line} ${f.rule}: ${f.snippet}`;
}

describe("BB UI and DOM safety lint", () => {
  it("enforces BB UI component, button, popover, tooltip, and link invariants across src/app", () => {
    const findings: LintFinding[] = [];

    for (const full of walk(APP_ROOT, /\.tsx$/)) {
      const file = relative(ROOT, full);
      findings.push(...lintJsxSource(file, readFileSync(full, "utf8")));
    }

    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids dangerouslySetInnerHTML, console.log/debug, and browser modal globals", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(SRC_ROOT, /\.tsx?$/)) {
      findings.push(
        ...lintGlobalSafety(relative(ROOT, full), readFileSync(full, "utf8")),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids transition-all and transition: all across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.(?:tsx?|css)$/)) {
      findings.push(
        ...lintTransitionAll(relative(ROOT, full), readFileSync(full, "utf8")),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("enforces consistent rotating DisclosureChevron usage across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx$/)) {
      findings.push(
        ...lintDisclosureChevrons(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids conditional, looped, or post-return React hook calls across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      findings.push(
        ...lintConditionalHooks(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("enforces standardized component library ratchets across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      findings.push(
        ...lintComponentLibraryRatchets(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("catches each kind of UI and safety violation", () => {
    const jsx = lintJsxSource(
      "src/app/Example.tsx",
      [
        "/* <select> in a comment is ignored */",
        "<select><option>a</option></select>",
        "<button onClick={save}>Save</button>",
        '<input defaultValue="x" />',
        '<a href="https://example.com" target="_blank">Open</a>',
        '<PopoverTrigger asChild><button type="button" onClick={run}>Run</button></PopoverTrigger>',
        '<span title="Native tooltip">Hover</span>',
      ].join("\n"),
    );

    expect(jsx.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "2:native <select> (use SelectField / @bb/select)",
      '3:native <button> missing explicit type="button"|"submit"|"reset"',
      "4:defaultValue on native form input (causes React 19 childList mutations / drift)",
      '5:target="_blank" without rel="noopener noreferrer"',
      "7:native HTML title= tooltip (use <Hint> instead)",
      "6:PopoverTrigger wrapping an onClick action (use PopoverAnchor instead)",
    ]);

    const safety = lintGlobalSafety(
      "src/app/Example.tsx",
      [
        "<div dangerouslySetInnerHTML={{ __html: html }} />",
        'console.log("debug");',
        'window.confirm("Delete?");',
      ].join("\n"),
    );
    expect(safety.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "1:dangerouslySetInnerHTML is disallowed",
      "2:leftover console.log/console.debug",
      "3:browser modal dialog global (use @bb/dialog)",
    ]);

    expect(
      lintTransitionAll(
        "src/app/Example.tsx",
        'className="transition-all" /* transition: all */ .x { transition: all 150ms; }',
      ).map((f) => f.snippet),
    ).toEqual(["transition-all", "transition: all"]);

    const chevrons = lintDisclosureChevrons(
      "src/app/Example.tsx",
      [
        '<Icon name={open ? "ChevronDown" : "ChevronRight"} />',
        "<summary><span>›</span>More</summary>",
        '<Icon name="ChevronRight" className="transition-transform group-open:rotate-90" />',
      ].join("\n"),
    );
    expect(chevrons.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "1:chevron icon swap on disclosure (use rotating DisclosureChevron)",
      "2:raw text `›` disclosure arrow in <summary> (use DisclosureChevron)",
      "3:transition-transform paired with rotate-90 (use transition-[color,rotate] / DisclosureChevron)",
    ]);

    const hooks = lintConditionalHooks(
      "src/app/Example.tsx",
      [
        "function Bad({ a, b, list }: { a: boolean; b?: string; list: string[] }) {",
        "  const x = a && useDebugMode('inspect');",
        "  const y = b ?? useContext(Ctx);",
        "  const z = a ? useMemo(() => 1, []) : 0;",
        "  for (const item of list) useState(item);",
        "  if (!a) return null;",
        "  useEffect(() => {}, []);",
        "  return <div>{x}{y}{z}</div>;",
        "}",
      ].join("\n"),
    );
    expect(hooks.map((f) => `${f.line}:${f.snippet}`)).toEqual([
      "2:useDebugMode('inspect')",
      "3:useContext(Ctx)",
      "4:useMemo(() => 1, [])",
      "5:useState(item)",
      "7:useEffect(() => {}, [])",
    ]);

    const library = lintComponentLibraryRatchets(
      "src/app/settings/Example.tsx",
      [
        'import { Row } from "./ui";',
        'import { Row as Other } from "./ui.tsx";',
        'import { Pill } from "../prReview/ui.tsx";',
        'import { Hold } from "../prReview/submitHold";',
        'import { Tile } from "../page/controls.ts";',
        'const lazy = () => import("../page/controls");',
        "<details><summary>More</summary></details>;",
        '<input type="search" value={q} />;',
        "<RadioGroupItem value={v} />;",
        '<path d="M4 4l8 8M12 4l-8 8" />;',
        '<path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />;',
      ].join("\n"),
    );
    expect(library.map((f) => `${f.line}:${f.snippet}`)).toEqual([
      "1:./ui",
      "2:./ui.tsx",
      "3:../prReview/ui.tsx",
      "4:../prReview/submitHold",
      "5:../page/controls.ts",
      "6:../page/controls",
      "7:<details>",
      '8:<input type="search">',
      "9:<RadioGroupItem",
      '10:d="M4 4l8 8M12 4l-8 8"',
      '11:d="M2.5 2.5l7 7M9.5 2.5l-7 7"',
    ]);
  });

  it("allows compliant controls, arrow-function props, iframes, and PopoverAnchor", () => {
    const jsx = lintJsxSource(
      "src/app/Example.tsx",
      [
        '<button ref={(el) => { ref.current = el; }} type="button">Tab</button>',
        '<iframe title="Gallery" src="/gallery" />',
        '<a href="https://example.com" target="_blank" rel="noopener noreferrer">Open</a>',
        '<PopoverTrigger asChild><button type="button">Pick</button></PopoverTrigger>',
        '<SettingsGroup title="Section" />',
        '<div data-ghpr-title="">PR</div>',
      ].join("\n"),
    );
    expect(jsx).toEqual([]);
    expect(
      lintGlobalSafety(
        "src/app/Example.tsx",
        'const x = confirmDialog(); console.warn("ok");',
      ),
    ).toEqual([]);
    expect(
      lintComponentLibraryRatchets(
        "src/app/Example.tsx",
        [
          "/* <details> and <RadioGroupItem in comments are ignored */",
          'import { Row } from "./settings/SettingsRow";',
          'import { SearchInput } from "./primitives";',
          'import { Tile } from "./page/ControlsTile";',
          '<input type="text" />;',
          "<NeutralRadioGroupItem value={v} />;",
          '<Icon name="X" />;',
        ].join("\n"),
      ),
    ).toEqual([]);
    expect(
      lintComponentLibraryRatchets(
        "src/app/postTurn/disclosureMotion.tsx",
        "<details><summary>More</summary></details>;",
      ),
    ).toEqual([]);
    expect(
      lintComponentLibraryRatchets(
        "src/app/primitives/NeutralRadioGroupItem.tsx",
        "<RadioGroupItem value={v} />;",
      ),
    ).toEqual([]);
    expect(
      lintComponentLibraryRatchets(
        "src/app/primitives/SearchInput.tsx",
        '<input type="search" value={q} />;',
      ),
    ).toEqual([]);
    expect(
      lintConditionalHooks(
        "src/app/Example.tsx",
        [
          "function Good({ ok }: { ok: boolean }) {",
          "  const store = useContext(Ctx);",
          "  if (!store) throw new Error('missing');",
          "  const flag = useDebugMode('inspect');",
          "  if (ok)",
          "    // eslint-disable-next-line react-hooks/rules-of-hooks",
          "    experimental_useThread('t1');",
          "  return ok && flag ? <div /> : null;",
          "}",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});
