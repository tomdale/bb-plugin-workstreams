// @vitest-environment jsdom
/**
 * Static and runtime lints for typing performance across `src/app/`.
 *
 * 1. Every textarea in `src/app/` renders through `DraftTextarea` (never raw
 *    `<textarea>`), avoiding React's `defaultValue` rewrites that mutate
 *    `childList` on every keystroke inside BB's thread DOM.
 * 2. Heavy SDK and memoized code viewers (`Diff`, `SourceCode`, `FindingCode`)
 *    never receive inline object, array, function, or JSX literals as props,
 *    which invalidate memoization on unrelated re-renders.
 * 3. CSS under `src/app/` never pairs an ancestor `:has()` with a universal or
 *    unattached `:not()` subject (`:has(...) > *`, `:has(...) > :not(...)`,
 *    `:has(...) *`, `:has(...) :not(...)`) or uses an unscoped structural tag
 *    (`section:has(...)`, `div:has(...)`), which makes Blink invalidate the
 *    enclosing thread container on DOM edits.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/react";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { DraftTextarea } from "../../src/app/DraftTextarea.tsx";

const ROOT = resolve(__dirname, "../..");
const APP_ROOT = join(ROOT, "src/app");

interface LintFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}

const BARE_STRUCTURAL_TAG = /^(?:section|div|article|main|form|ul|li)$/i;
const UNIVERSAL_AFTER_HAS = /^(?:\s*[>+~]\s*|\s+)(?:\*|:not\()/;

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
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

function lintTsxSource(file: string, rawSource: string): LintFinding[] {
  const findings: LintFinding[] = [];
  const source = stripComments(rawSource);

  if (file !== "src/app/DraftTextarea.tsx") {
    for (const match of source.matchAll(/<textarea\b/g)) {
      findings.push({
        file,
        line: lineAt(source, match.index),
        rule: "raw <textarea> (use DraftTextarea)",
        snippet: match[0],
      });
    }
  }

  for (const match of source.matchAll(
    /\b(?:experimental_fullFileContents|highlightedLines)\s*=\s*\{\s*\{/g,
  )) {
    findings.push({
      file,
      line: lineAt(source, match.index),
      rule: "inline object literal on heavy code viewer prop (memoize with useMemo)",
      snippet: match[0].replace(/\s+/g, " "),
    });
  }

  return findings;
}

const MEMOIZED_CODE_VIEWERS = new Set(["Diff", "SourceCode", "FindingCode"]);

function isUnstableMemoPropExpr(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) {
    return isUnstableMemoPropExpr(expr.expression);
  }
  if (ts.isConditionalExpression(expr)) {
    return (
      isUnstableMemoPropExpr(expr.whenTrue) ||
      isUnstableMemoPropExpr(expr.whenFalse)
    );
  }
  if (ts.isBinaryExpression(expr)) {
    return (
      isUnstableMemoPropExpr(expr.left) || isUnstableMemoPropExpr(expr.right)
    );
  }
  return (
    ts.isArrowFunction(expr) ||
    ts.isFunctionExpression(expr) ||
    ts.isObjectLiteralExpression(expr) ||
    ts.isArrayLiteralExpression(expr) ||
    ts.isJsxElement(expr) ||
    ts.isJsxSelfClosingElement(expr) ||
    ts.isJsxFragment(expr)
  );
}

/**
 * Flags inline object, array, function, or JSX props passed directly to
 * memoized heavy code viewers (`Diff`, `SourceCode`, `FindingCode`).
 */
