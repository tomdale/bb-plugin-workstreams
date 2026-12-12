/**
 * Deterministic extraction of triggering Slack message(s) from a thread's
 * first user prompt, so enhanced responses show the exact incoming Slack message(s)
 * verbatim without relying on the presentation model or losing messages to
 * prompt truncation.
 */
import {
  ENHANCED_RESPONSE_LIMITS,
  DOCUMENT_LIMITS,
  isEnhancedResponseDocument,
  type EnhancedDocument,
  type SlackEnhancedResponseModule,
  type SlackChannelKind,
  type SlackMessageItem,
} from "./document.ts";

const UNTRUSTED_SLACK_TAG =
  /<untrusted_slack_([a-z0-9_-]+)>([\s\S]*?)<\/untrusted_slack_\1>/gi;

const MESSAGE_HEADER = /^Message\s+\d+\s*\|(.*)$/i;

const MESSAGE_SEPARATOR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

function cleanSlackTs(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^`|`$/g, "");
  return /^\d+(?:\.\d+)?$/.test(cleaned) ? cleaned : undefined;
}

function extractThreadTsFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return cleanSlackTs(
      new URL(url).searchParams.get("thread_ts") ?? undefined,
    );
  } catch {
    return undefined;
  }
}

function joinMessageBody(
  bodyLines: readonly string[],
  stripTrailingSeparator: boolean,
): string {
  const lines = [...bodyLines];
  while (lines.length > 0 && lines.at(-1)!.trim() === "") lines.pop();
  if (
    stripTrailingSeparator &&
    lines.length > 0 &&
    MESSAGE_SEPARATOR.test(lines.at(-1)!)
  ) {
    lines.pop();
  }
  return lines.join("\n").trim();
}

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

function cleanText(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(DISALLOWED_CONTROL, "");
}

function clip(value: string, limit: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

function validHttpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > DOCUMENT_LIMITS.url || /\s/.test(trimmed))
    return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:")
      return trimmed;
  } catch {
    return undefined;
  }
  return undefined;
}

function decodeSlackEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** Parses `YYYY-MM-DD HH:MM:SS TZ` or ISO timestamps into `Dec 4, 1:40 PM`. */
export function formatSlackTimestamp(raw: string): string {
  const trimmed = cleanText(raw).trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:\s*[A-Za-z0-9+:-]+)?$/.exec(
      trimmed,
    );
  if (!match) return clip(trimmed, ENHANCED_RESPONSE_LIMITS.slackTimestamp);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour24 = Number(match[4]);
  const minute = match[5]!;
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31 || hour24 > 23)
    return clip(trimmed, ENHANCED_RESPONSE_LIMITS.slackTimestamp);
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${MONTHS[monthIdx]} ${day}, ${hour12}:${minute} ${period}`;
}

function parseAuthorField(raw: string): {
  author: string;
  bot: boolean;
  userId?: string;
} {
  let working = cleanText(raw).trim();
  let userId: string | undefined;
  const idMatch = /\s*\((`?)([UWB][A-Z0-9]{6,})\1\)\s*$/.exec(working);
  if (idMatch) {
    userId = idMatch[2];
    working = working.slice(0, idMatch.index).trim();
  }
  let bot = false;
  const botMatch = /\s*(?:\(bot\)|\[bot\])\s*$/i.exec(working);
  if (botMatch) {
    bot = true;
    working = working.slice(0, botMatch.index).trim();
  }
  return {
    author: clip(working || "Unknown", ENHANCED_RESPONSE_LIMITS.slackAuthor),
    bot,
    userId,
  };
}

function metadataField(prompt: string, label: string): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `^\\s*-\\s+\\*\\*${escaped}:\\*\\*\\s*(.+)$`,
    "im",
  ).exec(prompt);
  return match?.[1]?.trim();
}

