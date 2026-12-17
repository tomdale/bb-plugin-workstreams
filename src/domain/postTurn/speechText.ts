/**
 * Turns a validated enhanced response document (enhanced response, Plan, or legacy
 * BlocksDocument) into natural spoken prose for Read Aloud.
 *
 * Unlike `documentText` (which emits full Markdown for clipboard copy), this
 * serializer optimizes for listening: it reads visible headlines, prose,
 * structured rows, concise findings, check summaries (expanding only failing
 * checks), and tables as sentences, while omitting raw URLs, code dumps,
 * collapsed verification proofs, and navigation link chips unless they are the
 * document's only content.
 */
import { isCommitHash } from "../commitHash.ts";
import { parseExactPullRequestReferenceUrl } from "../pullRequestMentions.ts";
import { splitThreadMentions } from "../threadMentions.ts";
import {
  checksSummary,
  fileDisplayLabel,
  isEnhancedResponseDocument,
  isPlanDocument,
  listItemParts,
  scopeQualifier,
  type Block,
  type EnhancedResponseDocument,
  type EnhancedResponseModule,
  type CheckItem,
  type EnhancedDocument,
  type FindingItem,
  type Plan,
  type RichText,
} from "./document.ts";
import {
  parseSlackMrkdwn,
  type SlackBlock,
  type SlackInline,
} from "./slackMrkdwn.ts";

