/**
 * Safe, pure parser for Slack mrkdwn message text and Slack display helpers
 * (author initials, deterministic avatar tone, and grouped gutter time).
 *
 * Every parsed node is plain data; callers render text literally as React
 * nodes or Markdown, so untrusted Slack messages can never inject markup or
 * non-HTTP(S) links.
 */

export type SlackInline =
  | { type: "text"; text: string }
  | { type: "code"; code: string }
  | { type: "link"; url: string; label: string }
  | { type: "mention"; handle: string; self: boolean }
  | { type: "channel"; name: string }
  | { type: "bold"; children: SlackInline[] }
  | { type: "italic"; children: SlackInline[] }
  | { type: "strike"; children: SlackInline[] }
  | { type: "emoji"; shortcode: string; unicode: string | null };

export type SlackBlock =
  | { type: "paragraph"; lines: SlackInline[][] }
  | { type: "quote"; lines: SlackInline[][] }
  | { type: "code_block"; code: string };

const BROADCAST_HANDLES = new Set(["here", "channel", "everyone"]);

/** Common standard Slack emoji shortcodes mapped to Unicode characters. */
const STANDARD_EMOJI: Readonly<Record<string, string>> = {
  "+1": "👍",
  "-1": "👎",
  "100": "💯",
  arrow_right: "➡️",
  bug: "🐛",
  bulb: "💡",
  checkered_flag: "🏁",
  clap: "👏",
  eyes: "👀",
  fire: "🔥",
  green_circle: "🟢",
  heart: "❤️",
  heavy_check_mark: "✔️",
  hourglass: "⏳",
  joy: "😂",
  link: "🔗",
  lock: "🔒",
  melting_face: "🫠",
  memo: "📝",
  partying_face: "🥳",
  point_right: "👉",
  pray: "🙏",
  raised_hands: "🙌",
  red_circle: "🔴",
  rocket: "🚀",
  rotating_light: "🚨",
  saluting_face: "🫡",
  shrug: "🤷",
  slightly_smiling_face: "🙂",
  smile: "😄",
  sob: "😭",
  sparkles: "✨",
  stopwatch: "⏱️",
  sweat_smile: "😅",
  tada: "🎉",
  thinking_face: "🤔",
  thumbsdown: "👎",
  thumbsup: "👍",
  upside_down_face: "🙃",
  warning: "⚠️",
  wave: "👋",
  white_check_mark: "✅",
  wrench: "🔧",
  x: "❌",
  yellow_circle: "🟡",
};

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

const TRAILING_PUNCT = /[.,;:!?)]+$/;

function trimUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0) {
    const last = url.at(-1)!;
    if (last === ")") {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if (/[.,;:!?]/.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return { url, trailing };
}

function pushText(out: SlackInline[], text: string) {
  if (!text) return;
  const last = out.at(-1);
  if (last && last.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function isDelimiterStart(input: string, index: number): boolean {
  if (index === 0) return true;
  return !isWordChar(input[index - 1]);
}

function findStyleClose(
  input: string,
  delim: string,
  start: number,
): number | null {
  if (start + 1 >= input.length) return null;
  if (/\s/.test(input[start + 1]!)) return null;
  for (let i = start + 1; i < input.length; i++) {
    if (input[i] !== delim) continue;
    if (i === start + 1) continue;
    if (/\s/.test(input[i - 1]!)) continue;
    if (isWordChar(input[i + 1])) continue;
    return i;
  }
  return null;
}

function parseInline(
  input: string,
  selfSet: ReadonlySet<string>,
  depth = 0,
): SlackInline[] {
  const out: SlackInline[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    // Inline `code`
    if (ch === "`") {
      const end = input.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push({ type: "code", code: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Raw Slack angle-bracket tokens: <@U|handle>, <#C|name>, <!here>, <https://...|label>
    if (ch === "<") {
      const end = input.indexOf(">", i + 1);
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        const userMatch = /^@([A-Z0-9]+)(?:\|([^>]+))?$/i.exec(inner);
        if (userMatch) {
          const handle = (userMatch[2] ?? userMatch[1]!).replace(/^@/, "");
          out.push({
            type: "mention",
            handle,
            self: selfSet.has(handle.toLowerCase()),
          });
          i = end + 1;
          continue;
        }
        const channelMatch = /^#([A-Z0-9]+)(?:\|([^>]+))?$/i.exec(inner);
        if (channelMatch) {
          const name = (channelMatch[2] ?? channelMatch[1]!).replace(/^#/, "");
          out.push({ type: "channel", name });
          i = end + 1;
          continue;
        }
        const specialMatch = /^!([a-z0-9^_-]+)(?:\|([^>]+))?$/i.exec(inner);
        if (specialMatch) {
          const rawHandle = (specialMatch[2] ?? specialMatch[1]!).replace(
            /^@/,
            "",
          );
          const lower = rawHandle.toLowerCase();
          out.push({
            type: "mention",
            handle: rawHandle,
            self: BROADCAST_HANDLES.has(lower) || selfSet.has(lower),
          });
          i = end + 1;
          continue;
        }
        const pipeIdx = inner.indexOf("|");
        const rawUrl = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
        const rawLabel = pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : rawUrl;
        if (isHttpUrl(rawUrl)) {
          out.push({ type: "link", url: rawUrl, label: rawLabel || rawUrl });
          i = end + 1;
          continue;
        }
      }
    }

    // Markdown link [label](https://...)
    if (ch === "[") {
      const linkMatch = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(
        input.slice(i),
      );
      if (linkMatch && isHttpUrl(linkMatch[2]!)) {
        out.push({ type: "link", label: linkMatch[1]!, url: linkMatch[2]! });
        i += linkMatch[0].length;
        continue;
      }
    }

    // Bare HTTP(S) URL
    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || !isWordChar(input[i - 1])) &&
      /^https?:\/\//i.test(input.slice(i))
    ) {
      const urlMatch = /^https?:\/\/[^\s<>]+/i.exec(input.slice(i));
      if (urlMatch) {
        const { url } = trimUrlPunctuation(urlMatch[0]);
        if (isHttpUrl(url)) {
          out.push({ type: "link", url, label: url });
          i += url.length;
          continue;
        }
      }
    }

    // @mention (never inside an email address like alice@example.com, and
    // never consuming a BB @thread:<id> reference).
    if (
      ch === "@" &&
      (i === 0 || !isWordChar(input[i - 1])) &&
      !/^@thread:[a-zA-Z0-9_-]+/.test(input.slice(i))
    ) {
      const mentionMatch = /^@([a-zA-Z0-9][a-zA-Z0-9._-]{0,39})/.exec(
        input.slice(i),
      );
      if (mentionMatch) {
        const handle = mentionMatch[1]!.replace(TRAILING_PUNCT, "");
        if (handle.length > 0) {
          const lower = handle.toLowerCase();
          out.push({
            type: "mention",
            handle,
            self: BROADCAST_HANDLES.has(lower) || selfSet.has(lower),
          });
          i += 1 + handle.length;
          continue;
        }
      }
    }

    // #channel (lowercase letter start so #123 and repo#482 stay plain text)
    if (ch === "#" && (i === 0 || /[\s([{"']/.test(input[i - 1]!))) {
      const chanMatch = /^#([a-z][a-z0-9_-]{1,79})(?![A-Za-z0-9_-])/.exec(
        input.slice(i),
      );
      if (chanMatch) {
        out.push({ type: "channel", name: chanMatch[1]! });
        i += chanMatch[0].length;
        continue;
      }
    }

    // :emoji_shortcode:
    if (ch === ":" && (i === 0 || !isWordChar(input[i - 1]))) {
      const emojiMatch = /^:([a-z0-9_+-]{1,40}):/.exec(input.slice(i));
      if (emojiMatch) {
        const shortcode = emojiMatch[1]!;
        out.push({
          type: "emoji",
          shortcode,
          unicode: STANDARD_EMOJI[shortcode] ?? null,
        });
        i += emojiMatch[0].length;
        continue;
      }
    }

    // Slack mrkdwn emphasis: *bold*, _italic_, ~strike~
    if (
      depth < 2 &&
      (ch === "*" || ch === "_" || ch === "~") &&
      isDelimiterStart(input, i)
    ) {
      const end = findStyleClose(input, ch, i);
      if (end !== null) {
        const children = parseInline(
          input.slice(i + 1, end),
          selfSet,
          depth + 1,
        );
        if (ch === "*") out.push({ type: "bold", children });
        else if (ch === "_") out.push({ type: "italic", children });
        else out.push({ type: "strike", children });
        i = end + 1;
        continue;
      }
    }

    pushText(out, ch);
    i++;
  }

  return out;
}

/**
 * Splits a Slack message into paragraphs, blockquotes (`>`), and fenced code
 * blocks (```), parsing inline mrkdwn inside paragraphs and quotes.
 */
export function parseSlackMrkdwn(
  text: string,
  selfHandles?: readonly string[],
): SlackBlock[] {
  const selfSet = new Set(
    (selfHandles ?? [])
      .map((h) => h.trim().replace(/^@/, "").toLowerCase())
      .filter(Boolean),
  );
  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: SlackBlock[] = [];
  let paraLines: SlackInline[][] = [];
  let quoteLines: SlackInline[][] = [];

  const flushParagraph = () => {
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
      paraLines = [];
    }
  };
  const flushQuote = () => {
    if (quoteLines.length > 0) {
      blocks.push({ type: "quote", lines: quoteLines });
      quoteLines = [];
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!;

    // Fenced code block ```...```
    if (line.trimStart().startsWith("```")) {
      flushParagraph();
      flushQuote();
      const trimmed = line.trimStart().slice(3);
      const sameLineClose = trimmed.indexOf("```");
      if (sameLineClose >= 0) {
        const inlineCode = trimmed.slice(0, sameLineClose).trim();
        if (inlineCode) blocks.push({ type: "code_block", code: inlineCode });
        continue;
      }
      const codeLines: string[] = [];
      if (trimmed.trim()) codeLines.push(trimmed);
      let j = i + 1;
      for (; j < rawLines.length; j++) {
        const next = rawLines[j]!;
        const closeAt = next.indexOf("```");
        if (closeAt >= 0) {
          const before = next.slice(0, closeAt);
          if (before) codeLines.push(before);
          break;
        }
        codeLines.push(next);
      }
      blocks.push({ type: "code_block", code: codeLines.join("\n") });
      i = j;
      continue;
    }

    // Blockquote line: `> text` or `>`
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      const body = line.replace(/^\s*>\s?/, "");
      quoteLines.push(parseInline(body, selfSet));
      continue;
    }

    // Blank line separates paragraphs / ends quote
    if (line.trim() === "") {
      flushParagraph();
      flushQuote();
      continue;
    }

    flushQuote();
    paraLines.push(parseInline(line, selfSet));
  }

  flushParagraph();
  flushQuote();
  return blocks;
}

/** One or two uppercase initials for a Slack author's rounded-square avatar. */
export function slackAuthorInitials(author: string): string {
  const words = author
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words.at(-1)![0] ?? ""}`.toUpperCase();
}

export const SLACK_AVATAR_TONE_COUNT = 6;

/** Deterministic avatar tone bucket (`0..5`) for an author name. */
export function slackAuthorTone(author: string): number {
  let hash = 2166136261;
  const key = author.trim().toLowerCase();
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % SLACK_AVATAR_TONE_COUNT;
}

/** Compact clock time for a grouped consecutive message gutter (e.g. `1:41`). */
export function slackCompactTime(timestamp: string): string {
  const match = /\b(\d{1,2}:\d{2})(?:\s*[AP]M)?\b/i.exec(timestamp);
  return match ? match[1]! : timestamp;
}
