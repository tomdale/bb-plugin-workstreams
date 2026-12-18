/**
 * Forgiving parser, normalizer, and validator for inline enhanced-response
 * components emitted inside assistant Markdown code fences (such as
 * `ws-checks`, `ws-findings`, `ws-rows`, `ws-comparison`, `ws-decisions`,
 * `ws-plan`, or generic `ws` / `workstreams` blocks).
 *
 * Recovers common model formatting slips (trailing commas, comments, invalid
 * backslash escapes, bare arrays in typed fences, natural field/array-key
 * aliases, enum casing/synonyms, stringified numbers/booleans, keyed
 * comparison rows, and missing diff sides) before passing the normalized
 * candidate through `validateDocument`, keeping every security and structural
 * invariant identical to Presenter-mode documents.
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
  type EnhancedResponsePullRequestState,
  type ExcerptAnnotationTone,
  type ExcerptFormat,
  type FindingKind,
  type FindingSeverity,
  type Plan,
  type RichText,
  type SlackChannelKind,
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

const TYPE_ALIASES: Readonly<Record<string, string>> = {
  prose: "prose",
  text: "prose",
  section: "prose",
  paragraphs: "prose",
  rows: "rows",
  row: "rows",
  kv: "rows",
  key_value: "rows",
  "key-value": "rows",
  metadata: "rows",
  details: "rows",
  facts: "rows",
  list: "list",
  bullets: "list",
  checks: "checks",
  check: "checks",
  verification: "checks",
  tests: "checks",
  findings: "findings",
  finding: "findings",
  issues: "findings",
  audit: "findings",
  comparison: "comparison",
  compare: "comparison",
  table: "comparison",
  excerpt: "excerpt",
  code: "excerpt",
  diff: "excerpt",
  patch: "excerpt",
  quote: "excerpt",
  snippet: "excerpt",
  caveat: "caveat",
  warning: "caveat",
  callout: "caveat",
  alert: "caveat",
  review: "review",
  steps: "review",
  review_steps: "review",
  "review-steps": "review",
  discussion: "discussion",
  background: "discussion",
  context: "discussion",
  decisions: "decisions",
  decision: "decisions",
  choices: "decisions",
  options: "decisions",
  links: "links",
  link: "links",
  artifacts: "links",
  slack: "slack",
  pull_request: "pull_request",
  "pull-request": "pull_request",
  pullrequest: "pull_request",
  pr: "pull_request",
  plan: "plan",
  images: "images",
  image: "images",
};

const TYPE_IMPLIED_EXCERPT_FORMAT: Readonly<Record<string, ExcerptFormat>> = {
  code: "code",
  snippet: "code",
  diff: "diff",
  patch: "diff",
  quote: "quote",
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

const STREAMING_TYPE_RE = /"type"\s*:\s*"([a-zA-Z_-]+)"/;

function normalizeTypeToken(raw: string): {
  type: string;
  impliedExcerptFormat?: ExcerptFormat;
} {
  let token = raw.trim().toLowerCase();
  if (token.startsWith("ws-")) token = token.slice(3);
  else if (token.startsWith("workstreams-")) token = token.slice(12);
  const mapped = TYPE_ALIASES[token] ?? token;
  return {
    type: mapped,
    impliedExcerptFormat: TYPE_IMPLIED_EXCERPT_FORMAT[token],
  };
}

/** Human-readable component label for streaming placeholders and accessibility. */
export function inlineComponentLabel(language: string, code = ""): string {
  const normalizedLang = language.trim().toLowerCase();
  const mapped = LANGUAGE_TO_TYPE[normalizedLang];
  if (mapped) return TYPE_TO_LABEL[mapped] ?? "Component";
  const match = STREAMING_TYPE_RE.exec(code);
  if (match?.[1]) {
    const normalized = normalizeTypeToken(match[1]).type;
    if (TYPE_TO_LABEL[normalized]) return TYPE_TO_LABEL[normalized]!;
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

function firstDefined(
  record: Record<string, unknown>,
  ...keys: readonly string[]
): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function optString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function optText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

function optRawString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.length > 0 ? value : undefined;
}

function optBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (lowered === "true") return true;
    if (lowered === "false") return false;
  }
  return undefined;
}

function optPosInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 1) return parsed;
  }
  return undefined;
}

function optNonNegInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function stripLeadingNumber(value: string): string {
  return value.replace(/^\s*\d+[.)]\s+/, "");
}

function stripSurroundingBackticks(value: string): string {
  let out = value.trim();
  if (out.length >= 3 && out.startsWith("`") && out.endsWith("`")) {
    const inner = out.slice(1, -1).trim();
    if (inner && !inner.includes("`")) out = inner;
  }
  if (out.length >= 3 && out.startsWith("<") && out.endsWith(">")) {
    const inner = out.slice(1, -1).trim();
    if (inner && !inner.includes(">")) out = inner;
  }
  return out;
}

// Forgiving JSON syntax recovery --------------------------------------------

const HEX_FOUR = /^[0-9a-fA-F]{4}$/;
const VALID_JSON_ESCAPES = new Set(['"', "\\", "/", "b", "f", "n", "r", "t"]);

/**
 * Skips whitespace and JS comments starting at `start`, returning the index
 * of the next meaningful character (or `input.length`).
 */
function skipSpaceAndComments(input: string, start: number): number {
  const n = input.length;
  let i = start;
  while (i < n) {
    const ch = input[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < n && input[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < n && !(input[i] === "*" && input[i + 1] === "/")) i++;
      if (i < n) i += 2;
      continue;
    }
    break;
  }
  return i;
}

/**
 * Repairs common LLM JSON formatting slips without touching valid JSON
 * (caller runs `JSON.parse` first):
 * - Strips `//` and `/* ... * /` comments outside strings.
 * - Strips trailing commas before `}` or `]`.
 * - Escapes unescaped literal newlines/tabs inside string literals.
 * - Fixes invalid backslash escapes inside strings (`\'` -> `'`, `\d` -> `\\d`).
 */