const BARE_URL = /https?:\/\/[^\s<>()|"'`]+/g;
const TRAILING_PUNCT = /[.,;:!?]+$/;

function replaceThreadMentionsForSpeech(value: string): string {
  return splitThreadMentions(value)
    .map((part) => (typeof part === "string" ? part : "linked thread"))
    .join("");
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cleanLiteral(value: string): string {
  return normalizeWhitespace(
    replaceThreadMentionsForSpeech(
      value.replace(BARE_URL, (raw) => {
        const clean = raw.replace(TRAILING_PUNCT, "");
        const trailing = raw.slice(clean.length);
        const pr = parseExactPullRequestReferenceUrl(clean);
        if (pr) return `pull request ${pr.number}${trailing}`;
        return trailing;
      }),
    ),
  );
}

function speakTextSpanChunk(chunk: string): string {
  return replaceThreadMentionsForSpeech(
    chunk.replace(BARE_URL, (raw) => {
      const clean = raw.replace(TRAILING_PUNCT, "");
      const trailing = raw.slice(clean.length);
      const pr = parseExactPullRequestReferenceUrl(clean);
      return pr ? `pull request ${pr.number}${trailing}` : trailing;
    }),
  );
}

function richSpeech(text: RichText): string {
  if (typeof text === "string") return cleanLiteral(text);
  const parts: string[] = [];
  for (const span of text) {
    if (typeof span === "string") {
      parts.push(speakTextSpanChunk(span));
      continue;
    }
    if ("bold" in span) {
      parts.push(speakTextSpanChunk(span.bold));
      continue;
    }
    if ("italic" in span) {
      parts.push(speakTextSpanChunk(span.italic));
      continue;
    }
    if ("code" in span) {
      const trimmed = span.code.trim();
      if (isCommitHash(trimmed)) {
        parts.push(trimmed.slice(0, 7));
      } else {
        parts.push(replaceThreadMentionsForSpeech(trimmed));
      }
      continue;
    }
    if ("url" in span) {
      const pr = parseExactPullRequestReferenceUrl(span.url);
      const label = span.label.trim();
      if (pr && /^https?:\/\//i.test(label)) {
        parts.push(`pull request ${pr.number}`);
      } else {
        parts.push(cleanLiteral(label));
      }
      continue;
    }
    const label = span.label?.trim() || fileDisplayLabel(span.file);
    parts.push(label);
  }
  return normalizeWhitespace(parts.join(""));
}

function cellSpeech(value: RichText | number): string {
  return typeof value === "number"
    ? value.toLocaleString("en-US")
    : richSpeech(value);
}

function endsSentence(value: string): boolean {
  return /[.!?]["'”’)\]]*$/.test(value);
}

function asSentence(value: string): string {
  const clean = normalizeWhitespace(value);
  if (!clean) return "";
  return endsSentence(clean) ? clean : `${clean}.`;
}

function pushSentence(out: string[], value: string | null | undefined): void {
  if (!value) return;
  const sentence = asSentence(value);
  if (sentence) out.push(sentence);
}

function joinLabelAndBody(label: string, body: string): string {
  const cleanLabel = normalizeWhitespace(label).replace(/[:.]+$/, "");
  const cleanBody = normalizeWhitespace(body);
  if (!cleanLabel) return cleanBody;
  if (!cleanBody) return cleanLabel;
  return `${cleanLabel}: ${cleanBody}`;
}

function isFailingCheck(result: CheckItem["result"]): boolean {
  return result === "failed" || result === "blocked";
}

function checksSpeech(
  items: readonly CheckItem[],
  title?: RichText,
  scope?: RichText,
): string[] {
  const out: string[] = [];
  const qualifier = scopeQualifier(scope);
  const summary = title ? richSpeech(title) : checksSummary(items, qualifier);
  pushSentence(out, summary);
  const failing = items.filter((item) => isFailingCheck(item.result));
  for (const item of failing) {
    const name = richSpeech(item.name);
    const detail = item.detail ? richSpeech(item.detail) : "";
    pushSentence(
      out,
      detail ? `${name} ${item.result}: ${detail}` : `${name} ${item.result}`,
    );
  }
  return out;
}

function tableRowsSpeech(
  columns: readonly RichText[],
  rows: readonly {
    cells: readonly (RichText | number)[];
    recommended?: boolean;
  }[],
): string[] {
  const out: string[] = [];
  const headings = columns.map((column) => richSpeech(column));
  for (const row of rows) {
    const values = row.cells.map(cellSpeech);
    const first = values[0];
    if (!first) continue;
    const parts: string[] = [
      row.recommended ? `${first} (recommended)` : first,
    ];
    for (let i = 1; i < values.length; i += 1) {
      const value = values[i];
      if (!value) continue;
      const heading = headings[i];
      parts.push(heading ? `${heading}: ${value}` : value);
    }
    pushSentence(out, parts.join(", "));
  }
  return out;
}

function findingItemSpeech(item: FindingItem): string[] {
  const out: string[] = [];
  pushSentence(out, richSpeech(item.summary));
  if (item.glance) {
    pushSentence(out, richSpeech(item.glance));
  } else if (item.detail) {
    pushSentence(out, richSpeech(item.detail));
  }
  if (item.action) {
    pushSentence(out, richSpeech(item.action));
  }
  return out;
}

function slackInlinesSpeech(inlines: readonly SlackInline[]): string {
  const parts: string[] = [];
  for (const node of inlines) {
    switch (node.type) {
      case "text":
        parts.push(node.text);
        break;
      case "code":
        parts.push(node.code);
        break;
      case "link": {
        const pr = parseExactPullRequestReferenceUrl(node.url);
        if (pr && /^https?:\/\//i.test(node.label)) {
          parts.push(`pull request ${pr.number}`);
        } else {
          parts.push(node.label);
        }
        break;
      }
      case "mention":
        parts.push(node.handle);
        break;
      case "channel":
        parts.push(node.name);
        break;
      case "bold":
      case "italic":
      case "strike":
        parts.push(slackInlinesSpeech(node.children));
        break;
      case "emoji":
        if (node.unicode) parts.push(node.unicode);
        break;
    }
  }
  return normalizeWhitespace(parts.join(""));
}

function slackBlocksSpeech(blocks: readonly SlackBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "code_block") continue;
    for (const line of block.lines) {
      const text = slackInlinesSpeech(line);
      if (text) parts.push(text);
    }
  }
  return normalizeWhitespace(parts.join(" "));
}

function enhancedResponseModuleSpeech(
  mod: EnhancedResponseModule,
  out: string[],
): void {
  switch (mod.type) {
    case "prose": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      for (const entry of mod.blocks) {
        if (entry.type === "paragraph") {
          pushSentence(out, richSpeech(entry.text));
        } else {
          entry.items.forEach((item, index) => {
            const parts = listItemParts(item);
            const lead = richSpeech(parts.text);
            const detail = parts.detail ? richSpeech(parts.detail) : "";
            const body = detail ? `${asSentence(lead)} ${detail}` : lead;
            pushSentence(out, entry.ordered ? `${index + 1}. ${body}` : body);
          });
        }
      }
      break;
    }
    case "rows": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      for (const row of mod.items) {
        const label = richSpeech(row.label);
        const text = richSpeech(row.text);
        const detail = row.detail ? richSpeech(row.detail) : "";
        const combined = joinLabelAndBody(label, text);
        pushSentence(
          out,
          detail ? `${asSentence(combined)} ${detail}` : combined,
        );
      }
      break;
    }
    case "list": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      mod.items.forEach((item, index) => {
        const parts = listItemParts(item);
        const lead = richSpeech(parts.text);
        const detail = parts.detail ? richSpeech(parts.detail) : "";
        const body = detail ? `${asSentence(lead)} ${detail}` : lead;
        pushSentence(out, mod.ordered ? `${index + 1}. ${body}` : body);
      });
      break;
    }
    case "findings": {
      for (const section of mod.sections) {
        if (section.title) pushSentence(out, richSpeech(section.title));
        if (section.items) {
          for (const item of section.items) {
            out.push(...findingItemSpeech(item));
          }
        }
        if (section.groups) {
          for (const group of section.groups) {
            pushSentence(out, richSpeech(group.title));
            if (group.summary) pushSentence(out, richSpeech(group.summary));
            if (!group.collapsed) {
              for (const item of group.items) {
                out.push(...findingItemSpeech(item));
              }
            }
          }
        }
      }
      break;
    }
    case "checks": {
      out.push(...checksSpeech(mod.items, mod.title, mod.scope));
      break;
    }
    case "comparison": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      out.push(...tableRowsSpeech(mod.columns, mod.rows));
      if (mod.note) pushSentence(out, richSpeech(mod.note));
      break;
    }
    case "excerpt": {
      const label = richSpeech(mod.label);
      if (mod.format === "quote" && mod.code) {
        pushSentence(out, label);
        pushSentence(out, cleanLiteral(mod.code));
      } else if (mod.annotations?.length) {
        pushSentence(out, label);
        for (const annotation of mod.annotations) {
          pushSentence(out, richSpeech(annotation.text));
        }
      }
      break;
    }
    case "caveat": {
      const title = mod.title ? richSpeech(mod.title) : "";
      const text = richSpeech(mod.text);
      pushSentence(out, title ? joinLabelAndBody(title, text) : text);
      break;
    }
    case "review": {
      pushSentence(out, mod.title ? richSpeech(mod.title) : "Review");
      mod.items.forEach((step, index) => {
        pushSentence(out, `${index + 1}. ${richSpeech(step)}`);
      });
      break;
    }
    case "discussion": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      for (const paragraph of mod.paragraphs ?? []) {
        pushSentence(out, richSpeech(paragraph));
      }
      for (const row of mod.items ?? []) {
        const label = richSpeech(row.label);
        const text = richSpeech(row.text);
        const detail = row.detail ? richSpeech(row.detail) : "";
        const combined = joinLabelAndBody(label, text);
        pushSentence(
          out,
          detail ? `${asSentence(combined)} ${detail}` : combined,
        );
      }
      break;
    }
    case "decisions": {
      pushSentence(out, mod.title ? richSpeech(mod.title) : "Decisions");
      if (mod.intro) pushSentence(out, richSpeech(mod.intro));
      mod.items.forEach((item, index) => {
        const prompt = richSpeech(item.prompt);
        pushSentence(
          out,
          mod.items.length > 1 ? `${index + 1}. ${prompt}` : prompt,
        );
        for (const opt of item.options) {
          const label = opt.recommended
            ? `${richSpeech(opt.label)} (recommended)`
            : richSpeech(opt.label);
          const desc = opt.description ? richSpeech(opt.description) : "";
          pushSentence(out, desc ? joinLabelAndBody(label, desc) : label);
        }
      });
      break;
    }
    case "flow": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      if (mod.intro) pushSentence(out, richSpeech(mod.intro));
      for (const lane of mod.lanes) {
        const steps = lane.steps.map(richSpeech).join(", then ");
        pushSentence(out, joinLabelAndBody(richSpeech(lane.label), steps));
        if (lane.exits?.length) {
          const exits = lane.exits
            .map((exit) =>
              exit.detail
                ? `${richSpeech(exit.label)} (${richSpeech(exit.detail)})`
                : richSpeech(exit.label),
            )
            .join("; ");
          pushSentence(out, `Exits: ${exits}`);
        }
      }
      break;
    }
    case "bars": {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      if (mod.intro) pushSentence(out, richSpeech(mod.intro));
      for (const item of mod.items) {
        const head = item.summary
          ? `${richSpeech(item.label)} (${richSpeech(item.summary)})`
          : richSpeech(item.label);
        const total = item.segments.reduce((sum, s) => sum + s.count, 0);
        const parts = item.segments
          .map((seg) => {
            const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
            return `${richSpeech(seg.label)} ${pct}%`;
          })
          .join(", ");
        const combined = joinLabelAndBody(head, parts);
        const caption = item.caption ? richSpeech(item.caption) : "";
        pushSentence(
          out,
          caption ? `${asSentence(combined)} ${caption}` : combined,
        );
      }
      break;
    }
    case "slack": {
      const channelName =
        mod.channel ??
        (mod.channelKind === "dm"
          ? "Direct message"
          : mod.channelKind === "group_dm"
            ? "Group direct message"
            : "Slack");
      const header =
        mod.isThread &&
        mod.channelKind !== "dm" &&
        mod.channelKind !== "group_dm"
          ? `Thread in ${channelName}`
          : channelName;
      pushSentence(out, header);
      for (const message of mod.messages) {
        const spoken = slackBlocksSpeech(
          parseSlackMrkdwn(message.text, mod.selfHandles),
        );
        if (spoken) {
          pushSentence(out, `${message.author} wrote: ${spoken}`);
        }
      }
      break;
    }
    case "pull_request": {
      const statePhrase = mod.state ? ` (${mod.state})` : "";
      pushSentence(
        out,
        `Pull request ${mod.number}${statePhrase}: ${cleanLiteral(mod.title)}`,
      );
      if (mod.author) {
        pushSentence(out, `Opened by ${mod.author}`);
      }
      if (mod.body && !mod.collapsed) {
        pushSentence(out, cleanLiteral(mod.body));
      }
      break;
    }
    case "links":
    case "images":
      break;
  }
}

