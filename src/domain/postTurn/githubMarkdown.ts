/**
 * Safe, pure parser and body cleaner for GitHub pull request descriptions
 * shown in enhanced response `pull_request` modules.
 *
 * Every parsed node is plain data; callers render text literally as React
 * nodes or Markdown, so untrusted PR descriptions can never inject markup or
 * non-HTTP(S) links.
 */
import { ENHANCED_RESPONSE_LIMITS } from "./document.ts";

export type GitHubInline =
  | { type: "text"; text: string }
  | { type: "code"; code: string }
  | { type: "link"; url: string; label: string }
  | { type: "mention"; handle: string }
  | { type: "bold"; children: GitHubInline[] }
  | { type: "italic"; children: GitHubInline[] }
  | { type: "strike"; children: GitHubInline[] };

export type GitHubListItem = {
  checked?: boolean;
  children: GitHubInline[];
};

export type GitHubBlock =
  | { type: "heading"; level: number; children: GitHubInline[] }
  | { type: "paragraph"; lines: GitHubInline[][] }
  | { type: "list"; ordered: boolean; items: GitHubListItem[] }
  | { type: "quote"; lines: GitHubInline[][] }
  | { type: "code_block"; language?: string; code: string }
  | { type: "rule" };

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DISALLOWED_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const RULE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const UNORDERED_ITEM_RE = /^\s*[-*+]\s+(.*)$/;
const ORDERED_ITEM_RE = /^\s*\d+[.)]\s+(.*)$/;
const TASK_PREFIX_RE = /^\[([ xX])\]\s+(.*)$/;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_+#.-]*)\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/** Formats an ISO timestamp (`2026-12-04T21:56:16Z`) into `Dec 4, 2026`. */
export function formatPullRequestDate(
  raw: string | null | undefined,
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.replace(DISALLOWED_CONTROL, "").trim();
  if (!trimmed) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]|$)/.exec(trimmed);
  if (!match) return trimmed.slice(0, ENHANCED_RESPONSE_LIMITS.prCreatedAt);
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31)
    return trimmed.slice(0, ENHANCED_RESPONSE_LIMITS.prCreatedAt);
  return `${MONTHS[monthIdx]} ${day}, ${year}`;
}

/**
 * Strips HTML comments, embedded badge/image markup, and control characters
 * from a GitHub PR body and clips cleanly to `maxChars`.
 */
export function cleanPullRequestBody(
  raw: string | null | undefined,
  maxChars: number = ENHANCED_RESPONSE_LIMITS.prBody,
): string | undefined {
  if (!raw) return undefined;
  let text = raw.replace(/\r\n?/g, "\n").replace(DISALLOWED_CONTROL, "");
  // Strip HTML comments (PR templates, bot metadata markers).
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  // Strip linked badge images [![alt](img)](url) and standalone images ![alt](url).
  text = text.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  // Normalize <br> tags to line breaks and drop raw <img>/<picture>/<source> tags.
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(
    /<\/?(?:img|picture|source|details|summary)\b[^>]*>/gi,
    "",
  );
  // Trim trailing whitespace on each line and collapse excess blank lines.
  text = text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return undefined;
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, Math.max(1, maxChars - 1));
  const breakAt = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  const clipped = (
    breakAt > maxChars * 0.6 ? cut.slice(0, breakAt) : cut
  ).trimEnd();
  return clipped ? `${clipped}…` : undefined;
}

function pushText(out: GitHubInline[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

function parsePlainTokens(text: string, out: GitHubInline[]): void {
  // Match bare HTTP(S) URLs and @mentions (leaving BB @thread:<id> intact).
  const pattern =
    /https?:\/\/[^\s<>()]+|(?<![\w.@/])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\b(?!:)/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) pushText(out, text.slice(lastIndex, start));
    const token = match[0];
    if (token.startsWith("http://") || token.startsWith("https://")) {
      const stripped = token.replace(/[.,;:!?)\]}'"]+$/, "");
      const trailing = token.slice(stripped.length);
      if (isHttpUrl(stripped)) {
        out.push({ type: "link", url: stripped, label: stripped });
        if (trailing) pushText(out, trailing);
      } else {
        pushText(out, token);
      }
    } else if (match[1]) {
      out.push({ type: "mention", handle: match[1] });
    } else {
      pushText(out, token);
    }
    lastIndex = start + token.length;
  }
  if (lastIndex < text.length) pushText(out, text.slice(lastIndex));
}

