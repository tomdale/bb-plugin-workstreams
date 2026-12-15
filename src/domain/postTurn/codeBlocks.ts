/**
 * Deterministic extraction and slicing of Markdown fenced code blocks from a
 * finished assistant response.
 *
 * The presentation model receives a compact manifest (`codeBlocks`) alongside
 * `response` and can reference any block by its stable id (`code_1`, `code_2`,
 * ...) in an `excerpt` module instead of re-emitting hundreds of lines inside
 * JSON output. `normalizePresentationOutput` then hydrates the exact verbatim
 * source text before validation and storage.
 */

/** Matches valid language tags accepted by `validateDocument`. */
const VALID_LANGUAGE = /^[A-Za-z0-9_+#.-]+$/;
const MAX_LANGUAGE_CHARS = 32;
const MAX_CONTEXT_CHARS = 100;

export interface ResponseCodeBlock {
  /** Stable 1-based reference handle (`code_1`, `code_2`, ...). */
  id: string;
  /** Validated fence language identifier (e.g., `ts`, `sql`, `diff`), when present. */
  language?: string;
  /** Exact verbatim code inside the fence (CRLF normalized to LF). */
  code: string;
  /** Number of lines in `code`. */
  lines: number;
  /** Character length of `code`. */
  chars: number;
  /** Nearest preceding Markdown heading or label line, for disambiguation. */
  context?: string;
}

export interface ResponseCodeBlockManifestItem {
  id: string;
  language?: string;
  lines: number;
  chars: number;
  context?: string;
}

function normalizeLanguage(info: string): string | undefined {
  const token = info.trim().split(/\s+/, 1)[0]?.trim();
  if (!token) return undefined;
  if (token.length > MAX_LANGUAGE_CHARS || !VALID_LANGUAGE.test(token)) {
    return undefined;
  }
  return token;
}

function cleanContextLine(raw: string): string | undefined {
  const cleaned = raw
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/:+$/, "")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_CONTEXT_CHARS
    ? `${cleaned.slice(0, MAX_CONTEXT_CHARS - 1).trimEnd()}…`
    : cleaned;
}

function findContextBefore(
  lines: readonly string[],
  openLineIndex: number,
): string | undefined {
  let scannedNonEmpty = 0;
  let fallback: string | undefined;
  for (let i = openLineIndex - 1; i >= 0 && scannedNonEmpty < 4; i -= 1) {
    const line = lines[i]!.trim();
    if (!line || /^[-*_]{3,}$/.test(line)) continue;
    // Stop scanning if we hit an earlier closing fence.
    if (/^(?:`{3,}|~{3,})/.test(line)) break;
    scannedNonEmpty += 1;
    if (/^#{1,6}\s+/.test(line)) {
      return cleanContextLine(line);
    }
    if (fallback === undefined) {
      fallback = cleanContextLine(line);
    }
  }
  return fallback;
}

/**
 * Extracts every non-empty Markdown fenced code block (` ``` ` or `~~~`) from
 * `response` in document order, respecting CommonMark fence length matching so
 * nested triple-backtick blocks inside longer fences stay intact.
 */
export function extractResponseCodeBlocks(
  response: string,
): ResponseCodeBlock[] {
  const normalized = response.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ResponseCodeBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const openMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]!);
    if (!openMatch) {
      i += 1;
      continue;
    }
    const fence = openMatch[1]!;
    const fenceChar = fence[0]!;
    const fenceLen = fence.length;
    const info = openMatch[2] ?? "";
    // CommonMark forbids backticks in the info string of a backtick fence.
    if (fenceChar === "`" && info.includes("`")) {
      i += 1;
      continue;
    }

    const openIndex = i;
    const bodyLines: string[] = [];
    i += 1;
    while (i < lines.length) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!);
      if (
        closeMatch &&
        closeMatch[1]![0] === fenceChar &&
        closeMatch[1]!.length >= fenceLen
      ) {
        i += 1;
        break;
      }
      bodyLines.push(lines[i]!);
      i += 1;
    }

    const code = bodyLines.join("\n");
    if (code.trim() === "") continue;

    const language = normalizeLanguage(info);
    const context = findContextBefore(lines, openIndex);
    blocks.push({
      id: `code_${blocks.length + 1}`,
      ...(language ? { language } : {}),
      code,
      lines: bodyLines.length,
      chars: code.length,
      ...(context ? { context } : {}),
    });
  }

  return blocks;
}

/** Compact prompt manifest omitting the raw code body (which is already in `response`). */
export function formatCodeBlockManifest(
  blocks: readonly ResponseCodeBlock[],
): ResponseCodeBlockManifestItem[] {
  return blocks.map(({ id, language, lines, chars, context }) => ({
    id,
    ...(language ? { language } : {}),
    lines,
    chars,
    ...(context ? { context } : {}),
  }));
}

/**
 * Slices a referenced code block to an optional 1-based inclusive line range.
 * Passing neither `startLine` nor `endLine` (or covering the whole block from
 * line 1) returns the full verbatim block unchanged.
 */
export function sliceResponseCodeBlock(
  block: ResponseCodeBlock,
  startLine?: number,
  endLine?: number,
):
  | { ok: true; code: string; startLine?: number }
  | { ok: false; error: string } {
  if (startLine === undefined && endLine === undefined) {
    return { ok: true, code: block.code };
  }
  const start = startLine ?? 1;
  if (start < 1 || start > block.lines) {
    return {
      ok: false,
      error: `codeRef "${block.id}" startLine ${start} is outside its 1–${block.lines} line range.`,
    };
  }
  const requestedEnd = endLine ?? block.lines;
  if (requestedEnd < start) {
    return {
      ok: false,
      error: `codeRef "${block.id}" endLine ${requestedEnd} is before startLine ${start}.`,
    };
  }
  const end = Math.min(requestedEnd, block.lines);
  if (start === 1 && end === block.lines) {
    return {
      ok: true,
      code: block.code,
      ...(startLine !== undefined ? { startLine } : {}),
    };
  }
  const allLines = block.code.split("\n");
  return {
    ok: true,
    code: allLines.slice(start - 1, end).join("\n"),
    startLine: start,
  };
}
