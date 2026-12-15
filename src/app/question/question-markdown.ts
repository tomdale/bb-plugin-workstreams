import {
  hasThreadMention,
  mayContainThreadMention,
} from "../../domain/threadMentions.ts";

/**
 * Prepares agent-written question text for BB's Markdown renderer.
 *
 * That renderer follows CommonMark without soft-break preservation: a single
 * newline renders as a space, and a "•" is ordinary text. Agents write
 * plain-text lists and one-fact-per-line paragraphs exactly that way, so a
 * card would show them as one run-on paragraph. This restores the line
 * structure the agent wrote and leaves everything else, including fenced code,
 * untouched. Running it on its own output changes nothing.
 */

type LineKind = "blank" | "code" | "item" | "block" | "text";

interface Line {
  text: string;
  kind: LineKind;
}

const UNICODE_BULLET = /^([ \t]*)[•‣◦▪●∙·][ \t]+/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
/** Headings, quotes, table rows, HTML, thematic breaks and setext underlines,
 * and indented code: lines whose own syntax a trailing break would corrupt. */
const OTHER_BLOCK =
  /^(?:[ \t]*(?:#{1,6}(?:[ \t]|$)|>|\||<)|[ \t]*([-*_=])(?:[ \t]*\1){2,}[ \t]*$| {4}|\t)/;
/** A continuation line of a list item is indented at least this far. */
const ITEM_CONTINUATION_INDENT = 2;

function classify(source: string): Line[] {
  let fence: string | null = null;
  return source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((raw): Line => {
      const marker = FENCE.exec(raw)?.[1];
      if (fence !== null) {
        if (
          marker !== undefined &&
          marker[0] === fence[0] &&
          marker.length >= fence.length &&
          raw.trim() === marker
        )
          fence = null;
        return { text: raw, kind: "code" };
      }
      if (marker !== undefined) {
        fence = marker;
        return { text: raw, kind: "code" };
      }
      if (raw.trim() === "") return { text: "", kind: "blank" };
      const text = raw.replace(UNICODE_BULLET, "$1- ");
      if (LIST_ITEM.test(text)) return { text, kind: "item" };
      return { text, kind: OTHER_BLOCK.test(text) ? "block" : "text" };
    });
}

const indentOf = (text: string) => text.length - text.trimStart().length;

export function formatQuestionText(source: string): string {
  const lines = classify(source);
  const out: string[] = [];
  // Whether the previous lines belong to an open list item, which an
  // unindented paragraph line ends rather than continues.
  let inList = false;
  lines.forEach(({ text, kind }, index) => {
    const previous = lines[index - 1]?.kind;
    const next = lines[index + 1];
    if (kind === "item" && previous === "text" && !inList) out.push("");
    if (
      kind === "text" &&
      inList &&
      indentOf(text) < ITEM_CONTINUATION_INDENT
    ) {
      if (previous !== "blank") out.push("");
      inList = false;
    }
    if (kind === "item") inList = true;
    if (kind === "block") inList = false;
    const continuesParagraph =
      (kind === "text" || kind === "item") &&
      next?.kind === "text" &&
      !(inList && indentOf(next.text) < ITEM_CONTINUATION_INDENT);
    out.push(
      continuesParagraph && !/(?: {2}|\\)$/.test(text)
        ? `${text.trimEnd()}  `
        : text,
    );
  });
  return out.join("\n");
}

const LIST_ITEM_PARTS = /^([ \t]*)(?:([-*+])|(\d{1,9})[.)])[ \t]+([\s\S]*)$/;
const ATX_HEADING = /^[ \t]*(#{1,6})[ \t]+([\s\S]*?)(?:[ \t]+#+[ \t]*)?$/;
const BLOCKQUOTE_LINE = /^[ \t]*>[ \t]?([\s\S]*)$/;

export type QuestionDetailsBlock =
  | { kind: "markdown"; content: string }
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: "blockquote"; lines: string[] }
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[][] };

function stripTrailingHardBreak(line: string): string {
  return line.replace(/(?: {2}|\\)$/, "");
}

function hasExplicitHardBreak(line: string): boolean {
  return /(?: {2}|\\)$/.test(line);
}

/**
 * Joins CommonMark soft-wrapped lines into single lines while keeping explicit
 * trailing hard breaks (`  ` or `\`) as separate lines.
 */
function collapseSoftBreaks(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const clean = stripTrailingHardBreak(lines[i]!);
    if (out.length === 0 || hasExplicitHardBreak(lines[i - 1]!)) {
      out.push(clean);
    } else {
      out[out.length - 1] = `${out[out.length - 1]} ${clean.trimStart()}`;
    }
  }
  return out;
}

/**
 * Splits Markdown into renderable blocks only when at least one paragraph,
 * heading, blockquote, or flat list item contains a thread mention outside
 * fenced code blocks. Returns `null` when the text needs no special
 * thread-chip rendering so callers can pass it directly to `<Markdown>`.
 */
