/**
 * Static module-boundary and host-subprocess lints across `src/`.
 *
 * 1. `src/domain/streamDeck.ts` imports nothing, because `stream-deck/`
 *    bundles it directly into its own standalone package.
 * 2. `src/domain/` is pure shared logic: only relative imports inside
 *    `src/domain/` and `zod` are allowed (no Node built-ins, React, SQLite,
 *    the BB SDK, `src/app/`, or `src/server/`).
 * 3. `src/app/` runs in BB's browser renderer: never imports Node built-ins or
 *    `better-sqlite3`, and runtime (non-type) imports from `src/server/` are
 *    limited to shared contract and history modules.
 * 4. `src/server/` runs headless: never imports React, UI libraries, or
 *    `.tsx` components from `src/app/`.
 * 5. Host subprocesses in `src/server/` never spawn a shell via `exec` or
 *    `execSync`, and every file using `node:child_process` sanitizes its
 *    inherited environment with `experimental_sanitizeInheritedChildProcessEnv`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const SRC_ROOT = join(ROOT, "src");

interface LintFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}

const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "crypto",
  "dgram",
  "dns",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "querystring",
  "readline",
  "stream",
  "string_decoder",
  "timers",
  "tls",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);

const SHARED_SERVER_CONTRACT =
  /^src\/server\/.*\/(?:(?:pending-)?contracts|history|pending-snapshot)\.ts$/;

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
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

interface ParsedImport {
  kind: "import" | "export" | "dynamic" | "require";
  typeOnly: boolean;
  specifier: string;
  line: number;
}

function parseModuleSpecifiers(source: string): ParsedImport[] {
  const results: ParsedImport[] = [];

  // Static import / re-export statements with `from "..."`
  const fromRe =
    /(?:^|[;\n])\s*(import|export)\s+(type\s+)?[\s\S]*?\bfrom\s+["']([^"']+)["']/g;
  for (const match of source.matchAll(fromRe)) {
    const kind = match[1] as "import" | "export";
    const typeOnly = Boolean(match[2]);
    const specifier = match[3]!;
    results.push({
      kind,
      typeOnly,
      specifier,
      line: lineAt(source, match.index),
    });
  }

  // Side-effect imports: `import "..."`
  const sideEffectRe = /(?:^|[;\n])\s*import\s+["']([^"']+)["']/g;
  for (const match of source.matchAll(sideEffectRe)) {
    results.push({
      kind: "import",
      typeOnly: false,
      specifier: match[1]!,
      line: lineAt(source, match.index),
    });
  }

  // Dynamic import("...") and require("...")
  const dynamicRe = /\b(import|require)\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(dynamicRe)) {
    results.push({
      kind: match[1] === "import" ? "dynamic" : "require",
      typeOnly: false,
      specifier: match[2]!,
      line: lineAt(source, match.index),
    });
  }

  return results;
}

function resolveRelativeTarget(file: string, specifier: string): string {
  return normalize(join(dirname(file), specifier)).replace(/\\/g, "/");
}

function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith("node:")) return true;
  const base = specifier.split("/")[0]!;
  return NODE_BUILTINS.has(base);
}

function lintStreamDeckSource(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  return parseModuleSpecifiers(source).map((imp) => ({
    file,
    line: imp.line,
    rule: "src/domain/streamDeck.ts must import nothing (bundled standalone by stream-deck/)",
    snippet: imp.specifier,
  }));
}

function lintDomainSource(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  for (const imp of parseModuleSpecifiers(source)) {
    if (imp.specifier.startsWith(".")) {
      const target = resolveRelativeTarget(file, imp.specifier);
      if (!target.startsWith("src/domain/")) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/domain/ must not import outside src/domain/",
          snippet: imp.specifier,
        });
      }
      continue;
    }

    if (imp.specifier !== "zod") {
      findings.push({
        file,
        line: imp.line,
        rule: "src/domain/ may only import relative domain modules or zod",
        snippet: imp.specifier,
      });
    }
  }

  return findings;
}

function lintAppBoundarySource(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];

  for (const imp of parseModuleSpecifiers(source)) {
    if (isNodeBuiltin(imp.specifier) || imp.specifier === "better-sqlite3") {
      findings.push({
        file,
        line: imp.line,
        rule: "src/app/ must not import Node built-ins or native database modules",
        snippet: imp.specifier,
      });
      continue;
    }

    if (imp.specifier.startsWith(".") && !imp.typeOnly) {
      const target = resolveRelativeTarget(file, imp.specifier);
      if (
        target.startsWith("src/server/") &&
        !SHARED_SERVER_CONTRACT.test(target)
      ) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/app/ runtime imports from src/server/ are limited to shared contract/history modules",
          snippet: imp.specifier,
        });
      }
    }
  }

  return findings;
}

const PRIMITIVE_ALLOWED_ROOT_APP =
  /^src\/app\/(?:Disclosure|DraftTextarea|Hint|SelectField|clipboard|clock)\.(?:ts|tsx)$/;

const KIT_ALLOWED_ROOT_APP =
  /^src\/app\/(?:Disclosure|DraftTextarea|Hint|SelectField|clipboard|clock|collapsibleScrollAnchor|hostRuntime|structuralSharing)\.(?:ts|tsx)$/;

function lintUiLayerSource(file: string, rawSource: string): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];
  const inLayout = file.startsWith("src/app/layout/");
  const inPrimitives = file.startsWith("src/app/primitives/");
  const inKits = file.startsWith("src/app/kits/");
  if (!inLayout && !inPrimitives && !inKits) return findings;

  for (const imp of parseModuleSpecifiers(source)) {
    if (!imp.specifier.startsWith(".")) continue;
    const target = resolveRelativeTarget(file, imp.specifier);

    if (inLayout) {
      if (
        !target.startsWith("src/app/layout/") &&
        !target.startsWith("src/app/theme/")
      ) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/app/layout/ must not import primitives, kits, or feature modules",
          snippet: imp.specifier,
        });
      }
      continue;
    }

    if (inPrimitives) {
      const allowed =
        target.startsWith("src/app/primitives/") ||
        target.startsWith("src/app/layout/") ||
        target.startsWith("src/app/theme/") ||
        PRIMITIVE_ALLOWED_ROOT_APP.test(target);
      if (!allowed) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/app/primitives/ must stay domain-agnostic (no kits, domain, or feature imports)",
          snippet: imp.specifier,
        });
      }
      continue;
    }

    if (inKits) {
      const allowed =
        target.startsWith("src/app/kits/") ||
        target.startsWith("src/app/primitives/") ||
        target.startsWith("src/app/layout/") ||
        target.startsWith("src/app/theme/") ||
        target.startsWith("src/domain/") ||
        (imp.typeOnly && target.startsWith("src/server/")) ||
        KIT_ALLOWED_ROOT_APP.test(target);
      if (!allowed) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/app/kits/ must not import feature folders directly",
          snippet: imp.specifier,
        });
      }
    }
  }

  return findings;
}

function lintServerBoundarySource(
  file: string,
  rawSource: string,
): LintFinding[] {
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];
  const imports = parseModuleSpecifiers(source);

  let usesChildProcess = false;

  for (const imp of imports) {
    if (
      imp.specifier === "react" ||
      imp.specifier.startsWith("react/") ||
      imp.specifier === "react-dom" ||
      imp.specifier.startsWith("react-dom/") ||
      imp.specifier.startsWith("@radix-ui/") ||
      imp.specifier === "sonner"
    ) {
      findings.push({
        file,
        line: imp.line,
        rule: "src/server/ must not import React or browser UI libraries",
        snippet: imp.specifier,
      });
      continue;
    }

    if (imp.specifier.startsWith(".")) {
      const target = resolveRelativeTarget(file, imp.specifier);
      if (target.startsWith("src/app/") && target.endsWith(".tsx")) {
        findings.push({
          file,
          line: imp.line,
          rule: "src/server/ must not import React .tsx modules from src/app/",
          snippet: imp.specifier,
        });
      }
    }

    if (
      imp.specifier === "node:child_process" ||
      imp.specifier === "child_process"
    ) {
      usesChildProcess = true;
    }
  }

  if (usesChildProcess) {
    const shellImportRe =
      /import\s*\{([^}]*)\}\s*from\s*["'](?:node:)?child_process["']/g;
    for (const match of source.matchAll(shellImportRe)) {
      const bindings = match[1]!;
      const bad = /\b(exec|execSync)\b/.exec(bindings);
      if (bad) {
        findings.push({
          file,
          line: lineAt(source, match.index),
          rule: "use execFile/execFileSync/spawn instead of shell-spawning exec/execSync",
          snippet: bad[1]!,
        });
      }
    }

    if (!/\bexperimental_sanitizeInheritedChildProcessEnv\b/.test(source)) {
      findings.push({
        file,
        line: 1,
        rule: "src/server/ subprocesses must sanitize env with experimental_sanitizeInheritedChildProcessEnv",
        snippet: "node:child_process",
      });
    }
  }

  return findings;
}

/**
 * Feature files allowed to import `@radix-ui/react-*` directly while their
 * overlays/menus are being consolidated onto `primitives/` and `@bb/*`. Every
 * entry must still match so this list can only shrink.
 */
