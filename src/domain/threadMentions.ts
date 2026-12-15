import { recapMarkdownSpans } from "./recapFileLinks.ts";

/** A run of literal text, or a reference to a thread by id (with optional `#msg=<seq>` hash). */
export type MentionPart = string | { threadId: string; hash?: string };

/** A parsed thread reference (explicit `@thread:<id>` or bare `thr_<id>`). */
export type ParsedThreadMention = { threadId: string; hash?: string };

// Explicit `@thread:<id>` mentions match any BB thread id, while bare BB ids
// require the canonical 10+ lowercase alphanumeric `thr_` shape so short
// identifiers (`thr_status`, `thr_a`) never turn into chips. Lookbehind and
// lookahead reject mentions embedded in words, paths, branch names, URLs, or
// filenames while keeping punctuation (`(thr_...)`, `thr_...: ...`, `thr_....`).
const MENTION =
  /(?<![\p{L}\p{N}_.+:/-])(?:@thread:([A-Za-z0-9_-]+)|(thr_[a-z0-9]{10,40}))(#msg=(?:0|[1-9]\d*))?(?![\p{L}\p{N}_/-]|:\S|\.\p{L})/gu;
const EXACT_MENTION =
  /^(?:@thread:([A-Za-z0-9_-]+)|(thr_[a-z0-9]{10,40}))(#msg=(?:0|[1-9]\d*))?$/;

/** Cheap pre-check before running regex or block splitting. */
export function mayContainThreadMention(text: string): boolean {
  return text.includes("@thread:") || text.includes("thr_");
}

/** Parses a whole trimmed string when it is a single thread reference. */
export function parseExactThreadMention(
  text: string,
): ParsedThreadMention | null {
  const match = EXACT_MENTION.exec(text.trim());
  if (!match) return null;
  const threadId = match[1] ?? match[2]!;
  const hash = match[3];
  return hash ? { threadId, hash } : { threadId };
}

/** The thread id when the whole trimmed string is a single thread reference. */
export function exactThreadMention(text: string): string | null {
  return parseExactThreadMention(text)?.threadId ?? null;
}

/**
 * Splits literal text around `@thread:<id>` mentions and bare `thr_<id>`
 * thread ids. The text itself is never interpreted as Markdown, so code spans
 * and links get no special treatment.
 */
export function splitThreadMentions(text: string): MentionPart[] {
  if (!mayContainThreadMention(text)) return [text];
  const parts: MentionPart[] = [];
  let at = 0;
  for (const match of text.matchAll(MENTION)) {
    if (match.index > at) parts.push(text.slice(at, match.index));
    const threadId = match[1] ?? match[2]!;
    const hash = match[3];
    parts.push(hash ? { threadId, hash } : { threadId });
    at = match.index + match[0].length;
  }
  if (at < text.length || parts.length === 0) parts.push(text.slice(at));
  return parts;
}

/**
 * Splits text around `@thread:<id>` mentions and bare `thr_<id>` ids while
 * respecting inline code spans, URLs, and Markdown links. A code span holding
 * only a single thread reference becomes that mention; other code spans, URLs,
 * and links stay intact.
 */
export function splitInlineThreadMentions(text: string): MentionPart[] {
  if (!mayContainThreadMention(text)) return [text];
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
    const parsed = codeInner ? parseExactThreadMention(codeInner) : null;
    if (parsed) {
      flush();
      parts.push(parsed);
    } else {
      buffer += span.text;
    }
    last = span.index + span.text.length;
  }
  scan(text.slice(last));
  flush();
  return parts.length > 0 ? parts : [text];
}

/** Whether `text` contains at least one renderable inline thread mention. */
export function hasThreadMention(text: string): boolean {
  if (!mayContainThreadMention(text)) return false;
  return splitInlineThreadMentions(text).some(
    (part) => typeof part !== "string",
  );
}