function lintUnstableCodeViewerProps(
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
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (MEMOIZED_CODE_VIEWERS.has(tag)) {
        for (const attr of node.attributes.properties) {
          if (
            !ts.isJsxAttribute(attr) ||
            !attr.initializer ||
            !ts.isJsxExpression(attr.initializer) ||
            !attr.initializer.expression
          ) {
            continue;
          }
          if (isUnstableMemoPropExpr(attr.initializer.expression)) {
            const line =
              sf.getLineAndCharacterOfPosition(attr.getStart(sf)).line + 1;
            findings.push({
              file,
              line,
              rule: "unstable inline prop on memoized code viewer (memoize with useMemo/useCallback)",
              snippet: `<${tag} ${attr.name.getText(sf)}={...}>`,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

/**
 * Pre-existing unstable inline JSX props on `FindingCode`. Every entry must
 * still match so memoizing them shrinks this list permanently.
 */
const ALLOWED_UNSTABLE_VIEWER_FILES = new Set([
  "src/app/prReview/FindingStep.tsx",
  "src/app/reviewTriage/TriageItemStep.tsx",
]);

function lintCssSource(file: string, rawCss: string): LintFinding[] {
  const findings: LintFinding[] = [];
  const css = stripComments(rawCss);
  let pos = 0;

  while (pos < css.length) {
    const start = css.indexOf(":has(", pos);
    if (start < 0) break;

    // Walk balanced parentheses to find the matching `)` of `:has(...)`.
    let depth = 1;
    let cursor = start + 5;
    while (cursor < css.length && depth > 0) {
      const ch = css[cursor];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      cursor += 1;
    }
    const after = css.slice(cursor);
    const universalMatch = UNIVERSAL_AFTER_HAS.exec(after);
    if (universalMatch) {
      findings.push({
        file,
        line: lineAt(css, start),
        rule: "ancestor :has() with universal or negated child subject",
        snippet: `${css.slice(start, cursor)}${universalMatch[0]}`.replace(
          /\s+/g,
          " ",
        ),
      });
    }

    // Find the start of this selector (after previous `{`, `}`, `,`, or `;`).
    let selStart = start - 1;
    while (selStart >= 0 && !/[{},;]/.test(css[selStart]!)) selStart -= 1;
    const prefix = css.slice(selStart + 1, start).trim();
    if (BARE_STRUCTURAL_TAG.test(prefix)) {
      findings.push({
        file,
        line: lineAt(css, start),
        rule: "unscoped bare structural tag :has()",
        snippet: `${prefix}:has(...)`,
      });
    }

    pos = start + 5;
  }

  return findings;
}

function formatFinding(f: LintFinding): string {
  return `${f.file}:${f.line} ${f.rule}: ${f.snippet}`;
}

afterEach(cleanup);

describe("typing performance lint", () => {
  it("uses DraftTextarea and memoized code viewer props across src/app", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, ".tsx")) {
      findings.push(
        ...lintTsxSource(relative(ROOT, full), readFileSync(full, "utf8")),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids new unstable inline props on Diff, SourceCode, and FindingCode", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, ".tsx")) {
      findings.push(
        ...lintUnstableCodeViewerProps(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    const seen = new Set(findings.map((f) => f.file));
    const unexpected = findings.filter(
      (f) => !ALLOWED_UNSTABLE_VIEWER_FILES.has(f.file),
    );
    const stale = [...ALLOWED_UNSTABLE_VIEWER_FILES]
      .filter((file) => !seen.has(file))
      .sort();
    expect(unexpected.map(formatFinding)).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("avoids CSS :has() selectors that invalidate whole thread subtrees on edits", () => {
    const findings: LintFinding[] = [];
    for (const full of walk(APP_ROOT, ".css")) {
      findings.push(
        ...lintCssSource(relative(ROOT, full), readFileSync(full, "utf8")),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("catches each kind of typing-performance violation", () => {
    const tsxHits = lintTsxSource(
      "src/app/Example.tsx",
      [
        "/* <textarea> in a comment is ignored */",
        "<textarea value={text} onChange={onChange} />",
        "<Diff patch={p} experimental_fullFileContents={{ old, new: next }} />",
        "<SourceCode content={c} highlightedLines={{ start, end }} />",
      ].join("\n"),
    );
    expect(tsxHits.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "2:raw <textarea> (use DraftTextarea)",
      "3:inline object literal on heavy code viewer prop (memoize with useMemo)",
      "4:inline object literal on heavy code viewer prop (memoize with useMemo)",
    ]);

    const viewerHits = lintUnstableCodeViewerProps(
      "src/app/Example.tsx",
      [
        "<FindingCode onRetry={() => reload()} headerActions={ok ? <span /> : null} />",
        "<Diff experimental_fullFileContents={memoized} />",
      ].join("\n"),
    );
    expect(viewerHits.map((f) => `${f.line}:${f.snippet}`)).toEqual([
      "1:<FindingCode onRetry={...}>",
      "1:<FindingCode headerActions={...}>",
    ]);

    const cssHits = lintCssSource(
      "src/app/example.css",
      [
        "/* [data-app-composer]:has(.x) > :not(:last-child) in comment is ignored */",
        "[data-app-composer]:has(.ws-composer-crown) > :not(:last-child) { margin: 0; }",
        "[data-panel]:has(> :is(.a, .b)) > * { color: red; }",
        "section:has(> [data-bb-plugin-root] > [data-ws-home]) { display: none; }",
      ].join("\n"),
    );
    expect(cssHits.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "2:ancestor :has() with universal or negated child subject",
      "3:ancestor :has() with universal or negated child subject",
      "4:unscoped bare structural tag :has()",
    ]);
  });

  it("allows DraftTextarea, memoized viewer props, and scoped :has() selectors", () => {
    expect(
      lintTsxSource(
        "src/app/Example.tsx",
        [
          "<DraftTextarea value={text} onChange={onChange} />",
          "<Diff patch={p} experimental_fullFileContents={memoized} />",
          "<SourceCode content={c} highlightedLines={range} />",
        ].join("\n"),
      ),
    ).toEqual([]);

    expect(
      lintCssSource(
        "src/app/example.css",
        [
          "[data-app-composer] > div:has(.ws-composer-crown) { margin-bottom: 0; }",
          '[data-testid="plugin-homepage-sections"] > section:has(> [data-bb-plugin-root]) { display: none; }',
          '[data-testid="plugin-homepage-sections"]:has(> section):not(:has(> section + section)) { display: none; }',
          "section[data-testid='plugin-interaction-shell']:has(.ws-question-portaled) { display: none; }",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("DraftTextarea avoids childList mutations during typing and syncs programmatic updates", () => {
    let value = "initial";
    const view = render(
      <DraftTextarea
        aria-label="Draft"
        value={value}
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    const textarea = view.getByLabelText("Draft") as HTMLTextAreaElement;
    expect(textarea.value).toBe("initial");
    // Must not set defaultValue (which React 19 rewrites on input events).
    expect(textarea.defaultValue).toBe("");
    expect(textarea.childNodes.length).toBe(0);

    let childListMutations = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "childList") childListMutations += 1;
      }
    });
    observer.observe(textarea, { childList: true });

    fireEvent.change(textarea, { target: { value: "initial edited" } });
    view.rerender(
      <DraftTextarea
        aria-label="Draft"
        value={value}
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    expect(textarea.value).toBe("initial edited");

    // Programmatic reset updates DOM value without rewriting defaultValue.
    view.rerender(
      <DraftTextarea
        aria-label="Draft"
        value="reset externally"
        onChange={(event) => {
          value = event.target.value;
        }}
      />,
    );
    expect(textarea.value).toBe("reset externally");

    observer.disconnect();
    expect(childListMutations).toBe(0);
  });
});
