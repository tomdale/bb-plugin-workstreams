/**
 * Safe inline Markdown parser for newly composed enhanced documents.
 *
 * Parses inline code spans (`` `code` ``), links (`[label](target)`), bold
 * (`**bold**`), and italic (`*italic*`) into the flat, typed `RichText` span
 * AST (`TextSpan[]`). Everything else remains literal text: no HTML, images,
 * strikethrough, underscore emphasis, or headings are interpreted. Parsed
 * links still pass through `validateDocument`, which enforces URL schemes,
 * non-directory file targets, line bounds, and length limits.
 */
import type { RichText, TextSpan } from "./document.ts";

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HASH_LINE = /^(.*)#L(\d+)(?:-L?(\d+))?$/;
const COLON_LINE = /^(.*):(\d+)(?:-(\d+))?$/;

/** Strips a single matching pair of backticks from a link label, e.g. `` `foo.ts` ``. */
function cleanLinkLabel(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 3 &&
    trimmed.startsWith("`") &&
    trimmed.endsWith("`") &&
    !trimmed.slice(1, -1).includes("`")
  )
    return trimmed.slice(1, -1).trim();
  return trimmed;
}

function parseLinkTarget(label: string, rawTarget: string): TextSpan | null {
  let target = rawTarget.trim();
  if (target.startsWith("<") && target.endsWith(">"))
    target = target.slice(1, -1).trim();
  const cleanLabel = cleanLinkLabel(label);
  if (!target || !cleanLabel) return null;
  // Treat `file.ts:10` / `file.ts:10-20` (no `://`) as a file link with lines,
  // not a URL scheme such as `a.ts:` or `https://host:8080`.
  const isBareColonLine =
    !target.includes("://") &&
    COLON_LINE.test(target) &&
    !target.startsWith(":");
  if (!isBareColonLine && URL_SCHEME.test(target))
    return { url: target, label: cleanLabel };
  let file = target;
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
    // Keep malformed percent sequences verbatim so the validator can inspect them.
  }
  return {
    file,
    label: cleanLabel,
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

export type InlineCodeSpan = string | { code: string };

/**
 * Scans an inline backtick code span starting at `start` (where `input[start] === "\`"`).
 * Returns the parsed code text and next index, or the opening delimiter as literal text
 * when no matching closing delimiter appears on the same line.
 */
function scanCodeSpan(
  input: string,
  start: number,
): { code: string; end: number } | { literal: string; end: number } {
  const n = input.length;
  let ticks = 1;
  while (start + ticks < n && input[start + ticks] === "`") ticks++;
  const delim = "`".repeat(ticks);
  const close = input.indexOf(delim, start + ticks);
  if (close !== -1) {
    let code = input.slice(start + ticks, close);
    if (
      ticks > 1 &&
      code.startsWith(" ") &&
      code.endsWith(" ") &&
      code.trim().length > 0
    )
      code = code.slice(1, -1);
    if (code.length > 0 && !code.includes("\n"))
      return { code, end: close + ticks };
  }
  return { literal: delim, end: start + ticks };
}

/**
 * Splits a string into literal text and inline `` `code` `` spans only.
 * Links and all other Markdown remain literal text, making it safe inside
 * interactive buttons such as plan suggested replies.
 */
export function parseInlineCode(input: string): InlineCodeSpan[] {
  const spans: InlineCodeSpan[] = [];
  let literal = "";
  const flush = () => {
    if (literal) {
      spans.push(literal);
      literal = "";
    }
  };
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i]!;
    if (ch === "`") {
      const scanned = scanCodeSpan(input, i);
      if ("code" in scanned) {
        flush();
        spans.push({ code: scanned.code });
      } else {
        literal += scanned.literal;
      }
      i = scanned.end;
      continue;
    }
    literal += ch;
    i++;
  }
  flush();
  return spans;
}

