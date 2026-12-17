/**
 * Extracts canonical GitHub pull request references already present inside an
 * enhanced document (`artifacts`, `pull_request` modules, `links`, finding and
 * excerpt sources, Slack triggers, and inline URLs).
 *
 * Used by the brief renderer so shorthand pull request mentions (`PR #3215`,
 * `service#3215`, `#3215`) in stored or untracked-PR briefs still
 * resolve to clickable pull request chips even when the thread never tracked
 * the PR in `ws_thread_pull_request`. Pure.
 */
import {
  extractPullRequestUrls,
  formatPullRequestRef,
  parsePullRequestReferenceUrl,
  type PullRequestReference,
} from "../pullRequestMentions.ts";
import {
  allFindingItems,
  isEnhancedResponseDocument,
  isPlanDocument,
  listItemParts,
  type Block,
  type EnhancedDocument,
  type FindingLocation,
  type LinkItem,
  type RichText,
} from "./document.ts";

/**
 * Returns every unique GitHub pull request referenced anywhere in `document`
 * in first-seen order.
 */
export function extractDocumentPullRequests(
  document: EnhancedDocument,
): PullRequestReference[] {
  const seen = new Map<string, PullRequestReference>();
  const add = (pr: PullRequestReference) => {
    const key = pr.url.toLowerCase();
    if (!seen.has(key)) seen.set(key, pr);
  };
  const addUrl = (url: string | undefined) => {
    if (!url) return;
    const pr = parsePullRequestReferenceUrl(url);
    if (pr) add(pr);
  };
  const addText = (text: string | undefined) => {
    if (!text) return;
    for (const pr of extractPullRequestUrls(text)) add(pr);
  };
  const addRichText = (value: RichText | undefined) => {
    if (value === undefined) return;
    if (typeof value === "string") {
      addText(value);
      return;
    }
    for (const span of value) {
      if (typeof span === "string") addText(span);
      else if ("bold" in span) addText(span.bold);
      else if ("italic" in span) addText(span.italic);
      else if ("code" in span) addText(span.code);
      else if ("url" in span) addUrl(span.url);
    }
  };
  const addLink = (item: LinkItem) => {
    if ("url" in item) addUrl(item.url);
  };
  const addLocation = (loc: FindingLocation | undefined) => {
    if (loc && "url" in loc) addUrl(loc.url);
  };

  if (isEnhancedResponseDocument(document)) {
    for (const item of document.artifacts ?? []) addLink(item);
    addRichText(document.verdict?.headline);
    addRichText(document.lead);
    for (const point of document.leadPoints ?? []) addRichText(point);
    for (const mod of document.modules) {
      switch (mod.type) {
        case "pull_request": {
          const parsed = parsePullRequestReferenceUrl(mod.url);
          add(
            parsed ?? {
              url: mod.url,
              repository: mod.repository,
              number: mod.number,
              ref: formatPullRequestRef(mod.repository, mod.number),
            },
          );
          break;
        }
        case "prose":
          addRichText(mod.title);
          for (const block of mod.blocks) {
            if (block.type === "paragraph") {
              addRichText(block.text);
            } else {
              for (const item of block.items) {
                const parts = listItemParts(item);
                addRichText(parts.text);
                addRichText(parts.detail);
              }
            }
          }
          break;
        case "rows":
          addRichText(mod.title);
          for (const row of mod.items) {
            addRichText(row.label);
            addRichText(row.text);
            addRichText(row.detail);
          }
          break;
        case "list":
          addRichText(mod.title);
          for (const item of mod.items) {
            const parts = listItemParts(item);
            addRichText(parts.text);
            addRichText(parts.detail);
          }
          break;
        case "findings":
          for (const section of mod.sections) {
            addRichText(section.title);
            for (const group of section.groups ?? []) {
              addRichText(group.title);
              addRichText(group.summary);
            }
          }
          for (const item of allFindingItems(mod)) {
            addRichText(item.summary);
            addRichText(item.glance);
            addRichText(item.detail);
            addRichText(item.action);
            for (const src of item.sources ?? []) addLocation(src);
            addRichText(item.verification?.note);
            addRichText(item.verification?.proof);
            for (const block of item.blocks ?? []) {
              if (block.type === "excerpt") {
                addRichText(block.label);
                addLocation(block.source);
                for (const p of block.paragraphs ?? []) addRichText(p);
                for (const ann of block.annotations ?? [])
                  addRichText(ann.text);
              } else if (block.type === "paragraph") {
                addRichText(block.title);
                addRichText(block.text);
              } else if (block.type === "rows") {
                addRichText(block.title);
                for (const row of block.items) {
                  addRichText(row.label);
                  addRichText(row.text);
                  addRichText(row.detail);
                }
              } else {
                addRichText(block.title);
                for (const li of block.items) {
                  const parts = listItemParts(li);
                  addRichText(parts.text);
                  addRichText(parts.detail);
                }
              }
            }
          }
          for (const app of mod.appendices ?? []) {
            addRichText(app.summary);
            for (const p of app.paragraphs ?? []) addRichText(p);
            for (const entry of app.items ?? []) {
              addRichText(entry.text);
              addRichText(entry.detail);
              addLocation(entry.source);
            }
          }
          break;
        case "checks":
          addRichText(mod.title);
          addRichText(mod.scope);
          for (const item of mod.items) {
            addRichText(item.name);
            addRichText(item.detail);
          }
          break;
        case "comparison":
          addRichText(mod.title);
          for (const col of mod.columns) addRichText(col);
          for (const row of mod.rows) {
            for (const cell of row.cells) {
              if (typeof cell !== "number") addRichText(cell);
            }
          }
          addRichText(mod.note);
          break;
        case "excerpt":
          addRichText(mod.label);
          addLocation(mod.source);
          for (const paragraph of mod.paragraphs ?? []) addRichText(paragraph);
          for (const ann of mod.annotations ?? []) addRichText(ann.text);
          break;
        case "caveat":
          addRichText(mod.title);
          addRichText(mod.text);
          break;
        case "review":
          addRichText(mod.title);
          for (const step of mod.items) addRichText(step);
          break;
        case "discussion":
          addRichText(mod.title);
          for (const paragraph of mod.paragraphs ?? []) addRichText(paragraph);
          for (const row of mod.items ?? []) {
            addRichText(row.label);
            addRichText(row.text);
            addRichText(row.detail);
          }
          break;
        case "decisions":
          addRichText(mod.title);
          addRichText(mod.intro);
          for (const item of mod.items) {
            addRichText(item.prompt);
            for (const opt of item.options) {
              addRichText(opt.label);
              addRichText(opt.description);
            }
          }
          break;
        case "flow":
          addRichText(mod.title);
          addRichText(mod.intro);
          for (const lane of mod.lanes) {
            addRichText(lane.label);
            for (const step of lane.steps) addRichText(step);
            for (const exit of lane.exits ?? []) {
              addRichText(exit.label);
              addRichText(exit.detail);
            }
          }
          break;
        case "bars":
          addRichText(mod.title);
          addRichText(mod.intro);
          for (const item of mod.items) {
            addRichText(item.label);
            addRichText(item.summary);
            addRichText(item.caption);
            for (const seg of item.segments) addRichText(seg.label);
          }
          break;
        case "links":
          addRichText(mod.title);
          for (const item of mod.items) addLink(item);
          break;
        case "images":
          addRichText(mod.title);
          for (const item of mod.items) addText(item.caption);
          break;
        case "slack":
          addUrl(mod.url);
          for (const msg of mod.messages) {
            addUrl(msg.url);
            addText(msg.text);
          }
          break;
      }
    }
    return [...seen.values()];
  }

  if (isPlanDocument(document)) {
    addRichText(document.plan.title);
    addRichText(document.plan.summary);
    for (const step of document.plan.steps) {
      addRichText(step.title);
      addRichText(step.detail);
      for (const block of step.blocks ?? []) {
        if (block.type === "paragraph") {
          addRichText(block.text);
        } else {
          for (const item of block.items) {
            const parts = listItemParts(item);
            addRichText(parts.text);
            addRichText(parts.detail);
          }
        }
      }
    }
    for (const risk of document.plan.risks ?? []) addRichText(risk);
    for (const note of document.plan.notes ?? []) {
      addRichText(note.label);
      addRichText(note.text);
    }
    for (const reply of document.plan.replies ?? []) addText(reply);
    return [...seen.values()];
  }

  const visitBlocks = (blocks: readonly Block[]) => {
    for (const block of blocks) {
      switch (block.type) {
        case "paragraph":
        case "note":
          addRichText(block.text);
          break;
        case "code":
          addRichText(block.label);
          break;
        case "callout":
          addRichText(block.label);
          addRichText(block.title);
          addRichText(block.text);
          break;
        case "list":
          for (const item of block.items) {
            const parts = listItemParts(item);
            addRichText(parts.text);
            addRichText(parts.detail);
          }
          break;
        case "rows":
          addRichText(block.title);
          for (const row of block.items) {
            addRichText(row.label);
            addRichText(row.text);
            addRichText(row.detail);
          }
          break;
        case "links":
          addRichText(block.title);
          for (const item of block.items) addLink(item);
          break;
        case "checks":
          addRichText(block.title);
          addRichText(block.scope);
          for (const item of block.items) {
            addRichText(item.name);
            addRichText(item.detail);
          }
          break;
        case "table":
          addRichText(block.title);
          addRichText(block.caption);
          for (const col of block.columns) addRichText(col);
          for (const row of block.rows) {
            for (const cell of row) {
              if (typeof cell !== "number") addRichText(cell);
            }
          }
          break;
        case "section":
          addRichText(block.title);
          visitBlocks(block.blocks);
          break;
      }
    }
  };
  visitBlocks(document.blocks);
  return [...seen.values()];
}