export function parseQuestionDetailsBlocks(
  source: string,
  options?: { preserveSoftBreaks?: boolean },
): QuestionDetailsBlock[] | null {
  if (!mayContainThreadMention(source)) return null;
  const preserveSoftBreaks = options?.preserveSoftBreaks ?? true;
  const lines = classify(source);
  const hasRenderableMention = lines.some((line) => {
    if (line.kind === "text" || line.kind === "item")
      return hasThreadMention(line.text);
    if (line.kind === "block") {
      const heading = ATX_HEADING.exec(line.text);
      if (heading) return hasThreadMention(heading[2]!);
      const quote = BLOCKQUOTE_LINE.exec(line.text);
      if (quote) return hasThreadMention(quote[1]!);
    }
    return false;
  });
  if (!hasRenderableMention) return null;

  const normalizeLines = (raw: readonly string[]): string[] =>
    preserveSoftBreaks
      ? raw.map(stripTrailingHardBreak)
      : collapseSoftBreaks(raw);

  const blocks: QuestionDetailsBlock[] = [];
  let markdownLines: string[] = [];
  const flushMarkdown = () => {
    while (markdownLines.length > 0 && markdownLines[0]!.trim() === "")
      markdownLines.shift();
    while (
      markdownLines.length > 0 &&
      markdownLines[markdownLines.length - 1]!.trim() === ""
    )
      markdownLines.pop();
    if (markdownLines.length === 0) return;
    const raw = markdownLines.join("\n");
    blocks.push({
      kind: "markdown",
      content: preserveSoftBreaks ? formatQuestionText(raw) : raw,
    });
    markdownLines = [];
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.kind === "blank" || line.kind === "code") {
      markdownLines.push(line.text);
      index += 1;
      continue;
    }

    if (line.kind === "block") {
      const heading = ATX_HEADING.exec(line.text);
      if (heading && hasThreadMention(heading[2]!)) {
        flushMarkdown();
        blocks.push({
          kind: "heading",
          level: heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
          text: heading[2]!.trim(),
        });
        index += 1;
        continue;
      }
      if (BLOCKQUOTE_LINE.test(line.text)) {
        const start = index;
        const quoteTexts: string[] = [];
        while (
          index < lines.length &&
          lines[index]!.kind === "block" &&
          BLOCKQUOTE_LINE.test(lines[index]!.text)
        ) {
          quoteTexts.push(BLOCKQUOTE_LINE.exec(lines[index]!.text)![1]!);
          index += 1;
        }
        if (quoteTexts.some(hasThreadMention)) {
          flushMarkdown();
          blocks.push({
            kind: "blockquote",
            lines: normalizeLines(quoteTexts),
          });
        } else {
          markdownLines.push(
            ...lines.slice(start, index).map((item) => item.text),
          );
        }
        continue;
      }
      markdownLines.push(line.text);
      index += 1;
      continue;
    }

    if (line.kind === "text") {
      const start = index;
      while (index < lines.length && lines[index]!.kind === "text") index += 1;
      const run = lines.slice(start, index).map((item) => item.text);
      if (run.some(hasThreadMention)) {
        flushMarkdown();
        blocks.push({
          kind: "paragraph",
          lines: normalizeLines(run),
        });
      } else {
        markdownLines.push(...run);
      }
      continue;
    }

    // `line.kind === "item"`: collect a contiguous list of the same kind.
    const firstMatch = LIST_ITEM_PARTS.exec(line.text);
    const ordered = Boolean(firstMatch?.[3]);
    const baseIndent = firstMatch?.[1]?.length ?? 0;
    const rawRun: string[] = [];
    const items: string[][] = [];
    let nested = false;

    while (index < lines.length) {
      const current = lines[index]!;
      if (current.kind === "item") {
        const match = LIST_ITEM_PARTS.exec(current.text);
        if (!match) break;
        const itemIndent = match[1]!.length;
        const itemOrdered = Boolean(match[3]);
        if (itemIndent > baseIndent) {
          nested = true;
          rawRun.push(current.text);
          index += 1;
          continue;
        }
        if (itemOrdered !== ordered || itemIndent !== baseIndent) break;
        rawRun.push(current.text);
        items.push([match[4]!]);
        index += 1;
        continue;
      }
      if (
        current.kind === "text" &&
        indentOf(current.text) >= baseIndent + ITEM_CONTINUATION_INDENT
      ) {
        rawRun.push(current.text);
        if (items.length > 0) {
          items[items.length - 1]!.push(current.text.trimStart());
        }
        index += 1;
        continue;
      }
      break;
    }

    if (!nested && rawRun.some(hasThreadMention)) {
      flushMarkdown();
      blocks.push({
        kind: "list",
        ordered,
        items: items.map((itemLines) => normalizeLines(itemLines)),
      });
    } else {
      markdownLines.push(...rawRun);
    }
  }

  flushMarkdown();
  return blocks;
}
