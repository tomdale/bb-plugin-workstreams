import { recapMarkdownSpans } from "./recapFileLinks.ts";

/** A run of literal text, or a reference to a thread by id. */
export type MentionPart = string | { threadId: string };

// The same boundaries BB's Markdown uses: not inside a longer word or path.
const MENTION =
  /(?<![\p{L}\p{N}_.+-])@thread:([A-Za-z0-9_-]+)(?![\p{L}\p{N}_/-])/gu;
const EXACT_MENTION = /^@thread:([A-Za-z0-9_-]+)$/;

/** The thread id when the whole trimmed string is a single `@thread:<id>` mention. */
export function exactThreadMention(text: string): string | null {
  return EXACT_MENTION.exec(text.trim())?.[1] ?? null;
}

/**
 * Splits literal text around `@thread:<id>` mentions. The text itself is never
 * interpreted as Markdown, so code spans and links get no special treatment.
 */
export function splitThreadMentions(text: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let at = 0;
  for (const match of text.matchAll(MENTION)) {
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push({ threadId: match[1]! });
    at = match.index + match[0].length;
  }
  if (at < text.length || parts.length === 0) parts.push(text.slice(at));
  return parts;
}

/**
 * Splits text around `@thread:<id>` mentions while respecting inline code spans,
 * URLs, and Markdown links. A code span holding only a single `@thread:<id>`
 * mention becomes that mention; other code spans, URLs, and links stay intact.
 */
export function splitInlineThreadMentions(text: string): MentionPart[] {
  if (!text.includes("@thread:")) return [text];
  const parts: MentionPart[] = [];
  let buffer = "";
  let last = 0;
  const flush = () => {
    if (!buffer) return;
    parts.push(buffer);
    buffer = "";
  };
  const scan = (chunk: string) => {
    if (!chunk) return;
    for (const part of splitThreadMentions(chunk)) {
      if (typeof part === "string") {
        buffer += part;
      } else {
        flush();
        parts.push(part);
      }
    }
  };
  for (const span of recapMarkdownSpans(text)) {
    scan(text.slice(last, span.index));
    const codeInner = /^`([^`]+)`$/.exec(span.text)?.[1];
    const threadId = codeInner ? exactThreadMention(codeInner) : null;
    if (threadId) {
      flush();
      parts.push({ threadId });
    } else {
      buffer += span.text;
    }
    last = span.index + span.text.length;
  }
  scan(text.slice(last));
  flush();
  return parts.length > 0 ? parts : [text];
}

/** Whether `text` contains at least one renderable inline `@thread:<id>` mention. */
export function hasThreadMention(text: string): boolean {
  if (!text.includes("@thread:")) return false;
  return splitInlineThreadMentions(text).some(
    (part) => typeof part !== "string",
  );
}