const ALLOWED_DIRECT_RADIX_FILES = new Set([
  "src/app/composer/RecapCard.tsx",
  "src/app/debug/Inspector.tsx",
  "src/app/page/ActivityTerm.tsx",
  "src/app/page/TodosView.tsx",
  "src/app/page/organize/OrganizeTab.tsx",
  "src/app/page/overview/Overview.tsx",
  "src/app/page/queue/QueueItem.tsx",
  "src/app/search/ThreadSearchDialog.tsx",
  "src/app/sidebar/Bands.tsx",
  "src/app/sidebar/HoverActions.tsx",
  "src/app/sidebar/RowMenu.tsx",
  "src/app/sidebar/SidebarThreadPopover.tsx",
  "src/app/sidebar/SidebarTodoRow.tsx",
  "src/app/sidebar/SuggestionsReview.tsx",
  "src/app/snooze/SnoozeHeaderAction.tsx",
  "src/app/snooze/SnoozeMenuItems.tsx",
]);

function isAllowedRadixHome(file: string): boolean {
  return (
    file.startsWith("src/app/primitives/") ||
    file === "src/app/Hint.tsx" ||
    file === "src/app/Disclosure.tsx"
  );
}

function lintDirectRadixImports(
  file: string,
  rawSource: string,
): LintFinding[] {
  if (isAllowedRadixHome(file)) return [];
  const source = stripComments(rawSource);
  const findings: LintFinding[] = [];
  for (const imp of parseModuleSpecifiers(source)) {
    if (imp.specifier.startsWith("@radix-ui/react-")) {
      findings.push({
        file,
        line: imp.line,
        rule: "direct @radix-ui/react-* import in feature code (use primitives/ or components/ui/)",
        snippet: imp.specifier,
      });
    }
  }
  return findings;
}