function repairJsonSyntax(input: string): string {
  const n = input.length;
  let out = "";
  let inString = false;
  let i = 0;

  while (i < n) {
    const ch = input[i]!;
    if (inString) {
      if (ch === "\\") {
        const next = input[i + 1];
        if (next === undefined) {
          out += "\\\\";
          i++;
          continue;
        }
        if (VALID_JSON_ESCAPES.has(next)) {
          out += "\\" + next;
          i += 2;
          continue;
        }
        if (next === "u" && HEX_FOUR.test(input.slice(i + 2, i + 6))) {
          out += input.slice(i, i + 6);
          i += 6;
          continue;
        }
        if (next === "'") {
          out += "'";
          i += 2;
          continue;
        }
        out += "\\\\" + next;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        i++;
        continue;
      }
      if (ch === "\r" && input[i + 1] === "\n") {
        out += "\\n";
        i += 2;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        i++;
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        i++;
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < n && input[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < n && !(input[i] === "*" && input[i + 1] === "/")) i++;
      if (i < n) i += 2;
      continue;
    }
    if (ch === ",") {
      const nextIdx = skipSpaceAndComments(input, i + 1);
      const nextCh = input[nextIdx];
      if (nextCh === "}" || nextCh === "]") {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Extracts the first balanced top-level JSON object or array when stray
 * trailing characters or duplicate JSON follow a complete payload.
 */
function extractBalancedJson(input: string): string | null {
  const open = input[0];
  if (open !== "{" && open !== "[") return null;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) {
        return i < input.length - 1 ? input.slice(0, i + 1) : null;
      }
    }
  }
  return null;
}

function parseForgivingJson(
  raw: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    return { ok: false, error: "Empty component block." };
  }
  let initialError: unknown;
  try {
    return { ok: true, value: JSON.parse(cleaned) };
  } catch (cause) {
    initialError = cause;
  }

  const repaired = repairJsonSyntax(cleaned).trim();
  try {
    return { ok: true, value: JSON.parse(repaired) };
  } catch {
    // Fall through to balanced extraction.
  }

  const balanced = extractBalancedJson(repaired);
  if (balanced) {
    try {
      return { ok: true, value: JSON.parse(balanced) };
    } catch {
      // Fall through to original parse error.
    }
  }

  return {
    ok: false,
    error: `Invalid JSON: ${initialError instanceof Error ? initialError.message : String(initialError)}`,
  };
}

// Rich text and location normalization --------------------------------------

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
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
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
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value) && value.length > 0) {
    return value as RichText;
  }
  return undefined;
}

const HASH_LINE = /^(.*)#L(\d+)(?:-L?(\d+))?$/;
const COLON_LINE = /^(.*):(\d+)(?:-(\d+))?$/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const MARKDOWN_LINK = /^\[([^\]]+)\]\(([^)]+)\)$/;

function normalizeLineRange(
  rawLine: number | undefined,
  rawEndLine: number | undefined,
): { line?: number; endLine?: number } {
  let line = rawLine;
  let endLine = rawEndLine;
  if (line === undefined && endLine !== undefined) {
    line = endLine;
    endLine = undefined;
  }
  if (line !== undefined && endLine !== undefined) {
    if (endLine < line) {
      [line, endLine] = [endLine, line];
    }
    if (endLine === line) {
      endLine = undefined;
    }
  }
  return {
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

function splitFileTarget(raw: string): {
  file: string;
  line?: number;
  endLine?: number;
} {
  let file = stripSurroundingBackticks(raw);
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
  try {
    file = decodeURIComponent(file);
  } catch {
    // Keep malformed percent sequences verbatim for validateDocument.
  }
  return {
    file,
    ...normalizeLineRange(line, endLine),
  };
}

function normalizeLocation(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const md = MARKDOWN_LINK.exec(trimmed);
    if (md?.[1] && md[2]) {
      const label = stripSurroundingBackticks(md[1]);
      const target = stripSurroundingBackticks(md[2]);
      const loc = normalizeLocation(target);
      if (isRecord(loc)) {
        return { ...loc, ...(label ? { label } : {}) };
      }
      return loc;
    }
    const cleaned = stripSurroundingBackticks(trimmed);
    if (!cleaned) return undefined;
    if (!cleaned.includes("://") && COLON_LINE.test(cleaned)) {
      return splitFileTarget(cleaned);
    }
    if (URL_SCHEME.test(cleaned)) {
      const pr = parseExactPullRequestReferenceUrl(cleaned);
      return { url: cleaned, label: pr?.ref ?? cleaned };
    }
    return splitFileTarget(cleaned);
  }
  if (!isRecord(value)) return undefined;
  const label = optText(firstDefined(value, "label", "title", "text", "name"));
  const rawUrl = optString(firstDefined(value, "url", "href", "link"));
  if (rawUrl) {
    const url = stripSurroundingBackticks(rawUrl);
    const pr = parseExactPullRequestReferenceUrl(url);
    return { url, label: label ?? pr?.ref ?? url };
  }
  const rawFile = optString(firstDefined(value, "file", "path"));
  if (rawFile) {
    const split = splitFileTarget(rawFile);
    const range = normalizeLineRange(
      optPosInt(value.line) ?? split.line,
      optPosInt(value.endLine) ?? split.endLine,
    );
    return {
      file: split.file,
      ...(label ? { label } : {}),
      ...range,
    };
  }
  const rawLocation = optString(firstDefined(value, "location", "target"));
  if (rawLocation) {
    const location = stripSurroundingBackticks(rawLocation);
    if (
      URL_SCHEME.test(location) &&
      !(!location.includes("://") && COLON_LINE.test(location))
    ) {
      const pr = parseExactPullRequestReferenceUrl(location);
      return { url: location, label: label ?? pr?.ref ?? location };
    }
    const split = splitFileTarget(location);
    const range = normalizeLineRange(
      optPosInt(value.line) ?? split.line,
      optPosInt(value.endLine) ?? split.endLine,
    );
    return {
      file: split.file,
      ...range,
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
  const explicitLabel = optText(
    firstDefined(value, "label", "title", "text", "name"),
  );
  if (typeof loc.url === "string") {
    return explicitLabel ? { ...loc, label: explicitLabel } : loc;
  }
  if (typeof loc.file === "string") {
    return {
      ...loc,
      label:
        explicitLabel ?? (typeof loc.label === "string" ? loc.label : loc.file),
    };
  }
  return undefined;
}

function normalizeRowItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (Array.isArray(value) && value.length >= 2) {
    const label = parseRich(value[0], prs);
    const text = parseRich(value[1], prs);
    if (label === undefined || text === undefined) return undefined;
    const detail = value.length >= 3 ? parseRich(value[2], prs) : undefined;
    return {
      label,
      text,
      ...(detail !== undefined ? { detail } : {}),
    };
  }
  if (!isRecord(value)) return undefined;
  const label = parseRich(
    firstDefined(value, "label", "key", "name", "title", "field"),
    prs,
  );
  const primaryText = firstDefined(value, "text", "value", "content");
  const text = parseRich(primaryText ?? value.description, prs);
  if (label === undefined || text === undefined) return undefined;
  const detailSource =
    firstDefined(value, "detail", "note", "subtext") ??
    (primaryText !== undefined ? value.description : undefined);
  const detail = parseRich(detailSource, prs);
  return {
    label,
    text,
    ...(detail !== undefined ? { detail } : {}),
  };
}

function normalizeRowCollection(
  raw: Record<string, unknown>,
  keys: readonly string[],
  prs?: readonly PullRequestReference[],
): unknown[] | undefined {
  const arr = firstArray(raw, ...keys);
  if (arr) {
    return arr
      .map((item) => normalizeRowItem(item, prs))
      .filter((item) => item !== undefined);
  }
  for (const key of keys) {
    const map = raw[key];
    if (isRecord(map)) {
      return Object.entries(map)
        .map(([k, v]) => normalizeRowItem({ label: k, value: v }, prs))
        .filter((item) => item !== undefined);
    }
  }
  return undefined;
}

function normalizeListItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    Array.isArray(value)
  ) {
    return parseRich(value, prs);
  }
  if (!isRecord(value)) return undefined;
  const explicitText = firstDefined(
    value,
    "text",
    "title",
    "summary",
    "content",
  );
  if (explicitText !== undefined) {
    const text = parseRich(explicitText, prs);
    if (text === undefined) return undefined;
    const detail = parseRich(
      firstDefined(value, "detail", "description", "note", "subtext"),
      prs,
    );
    return detail !== undefined ? { text, detail } : text;
  }
  if (value.label !== undefined && value.value !== undefined) {
    const text = parseRich(value.label, prs);
    const detail = parseRich(value.value, prs);
    if (text === undefined) return undefined;
    return detail !== undefined ? { text, detail } : text;
  }
  const fallback = parseRich(firstDefined(value, "label", "value"), prs);
  if (fallback === undefined) return undefined;
  const detail = parseRich(
    firstDefined(value, "detail", "description", "note", "subtext"),
    prs,
  );
  return detail !== undefined ? { text: fallback, detail } : fallback;
}

