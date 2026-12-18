import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  CROP_ICON,
  GIT_COMMIT_ICON,
  PULL_REQUEST_ICON,
  SPARKLES_ICON,
  TAG_ICON,
  TRACE_ICON,
  WATCH_ICON,
  WORKSTREAM_ICON,
} from "../../src/app/workstream-icon.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = JSON.parse(
  readFileSync(resolve(root, "package.json"), "utf8"),
);
const declared: Record<string, string> =
  manifest.bb.branding.experimental_icons;

describe("the plugin's declared icons", () => {
  // BB draws an icon name it doesn't know as a lightning bolt, so every name
  // the UI uses for a Workstreams object must be declared in the manifest.
  it.each([
    ["workstream", WORKSTREAM_ICON],
    ["tag", TAG_ICON],
    ["sparkles", SPARKLES_ICON],
    ["pr-open", PULL_REQUEST_ICON.open],
    ["pr-draft", PULL_REQUEST_ICON.draft],
    ["pr-merged", PULL_REQUEST_ICON.merged],
    ["pr-closed", PULL_REQUEST_ICON.closed],
    ["git-commit", GIT_COMMIT_ICON],
    ["crop", CROP_ICON],
    ["trace", TRACE_ICON],
    ["watch", WATCH_ICON],
  ])("declares %s under the name the UI uses", (key, name) => {
    expect(name).toBe(`workstreams/${key}`);
    expect(declared[key]).toBeTruthy();
  });

  it("ships a themable SVG for every declared icon", () => {
    for (const path of Object.values(declared)) {
      const file = resolve(root, path);
      expect(existsSync(file), path).toBe(true);
      const svg = readFileSync(file, "utf8");
      expect(svg, path).toContain("<svg");
      // Drawn in the surrounding text color, not a fixed one.
      expect(svg, path).toContain("currentColor");
      expect(svg, path).not.toMatch(/(?:stroke|fill)="#[0-9a-f]{3,8}"/i);
    }
  });
});

/**
 * Names of BB's own icons that have been seen drawing correctly in the running
 * app. BB draws any other name as a lightning bolt, silently, so a literal
 * `<Icon name>` must be one of these or a declared plugin icon. Add a name
 * here only after seeing it render in BB.
 */
const VERIFIED_BB_ICONS = new Set([
  "Archive",
  "Beaker",
  "ArrowRight",
  "ArrowTurnBackward",
  "ArrowUp",
  "Bug",
  "Check",
  "ChevronDown",
  "ChevronLeft",
  "ChevronRight",
  "Close",
  "Copy",
  "Edit",
  "ExternalLink",
  "Loading",
  "MoreHorizontal",
  "Pin",
  "Plus",
  "Search",
  "Spinner",
  "UserRound",
  "X",
]);

const DECLARED_PLUGIN_ICONS = new Set(
  Object.keys(declared).map((key) => `workstreams/${key}`),
);

function resolveStringLiteralValues(
  type: ts.Type,
  checker: ts.TypeChecker,
): string[] {
  if (type.isStringLiteral()) return [type.value];
  if (type.isUnion()) {
    return type.types.flatMap((member) =>
      resolveStringLiteralValues(member, checker),
    );
  }
  if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) return [];
  return [`<non-literal: ${checker.typeToString(type)}>`];
}

