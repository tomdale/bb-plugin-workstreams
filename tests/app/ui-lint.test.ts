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
 * 9. No `transition-all` / `transition: all` in `src/app/` (shrinking
 *    allowlist for existing stepper dots).
 * 10. No new native HTML `title=` tooltip attributes (other than `<iframe>`)
 *     in `src/app/`; BB does not display native `title` tooltips, so tooltips
 *     go through `<Hint>` / `@bb/tooltip`. Existing legacy sites live in the
 *     shrinking allowlist below; every entry must still match.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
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

/**
 * Legacy `transition-all` occurrences on stepper indicator dots. Every entry
 * must still match so the list shrinks as sites are narrowed.
 */
const ALLOWED_TRANSITION_ALL: readonly { file: string; count: number }[] = [
  { file: "src/app/prApproval/PrApprovalForm.tsx", count: 1 },
  { file: "src/app/prReview/FindingRail.tsx", count: 1 },
  { file: "src/app/question/question-form.tsx", count: 1 },
  { file: "src/app/recap/RecapPreview.tsx", count: 1 },
];

/**
 * Legacy native HTML `title=` attributes kept as browser fallbacks or not yet
 * migrated to `<Hint>`. Every entry must still match so no new native `title`
 * tooltips slip in and the list shrinks as sites migrate.
 */
const ALLOWED_HTML_TITLE: readonly { file: string; count: number }[] = [
  { file: "src/app/commit/CommitTab.tsx", count: 1 },
  { file: "src/app/commit/ShaPopover.tsx", count: 1 },
  { file: "src/app/composer/RecapCard.tsx", count: 5 },
  { file: "src/app/debug/Inspector.tsx", count: 1 },
  { file: "src/app/page/Activity.tsx", count: 1 },
  { file: "src/app/page/CallRow.tsx", count: 1 },
  { file: "src/app/postTurn/BriefCommitDisclosures.tsx", count: 1 },
  { file: "src/app/postTurn/PostTurnDocuments.tsx", count: 1 },
  { file: "src/app/prApproval/PrApprovalForm.tsx", count: 1 },
  { file: "src/app/question/question-form.tsx", count: 2 },
  { file: "src/app/recap/RecapPreview.tsx", count: 1 },
  { file: "src/app/recap/RecapSettings.tsx", count: 1 },
  { file: "src/app/settings/SpinnerSettings.tsx", count: 3 },
  { file: "src/app/thread/ThreadWorkstream.tsx", count: 2 },
];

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

function lintJsxSource(
  file: string,
  rawSource: string,
): { findings: LintFinding[]; titleCount: number } {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];
  let titleCount = 0;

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
      titleCount += 1;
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

  return { findings, titleCount };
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

function countTransitionAll(rawSource: string): number {
  const source = stripComments(rawSource);
  return [...source.matchAll(/\btransition-all\b|transition\s*:\s*all\b/g)]
    .length;
}

function formatFinding(f: LintFinding): string {
  return `${f.file}:${f.line} ${f.rule}: ${f.snippet}`;
}

describe("BB UI and DOM safety lint", () => {
  it("enforces BB UI component, button, popover, and link invariants across src/app", () => {
    const findings: LintFinding[] = [];
    const allowedTitles = new Map(
      ALLOWED_HTML_TITLE.map((entry) => [entry.file, entry.count]),
    );
    const titleDrift: string[] = [];

    for (const full of walk(APP_ROOT, /\.tsx$/)) {
      const file = relative(ROOT, full);
      const source = readFileSync(full, "utf8");
      const { findings: jsxFindings, titleCount } = lintJsxSource(file, source);
      findings.push(...jsxFindings);

      const allowed = allowedTitles.get(file) ?? 0;
      if (titleCount > allowed) {
        titleDrift.push(
          `${file}: ${titleCount} native HTML title= attribute(s) (allowed: ${allowed}; use <Hint> instead)`,
        );
      } else if (titleCount < allowed) {
        titleDrift.push(
          `${file}: stale ALLOWED_HTML_TITLE count (found ${titleCount}, allowlist says ${allowed})`,
        );
      }
      allowedTitles.delete(file);
    }

    for (const [file, count] of allowedTitles) {
      titleDrift.push(
        `${file}: stale ALLOWED_HTML_TITLE entry (file missing, allowlist says ${count})`,
      );
    }

    expect(findings.map(formatFinding)).toEqual([]);
    expect(titleDrift).toEqual([]);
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

  it("keeps transition-all out of new UI and tracks zero-drift allowlist", () => {
    const allowed = new Map(
      ALLOWED_TRANSITION_ALL.map((entry) => [entry.file, entry.count]),
    );
    const drift: string[] = [];

    for (const full of walk(APP_ROOT, /\.(?:tsx?|css)$/)) {
      const file = relative(ROOT, full);
      const count = countTransitionAll(readFileSync(full, "utf8"));
      const expected = allowed.get(file) ?? 0;
      if (count !== expected) {
        drift.push(
          `${file}: found ${count} transition-all (expected ${expected})`,
        );
      }
      allowed.delete(file);
    }

    for (const [file, count] of allowed) {
      drift.push(`${file}: stale ALLOWED_TRANSITION_ALL entry (${count})`);
    }

    expect(drift).toEqual([]);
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

    expect(jsx.findings.map((f) => `${f.line}:${f.rule}`)).toEqual([
      "2:native <select> (use SelectField / @bb/select)",
      '3:native <button> missing explicit type="button"|"submit"|"reset"',
      "4:defaultValue on native form input (causes React 19 childList mutations / drift)",
      '5:target="_blank" without rel="noopener noreferrer"',
      "6:PopoverTrigger wrapping an onClick action (use PopoverAnchor instead)",
    ]);
    expect(jsx.titleCount).toBe(1);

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
      countTransitionAll(
        'className="transition-all" /* transition: all */ .x { transition: all 150ms; }',
      ),
    ).toBe(2);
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
    expect(jsx.findings).toEqual([]);
    expect(jsx.titleCount).toBe(0);
    expect(
      lintGlobalSafety(
        "src/app/Example.tsx",
        'const x = confirmDialog(); console.warn("ok");',
      ),
    ).toEqual([]);
  });
});