/**
 * Shared UI runtime exports in layout/, primitives/, and kits/ that currently
 * have zero production consumers outside those layers. Every entry must still
 * be zero-consumer so adopting or deleting one shrinks this list permanently.
 */
const ALLOWED_ZERO_CONSUMER_SHARED_EXPORTS = new Set([
  "src/app/kits/cards/HistoryDisclosureCard.tsx::HISTORY_CARD_CLASS",
  "src/app/kits/cards/StepRail.tsx::CarouselNav",
  "src/app/kits/cards/submitHold.ts::clearAllSubmitHolds",
  "src/app/kits/cards/submitHold.ts::undoSubmitHoldFromToast",
  "src/app/kits/code/CodeFrame.tsx::CodeFrame",
  "src/app/kits/code/FileDiffRow.tsx::FileDiffRow",
  "src/app/layout/AutoGrid.tsx::AutoGrid",
  "src/app/layout/Cluster.tsx::Cluster",
  "src/app/layout/Section.tsx::Section",
  "src/app/layout/Surface.tsx::SurfaceBody",
  "src/app/layout/Surface.tsx::SurfaceFooter",
  "src/app/layout/Surface.tsx::SurfaceHeader",
  "src/app/primitives/Chip.tsx::Chip",
  "src/app/primitives/Drawer.tsx::DrawerDescription",
  "src/app/primitives/HoverPopover.tsx::HOVER_CLOSE_DELAY_MS",
  "src/app/primitives/HoverPopover.tsx::HOVER_OPEN_DELAY_MS",
  "src/app/primitives/HoverPopover.tsx::HoverPopoverBody",
  "src/app/primitives/HoverPopover.tsx::HoverPopoverSection",
  "src/app/primitives/HoverPopover.tsx::isHoverPointer",
  "src/app/primitives/NeutralRadioGroupItem.tsx::NEUTRAL_RADIO_CLASS",
  "src/app/primitives/RadioCardGroup.tsx::RADIO_CARD_CLASS",
  "src/app/primitives/TimeHint.tsx::formatExactTime",
]);

