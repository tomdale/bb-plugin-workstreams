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
 *     `primitives/disclosureMotion.tsx`; no raw `<input type="search">` outside
 *     `primitives/`; no raw `<RadioGroupItem` outside
 *     `primitives/NeutralRadioGroupItem.tsx`; no hand-drawn `×` dismiss SVG
 *     paths (use `<Icon name="X">`).
 * 14. Interaction-tracking disposer guard: `trackWorkstreamsInteraction()`
 *     returns a cleanup function and must never be called as a bare statement.
 * 15. Global `keydown` guard: `window`/`document` `keydown` listeners that call
 *     `preventDefault()` must check for editable/typing targets.
 * 16. Static HTML/ARIA validity in JSX: no `aria-label` on roleless
 *     `<span>`/`<div>`, no block elements inside `<button>`/`<span>`, and no
 *     interactive elements inside `<summary>`.
 * 17. Bypass ratchets (shrinking allowlists): no new raw `role="alert"`
 *     outside `InlineError`/`Callout`, no new raw checkboxes, and no new direct
 *     `writeClipboard` imports outside `CopyButton`.
 * 18. Animated disclosure ratchet: no direct `@/components/ui/collapsible`
 *     imports outside `src/app/Disclosure.tsx`, no non-popup `aria-expanded`
 *     disclosures in files lacking a shared animated primitive, and no
 *     hand-rolled `{open ? <panel /> : null}` / `{open && <panel />}` bodies
 *     paired with a same-scope `aria-expanded={open}` trigger.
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

const RAW_DETAILS_HOME = "src/app/primitives/disclosureMotion.tsx";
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

const BLOCK_HTML_TAGS = new Set([
  "div",
  "p",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "nav",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "form",
  "blockquote",
  "pre",
]);

const INTERACTIVE_SUMMARY_TAGS = new Set([
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "CopyButton",
  "ActionButton",
  "IconButton",
  "TextButton",
  "Button",
]);

/**
 * Flags bare expression-statement calls to `trackWorkstreamsInteraction(...)`,
 * which discard its cleanup function and permanently leak the interaction count.
 */