function normalizeProseBlock(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    const text = parseRich(value, prs);
    return text !== undefined ? { type: "paragraph", text } : undefined;
  }
  if (!isRecord(value)) return undefined;
  const blockType = optString(value.type)?.toLowerCase();
  const rawList = firstArray(value, "items", "list", "entries");
  if (blockType === "list" || (!blockType && rawList)) {
    const items = (rawList ?? [])
      .map((item) => normalizeListItem(item, prs))
      .filter((item) => item !== undefined);
    if (items.length === 0) return undefined;
    const ordered = optBool(value.ordered);
    return {
      type: "list",
      ...(ordered !== undefined ? { ordered } : {}),
      items,
    };
  }
  if (blockType === "paragraph" || !blockType) {
    const text = parseRich(firstDefined(value, "text", "body", "content"), prs);
    return text !== undefined ? { type: "paragraph", text } : undefined;
  }
  return undefined;
}

// Enum alias tables ---------------------------------------------------------

const CHECK_RESULT_ALIASES: Readonly<Record<string, CheckResult>> = {
  passed: "passed",
  pass: "passed",
  passing: "passed",
  ok: "passed",
  green: "passed",
  success: "passed",
  succeeded: "passed",
  "✓": "passed",
  "✔": "passed",
  "✅": "passed",
  failed: "failed",
  fail: "failed",
  failing: "failed",
  failure: "failed",
  error: "failed",
  errored: "failed",
  broken: "failed",
  red: "failed",
  timeout: "failed",
  timed_out: "failed",
  "✗": "failed",
  "✘": "failed",
  "❌": "failed",
  skipped: "skipped",
  skip: "skipped",
  ignored: "skipped",
  omitted: "skipped",
  "n/a": "skipped",
  na: "skipped",
  blocked: "blocked",
  halted: "blocked",
  stuck: "blocked",
  untested: "untested",
  pending: "untested",
  not_run: "untested",
  running: "untested",
  in_progress: "untested",
  waiting: "untested",
  queued: "untested",
  todo: "untested",
  unknown: "untested",
};

function normalizeEnumKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  return trimmed.replace(/[\s-]+/g, "_");
}

function normalizeCheckResult(value: unknown): CheckResult | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().toLowerCase();
  return (
    CHECK_RESULT_ALIASES[raw] ??
    CHECK_RESULT_ALIASES[raw.replace(/[\s-]+/g, "_")]
  );
}

const FINDING_KIND_ALIASES: Readonly<Record<string, FindingKind>> = {
  bug: "bug",
  defect: "bug",
  error: "bug",
  failure: "bug",
  broken: "bug",
  regression: "bug",
  security: "bug",
  vulnerability: "bug",
  blocker: "bug",
  blocking: "bug",
  risk: "risk",
  warning: "risk",
  warn: "risk",
  caution: "risk",
  hazard: "risk",
  caveat: "risk",
  concern: "risk",
  perf: "risk",
  performance: "risk",
  question: "question",
  ask: "question",
  clarify: "question",
  clarification: "question",
  unknown: "question",
  open_question: "question",
  fixed: "fixed",
  fix: "fixed",
  resolved: "fixed",
  patched: "fixed",
  win: "win",
  verified: "win",
  pass: "win",
  passed: "win",
  good: "win",
  strength: "win",
  positive: "win",
  cause: "cause",
  root_cause: "cause",
  diagnosis: "cause",
  gap: "gap",
  missing: "gap",
  limitation: "gap",
  limit: "gap",
  coverage: "gap",
  untested: "gap",
  todo: "gap",
  change: "change",
  changed: "change",
  refactor: "change",
  update: "change",
  diff: "change",
  note: "note",
  info: "note",
  nit: "note",
  suggestion: "note",
  observation: "note",
  style: "note",
  minor: "note",
  recommendation: "note",
};

function normalizeFindingKind(value: unknown): {
  kind: FindingKind;
  fallbackLabel?: string;
} {
  const raw = optString(value);
  if (!raw) return { kind: "note" };
  const key = normalizeEnumKey(raw);
  const mapped = key ? FINDING_KIND_ALIASES[key] : undefined;
  if (mapped) return { kind: mapped };
  return {
    kind: "note",
    ...(raw.length <= 48 ? { fallbackLabel: raw } : {}),
  };
}

const FINDING_SEVERITY_ALIASES: Readonly<Record<string, FindingSeverity>> = {
  high: "high",
  critical: "high",
  blocker: "high",
  blocking: "high",
  severe: "high",
  urgent: "high",
  p0: "high",
  p1: "high",
  major: "high",
  medium: "medium",
  med: "medium",
  moderate: "medium",
  normal: "medium",
  warning: "medium",
  warn: "medium",
  p2: "medium",
  non_blocking: "medium",
  low: "low",
  minor: "low",
  nit: "low",
  info: "low",
  trivial: "low",
  p3: "low",
  p4: "low",
  cosmetic: "low",
};

function normalizeFindingSeverity(value: unknown): FindingSeverity | undefined {
  const key = normalizeEnumKey(value);
  return key ? FINDING_SEVERITY_ALIASES[key] : undefined;
}

const CAVEAT_TONE_ALIASES: Readonly<Record<string, "warning" | "info">> = {
  warning: "warning",
  warn: "warning",
  caution: "warning",
  alert: "warning",
  danger: "warning",
  error: "warning",
  critical: "warning",
  high: "warning",
  important: "warning",
  info: "info",
  note: "info",
  tip: "info",
  notice: "info",
  fyi: "info",
  low: "info",
  neutral: "info",
};

function normalizeCaveatTone(value: unknown): "warning" | "info" {
  const key = normalizeEnumKey(value);
  return (key ? CAVEAT_TONE_ALIASES[key] : undefined) ?? "warning";
}

const EXCERPT_FORMAT_ALIASES: Readonly<Record<string, ExcerptFormat>> = {
  code: "code",
  snippet: "code",
  source: "code",
  diff: "diff",
  patch: "diff",
  unified: "diff",
  quote: "quote",
  blockquote: "quote",
  text: "quote",
  prose: "quote",
};

const EXCERPT_ANNOTATION_TONE_ALIASES: Readonly<
  Record<string, ExcerptAnnotationTone>