function enhancedResponseFallbackSpeech(
  document: EnhancedResponseDocument,
): string[] {
  const out: string[] = [];
  for (const mod of document.modules) {
    if (mod.type === "links") {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      for (const item of mod.items) pushSentence(out, item.label);
    } else if (mod.type === "images") {
      if (mod.title) pushSentence(out, richSpeech(mod.title));
      for (const item of mod.items) pushSentence(out, item.caption);
    } else if (mod.type === "excerpt") {
      pushSentence(out, richSpeech(mod.label));
    }
  }
  return out;
}

function enhancedResponseSpeech(document: EnhancedResponseDocument): string[] {
  const out: string[] = [];
  if (document.verdict) {
    const label = document.verdict.label?.trim() ?? "";
    const headline = richSpeech(document.verdict.headline);
    if (label && !headline.toLowerCase().startsWith(label.toLowerCase())) {
      pushSentence(out, label);
    }
    pushSentence(out, headline);
  }
  if (document.lead) pushSentence(out, richSpeech(document.lead));
  if (document.leadPoints?.length) {
    for (const point of document.leadPoints) {
      pushSentence(out, richSpeech(point));
    }
  }
  for (const mod of document.modules) {
    enhancedResponseModuleSpeech(mod, out);
  }
  if (out.length === 0) {
    out.push(...enhancedResponseFallbackSpeech(document));
  }
  return out;
}