/**
 * Shared UI barrel component exports not yet documented by a standalone
 * gallery/examples/ specimen. Every entry must still be absent from
 * gallery/examples/ so adding a specimen shrinks this list.
 */
const ALLOWED_GALLERY_GAPS = new Set([
  "src/app/kits/cards/index.ts::AttachmentChipList",
  "src/app/kits/cards/index.ts::CardActionFooter",
  "src/app/kits/cards/index.ts::CardModalCloseButton",
  "src/app/kits/cards/index.ts::CardModalShell",
  "src/app/kits/cards/index.ts::CarouselNav",
  "src/app/kits/cards/index.ts::HistoryDisclosureCard",
  "src/app/kits/cards/index.ts::MarkdownEditor",
  "src/app/kits/cards/index.ts::NoteComposer",
  "src/app/kits/cards/index.ts::StepRail",
  "src/app/layout/index.ts::KeyValueRow",
  "src/app/layout/index.ts::PageFrame",
  "src/app/primitives/index.ts::CheckSlot",
  "src/app/primitives/index.ts::Disclosure",
  "src/app/primitives/index.ts::DisclosureChevron",
  "src/app/primitives/index.ts::DisclosureContent",
  "src/app/primitives/index.ts::DisclosureTrigger",
  "src/app/primitives/index.ts::DraftTextarea",
  "src/app/primitives/index.ts::DrawerDescription",
  "src/app/primitives/index.ts::HoverPopoverSection",
  "src/app/primitives/index.ts::RadioMenuGroup",
]);

let cachedProgram: ts.Program | null = null;
function getTsProgram(): ts.Program {
  if (cachedProgram) return cachedProgram;
  const configPath = ts.findConfigFile(
    ROOT,
    ts.sys.fileExists,
    "tsconfig.json",
  );
  if (!configPath) throw new Error("tsconfig.json not found");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, ROOT);
  cachedProgram = ts.createProgram(parsed.fileNames, parsed.options);
  return cachedProgram;
}

function formatFinding(f: LintFinding): string {
  return `${f.file}:${f.line} ${f.rule}: ${f.snippet}`;
}