function lintDiscardedInteractionTracking(
  file: string,
  rawSource: string,
): LintFinding[] {
  if (!rawSource.includes("trackWorkstreamsInteraction")) return [];
  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: LintFinding[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isExpressionStatement(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "trackWorkstreamsInteraction"
    ) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      findings.push({
        file,
        line,
        rule: "trackWorkstreamsInteraction() cleanup discarded (return from useEffect/useLayoutEffect)",
        snippet: node.getText(sf),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

/**
 * Flags `window` or `document` `keydown` listeners that call `preventDefault()`
 * without guarding editable/typing targets (`isTypingTarget` or equivalent).
 */
function lintGlobalKeydownGuards(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  if (
    !source.includes("addEventListener") ||
    !source.includes("keydown") ||
    !source.includes("preventDefault()")
  ) {
    return [];
  }
  const hasTypingGuard =
    /\bisTypingTarget\b|isEditable|tagName|contentEditable|isContentEditable|\.closest\(/.test(
      source,
    );
  if (hasTypingGuard) return [];

  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: LintFinding[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "addEventListener"
    ) {
      const target = node.expression.expression.getText(sf);
      const evt = node.arguments[0];
      if (
        (target === "window" || target === "document") &&
        evt &&
        ts.isStringLiteral(evt) &&
        evt.text === "keydown"
      ) {
        const line =
          sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        findings.push({
          file,
          line,
          rule: "global keydown listener calls preventDefault() without isTypingTarget guard",
          snippet: `${target}.addEventListener("keydown", ...)`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function hasJsxAttr(attrs: ts.JsxAttributes, name: string): boolean {
  return attrs.properties.some(
    (prop) => ts.isJsxAttribute(prop) && prop.name.getText() === name,
  );
}

/**
 * Checks JSX trees for roleless `aria-label` on generic containers, invalid
 * block-in-button/span nesting, and interactive controls inside `<summary>`.
 */
function lintAriaAndHtmlStructure(
  file: string,
  rawSource: string,
): LintFinding[] {
  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const findings: LintFinding[] = [];
  const lineOf = (node: ts.Node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node: ts.Node, ancestors: readonly string[]) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (tag === "span" || tag === "div") {
        const hasSpread = node.attributes.properties.some(
          ts.isJsxSpreadAttribute,
        );
        if (
          hasJsxAttr(node.attributes, "aria-label") &&
          !hasJsxAttr(node.attributes, "role") &&
          !hasSpread
        ) {
          findings.push({
            file,
            line: lineOf(node),
            rule: `aria-label on roleless <${tag}> (add role or use a semantic element)`,
            snippet: `<${tag} aria-label=...>`,
          });
        }
      }

      if (BLOCK_HTML_TAGS.has(tag)) {
        for (let i = ancestors.length - 1; i >= 0; i -= 1) {
          const ancestor = ancestors[i]!;
          if (ancestor === "button" || ancestor === "span") {
            findings.push({
              file,
              line: lineOf(node),
              rule: `invalid HTML nesting: <${tag}> inside <${ancestor}>`,
              snippet: `<${ancestor}>...<${tag}>`,
            });
            break;
          }
        }
      }

      if (INTERACTIVE_SUMMARY_TAGS.has(tag) && ancestors.includes("summary")) {
        findings.push({
          file,
          line: lineOf(node),
          rule: `interactive <${tag}> nested inside <summary>`,
          snippet: `<summary>...<${tag}>`,
        });
      }
    }

    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(sf);
      visit(node.openingElement, ancestors);
      const nextAncestors = [...ancestors, tag];
      for (const child of node.children) visit(child, nextAncestors);
      return;
    }

    ts.forEachChild(node, (child) => visit(child, ancestors));
  };

  visit(sf, []);
  return findings;
}

const RAW_ALERT_HOMES = new Set([
  "src/app/primitives/InlineError.tsx",
  "src/app/primitives/Callout.tsx",
  "src/app/primitives/FloatingRestorePill.tsx",
]);

const WRITE_CLIPBOARD_HOMES = new Set([
  "src/app/clipboard.ts",
  "src/app/primitives/CopyButton.tsx",
]);

function lintLibraryBypassRatchets(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  if (!RAW_ALERT_HOMES.has(file)) {
    for (const match of source.matchAll(/\brole\s*=\s*["']alert["']/g)) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: 'raw role="alert" (use InlineError or Callout)',
        snippet: 'role="alert"',
      });
    }
  }

  for (const match of source.matchAll(
    /(?:<input\b[^>]*\btype\s*=\s*\{?\s*["']checkbox["']|\brole\s*=\s*["']checkbox["'])/g,
  )) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "raw checkbox control (consolidate onto a shared Checkbox/Switch primitive)",
      snippet: match[0].includes("role")
        ? 'role="checkbox"'
        : 'type="checkbox"',
    });
  }

  if (!WRITE_CLIPBOARD_HOMES.has(file)) {
    for (const match of source.matchAll(/\bimport\b[^;]*\bwriteClipboard\b/g)) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "direct writeClipboard import (use CopyButton or useCopyFeedback)",
        snippet: "writeClipboard",
      });
    }
  }

  return findings;
}

/**
 * Shrinking allowlists for pre-existing audit findings guarded by rules 14–17.
 * Every entry must still trigger so fixing a file permanently shrinks its list.
 */
const ALLOWED_UNGUARDED_KEYDOWN_FILES = new Set([
  "src/app/debug/WindowClipOverlay.tsx",
]);

const ALLOWED_RAW_ALERT_FILES = new Set([
  "src/app/composer/NewThreadRouting.tsx",
  "src/app/debug/ThreadActivity.tsx",
  "src/app/debug/ThreadContextDebug.tsx",
  "src/app/home/HomeSection.tsx",
  "src/app/postTurn/DocumentView.tsx",
  "src/app/sidebar/ThreadList.tsx",
]);

const ALLOWED_RAW_CHECKBOX_FILES = new Set([
  "src/app/page/Activity.tsx",
  "src/app/reviewTriage/ReplyEditor.tsx",
]);

const RAW_COLLAPSIBLE_HOME = "src/app/Disclosure.tsx";

const SHARED_DISCLOSURE_ANIMATION_RE =
  /\b(?:AnimatedCollapse|AnimatedHeight|AnimatedClamp|AnimatedDetails|SpringCollapse|useSpringCollapse|useSpringList|FoldBody|DisclosureContent|disclosureOpenMs)\b/;

const ANIMATED_BODY_TAGS = new Set([
  "AnimatedCollapse",
  "AnimatedHeight",
  "AnimatedClamp",
  "AnimatedDetails",
  "SpringCollapse",
  "FoldBody",
  "DisclosureContent",
]);

/**
 * Trigger-only or host-motion files whose `aria-expanded` button controls an
 * animated container rendered by a parent component or host timeline motion.
 */
const TRIGGER_ONLY_DISCLOSURE_FILES = new Set([
  "src/app/kits/cards/StepRail.tsx",
  "src/app/sidebar/Row.tsx",
  "src/app/home/HomeRow.tsx",
  "src/app/primitives/PaginationControls.tsx",
  "src/app/postTurn/PostTurnDocuments.tsx",
]);

function getJsxAttr(
  attrs: ts.JsxAttributes,
  name: string,
): ts.JsxAttribute | undefined {
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.getText() === name) return prop;
  }
  return undefined;
}

function isPopupOrComboboxTrigger(attrs: ts.JsxAttributes): boolean {
  if (getJsxAttr(attrs, "aria-haspopup")) return true;
  const role = getJsxAttr(attrs, "role");
  if (
    role?.initializer &&
    ts.isStringLiteral(role.initializer) &&
    role.initializer.text === "combobox"
  ) {
    return true;
  }
  return false;
}

function unwrapParens(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function isNullishFalseExpr(expr: ts.Expression): boolean {
  const inner = unwrapParens(expr);
  return (
    inner.kind === ts.SyntaxKind.NullKeyword ||
    inner.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(inner) && inner.text === "undefined")
  );
}

function jsxRootTagName(expr: ts.Expression, sf: ts.SourceFile): string | null {
  const inner = unwrapParens(expr);
  if (ts.isJsxElement(inner)) return inner.openingElement.tagName.getText(sf);
  if (ts.isJsxSelfClosingElement(inner)) return inner.tagName.getText(sf);
  if (ts.isJsxFragment(inner)) return "<>";
  return null;
}

function collectTriggerExpandedExprs(
  node: ts.Node,
  sf: ts.SourceFile,
  maxDepth: number,
  out: Set<string>,
): void {
  if (maxDepth < 0) return;
  if (ts.isJsxElement(node)) {
    const attrs = node.openingElement.attributes;
    const attr = getJsxAttr(attrs, "aria-expanded");
    if (
      attr?.initializer &&
      ts.isJsxExpression(attr.initializer) &&
      attr.initializer.expression &&
      !isPopupOrComboboxTrigger(attrs)
    ) {
      out.add(attr.initializer.expression.getText(sf).trim());
    }
    for (const child of node.children) {
      collectTriggerExpandedExprs(child, sf, maxDepth - 1, out);
    }
    return;
  }
  if (ts.isJsxSelfClosingElement(node)) {
    const attrs = node.attributes;
    const attr = getJsxAttr(attrs, "aria-expanded");
    if (
      attr?.initializer &&
      ts.isJsxExpression(attr.initializer) &&
      attr.initializer.expression &&
      !isPopupOrComboboxTrigger(attrs)
    ) {
      out.add(attr.initializer.expression.getText(sf).trim());
    }
  }
}

/**
 * Rule 18: prevents new hand-rolled un-animated disclosures across `src/app/`.
 */
function lintAnimatedDisclosures(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  if (file !== RAW_COLLAPSIBLE_HOME) {
    for (const match of source.matchAll(
      /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(["'])([^"'\n]*components\/ui\/collapsible(?:\.tsx?)?)\1/g,
    )) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "direct components/ui/collapsible import (use Disclosure / DisclosureTrigger / DisclosureContent from src/app/primitives)",
        snippet: match[2]!,
      });
    }
  }

  if (!file.endsWith(".tsx")) return findings;

  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const lineOf = (node: ts.Node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  let firstNonPopupExpanded: { line: number; snippet: string } | null = null;

  const checkContainerChildren = (children: ts.NodeArray<ts.JsxChild>) => {
    const triggerExprs = new Set<string>();
    for (const child of children) {
      collectTriggerExpandedExprs(child, sf, 3, triggerExprs);
    }
    if (triggerExprs.size === 0) return;

    for (const child of children) {
      if (!ts.isJsxExpression(child) || !child.expression) continue;
      const expr = unwrapParens(child.expression);
      let condText: string | null = null;
      let branch: ts.Expression | null = null;

      if (
        ts.isConditionalExpression(expr) &&
        isNullishFalseExpr(expr.whenFalse)
      ) {
        condText = expr.condition.getText(sf).trim();
        branch = expr.whenTrue;
      } else if (
        ts.isBinaryExpression(expr) &&
        expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        condText = expr.left.getText(sf).trim();
        branch = expr.right;
      }

      if (!condText || !branch || !triggerExprs.has(condText)) continue;
      const rootTag = jsxRootTagName(branch, sf);
      if (!rootTag || ANIMATED_BODY_TAGS.has(rootTag)) continue;

      findings.push({
        file,
        line: lineOf(expr),
        rule: "hand-rolled un-animated disclosure body paired with aria-expanded (use Disclosure or wrap in AnimatedCollapse / SpringCollapse)",
        snippet: `{${condText} ? <${rootTag}> : null}`,
      });
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const expandedAttr = getJsxAttr(node.attributes, "aria-expanded");
      if (expandedAttr && !isPopupOrComboboxTrigger(node.attributes)) {
        if (!firstNonPopupExpanded) {
          firstNonPopupExpanded = {
            line: lineOf(expandedAttr),
            snippet: expandedAttr.getText(sf),
          };
        }
      }
    }

    if (ts.isJsxElement(node)) {
      checkContainerChildren(node.children);
    } else if (ts.isJsxFragment(node)) {
      checkContainerChildren(node.children);
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);

  if (
    firstNonPopupExpanded &&
    !SHARED_DISCLOSURE_ANIMATION_RE.test(source) &&
    !TRIGGER_ONLY_DISCLOSURE_FILES.has(file)
  ) {
    const first = firstNonPopupExpanded as { line: number; snippet: string };
    findings.push({
      file,
      line: first.line,
      rule: "non-popup aria-expanded disclosure without shared animated primitive (use Disclosure, AnimatedCollapse, AnimatedHeight, AnimatedClamp, AnimatedDetails, or SpringCollapse)",
      snippet: first.snippet,
    });
  }

  return findings;
}

function assertWithShrinkingFileAllowlist(
  findings: readonly LintFinding[],
  allowlist: ReadonlySet<string>,
): void {
  const seen = new Set(findings.map((f) => f.file));
  const unexpected = findings.filter((f) => !allowlist.has(f.file));
  const stale = [...allowlist].filter((file) => !seen.has(file)).sort();
  expect(unexpected.map(formatFinding)).toEqual([]);
  expect(stale).toEqual([]);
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

  it("forbids discarded trackWorkstreamsInteraction() cleanup calls across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      findings.push(
        ...lintDiscardedInteractionTracking(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("requires typing-target guards on global keydown listeners calling preventDefault()", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      findings.push(
        ...lintGlobalKeydownGuards(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    assertWithShrinkingFileAllowlist(findings, ALLOWED_UNGUARDED_KEYDOWN_FILES);
  });

  it("forbids roleless aria-label containers, invalid HTML nesting, and interactive <summary> children", () => {
    const findings: LintFinding[] = [];

    for (const full of walk(APP_ROOT, /\.tsx$/)) {
      const file = relative(ROOT, full);
      findings.push(
        ...lintAriaAndHtmlStructure(file, readFileSync(full, "utf8")),
      );
    }

    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids new raw role=alert, raw checkbox, and direct writeClipboard bypasses across src/app", () => {
    const alertFindings: LintFinding[] = [];
    const checkboxFindings: LintFinding[] = [];
    const clipboardFindings: LintFinding[] = [];

    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      const file = relative(ROOT, full);
      for (const f of lintLibraryBypassRatchets(
        file,
        readFileSync(full, "utf8"),
      )) {
        if (f.snippet === 'role="alert"') alertFindings.push(f);
        else if (f.snippet === "writeClipboard") clipboardFindings.push(f);
        else checkboxFindings.push(f);
      }
    }

    assertWithShrinkingFileAllowlist(alertFindings, ALLOWED_RAW_ALERT_FILES);
    assertWithShrinkingFileAllowlist(
      checkboxFindings,
      ALLOWED_RAW_CHECKBOX_FILES,
    );
    expect(clipboardFindings.map(formatFinding)).toEqual([]);
  });

  it("forbids direct raw collapsible imports and hand-rolled un-animated disclosures across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      const file = relative(ROOT, full);
      findings.push(
        ...lintAnimatedDisclosures(file, readFileSync(full, "utf8")),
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

    expect(
      lintDiscardedInteractionTracking(
        "src/app/Example.tsx",
        [
          "useLayoutEffect(() => trackWorkstreamsInteraction(id), [id]);",
          "function onSubmit() { trackWorkstreamsInteraction(id); }",
        ].join("\n"),
      ).map((f) => `${f.line}:${f.snippet}`),
    ).toEqual(["2:trackWorkstreamsInteraction(id);"]);

    expect(
      lintGlobalKeydownGuards(
        "src/app/Example.tsx",
        [
          "function onKey(e: KeyboardEvent) { e.preventDefault(); }",
          'window.addEventListener("keydown", onKey);',
        ].join("\n"),
      ).map((f) => `${f.line}:${f.snippet}`),
    ).toEqual(['2:window.addEventListener("keydown", ...)']);

    expect(
      lintGlobalKeydownGuards(
        "src/app/Example.tsx",
        [
          "function onKey(e: KeyboardEvent) { if (isTypingTarget(e.target)) return; e.preventDefault(); }",
          'window.addEventListener("keydown", onKey);',
        ].join("\n"),
      ),
    ).toEqual([]);

    expect(
      lintAriaAndHtmlStructure(
        "src/app/Example.tsx",
        [
          '<span aria-label="Status" />',
          '<span role="img" aria-label="Status" />',
          '<button type="button"><div>Row</div></button>',
          '<summary><button type="button">Copy</button></summary>',
        ].join("\n"),
      ).map((f) => `${f.line}:${f.snippet}`),
    ).toEqual([
      "1:<span aria-label=...>",
      "3:<button>...<div>",
      "4:<summary>...<button>",
    ]);

    expect(
      lintLibraryBypassRatchets(
        "src/app/Example.tsx",
        [
          'import { writeClipboard } from "./clipboard.ts";',
          '<p role="alert">Boom</p>',
          '<input type="checkbox" />',
          '<button type="button" role="checkbox" aria-checked="false" />',
        ].join("\n"),
      ).map((f) => `${f.line}:${f.snippet}`),
    ).toEqual([
      '2:role="alert"',
      '3:type="checkbox"',
      '4:role="checkbox"',
      "1:writeClipboard",
    ]);

    expect(
      lintAnimatedDisclosures(
        "src/app/Example.tsx",
        [
          'import { Collapsible } from "@/components/ui/collapsible";',
          "function Bad({ open }: { open: boolean }) {",
          "  return (",
          "    <div>",
          '      <button type="button" aria-expanded={open}>Toggle</button>',
          "      {open ? <div>Unanimated body</div> : null}",
          "    </div>",
          "  );",
          "}",
        ].join("\n"),
      ).map((f) => `${f.line}:${f.rule}`),
    ).toEqual([
      "1:direct components/ui/collapsible import (use Disclosure / DisclosureTrigger / DisclosureContent from src/app/primitives)",
      "6:hand-rolled un-animated disclosure body paired with aria-expanded (use Disclosure or wrap in AnimatedCollapse / SpringCollapse)",
      "5:non-popup aria-expanded disclosure without shared animated primitive (use Disclosure, AnimatedCollapse, AnimatedHeight, AnimatedClamp, AnimatedDetails, or SpringCollapse)",
    ]);

    expect(
      lintAnimatedDisclosures(
        "src/app/Example.tsx",
        [
          'import { AnimatedCollapse } from "./primitives/index.ts";',
          "function Mixed({ a, b }: { a: boolean; b: boolean }) {",
          "  return (",
          "    <div>",
          '      <button type="button" aria-expanded={a}>First</button>',
          "      <AnimatedCollapse open={a}><div>Animated</div></AnimatedCollapse>",
          "      <div>",
          '        <button type="button" aria-expanded={b}>Second</button>',
          "        {b && <section>Sneaky hand-rolled panel</section>}",
          "      </div>",
          "    </div>",
          "  );",
          "}",
        ].join("\n"),
      ).map((f) => `${f.line}:${f.snippet}`),
    ).toEqual(["9:{b ? <section> : null}"]);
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
        "src/app/primitives/disclosureMotion.tsx",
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
      lintAnimatedDisclosures(
        "src/app/Disclosure.tsx",
        'import { Collapsible } from "@/components/ui/collapsible";',
      ),
    ).toEqual([]);
    expect(
      lintAnimatedDisclosures(
        "src/app/Example.tsx",
        [
          'import { AnimatedCollapse } from "./primitives/index.ts";',
          "function Good({ open, menuOpen }: { open: boolean; menuOpen: boolean }) {",
          "  return (",
          "    <div>",
          '      <button type="button" aria-haspopup="menu" aria-expanded={menuOpen}>Menu</button>',
          "      {menuOpen ? <div>Popup</div> : null}",
          '      <button type="button" aria-expanded={open}>Details</button>',
          "      <AnimatedCollapse open={open}><div>Animated body</div></AnimatedCollapse>",
          "    </div>",
          "  );",
          "}",
        ].join("\n"),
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
