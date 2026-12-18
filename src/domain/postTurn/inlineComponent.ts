/**
 * Parser, normalizer, and validator for inline enhanced-response components
 * emitted inside assistant Markdown code fences (such as `ws-checks`,
 * `ws-findings`, `ws-rows`, `ws-comparison`, `ws-decisions`, `ws-plan`, or
 * generic `ws` / `workstreams` blocks).
 *
 * Every prose field accepts plain inline Markdown strings (code spans, bold,
 * italic, file/URL links, bare PR URLs, `@thread:<id>`, and commit hashes) and
 * is normalized into typed `RichText` spans before passing through
 * `validateDocument`, enforcing the exact same security and structural
 * invariants as Presenter-mode documents.
 */
import {
  ENHANCED_RESPONSE_VERSION,
  DOCUMENT_VERSION,
  isEnhancedResponseDocument,
  isPlanDocument,
  plainText,
  validateDocument,
  type CheckResult,
  type EnhancedResponseModule,
  type Plan,
  type RichText,
  type TextSpan,
} from "./document.ts";
import { parseInlineMarkdown } from "./inlineMarkdown.ts";
import {
  extractPullRequestUrls,
  parseExactPullRequestReferenceUrl,
  splitPullRequestMentions,
  type PullRequestReference,
} from "../pullRequestMentions.ts";

const LANGUAGE_TO_TYPE: Readonly<Record<string, string>> = {
  "ws-checks": "checks",
  "ws-findings": "findings",
  "ws-rows": "rows",
  "ws-comparison": "comparison",
  "ws-decisions": "decisions",
  "ws-excerpt": "excerpt",
  "ws-caveat": "caveat",
  "ws-review": "review",
  "ws-discussion": "discussion",
  "ws-list": "list",
  "ws-links": "links",
  "ws-prose": "prose",
  "ws-slack": "slack",
  "ws-pr": "pull_request",
  "ws-plan": "plan",
};

const TYPE_TO_LABEL: Readonly<Record<string, string>> = {
  checks: "Checks",
  findings: "Findings",
  rows: "Details",
  comparison: "Comparison",
  decisions: "Decisions",
  excerpt: "Excerpt",
  caveat: "Caveat",
  review: "Review steps",
  discussion: "Discussion",
  list: "List",
  links: "Links",
  prose: "Section",
  slack: "Slack",
  pull_request: "Pull request",
  plan: "Plan",
};

/** Code-fence info-string languages claimed by Workstreams' inline renderer. */
export const INLINE_COMPONENT_LANGUAGES = [
  "ws",
  "workstreams",
  ...Object.keys(LANGUAGE_TO_TYPE),
] as const;

export type InlineComponent =
  | { kind: "modules"; modules: EnhancedResponseModule[] }
  | { kind: "plan"; plan: Plan };

export type InlineComponentParseResult =
  { ok: true; component: InlineComponent } | { ok: false; error: string };

const STREAMING_TYPE_RE = /"type"\s*:\s*"([a-z_]+)"/;

/** Human-readable component label for streaming placeholders and accessibility. */
export function inlineComponentLabel(language: string, code = ""): string {
  const normalizedLang = language.trim().toLowerCase();
  const mapped = LANGUAGE_TO_TYPE[normalizedLang];
  if (mapped) return TYPE_TO_LABEL[mapped] ?? "Component";
  const match = STREAMING_TYPE_RE.exec(code);
  if (match?.[1] && TYPE_TO_LABEL[match[1]]) {
    return TYPE_TO_LABEL[match[1]]!;
  }
  return "Component";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstArray(
  record: Record<string, unknown>,
  ...keys: readonly string[]
): unknown[] | undefined {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return undefined;
}

function optString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optRawString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.length > 0 ? value : undefined;
}

function optBool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function optPosInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1
    ? value
    : undefined;
}

function optNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function parseRichTextWithPrs(
  raw: string,
  knownPrs?: readonly PullRequestReference[],
): RichText {
  const parsed = parseInlineMarkdown(raw);
  const spans: TextSpan[] = typeof parsed === "string" ? [parsed] : parsed;
  const scope = knownPrs?.length ? { scoped: knownPrs } : undefined;
  const out: TextSpan[] = [];
  let changed = false;
  for (const span of spans) {
    if (typeof span !== "string") {
      out.push(span);
      continue;
    }
    const parts = splitPullRequestMentions(span, scope);
    if (parts.length === 1 && typeof parts[0] === "string") {
      out.push(span);
      continue;
    }
    changed = true;
    for (const part of parts) {
      if (typeof part === "string") {
        if (part) out.push(part);
      } else {
        out.push({ url: part.pr.url, label: part.pr.ref });
      }
    }
  }
  if (!changed) return parsed;
  if (out.length === 0) return "";
  if (out.length === 1 && typeof out[0] === "string") return out[0];
  return out;
}