describe("architecture and subprocess lint", () => {
  it("keeps src/domain/streamDeck.ts completely dependency-free", () => {
    const file = "src/domain/streamDeck.ts";
    const source = readFileSync(join(ROOT, file), "utf8");
    expect(lintStreamDeckSource(file, source).map(formatFinding)).toEqual([]);
  });

  it("keeps src/domain/ pure (only relative domain modules and zod)", () => {
    const findings: LintFinding[] = [];
    for (const full of walkTs(join(SRC_ROOT, "domain"))) {
      findings.push(
        ...lintDomainSource(relative(ROOT, full), readFileSync(full, "utf8")),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("keeps src/app/ free of Node built-ins, SQLite, and non-contract server runtime imports", () => {
    const findings: LintFinding[] = [];
    for (const full of walkTs(join(SRC_ROOT, "app"))) {
      findings.push(
        ...lintAppBoundarySource(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("enforces one-way UI component library layers (layout -> primitives -> kits)", () => {
    const findings: LintFinding[] = [];
    for (const dir of ["layout", "primitives", "kits"]) {
      const fullDir = join(SRC_ROOT, "app", dir);
      for (const full of walkTs(fullDir)) {
        findings.push(
          ...lintUiLayerSource(
            relative(ROOT, full),
            readFileSync(full, "utf8"),
          ),
        );
      }
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("keeps src/server/ headless and enforces safe sanitized subprocesses", () => {
    const findings: LintFinding[] = [];
    for (const full of walkTs(join(SRC_ROOT, "server"))) {
      findings.push(
        ...lintServerBoundarySource(
          relative(ROOT, full),
          readFileSync(full, "utf8"),
        ),
      );
    }
    expect(findings.map(formatFinding)).toEqual([]);
  });

  it("forbids new direct @radix-ui/react-* imports in feature code", () => {
    const filesWithRadix = new Set<string>();
    const unexpected: LintFinding[] = [];

    for (const full of walkTs(join(SRC_ROOT, "app"))) {
      const file = relative(ROOT, full).replace(/\\/g, "/");
      const hits = lintDirectRadixImports(file, readFileSync(full, "utf8"));
      if (hits.length > 0) {
        filesWithRadix.add(file);
        if (!ALLOWED_DIRECT_RADIX_FILES.has(file)) unexpected.push(...hits);
      }
    }

    const stale = [...ALLOWED_DIRECT_RADIX_FILES]
      .filter((file) => !filesWithRadix.has(file))
      .sort();

    expect(unexpected.map(formatFinding)).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("forbids new zero-consumer runtime exports in layout/, primitives/, and kits/", () => {
    const program = getTsProgram();
    const checker = program.getTypeChecker();

    const layerFiles = [
      ...walkTs(join(SRC_ROOT, "app/layout")),
      ...walkTs(join(SRC_ROOT, "app/primitives")),
      ...walkTs(join(SRC_ROOT, "app/kits")),
    ].map((full) => relative(ROOT, full).replace(/\\/g, "/"));

    const sharedExports = new Map<string, ts.Symbol>();
    for (const rel of layerFiles) {
      if (rel.endsWith("/index.ts")) continue;
      const sf = program.getSourceFile(join(ROOT, rel));
      if (!sf) continue;
      const modSym = checker.getSymbolAtLocation(sf);
      if (!modSym) continue;
      for (const sym of checker.getExportsOfModule(modSym)) {
        const target =
          sym.flags & ts.SymbolFlags.Alias
            ? checker.getAliasedSymbol(sym)
            : sym;
        const isValue = Boolean(
          target.flags &
          (ts.SymbolFlags.Value |
            ts.SymbolFlags.Function |
            ts.SymbolFlags.Variable |
            ts.SymbolFlags.Class |
            ts.SymbolFlags.Enum),
        );
        if (isValue) sharedExports.set(`${rel}::${sym.name}`, target);
      }
    }

    const usedTargets = new Set<ts.Symbol>();
    for (const sf of program.getSourceFiles()) {
      const rel = relative(ROOT, sf.fileName).replace(/\\/g, "/");
      if (!rel.startsWith("src/app/") || sf.isDeclarationFile) continue;
      if (
        rel.startsWith("src/app/layout/") ||
        rel.startsWith("src/app/primitives/") ||
        rel.startsWith("src/app/kits/")
      ) {
        continue;
      }
      const visit = (node: ts.Node) => {
        if (ts.isImportSpecifier(node) && !node.isTypeOnly) {
          const impDecl = node.parent?.parent?.parent;
          if (
            impDecl &&
            ts.isImportDeclaration(impDecl) &&
            !impDecl.importClause?.isTypeOnly
          ) {
            const sym = checker.getSymbolAtLocation(node.name);
            if (sym) {
              usedTargets.add(
                sym.flags & ts.SymbolFlags.Alias
                  ? checker.getAliasedSymbol(sym)
                  : sym,
              );
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    const zeroConsumer = new Set<string>();
    for (const [key, target] of sharedExports) {
      if (!usedTargets.has(target)) zeroConsumer.add(key);
    }

    const unexpected = [...zeroConsumer]
      .filter((key) => !ALLOWED_ZERO_CONSUMER_SHARED_EXPORTS.has(key))
      .sort();
    const stale = [...ALLOWED_ZERO_CONSUMER_SHARED_EXPORTS]
      .filter((key) => !zeroConsumer.has(key))
      .sort();

    expect(unexpected).toEqual([]);
    expect(stale).toEqual([]);
  }, 30_000);

  it("requires new shared component exports in layout/, primitives/, and kits/ to appear in gallery/examples/", () => {
    const program = getTsProgram();
    const checker = program.getTypeChecker();
    const galleryDir = join(ROOT, "gallery/examples");
    const gallerySource = readdirSync(galleryDir)
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => readFileSync(join(galleryDir, name), "utf8"))
      .join("\n");

    const barrels = [
      "src/app/layout/index.ts",
      "src/app/primitives/index.ts",
      "src/app/kits/code/index.ts",
      "src/app/kits/cards/index.ts",
    ];
    const missing = new Set<string>();

    for (const barrel of barrels) {
      const sf = program.getSourceFile(join(ROOT, barrel));
      if (!sf) continue;
      const modSym = checker.getSymbolAtLocation(sf);
      if (!modSym) continue;
      for (const sym of checker.getExportsOfModule(modSym)) {
        if (!/^[A-Z][a-z]/.test(sym.name)) continue;
        const target =
          sym.flags & ts.SymbolFlags.Alias
            ? checker.getAliasedSymbol(sym)
            : sym;
        const isValue = Boolean(
          target.flags &
          (ts.SymbolFlags.Value |
            ts.SymbolFlags.Function |
            ts.SymbolFlags.Variable |
            ts.SymbolFlags.Class),
        );
        if (!isValue) continue;
        if (!new RegExp(`\\b${sym.name}\\b`).test(gallerySource)) {
          missing.add(`${barrel}::${sym.name}`);
        }
      }
    }

    const unexpected = [...missing]
      .filter((key) => !ALLOWED_GALLERY_GAPS.has(key))
      .sort();
    const stale = [...ALLOWED_GALLERY_GAPS]
      .filter((key) => !missing.has(key))
      .sort();

    expect(unexpected).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("catches each kind of module-boundary and subprocess violation", () => {
    expect(
      lintStreamDeckSource(
        "src/domain/streamDeck.ts",
        'import { foo } from "./foo.ts";\nexport { bar } from "./bar.ts";',
      ).map((f) => f.snippet),
    ).toEqual(["./foo.ts", "./bar.ts"]);

    expect(
      lintDomainSource(
        "src/domain/example.ts",
        [
          'import { readFileSync } from "node:fs";',
          'import { db } from "../server/db.ts";',
          'import React from "react";',
        ].join("\n"),
      ).map((f) => f.snippet),
    ).toEqual(["node:fs", "../server/db.ts", "react"]);

    expect(
      lintAppBoundarySource(
        "src/app/example.tsx",
        [
          'import { execFile } from "node:child_process";',
          'import Database from "better-sqlite3";',
          'import { WorkstreamsDb } from "../server/db.ts";',
        ].join("\n"),
      ).map((f) => f.snippet),
    ).toEqual(["node:child_process", "better-sqlite3", "../server/db.ts"]);

    expect(
      lintUiLayerSource(
        "src/app/primitives/Example.tsx",
        [
          'import { Row } from "../sidebar/Row.tsx";',
          'import { Diffstat } from "../kits/code/Diffstat.tsx";',
        ].join("\n"),
      ).map((f) => f.snippet),
    ).toEqual(["../sidebar/Row.tsx", "../kits/code/Diffstat.tsx"]);

    expect(
      lintUiLayerSource(
        "src/app/layout/Example.tsx",
        'import { Badge } from "../primitives/Badge.tsx";',
      ).map((f) => f.snippet),
    ).toEqual(["../primitives/Badge.tsx"]);

    expect(
      lintDirectRadixImports(
        "src/app/page/Example.tsx",
        'import * as Tooltip from "@radix-ui/react-tooltip";',
      ).map((f) => f.snippet),
    ).toEqual(["@radix-ui/react-tooltip"]);

    expect(
      lintDirectRadixImports(
        "src/app/primitives/Example.tsx",
        'import * as Dialog from "@radix-ui/react-dialog";',
      ),
    ).toEqual([]);

    expect(
      lintServerBoundarySource(
        "src/server/example.ts",
        [
          'import { useState } from "react";',
          'import { Page } from "../app/page/Page.tsx";',
          'import { exec, execSync } from "node:child_process";',
        ].join("\n"),
      ).map((f) => f.rule),
    ).toEqual([
      "src/server/ must not import React or browser UI libraries",
      "src/server/ must not import React .tsx modules from src/app/",
      "use execFile/execFileSync/spawn instead of shell-spawning exec/execSync",
      "src/server/ subprocesses must sanitize env with experimental_sanitizeInheritedChildProcessEnv",
    ]);
  });

  it("allows valid domain, app, server, and sanitized subprocess imports", () => {
    expect(
      lintDomainSource(
        "src/domain/example.ts",
        'import { z } from "zod";\nimport { other } from "./other.ts";',
      ),
    ).toEqual([]);

    expect(
      lintAppBoundarySource(
        "src/app/example.tsx",
        [
          'import type { RpcContract } from "../server/contract.ts";',
          'import { PR_APPROVAL_RENDERER_ID } from "../server/prApproval/contracts.ts";',
          'import { questionResultRecord } from "../server/questions/history.ts";',
        ].join("\n"),
      ),
    ).toEqual([]);

    expect(
      lintServerBoundarySource(
        "src/server/example.ts",
        [
          'import { execFile } from "node:child_process";',
          'import { experimental_sanitizeInheritedChildProcessEnv as sanitizeEnv } from "@get-bb/plugin-sdk/host";',
          'import { formatMoney } from "../app/usage/format.ts";',
          "void execFile; void sanitizeEnv; void formatMoney;",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});
