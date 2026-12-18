/**
 * Bidirectional `ws-*` CSS ↔ TSX sync and single-feature `styles.css` drift lint.
 *
 * 1. CSS → TSX (no dead `.ws-*` selectors): every `.ws-*` class defined in
 *    `src/app/**\/*.css` must be referenced from `src/app/**\/*.{ts,tsx}` or
 *    `gallery/**\/*.{ts,tsx}` (accounting for `StatusMark.tsx`'s runtime
 *    `ws-spin-*`, `ws-dot-*`, `ws-blocked`, and `ws-failed` classes).
 * 2. TSX → CSS (no ghost `ws-*` classes): every literal `ws-*` token emitted in
 *    a JSX `className` across `src/app/**\/*.tsx` must match a `.ws-*` selector
 *    in `src/app/**\/*.css` (use `data-ws-*` for non-styling DOM/test hooks).
 * 3. Single-feature `styles.css` drift: new `.ws-*` classes referenced only by
 *    a single non-sidebar feature folder that already owns a co-located `.css`
 *    file belong in that feature's stylesheet, not in `src/app/styles.css`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const APP_ROOT = join(ROOT, "src/app");
const GALLERY_ROOT = join(ROOT, "gallery");

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "dist" || entry.name === "node_modules") continue;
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

/** Extracts `.ws-*` class names defined in a CSS stylesheet. */
function extractCssClasses(rawCss: string): Set<string> {
  const css = stripComments(rawCss);
  const classes = new Set<string>();
  for (const match of css.matchAll(/\.(ws-[a-z][a-z0-9-]*)(?![a-z0-9_-])/g)) {
    classes.add(match[1]!);
  }
  return classes;
}

/** Extracts literal `ws-*` tokens used inside JSX `className` attributes. */
function extractJsxClassNameTokens(
  file: string,
  rawSource: string,
): Set<string> {
  const sf = ts.createSourceFile(
    file,
    rawSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const tokens = new Set<string>();

  const collectFromString = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      for (const token of node.text.split(/\s+/)) {
        if (/^ws-[a-z][a-z0-9-]*$/.test(token)) tokens.add(token);
      }
      return;
    }
    ts.forEachChild(node, collectFromString);
  };

  const visit = (node: ts.Node) => {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText(sf) === "className" &&
      node.initializer
    ) {
      collectFromString(node.initializer);
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return tokens;
}

/** Extracts all `ws-*` word references (including dynamic helpers and constants). */
function extractAnyWsReferences(rawSource: string): Set<string> {
  const source = stripComments(rawSource);
  const refs = new Set<string>();
  for (const match of source.matchAll(
    /(?<![a-zA-Z0-9_-])(ws-[a-z][a-z0-9-]*)(?![a-zA-Z0-9_-])/g,
  )) {
    refs.add(match[1]!);
  }
  return refs;
}

/**
 * Classes synthesized dynamically in `src/app/sidebar/StatusMark.tsx` via
 * template strings (`ws-spin-${style}`, `ws-dot-${state}`, `ws-${state}`).
 */
const DYNAMIC_STATUS_MARK_PREFIXES = ["ws-spin-", "ws-dot-"];
const DYNAMIC_STATUS_MARK_EXACT = new Set(["ws-blocked", "ws-failed"]);

function isDynamicStatusMarkClass(cls: string): boolean {
  return (
    DYNAMIC_STATUS_MARK_EXACT.has(cls) ||
    DYNAMIC_STATUS_MARK_PREFIXES.some((prefix) => cls.startsWith(prefix))
  );
}

/**
 * Pre-existing unstyled `ws-*` tokens in JSX `className` attributes (structural
 * or test hooks predating `data-ws-*`). Every entry must still be present and
 * unstyled so this list can only shrink.
 */
const ALLOWED_UNSTYLED_WS_CLASSES = new Set([
  "ws-enhanced-decisions",
  "ws-enhanced-prose-body",
  "ws-enhanced-prose-title",
  "ws-enhanced-steps",
  "ws-finding-nested-detail",
  "ws-mini-wrap",
  "ws-native-new-thread-routing",
  "ws-new-work-debug",
  "ws-row-aside",
  "ws-row-sub",
  "ws-row-sub-row",
  "ws-row-title-line",
  "ws-row-workstream",
]);

/**
 * Core shared typography and cross-surface chip families intentionally kept in
 * `src/app/styles.css` even when currently referenced by one feature directory.
 */
const SHARED_STYLES_CSS_PREFIXES = ["ws-t-", "ws-enhanced-pr-"];

/**
 * Pre-existing single-feature `.ws-*` classes still living in `src/app/styles.css`
 * even though their owning feature already has a co-located stylesheet. Every
 * entry must still match so moving them out shrinks this list permanently.
 */
const ALLOWED_STYLES_CSS_LEFTOVERS = new Set([
  "ws-composer-error -> src/app/composer",
  "ws-diff-stat-chip -> src/app/postTurn",
  "ws-edit-hint -> src/app/page",
  "ws-sidebar-preview -> src/app/settings",
  "ws-spark -> src/app/composer",
  "ws-unread-inline -> src/app/home",
]);

function featureDirOf(relPath: string): string {
  const parts = relPath.split("/");
  return parts.length >= 4 ? parts.slice(0, 3).join("/") : "src/app/<root>";
}