function parseInline(text: string, depth = 0): GitHubInline[] {
  const out: GitHubInline[] = [];
  let i = 0;
  let buf = "";
  const flush = () => {
    if (!buf) return;
    parsePlainTokens(buf, out);
    buf = "";
  };

  while (i < text.length) {
    const ch = text[i]!;

    // Inline code: `...`
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", code: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Markdown link: [label](https://...)
    if (ch === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          if (label.trim() && isHttpUrl(url)) {
            flush();
            out.push({ type: "link", url, label: label.trim() });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bold: **...** or __...__
    if (
      depth < 2 &&
      ((ch === "*" && text[i + 1] === "*") ||
        (ch === "_" && text[i + 1] === "_"))
    ) {
      const delim = text.slice(i, i + 2);
      const end = text.indexOf(delim, i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end);
        if (inner.trim()) {
          flush();
          out.push({ type: "bold", children: parseInline(inner, depth + 1) });
          i = end + 2;
          continue;
        }
      }
    }

    // Strikethrough: ~~...~~
    if (depth < 2 && ch === "~" && text[i + 1] === "~") {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end);
        if (inner.trim()) {
          flush();
          out.push({ type: "strike", children: parseInline(inner, depth + 1) });
          i = end + 2;
          continue;
        }
      }
    }

    // Italic: *...* or _..._ (word-bounded so snake_case is preserved)
    if (depth < 2 && (ch === "*" || ch === "_")) {
      const prev = i > 0 ? text[i - 1]! : " ";
      const next = text[i + 1] ?? "";
      const boundaryBefore = ch === "*" || /[\s([{'".,;:-]/.test(prev);
      if (boundaryBefore && next && next !== " " && next !== ch) {
        const end = text.indexOf(ch, i + 1);
        if (end > i + 1) {
          const after = text[end + 1] ?? " ";
          const boundaryAfter = ch === "*" || /[\s)\]}'".,;:!?-]/.test(after);
          const inner = text.slice(i + 1, end);
          if (boundaryAfter && inner.trim() && !inner.endsWith(" ")) {
            flush();
            out.push({
              type: "italic",
              children: parseInline(inner, depth + 1),
            });
            i = end + 1;
            continue;
          }
        }
      }
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

/** Parses cleaned GitHub PR description Markdown into safe typed blocks. */
export function parseGitHubMarkdown(text: string): GitHubBlock[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: GitHubBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const language = fence[2] || undefined;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const current = lines[i]!;
        if (
          new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`).test(current)
        ) {
          i++;
          break;
        }
        codeLines.push(current);
        i++;
      }
      const code = codeLines.join("\n").replace(/\n+$/, "");
      if (code.trim()) {
        blocks.push({
          type: "code_block",
          ...(language ? { language } : {}),
          code,
        });
      }
      continue;
    }

    // Horizontal rule
    if (RULE_RE.test(line)) {
      blocks.push({ type: "rule" });
      i++;
      continue;
    }

    // Heading
    const heading = HEADING_RE.exec(line.trim());
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1]!.length,
        children: parseInline(heading[2]!),
      });
      i++;
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: GitHubInline[][] = [];
      while (i < lines.length) {
        const match = QUOTE_RE.exec(lines[i]!);
        if (!match) break;
        const inner = match[1]!.trim();
        if (inner) quoteLines.push(parseInline(inner));
        i++;
      }
      if (quoteLines.length > 0)
        blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    // Unordered or ordered list
    const isUnordered = UNORDERED_ITEM_RE.test(line);
    const isOrdered = !isUnordered && ORDERED_ITEM_RE.test(line);
    if (isUnordered || isOrdered) {
      const ordered = isOrdered;
      const itemRe = ordered ? ORDERED_ITEM_RE : UNORDERED_ITEM_RE;
      const items: GitHubListItem[] = [];
      while (i < lines.length) {
        const match = itemRe.exec(lines[i]!);
        if (!match) break;
        const rawItem = match[1]!.trim();
        const task = !ordered ? TASK_PREFIX_RE.exec(rawItem) : null;
        if (task) {
          items.push({
            checked: task[1]!.toLowerCase() === "x",
            children: parseInline(task[2]!),
          });
        } else {
          items.push({ children: parseInline(rawItem) });
        }
        i++;
      }
      if (items.length > 0) blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph (consecutive ordinary lines)
    const paraLines: GitHubInline[][] = [];
    while (i < lines.length) {
      const current = lines[i]!;
      if (
        !current.trim() ||
        FENCE_OPEN_RE.test(current) ||
        RULE_RE.test(current) ||
        HEADING_RE.test(current.trim()) ||
        QUOTE_RE.test(current) ||
        UNORDERED_ITEM_RE.test(current) ||
        ORDERED_ITEM_RE.test(current)
      ) {
        break;
      }
      paraLines.push(parseInline(current.trim()));
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}