function planSpeech(plan: Plan): string[] {
  const out: string[] = [];
  pushSentence(out, `Plan: ${richSpeech(plan.title)}`);
  if (plan.summary) pushSentence(out, richSpeech(plan.summary));
  plan.steps.forEach((step, index) => {
    const title = richSpeech(step.title);
    const detail = step.detail ? richSpeech(step.detail) : "";
    const body = detail ? `${asSentence(title)} ${detail}` : title;
    pushSentence(out, `Step ${index + 1}: ${body}`);
    for (const block of step.blocks ?? []) {
      if (block.type === "paragraph") {
        pushSentence(out, richSpeech(block.text));
      } else {
        block.items.forEach((entry, itemIndex) => {
          const parts = listItemParts(entry);
          const lead = richSpeech(parts.text);
          const itemDetail = parts.detail ? richSpeech(parts.detail) : "";
          const itemBody = itemDetail
            ? `${asSentence(lead)} ${itemDetail}`
            : lead;
          pushSentence(
            out,
            block.ordered ? `${itemIndex + 1}. ${itemBody}` : itemBody,
          );
        });
      }
    }
  });
  if (plan.risks?.length) {
    pushSentence(out, "Risks");
    for (const risk of plan.risks) {
      pushSentence(out, richSpeech(risk));
    }
  }
  if (plan.notes?.length) {
    pushSentence(out, "Notes");
    for (const note of plan.notes) {
      const text = richSpeech(note.text);
      const label = note.label ? richSpeech(note.label) : "";
      pushSentence(out, label ? joinLabelAndBody(label, text) : text);
    }
  }
  return out;
}

