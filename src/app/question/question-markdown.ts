import { hasThreadMention } from "../../domain/threadMentions.ts";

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

export type QuestionDetailsBlock =
  | { kind: "markdown"; content: string }
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[][] };

function stripTrailingHardBreak(line: string): string {
  return line.replace(/(?: {2}|\\)$/, "");
}

/**
 * Splits `details` into renderable blocks only when at least one paragraph or
 * flat list item contains a `@thread:<id>` mention outside fenced code blocks.
 * Returns `null` when the text needs no special thread-chip rendering so
 * callers can pass `formatQuestionText(source)` directly to `<Markdown>`.
 */
export function parseQuestionDetailsBlocks(
  source: string,
): QuestionDetailsBlock[] | null {
  if (!source.includes("@thread:")) return null;
  const lines = classify(source);
  const hasRenderableMention = lines.some(
    (line) =>
      (line.kind === "text" || line.kind === "item") &&
      hasThreadMention(line.text),
  );
  if (!hasRenderableMention) return null;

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
    blocks.push({
      kind: "markdown",
      content: formatQuestionText(markdownLines.join("\n")),
    });
    markdownLines = [];
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (
      line.kind === "blank" ||
      line.kind === "code" ||
      line.kind === "block"
    ) {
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
          lines: run.map(stripTrailingHardBreak),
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
        items.push([stripTrailingHardBreak(match[4]!)]);
        index += 1;
        continue;
      }
      if (
        current.kind === "text" &&
        indentOf(current.text) >= baseIndent + ITEM_CONTINUATION_INDENT
      ) {
        rawRun.push(current.text);
        if (items.length > 0) {
          items[items.length - 1]!.push(
            stripTrailingHardBreak(current.text.trimStart()),
          );
        }
        index += 1;
        continue;
      }
      break;
    }

    if (!nested && rawRun.some(hasThreadMention)) {
      flushMarkdown();
      blocks.push({ kind: "list", ordered, items });
    } else {
      markdownLines.push(...rawRun);
    }
  }

  flushMarkdown();
  return blocks;
}