function parseRich(
  value: unknown,
  prs?: readonly PullRequestReference[],
): RichText | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? parseRichTextWithPrs(trimmed, prs) : undefined;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value as RichText;
  }
  return undefined;
}

/** Preserves internal newlines/indentation inside quote paragraphs. */
function parseRichPreserve(
  value: unknown,
  prs?: readonly PullRequestReference[],
): RichText | undefined {
  if (typeof value === "string") {
    return value.trim().length > 0
      ? parseRichTextWithPrs(value, prs)
      : undefined;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value as RichText;
  }
  return undefined;
}

const HASH_LINE = /^(.*)#L(\d+)(?:-L?(\d+))?$/;
const COLON_LINE = /^(.*):(\d+)(?:-(\d+))?$/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function splitFileTarget(raw: string): {
  file: string;
  line?: number;
  endLine?: number;
} {
  let file = raw.trim();
  let line: number | undefined;
  let endLine: number | undefined;
  const hashMatch = HASH_LINE.exec(file);
  if (hashMatch?.[1]) {
    file = hashMatch[1];
    line = Number(hashMatch[2]);
    if (hashMatch[3]) endLine = Number(hashMatch[3]);
  } else {
    const colonMatch = COLON_LINE.exec(file);
    if (colonMatch?.[1] && !colonMatch[1].endsWith("/")) {
      file = colonMatch[1];
      line = Number(colonMatch[2]);
      if (colonMatch[3]) endLine = Number(colonMatch[3]);
    }
  }
  return {
    file,
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

function normalizeLocation(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (!trimmed.includes("://") && COLON_LINE.test(trimmed)) {
      return splitFileTarget(trimmed);
    }
    if (URL_SCHEME.test(trimmed)) {
      const pr = parseExactPullRequestReferenceUrl(trimmed);
      return { url: trimmed, label: pr?.ref ?? trimmed };
    }
    return splitFileTarget(trimmed);
  }
  if (!isRecord(value)) return undefined;
  const url = optString(value.url);
  if (url) {
    const pr = parseExactPullRequestReferenceUrl(url);
    return { url, label: optString(value.label) ?? pr?.ref ?? url };
  }
  const rawFile = optString(value.file) ?? optString(value.path);
  if (rawFile) {
    const split = splitFileTarget(rawFile);
    const label = optString(value.label);
    const line = optPosInt(value.line) ?? split.line;
    const endLine = optPosInt(value.endLine) ?? split.endLine;
    return {
      file: split.file,
      ...(label ? { label } : {}),
      ...(line !== undefined ? { line } : {}),
      ...(endLine !== undefined ? { endLine } : {}),
    };
  }
  const location = optString(value.location);
  if (location) {
    const label = optString(value.label);
    if (
      URL_SCHEME.test(location) &&
      !(!location.includes("://") && COLON_LINE.test(location))
    ) {
      const pr = parseExactPullRequestReferenceUrl(location);
      return { url: location, label: label ?? pr?.ref ?? location };
    }
    const split = splitFileTarget(location);
    return {
      ...split,
      ...(label ? { label } : {}),
    };
  }
  return undefined;
}

function normalizeLinkItem(value: unknown): unknown {
  if (typeof value === "string") {
    const loc = normalizeLocation(value);
    if (!isRecord(loc)) return undefined;
    if (typeof loc.url === "string") return loc;
    if (typeof loc.file === "string") {
      return {
        ...loc,
        label: typeof loc.label === "string" ? loc.label : loc.file,
      };
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const loc = normalizeLocation(value);
  if (!isRecord(loc)) return undefined;
  if (typeof loc.url === "string") return loc;
  if (typeof loc.file === "string") {
    return {
      ...loc,
      label: optString(value.label) ?? loc.file,
    };
  }
  return undefined;
}

function normalizeRowItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (!isRecord(value)) return undefined;
  const label = parseRich(value.label, prs);
  const text = parseRich(value.text ?? value.value, prs);
  if (label === undefined || text === undefined) return undefined;
  const detail = parseRich(value.detail, prs);
  return {
    label,
    text,
    ...(detail !== undefined ? { detail } : {}),
  };
}

function normalizeListItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (typeof value === "string" || Array.isArray(value)) {
    return parseRich(value, prs);
  }
  if (!isRecord(value)) return undefined;
  const text = parseRich(value.text, prs);
  if (text === undefined) return undefined;
  const detail = parseRich(value.detail, prs);
  return detail !== undefined ? { text, detail } : text;
}

function normalizeProseBlock(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (typeof value === "string") {
    const text = parseRich(value, prs);
    return text !== undefined ? { type: "paragraph", text } : undefined;
  }
  if (!isRecord(value)) return undefined;
  if (value.type === "paragraph") {
    const text = parseRich(value.text, prs);
    return text !== undefined ? { type: "paragraph", text } : undefined;
  }
  if (value.type === "list") {
    const items = Array.isArray(value.items)
      ? value.items
          .map((item) => normalizeListItem(item, prs))
          .filter((item) => item !== undefined)
      : [];
    if (items.length === 0) return undefined;
    const ordered = optBool(value.ordered);
    return {
      type: "list",
      ...(ordered !== undefined ? { ordered } : {}),
      items,
    };
  }
  return undefined;
}

const CHECK_RESULT_ALIASES: Readonly<Record<string, CheckResult>> = {
  passed: "passed",
  pass: "passed",
  ok: "passed",
  green: "passed",
  failed: "failed",
  fail: "failed",
  error: "failed",
  red: "failed",
  skipped: "skipped",
  skip: "skipped",
  blocked: "blocked",
  untested: "untested",
  pending: "untested",
  not_run: "untested",
};

function normalizeCheckResult(value: unknown): CheckResult | undefined {
  if (typeof value !== "string") return undefined;
  return CHECK_RESULT_ALIASES[value.trim().toLowerCase()];
}

function normalizeExcerpt(
  raw: Record<string, unknown>,
  prs?: readonly PullRequestReference[],
): Record<string, unknown> {
  const before = typeof raw.before === "string" ? raw.before : undefined;
  const after = typeof raw.after === "string" ? raw.after : undefined;
  const code = optRawString(raw.code);
  const rawParagraphs = Array.isArray(raw.paragraphs)
    ? raw.paragraphs
        .map((p) => parseRichPreserve(p, prs))
        .filter((p): p is RichText => p !== undefined)
    : typeof raw.text === "string"
      ? raw.text
          .split(/\r?\n\s*\r?\n/)
          .map((p) => parseRichPreserve(p, prs))
          .filter((p): p is RichText => p !== undefined)
      : undefined;

  const inferredFormat =
    optString(raw.format) ??
    (before !== undefined || after !== undefined
      ? "diff"
      : rawParagraphs && rawParagraphs.length > 0
        ? "quote"
        : "code");

  const source = normalizeLocation(raw.source);
  const fallbackLabel =
    isRecord(source) && typeof source.file === "string"
      ? source.file
      : (optString(raw.language) ??
        (inferredFormat === "diff"
          ? "Diff"
          : inferredFormat === "quote"
            ? "Quote"
            : "Code"));
  const label = parseRich(raw.label, prs) ?? fallbackLabel;
  const language = optString(raw.language);
  const startLine = optPosInt(raw.startLine);
  const collapsed = optBool(raw.collapsed);
  const annotations = Array.isArray(raw.annotations)
    ? raw.annotations
        .map((ann) => {
          if (!isRecord(ann)) return undefined;
          const line = optPosInt(ann.line);
          const text = parseRich(ann.text, prs);
          if (line === undefined || text === undefined) return undefined;
          const endLine = optPosInt(ann.endLine);
          const tone = optString(ann.tone);
          return {
            line,
            ...(endLine !== undefined ? { endLine } : {}),
            ...(tone ? { tone } : {}),
            text,
          };
        })
        .filter((ann) => ann !== undefined)
    : undefined;

  return {
    type: "excerpt",
    format: inferredFormat,
    label,
    ...(language ? { language } : {}),
    ...(startLine !== undefined ? { startLine } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(rawParagraphs && rawParagraphs.length > 0
      ? { paragraphs: rawParagraphs }
      : {}),
    ...(annotations && annotations.length > 0 ? { annotations } : {}),
    ...(source ? { source } : {}),
    ...(collapsed !== undefined ? { collapsed } : {}),
  };
}

function normalizeFindingBlock(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (!isRecord(value)) return undefined;
  switch (value.type) {
    case "excerpt":
      return normalizeExcerpt(value, prs);
    case "paragraph": {
      const title = parseRich(value.title, prs);
      const text = parseRich(value.text, prs);
      if (text === undefined) return undefined;
      return {
        type: "paragraph",
        ...(title !== undefined ? { title } : {}),
        text,
      };
    }
    case "list": {
      const title = parseRich(value.title, prs);
      const ordered = optBool(value.ordered);
      const items = Array.isArray(value.items)
        ? value.items
            .map((item) => normalizeListItem(item, prs))
            .filter((item) => item !== undefined)
        : [];
      if (items.length === 0) return undefined;
      return {
        type: "list",
        ...(title !== undefined ? { title } : {}),
        ...(ordered !== undefined ? { ordered } : {}),
        items,
      };
    }
    case "rows": {
      const title = parseRich(value.title, prs);
      const rawItems = firstArray(value, "items", "rows");
      const items = rawItems
        ? rawItems
            .map((item) => normalizeRowItem(item, prs))
            .filter((item) => item !== undefined)
        : [];
      if (items.length === 0) return undefined;
      return {
        type: "rows",
        ...(title !== undefined ? { title } : {}),
        items,
      };
    }
    default:
      return value;
  }
}

function normalizeFindingItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (!isRecord(value)) return undefined;
  const kind = optString(value.kind) ?? "note";
  const severity = optString(value.severity);
  const label = optString(value.label);
  const summary = parseRich(value.summary, prs);
  if (summary === undefined) return undefined;
  const glance = parseRich(value.glance, prs);
  const detail = parseRich(value.detail, prs);
  const action = parseRich(value.action, prs);
  const blocks = Array.isArray(value.blocks)
    ? value.blocks
        .map((b) => normalizeFindingBlock(b, prs))
        .filter((b) => b !== undefined)
    : undefined;
  const rawSources = Array.isArray(value.sources)
    ? value.sources
    : value.source !== undefined
      ? [value.source]
      : undefined;
  const sources = rawSources
    ?.map((s) => normalizeLocation(s))
    .filter((s) => s !== undefined);

  let verification: Record<string, unknown> | undefined;
  if (isRecord(value.verification)) {
    const flag = optString(value.verification.flag);
    const note = parseRich(value.verification.note, prs);
    const vSummary = optString(value.verification.summary);
    const proof = parseRich(value.verification.proof, prs);
    if (
      flag !== undefined ||
      note !== undefined ||
      vSummary !== undefined ||
      proof !== undefined
    ) {
      verification = {
        ...(flag ? { flag } : {}),
        ...(note !== undefined ? { note } : {}),
        ...(vSummary ? { summary: vSummary } : {}),
        ...(proof !== undefined ? { proof } : {}),
      };
    }
  }

  return {
    kind,
    ...(severity ? { severity } : {}),
    ...(label ? { label } : {}),
    summary,
    ...(glance !== undefined ? { glance } : {}),
    ...(detail !== undefined ? { detail } : {}),
    ...(blocks && blocks.length > 0 ? { blocks } : {}),
    ...(action !== undefined ? { action } : {}),
    ...(sources && sources.length > 0 ? { sources } : {}),
    ...(verification ? { verification } : {}),
  };
}

function normalizeFindingSection(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (!isRecord(value)) return undefined;
  const title = parseRich(value.title, prs);
  const severity = optString(value.severity);
  const ordered = optBool(value.ordered);
  const rawItems = firstArray(value, "items", "findings");
  const items = rawItems
    ? rawItems
        .map((item) => normalizeFindingItem(item, prs))
        .filter((item) => item !== undefined)
    : undefined;
  const groups = Array.isArray(value.groups)
    ? value.groups
        .map((group) => {
          if (!isRecord(group)) return undefined;
          const gTitle = parseRich(group.title, prs);
          const gSummary = parseRich(group.summary, prs);
          const collapsed = optBool(group.collapsed);
          const rawGroupItems = firstArray(group, "items", "findings");
          const gItems = rawGroupItems
            ? rawGroupItems
                .map((item) => normalizeFindingItem(item, prs))
                .filter((item) => item !== undefined)
            : [];
          if (gTitle === undefined || gItems.length === 0) return undefined;
          return {
            title: gTitle,
            ...(gSummary !== undefined ? { summary: gSummary } : {}),
            ...(collapsed !== undefined ? { collapsed } : {}),
            items: gItems,
          };
        })
        .filter((group) => group !== undefined)
    : undefined;
  return {
    ...(title !== undefined ? { title } : {}),
    ...(severity ? { severity } : {}),
    ...(ordered !== undefined ? { ordered } : {}),
    ...(items && items.length > 0 ? { items } : {}),
    ...(groups && groups.length > 0 ? { groups } : {}),
  };
}

function normalizeModule(
  raw: Record<string, unknown>,
  inferredType: string | undefined,
  prs?: readonly PullRequestReference[],
): { ok: true; module: unknown } | { ok: false; error: string } {
  const type = optString(raw.type) ?? inferredType;
  if (!type) {
    return { ok: false, error: 'Missing component "type" field.' };
  }
  if (type === "images") {
    return {
      ok: false,
      error: "Inline images use standard Markdown ![alt](path).",
    };
  }

  switch (type) {
    case "prose": {
      const title = parseRich(raw.title, prs);
      const rawBlocks = firstArray(raw, "blocks", "paragraphs");
      const blocks = rawBlocks
        ? rawBlocks
            .map((b) => normalizeProseBlock(b, prs))
            .filter((b) => b !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "prose",
          ...(title !== undefined ? { title } : {}),
          blocks,
        },
      };
    }
    case "rows": {
      const title = parseRich(raw.title, prs);
      const rawItems = firstArray(raw, "items", "rows");
      const items = rawItems
        ? rawItems
            .map((item) => normalizeRowItem(item, prs))
            .filter((item) => item !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "rows",
          ...(title !== undefined ? { title } : {}),
          items,
        },
      };
    }
    case "list": {
      const title = parseRich(raw.title, prs);
      const ordered = optBool(raw.ordered);
      const items = Array.isArray(raw.items)
        ? raw.items
            .map((item) => normalizeListItem(item, prs))
            .filter((item) => item !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "list",
          ...(title !== undefined ? { title } : {}),
          ...(ordered !== undefined ? { ordered } : {}),
          items,
        },
      };
    }
    case "checks": {
      const title = parseRich(raw.title, prs);
      const scope = parseRich(raw.scope, prs);
      const rawItems = firstArray(raw, "items", "checks");
      const items = rawItems
        ? rawItems
            .map((item) => {
              if (!isRecord(item)) return undefined;
              const name = parseRich(item.name, prs);
              const result = normalizeCheckResult(item.result ?? item.status);
              if (name === undefined || result === undefined) return undefined;
              const detail = parseRich(item.detail, prs);
              let totals: Record<string, number> | undefined;
              if (isRecord(item.totals)) {
                const passed = optNonNegInt(item.totals.passed);
                const failed = optNonNegInt(item.totals.failed);
                const skipped = optNonNegInt(item.totals.skipped);
                if (
                  passed !== undefined ||
                  failed !== undefined ||
                  skipped !== undefined
                ) {
                  totals = {
                    ...(passed !== undefined ? { passed } : {}),
                    ...(failed !== undefined ? { failed } : {}),
                    ...(skipped !== undefined ? { skipped } : {}),
                  };
                }
              }
              return {
                name,
                result,
                ...(detail !== undefined ? { detail } : {}),
                ...(totals ? { totals } : {}),
              };
            })
            .filter((item) => item !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "checks",
          ...(title !== undefined ? { title } : {}),
          ...(scope !== undefined ? { scope } : {}),
          items,
        },
      };
    }
    case "findings": {
      const flatItems = firstArray(raw, "items", "findings");
      const rawSections = Array.isArray(raw.sections)
        ? raw.sections
        : flatItems !== undefined || Array.isArray(raw.groups)
          ? [
              {
                title: raw.title,
                severity: raw.severity,
                ordered: raw.ordered,
                items: flatItems,
                groups: raw.groups,
              },
            ]
          : [];
      const sections = rawSections
        .map((s) => normalizeFindingSection(s, prs))
        .filter((s) => s !== undefined);
      let distribution: Record<string, number> | undefined;
      if (isRecord(raw.distribution)) {
        const high = optNonNegInt(raw.distribution.high);
        const medium = optNonNegInt(raw.distribution.medium);
        const low = optNonNegInt(raw.distribution.low);
        if (high !== undefined && medium !== undefined && low !== undefined) {
          distribution = { high, medium, low };
        }
      }
      const appendices = Array.isArray(raw.appendices)
        ? raw.appendices
            .map((app) => {
              if (!isRecord(app)) return undefined;
              const label = optString(app.label);
              if (!label) return undefined;
              const summary = parseRich(app.summary, prs);
              const items = Array.isArray(app.items)
                ? app.items
                    .map((it) => {
                      if (!isRecord(it)) return undefined;
                      const text = parseRich(it.text, prs);
                      if (text === undefined) return undefined;
                      const detail = parseRich(it.detail, prs);
                      const source = normalizeLocation(it.source);
                      return {
                        text,
                        ...(detail !== undefined ? { detail } : {}),
                        ...(source ? { source } : {}),
                      };
                    })
                    .filter((it) => it !== undefined)
                : undefined;
              const paragraphs = Array.isArray(app.paragraphs)
                ? app.paragraphs
                    .map((p) => parseRich(p, prs))
                    .filter((p): p is RichText => p !== undefined)
                : undefined;
              return {
                label,
                ...(summary !== undefined ? { summary } : {}),
                ...(items && items.length > 0 ? { items } : {}),
                ...(paragraphs && paragraphs.length > 0 ? { paragraphs } : {}),
              };
            })
            .filter((app) => app !== undefined)
        : undefined;
      return {
        ok: true,
        module: {
          type: "findings",
          ...(distribution ? { distribution } : {}),
          sections,
          ...(appendices && appendices.length > 0 ? { appendices } : {}),
        },
      };
    }
    case "comparison": {
      const title = parseRich(raw.title, prs);
      const columns = Array.isArray(raw.columns)
        ? raw.columns
            .map((c) => parseRich(c, prs))
            .filter((c): c is RichText => c !== undefined)
        : [];
      const rawRows = firstArray(raw, "rows", "items");
      const rows = rawRows
        ? rawRows
            .map((row) => {
              const rawCells = Array.isArray(row)
                ? row
                : isRecord(row) && Array.isArray(row.cells)
                  ? row.cells
                  : null;
              if (!rawCells) return undefined;
              const cells = rawCells.map((cell) =>
                typeof cell === "number" && Number.isFinite(cell)
                  ? cell
                  : (parseRich(cell, prs) ?? ""),
              );
              const recommended = isRecord(row)
                ? optBool(row.recommended)
                : undefined;
              return {
                cells,
                ...(recommended !== undefined ? { recommended } : {}),
              };
            })
            .filter((row) => row !== undefined)
        : [];
      const note = parseRich(raw.note, prs);
      return {
        ok: true,
        module: {
          type: "comparison",
          ...(title !== undefined ? { title } : {}),
          columns,
          rows,
          ...(note !== undefined ? { note } : {}),
        },
      };
    }
    case "excerpt":
      return { ok: true, module: normalizeExcerpt(raw, prs) };
    case "caveat": {
      const tone = optString(raw.tone) ?? "warning";
      const title = parseRich(raw.title, prs);
      const text = parseRich(raw.text, prs);
      return {
        ok: true,
        module: {
          type: "caveat",
          tone,
          ...(title !== undefined ? { title } : {}),
          text: text ?? "",
        },
      };
    }
    case "review": {
      const title = parseRich(raw.title, prs);
      const rawItems = firstArray(raw, "items", "steps");
      const items = rawItems
        ? rawItems
            .map((item) => parseRich(item, prs))
            .filter((item): item is RichText => item !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "review",
          ...(title !== undefined ? { title } : {}),
          items,
        },
      };
    }
    case "discussion": {
      const title = parseRich(raw.title, prs);
      const paragraphs = Array.isArray(raw.paragraphs)
        ? raw.paragraphs
            .map((p) => parseRich(p, prs))
            .filter((p): p is RichText => p !== undefined)
        : typeof raw.text === "string"
          ? raw.text
              .split(/\r?\n\s*\r?\n/)
              .map((p) => parseRich(p, prs))
              .filter((p): p is RichText => p !== undefined)
          : undefined;
      const rawItems = firstArray(raw, "items", "rows");
      const items = rawItems
        ? rawItems
            .map((item) => normalizeRowItem(item, prs))
            .filter((item) => item !== undefined)
        : undefined;
      return {
        ok: true,
        module: {
          type: "discussion",
          ...(title !== undefined ? { title } : {}),
          ...(paragraphs && paragraphs.length > 0 ? { paragraphs } : {}),
          ...(items && items.length > 0 ? { items } : {}),
        },
      };
    }
    case "decisions": {
      const title = parseRich(raw.title, prs);
      const intro = parseRich(raw.intro, prs);
      const rawItems =
        firstArray(raw, "items", "decisions") ??
        (raw.prompt !== undefined && Array.isArray(raw.options)
          ? [{ prompt: raw.prompt, options: raw.options }]
          : []);
      const items = rawItems
        .map((item) => {
          if (!isRecord(item)) return undefined;
          const prompt = parseRich(item.prompt, prs);
          const options = Array.isArray(item.options)
            ? item.options
                .map((opt) => {
                  if (!isRecord(opt)) return undefined;
                  const label = parseRich(opt.label, prs);
                  if (label === undefined) return undefined;
                  const description = parseRich(opt.description, prs);
                  const recommended = optBool(opt.recommended);
                  const replyText =
                    optString(opt.replyText) ?? plainText(label).trim();
                  return {
                    label,
                    ...(description !== undefined ? { description } : {}),
                    ...(recommended !== undefined ? { recommended } : {}),
                    replyText,
                  };
                })
                .filter((opt) => opt !== undefined)
            : [];
          if (prompt === undefined || options.length === 0) return undefined;
          return { prompt, options };
        })
        .filter((item) => item !== undefined);
      return {
        ok: true,
        module: {
          type: "decisions",
          ...(title !== undefined ? { title } : {}),
          ...(intro !== undefined ? { intro } : {}),
          items,
        },
      };
    }
    case "links": {
      const title = parseRich(raw.title, prs);
      const rawItems = firstArray(raw, "items", "links");
      const items = rawItems
        ? rawItems
            .map((item) => normalizeLinkItem(item))
            .filter((item) => item !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "links",
          ...(title !== undefined ? { title } : {}),
          items,
        },
      };
    }
    case "slack": {
      const channel = optString(raw.channel);
      const channelKind = optString(raw.channelKind);
      const isThread = optBool(raw.isThread);
      const url = optString(raw.url);
      const selfHandles = Array.isArray(raw.selfHandles)
        ? raw.selfHandles
            .map((h) => optString(h))
            .filter((h): h is string => h !== undefined)
        : undefined;
      const rawMessages = firstArray(raw, "messages", "items");
      const messages = rawMessages
        ? rawMessages
            .map((msg) => {
              if (!isRecord(msg)) return undefined;
              const author = optString(msg.author);
              const text = optString(msg.text);
              if (!author || !text) return undefined;
              const bot = optBool(msg.bot);
              const timestamp = optString(msg.timestamp);
              const msgUrl = optString(msg.url);
              const reply = optBool(msg.reply);
              return {
                author,
                ...(bot !== undefined ? { bot } : {}),
                ...(timestamp ? { timestamp } : {}),
                ...(msgUrl ? { url: msgUrl } : {}),
                ...(reply !== undefined ? { reply } : {}),
                text,
              };
            })
            .filter((msg) => msg !== undefined)
        : [];
      return {
        ok: true,
        module: {
          type: "slack",
          ...(channel ? { channel } : {}),
          ...(channelKind ? { channelKind } : {}),
          ...(isThread !== undefined ? { isThread } : {}),
          ...(url ? { url } : {}),
          ...(selfHandles && selfHandles.length > 0 ? { selfHandles } : {}),
          messages,
        },
      };
    }
    case "pull_request": {
      const repository = optString(raw.repository);
      const number = optPosInt(raw.number);
      const url = optString(raw.url);
      const title = optString(raw.title);
      const state = optString(raw.state);
      const author = optString(raw.author);
      const baseBranch = optString(raw.baseBranch);
      const headBranch = optString(raw.headBranch);
      const additions = optNonNegInt(raw.additions);
      const deletions = optNonNegInt(raw.deletions);
      const changedFiles = optNonNegInt(raw.changedFiles);
      const labels = Array.isArray(raw.labels)
        ? raw.labels
            .map((l) => optString(l))
            .filter((l): l is string => l !== undefined)
        : undefined;
      const createdAt = optString(raw.createdAt);
      const body = optString(raw.body);
      const collapsed = optBool(raw.collapsed);
      return {
        ok: true,
        module: {
          type: "pull_request",
          repository: repository ?? "",
          number: number ?? 0,
          url: url ?? "",
          title: title ?? "",
          ...(state ? { state } : {}),
          ...(author ? { author } : {}),
          ...(baseBranch ? { baseBranch } : {}),
          ...(headBranch ? { headBranch } : {}),
          ...(additions !== undefined ? { additions } : {}),
          ...(deletions !== undefined ? { deletions } : {}),
          ...(changedFiles !== undefined ? { changedFiles } : {}),
          ...(labels && labels.length > 0 ? { labels } : {}),
          ...(createdAt ? { createdAt } : {}),
          ...(body ? { body } : {}),
          ...(collapsed !== undefined ? { collapsed } : {}),
        },
      };
    }
    default:
      return { ok: false, error: `Unknown component type "${type}".` };
  }
}