> = {
  info: "info",
  note: "info",
  warning: "warning",
  warn: "warning",
  caution: "warning",
  bug: "bug",
  error: "bug",
  defect: "bug",
  win: "win",
  pass: "win",
  ok: "win",
  good: "win",
};

const SLACK_CHANNEL_KIND_ALIASES: Readonly<Record<string, SlackChannelKind>> = {
  channel: "channel",
  public: "channel",
  public_channel: "channel",
  private_channel: "private_channel",
  private: "private_channel",
  dm: "dm",
  direct: "dm",
  im: "dm",
  group_dm: "group_dm",
  mpim: "group_dm",
  group: "group_dm",
};

const PR_STATE_ALIASES: Readonly<
  Record<string, EnhancedResponsePullRequestState>
> = {
  open: "open",
  opened: "open",
  draft: "draft",
  merged: "merged",
  closed: "closed",
};

const SAFE_LANG_PREFIX = /^([A-Za-z0-9_+#.-]{1,32})/;

function normalizeExcerptLanguage(value: unknown): string | undefined {
  const raw = optString(value);
  if (!raw) return undefined;
  const match = SAFE_LANG_PREFIX.exec(raw);
  return match?.[1];
}

// Component normalizers -----------------------------------------------------

function splitParagraphString(
  raw: string,
  prs?: readonly PullRequestReference[],
  preserve = false,
): RichText[] {
  const parseFn = preserve ? parseRichPreserve : parseRich;
  return raw
    .split(/\r?\n\s*\r?\n/)
    .map((p) => parseFn(p, prs))
    .filter((p): p is RichText => p !== undefined);
}

function normalizeExcerpt(
  raw: Record<string, unknown>,
  prs?: readonly PullRequestReference[],
  impliedFormat?: ExcerptFormat,
): Record<string, unknown> {
  const explicitKey = normalizeEnumKey(raw.format);
  const explicitFormat = explicitKey
    ? EXCERPT_FORMAT_ALIASES[explicitKey]
    : impliedFormat;

  let before = typeof raw.before === "string" ? raw.before : undefined;
  let after = typeof raw.after === "string" ? raw.after : undefined;
  let code =
    optRawString(raw.code) ??
    optRawString(raw.diff) ??
    optRawString(raw.patch) ??
    optRawString(raw.snippet) ??
    (explicitFormat !== "quote" ? optRawString(raw.content) : undefined);

  let rawParagraphs = Array.isArray(raw.paragraphs)
    ? raw.paragraphs
        .map((p) => parseRichPreserve(p, prs))
        .filter((p): p is RichText => p !== undefined)
    : typeof raw.text === "string" && explicitFormat !== "code"
      ? splitParagraphString(raw.text, prs, true)
      : undefined;

  const inferredFormat: ExcerptFormat =
    explicitFormat ??
    (before !== undefined || after !== undefined
      ? "diff"
      : raw.diff !== undefined || raw.patch !== undefined
        ? "diff"
        : rawParagraphs && rawParagraphs.length > 0 && code === undefined
          ? "quote"
          : "code");

  if (inferredFormat === "quote") {
    if (!rawParagraphs || rawParagraphs.length === 0) {
      const fallbackQuote =
        optRawString(raw.quote) ??
        optRawString(raw.body) ??
        optRawString(raw.content) ??
        optRawString(raw.text) ??
        code;
      if (fallbackQuote) {
        rawParagraphs = splitParagraphString(fallbackQuote, prs, true);
      }
    }
    code = undefined;
    before = undefined;
    after = undefined;
  } else if (inferredFormat === "diff") {
    rawParagraphs = undefined;
    if (before !== undefined || after !== undefined) {
      before = before ?? "";
      after = after ?? "";
      code = undefined;
    } else if (code === undefined) {
      code = optRawString(raw.text);
    }
  } else {
    rawParagraphs = undefined;
    before = undefined;
    after = undefined;
    if (code === undefined) {
      code = optRawString(raw.text);
    }
  }

  const source = normalizeLocation(
    firstDefined(raw, "source", "location", "path"),
  );
  const fallbackLabel =
    isRecord(source) && typeof source.file === "string"
      ? source.file
      : (normalizeExcerptLanguage(raw.language) ??
        (inferredFormat === "diff"
          ? "Diff"
          : inferredFormat === "quote"
            ? "Quote"
            : "Code"));
  const label =
    parseRich(firstDefined(raw, "label", "title", "filename", "file"), prs) ??
    fallbackLabel;
  const language =
    inferredFormat === "quote"
      ? undefined
      : normalizeExcerptLanguage(raw.language);
  const startLine =
    inferredFormat === "quote" ? undefined : optPosInt(raw.startLine);
  const collapsed = optBool(raw.collapsed);
  const annotations =
    inferredFormat === "quote"
      ? undefined
      : Array.isArray(raw.annotations)
        ? raw.annotations
            .map((ann) => {
              if (!isRecord(ann)) return undefined;
              const range = normalizeLineRange(
                optPosInt(ann.line),
                optPosInt(ann.endLine),
              );
              const text = parseRich(
                firstDefined(ann, "text", "message", "comment", "note"),
                prs,
              );
              if (range.line === undefined || text === undefined)
                return undefined;
              const toneKey = normalizeEnumKey(ann.tone);
              const tone = toneKey
                ? EXCERPT_ANNOTATION_TONE_ALIASES[toneKey]
                : undefined;
              return {
                line: range.line,
                ...(range.endLine !== undefined
                  ? { endLine: range.endLine }
                  : {}),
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
  if (typeof value === "string") {
    const text = parseRich(value, prs);
    return text !== undefined ? { type: "paragraph", text } : undefined;
  }
  if (!isRecord(value)) return undefined;
  const rawType = optString(value.type);
  const { type, impliedExcerptFormat } = rawType
    ? normalizeTypeToken(rawType)
    : { type: "", impliedExcerptFormat: undefined };

  switch (type) {
    case "excerpt":
      return normalizeExcerpt(value, prs, impliedExcerptFormat);
    case "paragraph":
    case "prose": {
      const title = parseRich(value.title, prs);
      const text = parseRich(
        firstDefined(value, "text", "body", "content"),
        prs,
      );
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
      const rawItems = firstArray(value, "items", "list", "entries");
      const items = rawItems
        ? rawItems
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
      const items =
        normalizeRowCollection(value, ["items", "rows", "entries"], prs) ?? [];
      if (items.length === 0) return undefined;
      return {
        type: "rows",
        ...(title !== undefined ? { title } : {}),
        items,
      };
    }
    default: {
      // Infer untyped block when possible; drop unrecognized block types rather
      // than failing Zod's discriminatedUnion on the whole findings card.
      if (!rawType) {
        if (firstArray(value, "rows")) {
          const items = normalizeRowCollection(value, ["rows"], prs) ?? [];
          if (items.length > 0) {
            const title = parseRich(value.title, prs);
            return {
              type: "rows",
              ...(title !== undefined ? { title } : {}),
              items,
            };
          }
        }
        if (firstArray(value, "items")) {
          const items = (value.items as unknown[])
            .map((item) => normalizeListItem(item, prs))
            .filter((item) => item !== undefined);
          if (items.length > 0) {
            const title = parseRich(value.title, prs);
            return {
              type: "list",
              ...(title !== undefined ? { title } : {}),
              items,
            };
          }
        }
        const text = parseRich(
          firstDefined(value, "text", "body", "content"),
          prs,
        );
        if (text !== undefined) {
          const title = parseRich(value.title, prs);
          return {
            type: "paragraph",
            ...(title !== undefined ? { title } : {}),
            text,
          };
        }
      }
      return undefined;
    }
  }
}

function normalizeFindingItem(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown {
  if (typeof value === "string") {
    const summary = parseRich(value, prs);
    return summary !== undefined ? { kind: "note", summary } : undefined;
  }
  if (!isRecord(value)) return undefined;
  const { kind, fallbackLabel } = normalizeFindingKind(
    firstDefined(value, "kind", "type", "category"),
  );
  const severity = normalizeFindingSeverity(
    firstDefined(value, "severity", "priority"),
  );
  const label = optString(value.label) ?? fallbackLabel;
  const summary = parseRich(
    firstDefined(
      value,
      "summary",
      "title",
      "headline",
      "text",
      "claim",
      "message",
    ),
    prs,
  );
  if (summary === undefined) return undefined;
  const glance = parseRich(value.glance, prs);
  const detail = parseRich(
    firstDefined(
      value,
      "detail",
      "description",
      "explanation",
      "body",
      "rationale",
      "impact",
    ),
    prs,
  );
  const action = parseRich(
    firstDefined(
      value,
      "action",
      "fix",
      "recommendation",
      "suggestion",
      "next",
    ),
    prs,
  );
  const blocks = Array.isArray(value.blocks)
    ? value.blocks
        .map((b) => normalizeFindingBlock(b, prs))
        .filter((b) => b !== undefined)
    : undefined;
  const rawSources =
    firstArray(value, "sources", "locations", "files", "refs") ??
    (() => {
      const single = firstDefined(value, "source", "location", "file", "path");
      return single !== undefined ? [single] : undefined;
    })();
  const sources = rawSources
    ?.map((s) => normalizeLocation(s))
    .filter((s) => s !== undefined);

  let verification: Record<string, unknown> | undefined;
  if (typeof value.verification === "string") {
    const note = parseRich(value.verification, prs);
    if (note !== undefined) verification = { note };
  } else if (isRecord(value.verification)) {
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

function normalizeFindingSections(
  value: unknown,
  prs?: readonly PullRequestReference[],
): unknown[] {
  if (!isRecord(value)) return [];
  const title = parseRich(value.title, prs);
  const severity = normalizeFindingSeverity(
    firstDefined(value, "severity", "priority"),
  );
  const ordered = optBool(value.ordered);
  const rawItems = firstArray(value, "items", "findings", "issues");
  const items = rawItems
    ? rawItems
        .map((item) => normalizeFindingItem(item, prs))
        .filter((item) => item !== undefined)
    : undefined;
  const groups = Array.isArray(value.groups)
    ? value.groups
        .map((group) => {
          if (!isRecord(group)) return undefined;
          const gTitle = parseRich(
            firstDefined(group, "title", "name", "label"),
            prs,
          );
          const gSummary = parseRich(group.summary, prs);
          const collapsed = optBool(group.collapsed);
          const rawGroupItems = firstArray(
            group,
            "items",
            "findings",
            "issues",
          );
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

  const hasItems = Boolean(items && items.length > 0);
  const hasGroups = Boolean(groups && groups.length > 0);
  if (!hasItems && !hasGroups) return [];

  // A section cannot hold both items and groups in validateDocument; split cleanly.
  if (hasItems && hasGroups) {
    return [
      {
        ...(title !== undefined ? { title } : {}),
        ...(severity ? { severity } : {}),
        ...(ordered !== undefined ? { ordered } : {}),
        items,
      },
      {
        ...(severity ? { severity } : {}),
        ...(ordered !== undefined ? { ordered } : {}),
        groups,
      },
    ];
  }

  return [
    {
      ...(title !== undefined ? { title } : {}),
      ...(severity ? { severity } : {}),
      ...(ordered !== undefined ? { ordered } : {}),
      ...(hasItems ? { items } : {}),
      ...(hasGroups ? { groups } : {}),
    },
  ];
}

function normalizeReviewStep(
  value: unknown,
  prs?: readonly PullRequestReference[],
): RichText | undefined {
  if (typeof value === "string") {
    return parseRich(stripLeadingNumber(value), prs);
  }
  if (Array.isArray(value)) {
    return parseRich(value, prs);
  }
  if (!isRecord(value)) return undefined;
  const primary = optText(
    firstDefined(value, "text", "title", "step", "action", "label"),
  );
  if (!primary) return undefined;
  const cleanPrimary = stripLeadingNumber(primary);
  const detail = optText(
    firstDefined(value, "detail", "expect", "description", "note"),
  );
  const combined = detail ? `${cleanPrimary} — ${detail}` : cleanPrimary;
  return parseRich(combined, prs);
}

function normalizeComparisonModule(
  raw: Record<string, unknown>,
  prs?: readonly PullRequestReference[],
): Record<string, unknown> {
  const title = parseRich(raw.title, prs);
  const rawColumns = firstArray(raw, "columns", "headers", "cols", "headings");
  const rawRows = firstArray(raw, "rows", "items", "data", "entries") ?? [];

  let columns: RichText[] = rawColumns
    ? rawColumns
        .map((c) => parseRich(c, prs))
        .filter((c): c is RichText => c !== undefined)
    : [];

  // Infer columns from keyed row objects when `columns` was omitted.
  if (columns.length === 0 && rawRows.length > 0) {
    const inferredKeys: string[] = [];
    const seen = new Set<string>();
    for (const row of rawRows) {
      if (
        !isRecord(row) ||
        Array.isArray(row.cells) ||
        Array.isArray(row.values)
      )
        continue;
      for (const key of Object.keys(row)) {
        if (key === "recommended" || seen.has(key)) continue;
        seen.add(key);
        inferredKeys.push(key);
      }
    }
    if (inferredKeys.length >= 2) {
      columns = inferredKeys
        .map((k) => parseRich(k, prs))
        .filter((c): c is RichText => c !== undefined);
    }
  }

  const colNames = columns.map((c) => plainText(c).trim().toLowerCase());
  let seenRecommended = false;

  const rows = rawRows
    .map((row) => {
      let rawCells: unknown[] | null = null;
      if (Array.isArray(row)) {
        rawCells = row;
      } else if (isRecord(row)) {
        const directCells = firstArray(row, "cells", "values", "columns");
        if (directCells) {
          rawCells = directCells;
        } else if (colNames.length > 0) {
          const lowerMap = new Map<string, unknown>();
          for (const [k, v] of Object.entries(row)) {
            if (k === "recommended") continue;
            lowerMap.set(k.trim().toLowerCase(), v);
          }
          if (colNames.some((name) => lowerMap.has(name))) {
            rawCells = colNames.map((name) => lowerMap.get(name));
          }
        }
      }
      if (!rawCells || rawCells.length === 0) return undefined;

      const cells = rawCells.map((cell) =>
        typeof cell === "number" && Number.isFinite(cell)
          ? cell
          : (parseRich(cell, prs) ?? "—"),
      );

      if (columns.length > 0) {
        while (cells.length < columns.length) cells.push("—");
        if (cells.length > columns.length) cells.length = columns.length;
      }

      const rawRecommended = isRecord(row)
        ? optBool(row.recommended)
        : undefined;
      const recommended =
        rawRecommended === true && !seenRecommended ? true : undefined;
      if (recommended) seenRecommended = true;

      return {
        cells,
        ...(recommended ? { recommended } : {}),
      };
    })
    .filter((row) => row !== undefined);

  const note = parseRich(raw.note, prs);
  return {
    type: "comparison",
    ...(title !== undefined ? { title } : {}),
    columns,
    rows,
    ...(note !== undefined ? { note } : {}),
  };
}

function normalizeModule(
  raw: Record<string, unknown>,
  inferredType: string | undefined,
  prs?: readonly PullRequestReference[],
): { ok: true; module: unknown } | { ok: false; error: string } {
  const rawTypeString = optString(raw.type);
  const resolved = rawTypeString
    ? normalizeTypeToken(rawTypeString)
    : inferredType
      ? { type: inferredType, impliedExcerptFormat: undefined }
      : null;
  if (!resolved) {
    return { ok: false, error: 'Missing component "type" field.' };
  }
  const { type, impliedExcerptFormat } = resolved;
  if (type === "images") {
    return {
      ok: false,
      error: "Inline images use standard Markdown ![alt](path).",
    };
  }

  switch (type) {
    case "prose": {
      const title = parseRich(raw.title, prs);
      const rawBlocks = firstArray(raw, "blocks", "paragraphs", "items");
      const blocks = rawBlocks
        ? rawBlocks
            .map((b) => normalizeProseBlock(b, prs))
            .filter((b) => b !== undefined)
        : typeof firstDefined(raw, "text", "body", "content") === "string"
          ? splitParagraphString(
              firstDefined(raw, "text", "body", "content") as string,
              prs,
            ).map((text) => ({ type: "paragraph", text }))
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
      const items =
        normalizeRowCollection(raw, ["items", "rows", "entries"], prs) ?? [];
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
      const rawItems = firstArray(raw, "items", "list", "entries", "bullets");
      const items = rawItems
        ? rawItems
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
      const rawItems = firstArray(raw, "items", "checks", "runs", "results");
      const items = rawItems
        ? rawItems
            .map((item) => {
              if (!isRecord(item)) return undefined;
              const name = parseRich(
                firstDefined(
                  item,
                  "name",
                  "label",
                  "check",
                  "command",
                  "title",
                ),
                prs,
              );
              const rawTotals = isRecord(item.totals)
                ? item.totals
                : isRecord(item.counts)
                  ? item.counts
                  : undefined;
              let totals: Record<string, number> | undefined;
              if (rawTotals) {
                const passed = optNonNegInt(
                  firstDefined(rawTotals, "passed", "pass"),
                );
                const failed = optNonNegInt(
                  firstDefined(rawTotals, "failed", "fail"),
                );
                const skipped = optNonNegInt(
                  firstDefined(rawTotals, "skipped", "skip"),
                );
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
              const explicitResult = normalizeCheckResult(
                firstDefined(item, "result", "status", "state", "outcome"),
              );
              const inferredResult: CheckResult | undefined =
                explicitResult ??
                (totals
                  ? (totals.failed ?? 0) > 0
                    ? "failed"
                    : (totals.passed ?? 0) > 0
                      ? "passed"
                      : (totals.skipped ?? 0) > 0
                        ? "skipped"
                        : undefined
                  : undefined);
              if (name === undefined || inferredResult === undefined)
                return undefined;
              const detail = parseRich(
                firstDefined(
                  item,
                  "detail",
                  "note",
                  "message",
                  "summary",
                  "output",
                ),
                prs,
              );
              return {
                name,
                result: inferredResult,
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
      const flatItems = firstArray(raw, "items", "findings", "issues");
      const singleFinding =
        !Array.isArray(raw.sections) &&
        flatItems === undefined &&
        !Array.isArray(raw.groups) &&
        (firstDefined(raw, "summary", "headline", "claim") !== undefined ||
          (raw.kind !== undefined && raw.title !== undefined))
          ? [raw]
          : undefined;
      const rawSections = Array.isArray(raw.sections)
        ? raw.sections
        : flatItems !== undefined ||
            singleFinding !== undefined ||
            Array.isArray(raw.groups)
          ? [
              {
                title: singleFinding ? undefined : raw.title,
                severity: singleFinding
                  ? undefined
                  : firstDefined(raw, "severity", "priority"),
                ordered: raw.ordered,
                items: flatItems ?? singleFinding,
                groups: raw.groups,
              },
            ]
          : [];
      const sections = rawSections.flatMap((s) =>
        normalizeFindingSections(s, prs),
      );
      let distribution: Record<string, number> | undefined;
      if (isRecord(raw.distribution)) {
        const high = optNonNegInt(raw.distribution.high);
        const medium = optNonNegInt(raw.distribution.medium);
        const low = optNonNegInt(raw.distribution.low);
        if (high !== undefined || medium !== undefined || low !== undefined) {
          const h = high ?? 0;
          const m = medium ?? 0;
          const l = low ?? 0;
          if (h + m + l > 0) {
            distribution = { high: h, medium: m, low: l };
          }
        }
      }
      const appendices = Array.isArray(raw.appendices)
        ? raw.appendices
            .map((app) => {
              if (!isRecord(app)) return undefined;
              const label = optString(firstDefined(app, "label", "title"));
              if (!label) return undefined;
              const summary = parseRich(app.summary, prs);
              const rawAppItems = firstArray(app, "items", "entries", "rows");
              const items = rawAppItems
                ? rawAppItems
                    .map((it) => {
                      if (typeof it === "string") {
                        const text = parseRich(it, prs);
                        return text !== undefined ? { text } : undefined;
                      }
                      if (!isRecord(it)) return undefined;
                      const text = parseRich(
                        firstDefined(it, "text", "summary", "title", "value"),
                        prs,
                      );
                      if (text === undefined) return undefined;
                      const detail = parseRich(
                        firstDefined(it, "detail", "note", "description"),
                        prs,
                      );
                      const source = normalizeLocation(
                        firstDefined(it, "source", "location", "file", "path"),
                      );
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
              const hasItems = Boolean(items && items.length > 0);
              const hasParagraphs = Boolean(
                paragraphs && paragraphs.length > 0,
              );
              if (!hasItems && !hasParagraphs) return undefined;
              return {
                label,
                ...(summary !== undefined ? { summary } : {}),
                ...(hasItems ? { items } : {}),
                ...(hasParagraphs ? { paragraphs } : {}),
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
    case "comparison":
      return { ok: true, module: normalizeComparisonModule(raw, prs) };
    case "excerpt":
      return {
        ok: true,
        module: normalizeExcerpt(raw, prs, impliedExcerptFormat),
      };
    case "caveat": {
      const tone = normalizeCaveatTone(
        firstDefined(raw, "tone", "severity", "level"),
      );
      const title = parseRich(raw.title, prs);
      const textSource =
        firstDefined(
          raw,
          "text",
          "message",
          "body",
          "detail",
          "content",
          "description",
        ) ??
        (Array.isArray(raw.paragraphs)
          ? raw.paragraphs
              .filter(
                (p): p is string =>
                  typeof p === "string" && p.trim().length > 0,
              )
              .join("\n\n")
          : undefined);
      const text = parseRich(textSource, prs);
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
      const rawItems = firstArray(raw, "items", "steps", "checks", "actions");
      const items = rawItems
        ? rawItems
            .map((item) => normalizeReviewStep(item, prs))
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
      const rawParagraphs = firstArray(raw, "paragraphs", "blocks");
      const rawText = firstDefined(raw, "text", "body", "content", "detail");
      const paragraphs = rawParagraphs
        ? rawParagraphs
            .map((p) => {
              if (isRecord(p)) {
                return parseRich(
                  firstDefined(p, "text", "body", "content"),
                  prs,
                );
              }
              return parseRich(p, prs);
            })
            .filter((p): p is RichText => p !== undefined)
        : typeof rawText === "string"
          ? splitParagraphString(rawText, prs)
          : undefined;
      const items = normalizeRowCollection(
        raw,
        ["items", "rows", "metadata"],
        prs,
      );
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
      const singlePrompt = firstDefined(raw, "prompt", "question");
      const singleOptions = firstArray(raw, "options", "choices");
      const rawItems =
        firstArray(raw, "items", "decisions", "questions") ??
        (singlePrompt !== undefined && singleOptions
          ? [{ prompt: singlePrompt, options: singleOptions }]
          : []);
      const items = rawItems
        .map((item) => {
          if (!isRecord(item)) return undefined;
          const rawPrompt = firstDefined(
            item,
            "prompt",
            "question",
            "title",
            "text",
          );
          const prompt = parseRich(
            typeof rawPrompt === "string"
              ? stripLeadingNumber(rawPrompt)
              : rawPrompt,
            prs,
          );
          const rawOptions = firstArray(item, "options", "choices");
          let seenRecommended = false;
          const options = rawOptions
            ? rawOptions
                .map((opt) => {
                  if (typeof opt === "string") {
                    const label = parseRich(opt, prs);
                    if (label === undefined) return undefined;
                    return {
                      label,
                      replyText: opt.replace(/\s+/g, " ").trim(),
                    };
                  }
                  if (!isRecord(opt)) return undefined;
                  const label = parseRich(
                    firstDefined(opt, "label", "title", "text", "name"),
                    prs,
                  );
                  if (label === undefined) return undefined;
                  const description = parseRich(
                    firstDefined(opt, "description", "detail", "note"),
                    prs,
                  );
                  const rawRecommended = optBool(opt.recommended);
                  const recommended =
                    rawRecommended === true && !seenRecommended
                      ? true
                      : undefined;
                  if (recommended) seenRecommended = true;
                  const rawReply =
                    optText(
                      firstDefined(
                        opt,
                        "replyText",
                        "reply",
                        "message",
                        "value",
                      ),
                    ) ?? plainText(label);
                  const replyText = rawReply.replace(/\s+/g, " ").trim();
                  if (!replyText) return undefined;
                  return {
                    label,
                    ...(description !== undefined ? { description } : {}),
                    ...(recommended ? { recommended } : {}),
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
      const rawItems = firstArray(raw, "items", "links", "artifacts");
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
      const ckKey = normalizeEnumKey(raw.channelKind);
      const channelKind = ckKey ? SLACK_CHANNEL_KIND_ALIASES[ckKey] : undefined;
      const isThread = optBool(raw.isThread);
      const url = optString(raw.url);
      const selfHandles = Array.isArray(raw.selfHandles)
        ? raw.selfHandles
            .map((h) => optString(h)?.replace(/^@/, ""))
            .filter((h): h is string => Boolean(h))
        : undefined;
      const rawMessages = firstArray(raw, "messages", "items", "posts");
      const messages = rawMessages
        ? rawMessages
            .map((msg) => {
              if (!isRecord(msg)) return undefined;
              const author = optString(
                firstDefined(msg, "author", "user", "sender", "from", "name"),
              );
              const text = optString(
                firstDefined(msg, "text", "body", "message", "content"),
              );
              if (!author || !text) return undefined;
              const bot = optBool(msg.bot);
              const timestamp = optText(
                firstDefined(msg, "timestamp", "time", "ts", "date"),
              );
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
      const rawUrl = optString(firstDefined(raw, "url", "href", "link"));
      const parsedUrl = rawUrl
        ? parseExactPullRequestReferenceUrl(stripSurroundingBackticks(rawUrl))
        : null;
      const repository =
        optString(firstDefined(raw, "repository", "repo")) ??
        parsedUrl?.repository;
      const number =
        optPosInt(firstDefined(raw, "number", "num", "pr")) ??
        parsedUrl?.number;
      const url =
        parsedUrl?.url ??
        (rawUrl ? stripSurroundingBackticks(rawUrl) : undefined) ??
        (repository && number !== undefined
          ? `https://github.com/${repository}/pull/${number}`
          : undefined);
      const title = optString(raw.title);
      const stateKey = normalizeEnumKey(raw.state);
      const state = stateKey ? PR_STATE_ALIASES[stateKey] : undefined;
      const author = optString(raw.author)?.replace(/^@/, "");
      const baseBranch = optString(firstDefined(raw, "baseBranch", "base"));
      const headBranch = optString(firstDefined(raw, "headBranch", "head"));
      const additions = optNonNegInt(raw.additions);
      const deletions = optNonNegInt(raw.deletions);
      const changedFiles = optNonNegInt(
        firstDefined(raw, "changedFiles", "files"),
      );
      const labels = Array.isArray(raw.labels)
        ? raw.labels
            .map((l) => optString(l))
            .filter((l): l is string => l !== undefined)
        : undefined;
      const createdAt = optString(raw.createdAt);
      const body = optString(firstDefined(raw, "body", "description"));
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
  const rawSteps = firstArray(source, "steps", "items", "tasks", "phases");
  const steps = rawSteps
    ? rawSteps
        .map((step) => {
          if (typeof step === "string") {
            const t = parseRich(stripLeadingNumber(step), prs);
            return t !== undefined ? { title: t } : undefined;
          }
          if (!isRecord(step)) return undefined;
          const rawTitle = firstDefined(
            step,
            "title",
            "text",
            "step",
            "name",
            "summary",
          );
          const t = parseRich(
            typeof rawTitle === "string"
              ? stripLeadingNumber(rawTitle)
              : rawTitle,
            prs,
          );
          if (t === undefined) return undefined;
          const detail = parseRich(
            firstDefined(step, "detail", "description", "body", "note"),
            prs,
          );
          const rawBlocks = firstArray(step, "blocks", "paragraphs");
          const blocks = rawBlocks
            ? rawBlocks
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
  const title =
    parseRich(firstDefined(source, "title", "headline", "name"), prs) ??
    (steps.length > 0 ? "Plan" : "");
  const summary = parseRich(
    firstDefined(source, "summary", "description", "overview", "goal"),
    prs,
  );
  const rawRisks = firstArray(source, "risks", "caveats", "warnings");
  const risks = rawRisks
    ? rawRisks
        .map((r) =>
          isRecord(r)
            ? parseRich(firstDefined(r, "text", "summary", "detail"), prs)
            : parseRich(r, prs),
        )
        .filter((r): r is RichText => r !== undefined)
    : undefined;
  const rawNotes = firstArray(source, "notes", "rows");
  const notes = rawNotes
    ? rawNotes
        .map((note) => {
          if (typeof note === "string") {
            const text = parseRich(note, prs);
            return text !== undefined ? { text } : undefined;
          }
          if (!isRecord(note)) return undefined;
          const text = parseRich(
            firstDefined(note, "text", "value", "detail", "content"),
            prs,
          );
          if (text === undefined) return undefined;
          const label = parseRich(
            firstDefined(note, "label", "key", "title"),
            prs,
          );
          return {
            ...(label !== undefined ? { label } : {}),
            text,
          };
        })
        .filter((note) => note !== undefined)
    : undefined;
  const rawReplies = firstArray(source, "replies", "alternatives", "options");
  const replies = rawReplies
    ? rawReplies
        .map((r) =>
          isRecord(r)
            ? optText(firstDefined(r, "replyText", "text", "label"))
            : optText(r),
        )
        .filter((r): r is string => r !== undefined)
    : undefined;

  return {
    title,
    ...(summary !== undefined ? { summary } : {}),
    steps,
    ...(risks && risks.length > 0 ? { risks } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
    ...(replies && replies.length > 0 ? { replies } : {}),
  };
}

function formatValidationError(
  issues: readonly { path: string; message: string }[],
  fallback: string,
): string {
  if (issues.length === 0) return fallback;
  const shown = issues
    .slice(0, 3)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join("; ");
  return issues.length > 3 ? `${shown} (+${issues.length - 3} more)` : shown;
}

const MODULE_KEYS_BY_TYPE: Readonly<Record<string, readonly string[]>> = {
  rows: ["items", "rows", "entries"],
  checks: ["items", "checks", "runs", "results"],
  findings: ["sections", "groups", "items", "findings", "issues"],
  list: ["items", "list", "entries", "bullets"],
  links: ["items", "links", "artifacts"],
  review: ["items", "steps", "checks", "actions"],
  decisions: ["items", "decisions", "questions"],
  discussion: ["paragraphs", "blocks", "items", "rows", "metadata"],
  slack: ["messages", "items", "posts"],
  prose: ["blocks", "paragraphs", "items"],
  comparison: ["columns", "headers", "rows", "items"],
  plan: ["steps", "items", "tasks", "phases", "plan"],
};

function looksLikeModuleObject(item: unknown, inferredType: string): boolean {
  if (!isRecord(item)) return false;
  const rawType = optString(item.type);
  if (rawType) {
    const normalized = normalizeTypeToken(rawType).type;
    if (Object.prototype.hasOwnProperty.call(TYPE_ALIASES, normalized)) {
      return true;
    }
  }
  const containerKeys = MODULE_KEYS_BY_TYPE[inferredType];
  if (containerKeys) {
    for (const key of containerKeys) {
      if (key in item) return true;
    }
  }
  return false;
}

function wrapBareTypedArray(
  inferredType: string,
  items: unknown[],
): Record<string, unknown> | null {
  switch (inferredType) {
    case "rows":
    case "checks":
    case "findings":
    case "list":
    case "links":
    case "review":
    case "decisions":
      return { items };
    case "comparison":
      return { rows: items };
    case "slack":
      return { messages: items };
    case "prose":
      return { blocks: items };
    case "discussion":
      return items.every((item) => typeof item === "string")
        ? { paragraphs: items }
        : { items };
    case "plan":
      return { title: "Plan", steps: items };
    default:
      return null;
  }
}

/**
 * Parses and validates one Workstreams inline component code fence.
 *
 * Accepts per-component languages (`ws-checks`, `ws-findings`, …, `ws-plan`)
 * as well as generic `ws` / `workstreams` fences holding a module object, an
 * array of module objects, a `{ modules: [...] }` brief wrapper, or a plan
 * object.
 */
export function parseInlineComponent(
  language: string,
  code: string,
  knownPullRequests?: readonly PullRequestReference[],
): InlineComponentParseResult {
  const jsonResult = parseForgivingJson(code);
  if (!jsonResult.ok) return jsonResult;
  const parsed = jsonResult.value;

  const normalizedLang = language.trim().toLowerCase();
  const inferredType = LANGUAGE_TO_TYPE[normalizedLang];

  // Collect any canonical PR URLs embedded in the raw block so scoped mentions
  // (`owner/repo#N`) inside the same fence resolve automatically.
  const embeddedPrs = extractPullRequestUrls(code);
  const prs =
    knownPullRequests?.length || embeddedPrs.length
      ? [...(knownPullRequests ?? []), ...embeddedPrs]
      : undefined;

  // Plan component (`ws-plan`, `{ type: "plan", ... }`, `{ plan: { ... } }`, or bare array in `ws-plan`).
  const parsedType =
    isRecord(parsed) && optString(parsed.type)
      ? normalizeTypeToken(optString(parsed.type)!).type
      : undefined;
  const isPlanPayload =
    inferredType === "plan" ||
    parsedType === "plan" ||
    (isRecord(parsed) && isRecord(parsed.plan));
  if (isPlanPayload) {
    const planRaw = Array.isArray(parsed)
      ? wrapBareTypedArray("plan", parsed)
      : isRecord(parsed)
        ? parsed
        : null;
    if (!planRaw) {
      return { ok: false, error: "Plan component must be a JSON object." };
    }
    const candidate = {
      version: DOCUMENT_VERSION,
      plan: normalizePlan(planRaw, prs),
    };
    const validated = validateDocument(candidate);
    if (!validated.ok) {
      return {
        ok: false,
        error: formatValidationError(
          validated.issues,
          "Invalid plan component.",
        ),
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

  // Unwrap `{ modules: [...] }` or `{ brief: { modules: [...] } }` envelopes
  // inside generic `ws` / `workstreams` fences.
  let rawList: unknown[];
  if (Array.isArray(parsed)) {
    if (
      inferredType &&
      parsed.length > 0 &&
      !parsed.some((item) => looksLikeModuleObject(item, inferredType))
    ) {
      const wrapped = wrapBareTypedArray(inferredType, parsed);
      rawList = wrapped ? [wrapped] : parsed;
    } else {
      rawList = parsed;
    }
  } else if (
    !inferredType &&
    isRecord(parsed) &&
    !optString(parsed.type) &&
    Array.isArray(parsed.modules)
  ) {
    rawList = parsed.modules;
  } else if (
    !inferredType &&
    isRecord(parsed) &&
    !optString(parsed.type) &&
    isRecord(parsed.brief) &&
    Array.isArray(parsed.brief.modules)
  ) {
    rawList = parsed.brief.modules;
  } else {
    rawList = [parsed];
  }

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
    return {
      ok: false,
      error: formatValidationError(
        validated.issues,
        "Invalid enhanced component.",
      ),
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