const ITALIC_BOUNDARY_BEFORE = /[\s([{'".,;:/\-—–]/;
const ITALIC_BOUNDARY_AFTER = /[\s)\]}'".,;:!?/\-—–]/;

function isSpaceOrTab(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

function scanLinkSpan(
  input: string,
  start: number,
): { span: TextSpan; end: number } | null {
  const n = input.length;
  let j = start + 1;
  let bracketDepth = 1;
  while (j < n && bracketDepth > 0 && input[j] !== "\n") {
    if (input[j] === "[") bracketDepth++;
    else if (input[j] === "]") bracketDepth--;
    j++;
  }
  if (bracketDepth !== 0 || input[j] !== "(") return null;
  const label = input.slice(start + 1, j - 1);
  let k = j + 1;
  let closeParen = -1;
  if (input[k] === "<") {
    const gt = input.indexOf(">", k + 1);
    if (gt !== -1 && input[gt + 1] === ")") closeParen = gt + 1;
  } else {
    let parenDepth = 1;
    while (k < n && parenDepth > 0 && input[k] !== "\n") {
      if (input[k] === "(") parenDepth++;
      else if (input[k] === ")") parenDepth--;
      if (parenDepth > 0) k++;
    }
    if (parenDepth === 0) closeParen = k;
  }
  if (closeParen === -1) return null;
  const span = parseLinkTarget(label, input.slice(j + 1, closeParen));
  return span ? { span, end: closeParen + 1 } : null;
}

function findEmphasisClose(
  input: string,
  from: number,
  delim: "**" | "*",
): number {
  const n = input.length;
  const dLen = delim.length;
  let i = from;
  while (i < n) {
    const ch = input[i]!;
    if (ch === "\n" || ch === "\r") return -1;
    if (ch === "`") {
      i = scanCodeSpan(input, i).end;
      continue;
    }
    if (ch === "[") {
      const link = scanLinkSpan(input, i);
      if (link) {
        i = link.end;
        continue;
      }
    }
    if (ch === "*") {
      if (dLen === 2) {
        if (input[i + 1] === "*" && input[i + 2] !== "*") {
          const prev = input[i - 1];
          if (prev && !isSpaceOrTab(prev) && prev !== "*") return i;
        }
        while (i < n && input[i] === "*") i++;
        continue;
      }
      if (input[i + 1] === "*") {
        while (i < n && input[i] === "*") i++;
        continue;
      }
      const prev = input[i - 1];
      const after = input[i + 1];
      if (
        prev &&
        !isSpaceOrTab(prev) &&
        prev !== "*" &&
        (!after || ITALIC_BOUNDARY_AFTER.test(after))
      ) {
        return i;
      }
    }
    i++;
  }
  return -1;
}

function parseInlineSpans(input: string, allowEmphasis: boolean): TextSpan[] {
  const spans: TextSpan[] = [];
  let literal = "";
  const flush = () => {
    if (literal) {
      spans.push(literal);
      literal = "";
    }
  };
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i]!;
    if (ch === "`") {
      const scanned = scanCodeSpan(input, i);
      if ("code" in scanned) {
        flush();
        spans.push({ code: scanned.code });
      } else {
        literal += scanned.literal;
      }
      i = scanned.end;
      continue;
    }
    if (ch === "[") {
      const link = scanLinkSpan(input, i);
      if (link) {
        flush();
        spans.push(link.span);
        i = link.end;
        continue;
      }
    }
    if (allowEmphasis && ch === "*") {
      // Runs of 3+ asterisks stay literal so we never emit partial syntax.
      if (input[i + 1] === "*" && input[i + 2] === "*") {
        let j = i;
        while (j < n && input[j] === "*") j++;
        literal += input.slice(i, j);
        i = j;
        continue;
      }
      const isBold = input[i + 1] === "*";
      const dLen = isBold ? 2 : 1;
      const prev = i > 0 ? input[i - 1] : undefined;
      const next = input[i + dLen];
      const validOpen =
        next !== undefined &&
        next !== "\n" &&
        next !== "\r" &&
        next !== "*" &&
        !isSpaceOrTab(next) &&
        (isBold
          ? !(prev === "/" && next === "/")
          : !prev || ITALIC_BOUNDARY_BEFORE.test(prev));
      if (validOpen) {
        const close = findEmphasisClose(input, i + dLen, isBold ? "**" : "*");
        if (close > i + dLen) {
          const inner = input.slice(i + dLen, close);
          if (inner.trim().length > 0) {
            flush();
            const innerSpans = parseInlineSpans(inner, false);
            for (const part of innerSpans) {
              if (typeof part === "string") {
                if (part.trim().length === 0) spans.push(part);
                else spans.push(isBold ? { bold: part } : { italic: part });
              } else {
                spans.push(part);
              }
            }
            i = close + dLen;
            continue;
          }
        }
      }
      if (isBold) {
        literal += "**";
        i += 2;
        continue;
      }
    }
    literal += ch;
    i++;
  }
  flush();
  return spans;
}

/**
 * Converts a string containing `` `code` ``, `[label](target)`, `**bold**`,
 * and `*italic*` into a canonical `RichText` value (a plain string when no
 * spans are present, or an array of `TextSpan`s).
 */
export function parseInlineMarkdown(input: string): RichText {
  const spans = parseInlineSpans(input, true);
  if (spans.length === 0) return "";
  if (spans.length === 1 && typeof spans[0] === "string") return spans[0];
  return spans;
}