function normalizePlan(
  raw: Record<string, unknown>,
  prs?: readonly PullRequestReference[],
): Record<string, unknown> {
  const source = isRecord(raw.plan) ? raw.plan : raw;
  const title = parseRich(source.title, prs);
  const summary = parseRich(source.summary, prs);
  const rawSteps = firstArray(source, "steps", "items");
  const steps = rawSteps
    ? rawSteps
        .map((step) => {
          if (typeof step === "string") {
            const t = parseRich(step, prs);
            return t !== undefined ? { title: t } : undefined;
          }
          if (!isRecord(step)) return undefined;
          const t = parseRich(step.title, prs);
          if (t === undefined) return undefined;
          const detail = parseRich(step.detail, prs);
          const blocks = Array.isArray(step.blocks)
            ? step.blocks
                .map((b) => normalizeProseBlock(b, prs))
                .filter((b) => b !== undefined)
            : undefined;
          return {
            title: t,
            ...(detail !== undefined ? { detail } : {}),
            ...(blocks && blocks.length > 0 ? { blocks } : {}),
          };
        })
        .filter((step) => step !== undefined)
    : [];
  const risks = Array.isArray(source.risks)
    ? source.risks
        .map((r) => parseRich(r, prs))
        .filter((r): r is RichText => r !== undefined)
    : undefined;
  const notes = Array.isArray(source.notes)
    ? source.notes
        .map((note) => {
          if (typeof note === "string") {
            const text = parseRich(note, prs);
            return text !== undefined ? { text } : undefined;
          }
          if (!isRecord(note)) return undefined;
          const text = parseRich(note.text, prs);
          if (text === undefined) return undefined;
          const label = parseRich(note.label, prs);
          return {
            ...(label !== undefined ? { label } : {}),
            text,
          };
        })
        .filter((note) => note !== undefined)
    : undefined;
  const replies = Array.isArray(source.replies)
    ? source.replies
        .map((r) => optString(r))
        .filter((r): r is string => r !== undefined)
    : undefined;

  return {
    title: title ?? "",
    ...(summary !== undefined ? { summary } : {}),
    steps,
    ...(risks && risks.length > 0 ? { risks } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
    ...(replies && replies.length > 0 ? { replies } : {}),
  };
}

/**
 * Parses and validates one Workstreams inline component code fence.
 *
 * Accepts per-component languages (`ws-checks`, `ws-findings`, …, `ws-plan`)
 * as well as generic `ws` / `workstreams` fences holding a module object, an
 * array of module objects, or a plan object.
 */
export function parseInlineComponent(
  language: string,
  code: string,
  knownPullRequests?: readonly PullRequestReference[],
): InlineComponentParseResult {
  const trimmed = code.trim();
  if (!trimmed) {
    return { ok: false, error: "Empty component block." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (cause) {
    return {
      ok: false,
      error: `Invalid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }

  const normalizedLang = language.trim().toLowerCase();
  const inferredType = LANGUAGE_TO_TYPE[normalizedLang];

  // Collect any canonical PR URLs embedded in the raw block so scoped mentions
  // (`owner/repo#N`) inside the same fence resolve automatically.
  const embeddedPrs = extractPullRequestUrls(trimmed);
  const prs =
    knownPullRequests?.length || embeddedPrs.length
      ? [...(knownPullRequests ?? []), ...embeddedPrs]
      : undefined;

  // Plan component (`ws-plan`, `{ type: "plan", ... }`, or `{ plan: { ... } }`).
  const isPlanPayload =
    inferredType === "plan" ||
    (isRecord(parsed) &&
      (optString(parsed.type) === "plan" || isRecord(parsed.plan)));
  if (isPlanPayload) {
    if (!isRecord(parsed)) {
      return { ok: false, error: "Plan component must be a JSON object." };
    }
    const candidate = {
      version: DOCUMENT_VERSION,
      plan: normalizePlan(parsed, prs),
    };
    const validated = validateDocument(candidate);
    if (!validated.ok) {
      const first = validated.issues[0];
      return {
        ok: false,
        error: first
          ? `${first.path}: ${first.message}`
          : "Invalid plan component.",
      };
    }
    if (!isPlanDocument(validated.document)) {
      return { ok: false, error: "Invalid plan component." };
    }
    return {
      ok: true,
      component: { kind: "plan", plan: validated.document.plan },
    };
  }

  // Single module or array of modules.
  const rawList: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (rawList.length === 0) {
    return { ok: false, error: "Component array is empty." };
  }
  const normalizedModules: unknown[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) {
      return { ok: false, error: "Each component must be a JSON object." };
    }
    const res = normalizeModule(item, inferredType, prs);
    if (!res.ok) return res;
    normalizedModules.push(res.module);
  }

  const candidate = {
    version: ENHANCED_RESPONSE_VERSION,
    kind: "brief" as const,
    modules: normalizedModules,
  };
  const validated = validateDocument(candidate);
  if (!validated.ok) {
    const first = validated.issues[0];
    return {
      ok: false,
      error: first
        ? `${first.path}: ${first.message}`
        : "Invalid enhanced component.",
    };
  }
  if (!isEnhancedResponseDocument(validated.document)) {
    return { ok: false, error: "Invalid enhanced component." };
  }
  return {
    ok: true,
    component: { kind: "modules", modules: validated.document.modules },
  };
}