function parseChannelMetadata(
  rawChannel: string | undefined,
  tagKinds: readonly string[],
): { channel?: string; channelKind?: SlackChannelKind } {
  if (rawChannel) {
    // Strip trailing Slack channel ID like (`C0123456789`) or (C0123456789)
    const withoutId = rawChannel
      .replace(/\s*\((`?)[CDGW][A-Z0-9]{6,}\1\)\s*$/i, "")
      .trim();
    if (/\b(?:group\s+dm|mpim|group\s+direct\s+message)\b/i.test(withoutId)) {
      return { channel: "Group direct message", channelKind: "group_dm" };
    }
    if (/\b(?:1:1\s+dm|direct\s+message|\bdm\b)\b/i.test(withoutId)) {
      return { channel: "Direct message", channelKind: "dm" };
    }
    const isPrivate = /\bprivate\s+channel\b/i.test(withoutId);
    const cleaned = withoutId
      .replace(/\s*\((?:public|private)\s+channel\)\s*$/i, "")
      .trim();
    if (cleaned) {
      return {
        channel: clip(cleaned, ENHANCED_RESPONSE_LIMITS.slackChannel),
        channelKind: isPrivate ? "private_channel" : "channel",
      };
    }
  }
  if (tagKinds.some((k) => k === "dm")) {
    return { channel: "Direct message", channelKind: "dm" };
  }
  return {};
}

function extractRecipient(prompt: string): { name?: string; userId?: string } {
  const tagged =
    /^([^\n(`]{1,80}?)\s*\(`([UW][A-Z0-9]{6,})`\)\s+was\s+tagged\b/im.exec(
      prompt,
    );
  if (tagged) return { name: tagged[1]!.trim(), userId: tagged[2] };
  const arrived =
    /\barrived\s+for\s+([^\n(`]{1,80}?)\s*\(`([UW][A-Z0-9]{6,})`\)/i.exec(
      prompt,
    );
  if (arrived) return { name: arrived[1]!.trim(), userId: arrived[2] };
  return {};
}

function normalizeSlackBody(
  rawBody: string,
  userNames: ReadonlyMap<string, string>,
  recipientId: string | undefined,
  selfHandles: Set<string>,
): string {
  const decoded = decodeSlackEntities(cleanText(rawBody)).trim();
  const normalized = decoded.replace(/<([^>\n]+)>/g, (full, inner: string) => {
    // <@U12345|handle> or <@U12345>
    const userMatch = /^@([UW][A-Z0-9]+)(?:\|([^>]+))?$/i.exec(inner);
    if (userMatch) {
      const id = userMatch[1]!;
      const explicit = userMatch[2]?.trim().replace(/^@/, "");
      const resolved = explicit || userNames.get(id) || id;
      if (recipientId && id.toUpperCase() === recipientId.toUpperCase()) {
        selfHandles.add(resolved);
      }
      return `@${resolved}`;
    }
    // <#C12345|channel-name>
    const chanMatch = /^#([CG][A-Z0-9]+)(?:\|([^>]+))?$/i.exec(inner);
    if (chanMatch) {
      const name = (chanMatch[2] ?? chanMatch[1]!).trim().replace(/^#/, "");
      return `#${name}`;
    }
    // <!here>, <!channel>, <!everyone>, <!subteam^S123|@team>
    const specialMatch = /^!([a-z0-9^_-]+)(?:\|([^>]+))?$/i.exec(inner);
    if (specialMatch) {
      const label = (specialMatch[2] ?? specialMatch[1]!)
        .trim()
        .replace(/^@/, "");
      return `@${label}`;
    }
    // <mailto:addr|label>
    const mailtoMatch = /^mailto:([^|]+)(?:\|(.+))?$/i.exec(inner);
    if (mailtoMatch) {
      return (mailtoMatch[2] ?? mailtoMatch[1]!).trim();
    }
    // <https://example.com|label> or <https://example.com>
    const pipeIdx = inner.indexOf("|");
    const rawUrl = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const valid = validHttpUrl(rawUrl);
    if (valid) {
      const label = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";
      if (label && label !== valid) return `[${label}](${valid})`;
      return valid;
    }
    return full;
  });
  return clip(normalized, ENHANCED_RESPONSE_LIMITS.slackMessageText);
}

function parsePipeHeader(rest: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const segment of rest.split("|")) {
    const colon = segment.indexOf(":");
    if (colon < 0) continue;
    const key = segment.slice(0, colon).trim().toLowerCase();
    const value = segment.slice(colon + 1).trim();
    if (key && value) fields[key] = value;
  }
  return fields;
}

/**
 * Extracts a structured `SlackEnhancedResponseModule` when `userPrompt` contains a Slack
 * trigger envelope (`<untrusted_slack_*>`). Returns `null` for ordinary prompts.
 */
export function parseSlackTrigger(
  userPrompt: string | null | undefined,
): SlackEnhancedResponseModule | null {
  if (!userPrompt) return null;
  const tagBlocks: { kind: string; content: string }[] = [];
  for (const match of userPrompt.matchAll(UNTRUSTED_SLACK_TAG)) {
    const kind = match[1]!.toLowerCase();
    const content = match[2] ?? "";
    if (content.trim()) tagBlocks.push({ kind, content });
  }
  if (tagBlocks.length === 0) return null;

  const recipient = extractRecipient(userPrompt);
  const userNames = new Map<string, string>();
  if (recipient.userId && recipient.name) {
    userNames.set(recipient.userId, recipient.name);
  }
  const metaSenderRaw = metadataField(userPrompt, "Sender");
  const metaSender = metaSenderRaw ? parseAuthorField(metaSenderRaw) : null;
  if (metaSender?.userId) userNames.set(metaSender.userId, metaSender.author);

  const metaChannelRaw = metadataField(userPrompt, "Channel");
  const { channel, channelKind } = parseChannelMetadata(
    metaChannelRaw,
    tagBlocks.map((b) => b.kind),
  );

  const metaMessageTs = cleanSlackTs(metadataField(userPrompt, "Message TS"));
  const metaThreadTs = cleanSlackTs(metadataField(userPrompt, "Thread TS"));
  const metaLinkRaw = metadataField(userPrompt, "Slack link");
  const metaLinkMatch = metaLinkRaw
    ? /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/.exec(metaLinkRaw)
    : null;
  const metaUrl = validHttpUrl(metaLinkMatch?.[1] ?? metaLinkRaw);

  const selfHandles = new Set<string>();
  const rawEntries: {
    author: string;
    bot: boolean;
    timestamp?: string;
    ts?: string;
    url?: string;
    body: string;
  }[] = [];

  for (const block of tagBlocks) {
    const blockStartCount = rawEntries.length;
    const lines = cleanText(block.content).split("\n");
    let current: {
      author: string;
      bot: boolean;
      timestamp?: string;
      ts?: string;
      url?: string;
      bodyLines: string[];
    } | null = null;
    const untitledLines: string[] = [];

    const flush = (beforeNextHeader: boolean) => {
      if (!current) return;
      const body = joinMessageBody(current.bodyLines, beforeNextHeader);
      if (body) {
        rawEntries.push({
          author: current.author,
          bot: current.bot,
          timestamp: current.timestamp,
          ts: current.ts,
          url: current.url,
          body,
        });
      }
      current = null;
    };

    for (const line of lines) {
      const headerMatch = MESSAGE_HEADER.exec(line.trim());
      if (headerMatch) {
        flush(true);
        const fields = parsePipeHeader(headerMatch[1]!);
        const parsedAuthor = fields.from
          ? parseAuthorField(fields.from)
          : (metaSender ?? { author: "Slack user", bot: false });
        if (parsedAuthor.userId) {
          userNames.set(parsedAuthor.userId, parsedAuthor.author);
        }
        current = {
          author: parsedAuthor.author,
          bot: parsedAuthor.bot,
          timestamp: fields.time
            ? formatSlackTimestamp(fields.time)
            : undefined,
          ts: cleanSlackTs(fields.ts),
          url: validHttpUrl(fields.permalink),
          bodyLines: [],
        };
        continue;
      }
      if (current) current.bodyLines.push(line);
      else untitledLines.push(line);
    }
    flush(false);

    if (rawEntries.length === blockStartCount) {
      const fallbackBody = untitledLines.join("\n").trim();
      if (fallbackBody) {
        rawEntries.push({
          author: metaSender?.author ?? "Slack user",
          bot: metaSender?.bot ?? false,
          url: metaUrl,
          body: fallbackBody,
        });
      }
    }
  }

  if (rawEntries.length === 0) return null;

  const orderedEntries =
    rawEntries.length > 1 && rawEntries.every((entry) => entry.ts !== undefined)
      ? [...rawEntries].sort((a, b) => Number(a.ts) - Number(b.ts))
      : rawEntries;

  const cappedEntries = orderedEntries.slice(
    0,
    ENHANCED_RESPONSE_LIMITS.slackMessages,
  );
  const threadTs =
    metaThreadTs ??
    extractThreadTsFromUrl(metaUrl) ??
    cappedEntries
      .map((entry) => extractThreadTsFromUrl(entry.url))
      .find(Boolean);

  const hasThreadParent = Boolean(
    threadTs && cappedEntries.some((entry) => entry.ts === threadTs),
  );
  const hasThreadReply = Boolean(
    threadTs &&
    cappedEntries.some((entry) => entry.ts && entry.ts !== threadTs),
  );

  const messages: SlackMessageItem[] = cappedEntries
    .map((entry) => {
      const text = normalizeSlackBody(
        entry.body,
        userNames,
        recipient.userId,
        selfHandles,
      );
      const isReply =
        hasThreadParent &&
        hasThreadReply &&
        entry.ts !== undefined &&
        entry.ts !== threadTs;
      return {
        author: entry.author,
        ...(entry.bot ? { bot: true } : {}),
        ...(entry.timestamp ? { timestamp: entry.timestamp } : {}),
        ...(entry.url ? { url: entry.url } : {}),
        ...(isReply ? { reply: true } : {}),
        text,
      };
    })
    .filter((msg) => msg.text.trim().length > 0);

  if (messages.length === 0) return null;

  const primaryUrl = metaUrl ?? messages[0]?.url;
  const isThread =
    hasThreadReply ||
    Boolean(
      metaThreadTs && (!metaMessageTs || metaThreadTs !== metaMessageTs),
    ) ||
    Boolean(primaryUrl && /[?&]thread_ts=/.test(primaryUrl));

  const cleanSelfHandles = [...selfHandles]
    .map((h) => clip(h, ENHANCED_RESPONSE_LIMITS.slackHandle))
    .filter(Boolean)
    .slice(0, ENHANCED_RESPONSE_LIMITS.slackSelfHandles);

  return {
    type: "slack",
    ...(channel ? { channel } : {}),
    ...(channelKind ? { channelKind } : {}),
    ...(isThread ? { isThread: true } : {}),
    ...(primaryUrl ? { url: primaryUrl } : {}),
    ...(cleanSelfHandles.length > 0 ? { selfHandles: cleanSelfHandles } : {}),
    messages,
  };
}

/**
 * Places `trigger` at the front of a `EnhancedResponseDocument`'s modules, replacing any
 * model-emitted `slack` module and keeping total module count within
 * `ENHANCED_RESPONSE_LIMITS.modules`. Non-brief documents are returned unchanged.
 */
export function prependSlackTrigger(
  document: EnhancedDocument,
  trigger: SlackEnhancedResponseModule,
): EnhancedDocument {
  if (!isEnhancedResponseDocument(document)) return document;
  const rest = document.modules.filter((mod) => mod.type !== "slack");
  while (rest.length >= ENHANCED_RESPONSE_LIMITS.modules) {
    // Prefer dropping trailing secondary modules before core findings/review.
    let dropIdx = -1;
    for (let i = rest.length - 1; i >= 0; i--) {
      const t = rest[i]!.type;
      if (t === "links" || t === "discussion") {
        dropIdx = i;
        break;
      }
    }
    rest.splice(dropIdx >= 0 ? dropIdx : rest.length - 1, 1);
  }
  return {
    ...document,
    modules: [trigger, ...rest],
  };
}