function blocksSpeech(blocks: readonly Block[], out: string[]): void {
  for (const item of blocks) {
    switch (item.type) {
      case "paragraph":
        pushSentence(out, richSpeech(item.text));
        break;
      case "note":
        pushSentence(out, joinLabelAndBody("Note", richSpeech(item.text)));
        break;
      case "list":
        item.items.forEach((entry, index) => {
          const parts = listItemParts(entry);
          const lead = richSpeech(parts.text);
          const detail = parts.detail ? richSpeech(parts.detail) : "";
          const body = detail ? `${asSentence(lead)} ${detail}` : lead;
          pushSentence(out, item.ordered ? `${index + 1}. ${body}` : body);
        });
        break;
      case "rows":
        if (item.title) pushSentence(out, richSpeech(item.title));
        for (const row of item.items) {
          const combined = joinLabelAndBody(
            richSpeech(row.label),
            richSpeech(row.text),
          );
          const detail = row.detail ? richSpeech(row.detail) : "";
          pushSentence(
            out,
            detail ? `${asSentence(combined)} ${detail}` : combined,
          );
        }
        break;
      case "callout": {
        const label = item.label ? richSpeech(item.label) : "";
        const title = richSpeech(item.title);
        pushSentence(out, label ? joinLabelAndBody(label, title) : title);
        if (item.text) pushSentence(out, richSpeech(item.text));
        break;
      }
      case "checks":
        out.push(...checksSpeech(item.items, item.title, item.scope));
        break;
      case "table":
        if (item.title) pushSentence(out, richSpeech(item.title));
        out.push(
          ...tableRowsSpeech(
            item.columns,
            item.rows.map((cells) => ({ cells })),
          ),
        );
        if (item.caption) pushSentence(out, richSpeech(item.caption));
        break;
      case "section":
        pushSentence(out, richSpeech(item.title));
        blocksSpeech(item.blocks, out);
        break;
      case "code":
      case "links":
        break;
    }
  }
}

export function documentSpeechText(document: EnhancedDocument): string {
  if (isEnhancedResponseDocument(document)) {
    return enhancedResponseSpeech(document).join(" ");
  }
  if (isPlanDocument(document)) {
    return planSpeech(document.plan).join(" ");
  }
  const out: string[] = [];
  blocksSpeech(document.blocks, out);
  if (out.length === 0) {
    for (const item of document.blocks) {
      if (item.type === "links") {
        if (item.title) pushSentence(out, richSpeech(item.title));
        for (const link of item.items) pushSentence(out, link.label);
      } else if (item.type === "code" && item.label) {
        pushSentence(out, richSpeech(item.label));
      }
    }
  }
  return out.join(" ");
}