describe("bidirectional ws-* CSS lint", () => {
  it("keeps every .ws-* CSS selector referenced in src/app or gallery", () => {
    const cssFiles = walk(APP_ROOT, /\.css$/);
    const defined = new Map<string, string[]>();
    for (const full of cssFiles) {
      const rel = relative(ROOT, full).replace(/\\/g, "/");
      for (const cls of extractCssClasses(readFileSync(full, "utf8"))) {
        const list = defined.get(cls) ?? [];
        list.push(rel);
        defined.set(cls, list);
      }
    }

    const referenced = new Set<string>();
    for (const full of [
      ...walk(APP_ROOT, /\.tsx?$/),
      ...walk(GALLERY_ROOT, /\.tsx?$/),
    ]) {
      for (const ref of extractAnyWsReferences(readFileSync(full, "utf8"))) {
        referenced.add(ref);
      }
    }

    const dead: string[] = [];
    for (const [cls, files] of defined) {
      if (referenced.has(cls) || isDynamicStatusMarkClass(cls)) continue;
      dead.push(`${cls} (${files.join(", ")})`);
    }

    expect(dead.sort()).toEqual([]);
  });

  it("forbids new unstyled ghost ws-* tokens in JSX className attributes", () => {
    const defined = new Set<string>();
    for (const full of walk(APP_ROOT, /\.css$/)) {
      for (const cls of extractCssClasses(readFileSync(full, "utf8"))) {
        defined.add(cls);
      }
    }

    const ghosts = new Set<string>();
    for (const full of walk(APP_ROOT, /\.tsx$/)) {
      const rel = relative(ROOT, full).replace(/\\/g, "/");
      for (const cls of extractJsxClassNameTokens(
        rel,
        readFileSync(full, "utf8"),
      )) {
        if (!defined.has(cls)) ghosts.add(cls);
      }
    }

    const unexpected = [...ghosts]
      .filter((cls) => !ALLOWED_UNSTYLED_WS_CLASSES.has(cls))
      .sort();
    const stale = [...ALLOWED_UNSTYLED_WS_CLASSES]
      .filter((cls) => !ghosts.has(cls))
      .sort();

    expect(unexpected).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("forbids new single-feature .ws-* classes drifting into src/app/styles.css", () => {
    const cssFiles = walk(APP_ROOT, /\.css$/).map((full) =>
      relative(ROOT, full).replace(/\\/g, "/"),
    );

    const featureDirsWithColocatedCss = new Set<string>();
    const classToCssFiles = new Map<string, Set<string>>();

    for (const rel of cssFiles) {
      if (rel !== "src/app/styles.css" && rel !== "src/app/theme/tokens.css") {
        const dir = featureDirOf(rel);
        // Core sidebar rules intentionally live in src/app/styles.css alongside
        // suggestion-miniatures.css.
        if (dir !== "src/app/sidebar" && dir !== "src/app/<root>") {
          featureDirsWithColocatedCss.add(dir);
        }
      }
      for (const cls of extractCssClasses(
        readFileSync(join(ROOT, rel), "utf8"),
      )) {
        const set = classToCssFiles.get(cls) ?? new Set<string>();
        set.add(rel);
        classToCssFiles.set(cls, set);
      }
    }

    const classToAppDirs = new Map<string, Set<string>>();
    for (const full of walk(APP_ROOT, /\.tsx?$/)) {
      const rel = relative(ROOT, full).replace(/\\/g, "/");
      const dir = featureDirOf(rel);
      for (const cls of extractAnyWsReferences(readFileSync(full, "utf8"))) {
        const set = classToAppDirs.get(cls) ?? new Set<string>();
        set.add(dir);
        classToAppDirs.set(cls, set);
      }
    }

    const drifted = new Set<string>();
    for (const [cls, files] of classToCssFiles) {
      if (!files.has("src/app/styles.css")) continue;
      if (SHARED_STYLES_CSS_PREFIXES.some((prefix) => cls.startsWith(prefix))) {
        continue;
      }
      const dirs = classToAppDirs.get(cls);
      if (!dirs || dirs.size !== 1) continue;
      const [onlyDir] = [...dirs];
      if (onlyDir && featureDirsWithColocatedCss.has(onlyDir)) {
        drifted.add(`${cls} -> ${onlyDir}`);
      }
    }

    const unexpected = [...drifted]
      .filter((entry) => !ALLOWED_STYLES_CSS_LEFTOVERS.has(entry))
      .sort();
    const stale = [...ALLOWED_STYLES_CSS_LEFTOVERS]
      .filter((entry) => !drifted.has(entry))
      .sort();

    expect(unexpected).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("extracts CSS classes and JSX className ws-* tokens accurately", () => {
    expect([
      ...extractCssClasses(
        "/* .ws-commented {} */ .ws-card:hover > .ws-card-body { color: red; }",
      ),
    ]).toEqual(["ws-card", "ws-card-body"]);

    expect([
      ...extractJsxClassNameTokens(
        "src/app/Example.tsx",
        [
          '<div id="ws-not-a-class" className={cn("ws-real", ok && "ws-cond")}>',
          '  <span className="text-xs ws-leaf" data-ws-hook="1" />',
          "</div>",
        ].join("\n"),
      ),
    ]).toEqual(["ws-real", "ws-cond", "ws-leaf"]);
  });
});