function collectIconFindings(
  sf: ts.SourceFile,
  file: string,
  checker: ts.TypeChecker,
): string[] {
  const issues: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(sf) === "Icon") {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr)) continue;
          const attrName = attr.name.getText(sf);
          if (attrName !== "name" && attrName !== "fallback") continue;

          let values: string[] = [];
          if (attr.initializer && ts.isStringLiteral(attr.initializer)) {
            values = [attr.initializer.text];
          } else if (
            attr.initializer &&
            ts.isJsxExpression(attr.initializer) &&
            attr.initializer.expression
          ) {
            values = resolveStringLiteralValues(
              checker.getTypeAtLocation(attr.initializer.expression),
              checker,
            );
          }

          for (const value of values) {
            if (
              !VERIFIED_BB_ICONS.has(value) &&
              !DECLARED_PLUGIN_ICONS.has(value)
            ) {
              issues.push(`${file} ${attrName}=${value}`);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return issues;
}

/**
 * Pre-existing unverified or widened-string `<Icon>` expressions exposed when
 * icon verification upgraded from literal regex to TypeScript type-checking.
 * Every entry must still match so this list can only shrink.
 */
const ALLOWED_ICON_ISSUES = new Set([
  "src/app/debug/DebugPromptDialog.tsx name=<non-literal: string>",
  "src/app/debug/DebugTriggerButton.tsx name=<non-literal: string>",
  "src/app/debug/Inspector.tsx name=ArrowReloadHorizontal",
  "src/app/kits/cards/AttachmentChipList.tsx name=Image",
  "src/app/kits/cards/AttachmentChipList.tsx name=Paperclip",
  "src/app/page/queue/Queue.tsx name=<non-literal: string>",
  "src/app/page/queue/QueueItem.tsx fallback=CornerDownLeft",
  "src/app/search/ThreadSearchDialog.tsx name=<non-literal: string>",
  "src/app/sidebar/Row.tsx name=<non-literal: string>",
]);

function createAppProgram(): ts.Program {
  const configPath = ts.findConfigFile(
    root,
    ts.sys.fileExists,
    "tsconfig.json",
  );
  if (!configPath) throw new Error("tsconfig.json not found");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
  return ts.createProgram(parsed.fileNames, parsed.options);
}

describe("icon names in the UI", () => {
  it("resolves every <Icon name/fallback> expression to a verified BB or declared plugin icon", () => {
    const program = createAppProgram();
    const checker = program.getTypeChecker();
    const found = new Set<string>();

    for (const sf of program.getSourceFiles()) {
      const rel = relative(root, sf.fileName).replace(/\\/g, "/");
      if (!rel.startsWith("src/app/") || sf.isDeclarationFile) continue;
      for (const issue of collectIconFindings(sf, rel, checker)) {
        found.add(issue);
      }
    }

    const unexpected = [...found]
      .filter((issue) => !ALLOWED_ICON_ISSUES.has(issue))
      .sort();
    const stale = [...ALLOWED_ICON_ISSUES]
      .filter((issue) => !found.has(issue))
      .sort();

    expect(unexpected).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("catches unverified literals, dynamic ternaries, fallback props, and widened strings", () => {
    const virtualFile = resolve(root, "src/app/__virtual_icon_check__.tsx");
    const sample = [
      "declare function Icon(props: { name: string; fallback?: string }): null;",
      'const PLUGIN_ICON = "workstreams/watch" as const;',
      "function Sample({ ok, dyn }: { ok: boolean; dyn: string }) {",
      "  return [",
      '    <Icon name="Check" />,',
      "    <Icon name={PLUGIN_ICON} />,",
      '    <Icon name="BadLiteral" />,',
      '    <Icon name={ok ? "Check" : "BadTernary"} />,',
      '    <Icon name="Check" fallback="BadFallback" />,',
      "    <Icon name={dyn} />,",
      "  ];",
      "}",
      "void Sample;",
    ].join("\n");

    const compilerOptions: ts.CompilerOptions = {
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      noLib: true,
      strict: true,
    };
    const host = ts.createCompilerHost(compilerOptions);
    const origGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion) => {
      if (resolve(fileName) === virtualFile) {
        return ts.createSourceFile(
          fileName,
          sample,
          languageVersion,
          true,
          ts.ScriptKind.TSX,
        );
      }
      return origGetSourceFile(fileName, languageVersion);
    };
    const program = ts.createProgram([virtualFile], compilerOptions, host);
    const sf = program.getSourceFile(virtualFile)!;
    const issues = collectIconFindings(
      sf,
      "src/app/__virtual_icon_check__.tsx",
      program.getTypeChecker(),
    );

    expect(issues).toEqual([
      "src/app/__virtual_icon_check__.tsx name=BadLiteral",
      "src/app/__virtual_icon_check__.tsx name=BadTernary",
      "src/app/__virtual_icon_check__.tsx fallback=BadFallback",
      "src/app/__virtual_icon_check__.tsx name=<non-literal: string>",
    ]);
  });
});
