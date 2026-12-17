/**
 * Pure helpers that discover workspace file references and commit SHAs in a
 * enhanced response so the live host can hydrate collapsed `bb--git` inline diffs for
 * referenced file changes without sending diffs through the presentation model.
 */
import {
  isCommitHash,
  parseGitHubCommitUrl,
  splitCommitHashes,
} from "../commitHash.ts";
import {
  allFindingItems,
  isEnhancedResponseDocument,
  listItemParts,
  type EnhancedResponseModule,
  type EnhancedDocument,
  type RichText,
} from "./document.ts";

/** Maximum distinct commit SHAs queried per brief for inline file diffs. */
export const MAX_ENHANCED_RESPONSE_DIFF_COMMITS = 3;

const LINE_SUFFIX = /(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+)?)$/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const LIKELY_FILE_PATH =
  /^(?:\.?\/)?(?:[\w@.-]+\/)+[\w.-]+$|^[\w-]+\.(?:[cm]?[jt]sx?|json|md|css|scss|html|py|rs|go|sh|sql|ya?ml|toml|txt|svg)$/i;
const ABSOLUTE_FILE_PATH = /^\/(?:[\w@.-]+\/)+[\w.-]+$/;

/**
 * Normalizes a raw file reference into a workspace-relative POSIX path, or
 * returns null for URLs, traversal paths, directories, or paths outside
 * `workspaceRoot`.
 */
export function normalizeWorkspaceFilePath(
  raw: string,
  workspaceRoot?: string | null,
): string | null {
  let value = raw.trim().replace(/\\/g, "/");
  if (!value || URL_SCHEME.test(value)) return null;
  value = value.replace(LINE_SUFFIX, "");
  if (!value || value.endsWith("/")) return null;

  if (value.startsWith("/")) {
    const root = workspaceRoot?.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    if (!root || !value.startsWith(`${root}/`)) return null;
    value = value.slice(root.length + 1);
  }

  while (value.startsWith("./")) value = value.slice(2);
  if (!value || value.startsWith("/") || value.endsWith("/")) return null;
  const segments = value.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return null;
  return segments.join("/");
}

function addUnique(list: string[], seen: Set<string>, value: string | null) {
  if (!value || seen.has(value)) return;
  seen.add(value);
  list.push(value);
}

function visitRichTextFiles(
  value: RichText | undefined,
  workspaceRoot: string | null | undefined,
  out: string[],
  seen: Set<string>,
) {
  if (!value || typeof value === "string") return;
  for (const span of value) {
    if (
      typeof span === "string" ||
      "url" in span ||
      "bold" in span ||
      "italic" in span
    )
      continue;
    if ("file" in span) {
      addUnique(
        out,
        seen,
        normalizeWorkspaceFilePath(span.file, workspaceRoot),
      );
      continue;
    }
    const candidate = span.code.trim();
    const stripped = candidate.replace(LINE_SUFFIX, "");
    if (!/\s/.test(stripped) && LIKELY_FILE_PATH.test(stripped)) {
      addUnique(out, seen, normalizeWorkspaceFilePath(stripped, workspaceRoot));
    }
  }
}

function rawFileSpanCandidate(
  span: Exclude<RichText, string>[number],
): string | null {
  if (
    typeof span === "string" ||
    "url" in span ||
    "bold" in span ||
    "italic" in span
  )
    return null;
  if ("file" in span) {
    const trimmed = span.file.trim();
    return trimmed && !URL_SCHEME.test(trimmed) ? trimmed : null;
  }
  const candidate = span.code.trim();
  const stripped = candidate.replace(LINE_SUFFIX, "");
  if (
    !/\s/.test(stripped) &&
    !URL_SCHEME.test(stripped) &&
    (LIKELY_FILE_PATH.test(stripped) || ABSOLUTE_FILE_PATH.test(stripped))
  ) {
    return stripped;
  }
  return null;
}

function rawFileDedupeKey(raw: string): string {
  let key = raw.trim().replace(/\\/g, "/").replace(LINE_SUFFIX, "");
  while (key.startsWith("./")) key = key.slice(2);
  return key;
}

/**
 * Extracts raw file path candidates referenced by `FileSpan`s or path-shaped
 * code spans in one or more `RichText` values (before workspace-root
 * normalization).
 */
export function extractRawRichTextFileRefs(
  values: readonly (RichText | undefined)[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!value || typeof value === "string") continue;
    for (const span of value) {
      const candidate = rawFileSpanCandidate(span);
      if (candidate) addUnique(out, seen, candidate);
    }
  }
  return out;
}

/**
 * For a sequence of `RichText` fields inside one row or list item, returns one
 * `Set<number>` per field containing the span indices that are the first
 * mention of each file path across the item. Pure and StrictMode-safe so
 * duplicate mentions in the same row do not render duplicate stat chips.
 */
export function firstFileMentionIndices(
  values: readonly (RichText | undefined)[],
): Set<number>[] {
  const seen = new Set<string>();
  return values.map((value) => {
    const indices = new Set<number>();
    if (!value || typeof value === "string") return indices;
    value.forEach((span, index) => {
      const candidate = rawFileSpanCandidate(span);
      if (!candidate) return;
      const key = rawFileDedupeKey(candidate);
      if (!key || seen.has(key)) return;
      seen.add(key);
      indices.add(index);
    });
    return indices;
  });
}

function visitRichTextShas(
  value: RichText | undefined,
  out: string[],
  seen: Set<string>,
) {
  if (!value) return;
  const addSha = (sha: string) => {
    const normalized = sha.toLowerCase();
    addUnique(out, seen, normalized);
  };
  if (typeof value === "string") {
    for (const part of splitCommitHashes(value)) {
      if (typeof part !== "string") addSha(part.sha);
    }
    return;
  }
  for (const span of value) {
    if (typeof span === "string" || "bold" in span || "italic" in span) {
      const text =
        typeof span === "string"
          ? span
          : "bold" in span
            ? span.bold
            : span.italic;
      for (const part of splitCommitHashes(text)) {
        if (typeof part !== "string") addSha(part.sha);
      }
      continue;
    }
    if ("code" in span) {
      const trimmed = span.code.trim();
      if (isCommitHash(trimmed)) addSha(trimmed);
      continue;
    }
    if ("url" in span) {
      const commit = parseGitHubCommitUrl(span.url);
      if (commit) addSha(commit.sha);
    }
  }
}

/** Extracts unique commit SHAs referenced in one or more `RichText` values. */
export function extractRichTextCommitShas(
  values: readonly (RichText | undefined)[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) visitRichTextShas(value, out, seen);
  return out;
}

function visitModuleShas(
  mod: EnhancedResponseModule,
  out: string[],
  seen: Set<string>,
) {
  switch (mod.type) {
    case "prose":
      visitRichTextShas(mod.title, out, seen);
      for (const block of mod.blocks) {
        if (block.type === "paragraph") {
          visitRichTextShas(block.text, out, seen);
        } else {
          for (const item of block.items) {
            const parts = listItemParts(item);
            visitRichTextShas(parts.text, out, seen);
            visitRichTextShas(parts.detail, out, seen);
          }
        }
      }
      break;
    case "rows":
      visitRichTextShas(mod.title, out, seen);
      for (const item of mod.items) {
        visitRichTextShas(item.label, out, seen);
        visitRichTextShas(item.text, out, seen);
        visitRichTextShas(item.detail, out, seen);
      }
      break;
    case "list":
      visitRichTextShas(mod.title, out, seen);
      for (const item of mod.items) {
        const parts = listItemParts(item);
        visitRichTextShas(parts.text, out, seen);
        visitRichTextShas(parts.detail, out, seen);
      }
      break;
    case "findings":
      for (const section of mod.sections) {
        visitRichTextShas(section.title, out, seen);
        for (const group of section.groups ?? []) {
          visitRichTextShas(group.title, out, seen);
          visitRichTextShas(group.summary, out, seen);
        }
      }
      for (const item of allFindingItems(mod)) {
        visitRichTextShas(item.summary, out, seen);
        visitRichTextShas(item.glance, out, seen);
        visitRichTextShas(item.detail, out, seen);
        visitRichTextShas(item.action, out, seen);
        visitRichTextShas(item.verification?.note, out, seen);
        visitRichTextShas(item.verification?.proof, out, seen);
        for (const block of item.blocks ?? []) {
          if (block.type === "paragraph") {
            visitRichTextShas(block.title, out, seen);
            visitRichTextShas(block.text, out, seen);
          } else if (block.type === "list") {
            visitRichTextShas(block.title, out, seen);
            for (const li of block.items) {
              const parts = listItemParts(li);
              visitRichTextShas(parts.text, out, seen);
              visitRichTextShas(parts.detail, out, seen);
            }
          } else if (block.type === "rows") {
            visitRichTextShas(block.title, out, seen);
            for (const row of block.items) {
              visitRichTextShas(row.label, out, seen);
              visitRichTextShas(row.text, out, seen);
              visitRichTextShas(row.detail, out, seen);
            }
          } else {
            visitRichTextShas(block.label, out, seen);
            for (const p of block.paragraphs ?? [])
              visitRichTextShas(p, out, seen);
            for (const ann of block.annotations ?? [])
              visitRichTextShas(ann.text, out, seen);
          }
        }
      }
      for (const app of mod.appendices ?? []) {
        visitRichTextShas(app.summary, out, seen);
        for (const p of app.paragraphs ?? []) visitRichTextShas(p, out, seen);
        for (const entry of app.items ?? []) {
          visitRichTextShas(entry.text, out, seen);
          visitRichTextShas(entry.detail, out, seen);
        }
      }
      break;
    case "checks":
      visitRichTextShas(mod.title, out, seen);
      for (const item of mod.items) {
        visitRichTextShas(item.name, out, seen);
        visitRichTextShas(item.detail, out, seen);
      }
      break;
    case "comparison":
      visitRichTextShas(mod.title, out, seen);
      visitRichTextShas(mod.note, out, seen);
      for (const row of mod.rows) {
        for (const cell of row.cells) {
          if (typeof cell !== "number") visitRichTextShas(cell, out, seen);
        }
      }
      break;
    case "caveat":
      visitRichTextShas(mod.title, out, seen);
      visitRichTextShas(mod.text, out, seen);
      break;
    case "review":
      visitRichTextShas(mod.title, out, seen);
      for (const item of mod.items) visitRichTextShas(item, out, seen);
      break;
    case "discussion":
      visitRichTextShas(mod.title, out, seen);
      for (const p of mod.paragraphs ?? []) visitRichTextShas(p, out, seen);
      for (const row of mod.items ?? []) {
        visitRichTextShas(row.label, out, seen);
        visitRichTextShas(row.text, out, seen);
        visitRichTextShas(row.detail, out, seen);
      }
      break;
    case "decisions":
      visitRichTextShas(mod.title, out, seen);
      visitRichTextShas(mod.intro, out, seen);
      for (const item of mod.items) {
        visitRichTextShas(item.prompt, out, seen);
        for (const opt of item.options) {
          visitRichTextShas(opt.label, out, seen);
          visitRichTextShas(opt.description, out, seen);
        }
      }
      break;
    case "flow":
      visitRichTextShas(mod.title, out, seen);
      visitRichTextShas(mod.intro, out, seen);
      for (const lane of mod.lanes) {
        visitRichTextShas(lane.label, out, seen);
        for (const step of lane.steps) visitRichTextShas(step, out, seen);
        for (const exit of lane.exits ?? []) {
          visitRichTextShas(exit.label, out, seen);
          visitRichTextShas(exit.detail, out, seen);
        }
      }
      break;
    case "bars":
      visitRichTextShas(mod.title, out, seen);
      visitRichTextShas(mod.intro, out, seen);
      for (const item of mod.items) {
        visitRichTextShas(item.label, out, seen);
        visitRichTextShas(item.summary, out, seen);
        visitRichTextShas(item.caption, out, seen);
        for (const seg of item.segments)
          visitRichTextShas(seg.label, out, seen);
      }
      break;
    case "links":
      for (const item of mod.items) {
        if ("url" in item) {
          const commit = parseGitHubCommitUrl(item.url);
          if (commit) addUnique(out, seen, commit.sha.toLowerCase());
        }
      }
      break;
    case "excerpt":
    case "images":
    case "slack":
    case "pull_request":
      break;
  }
}

export type EnhancedResponseDiffContext = {
  /** Up to `MAX_ENHANCED_RESPONSE_DIFF_COMMITS` commit SHAs cited anywhere in the brief. */
  commitShas: string[];
  /** Workspace-relative file paths referenced inside `rows` or `list` items. */
  referencedFiles: string[];
};

/**
 * Scans a document once to find commit SHAs and row/list file references
 * eligible for collapsed `bb--git` inline diffs.
 */
export function extractEnhancedResponseDiffContext(
  document: EnhancedDocument,
  workspaceRoot?: string | null,
): EnhancedResponseDiffContext {
  if (!isEnhancedResponseDocument(document)) {
    return { commitShas: [], referencedFiles: [] };
  }
  const commitShas: string[] = [];
  const seenShas = new Set<string>();
  const referencedFiles: string[] = [];
  const seenFiles = new Set<string>();

  visitRichTextShas(document.verdict?.headline, commitShas, seenShas);
  visitRichTextShas(document.lead, commitShas, seenShas);
  for (const point of document.leadPoints ?? []) {
    visitRichTextShas(point, commitShas, seenShas);
  }
  for (const artifact of document.artifacts ?? []) {
    if ("url" in artifact) {
      const commit = parseGitHubCommitUrl(artifact.url);
      if (commit) addUnique(commitShas, seenShas, commit.sha.toLowerCase());
    }
  }

  for (const mod of document.modules) {
    visitModuleShas(mod, commitShas, seenShas);
    if (mod.type === "rows") {
      for (const item of mod.items) {
        visitRichTextFiles(
          item.label,
          workspaceRoot,
          referencedFiles,
          seenFiles,
        );
        visitRichTextFiles(
          item.text,
          workspaceRoot,
          referencedFiles,
          seenFiles,
        );
        visitRichTextFiles(
          item.detail,
          workspaceRoot,
          referencedFiles,
          seenFiles,
        );
      }
    } else if (mod.type === "list") {
      for (const item of mod.items) {
        const parts = listItemParts(item);
        visitRichTextFiles(
          parts.text,
          workspaceRoot,
          referencedFiles,
          seenFiles,
        );
        visitRichTextFiles(
          parts.detail,
          workspaceRoot,
          referencedFiles,
          seenFiles,
        );
      }
    } else if (mod.type === "prose") {
      for (const block of mod.blocks) {
        if (block.type === "paragraph") {
          visitRichTextFiles(
            block.text,
            workspaceRoot,
            referencedFiles,
            seenFiles,
          );
        } else {
          for (const item of block.items) {
            const parts = listItemParts(item);
            visitRichTextFiles(
              parts.text,
              workspaceRoot,
              referencedFiles,
              seenFiles,
            );
            visitRichTextFiles(
              parts.detail,
              workspaceRoot,
              referencedFiles,
              seenFiles,
            );
          }
        }
      }
    }
  }

  return {
    commitShas: commitShas.slice(0, MAX_ENHANCED_RESPONSE_DIFF_COMMITS),
    referencedFiles,
  };
}

/**
 * Picks the shortest unambiguous display label for each file path in a group
 * (basename when unique, adding parent directory segments only on collisions).
 */
export function shortDiffFileLabels(
  paths: readonly string[],
): Map<string, string> {
  const unique = [...new Set(paths)];
  const parts = new Map(unique.map((p) => [p, p.split("/")]));
  const depth = new Map(unique.map((p) => [p, 1]));

  const labelFor = (p: string) => {
    const segs = parts.get(p)!;
    return segs.slice(-Math.min(depth.get(p)!, segs.length)).join("/");
  };

  for (let pass = 0; pass < 10; pass++) {
    const counts = new Map<string, string[]>();
    for (const p of unique) {
      const label = labelFor(p);
      const list = counts.get(label) ?? [];
      list.push(p);
      counts.set(label, list);
    }
    let bumped = false;
    for (const group of counts.values()) {
      if (group.length <= 1) continue;
      for (const p of group) {
        const cur = depth.get(p)!;
        if (cur < parts.get(p)!.length) {
          depth.set(p, cur + 1);
          bumped = true;
        }
      }
    }
    if (!bumped) break;
  }

  return new Map(unique.map((p) => [p, labelFor(p)]));
}

/** A commit reference discovered in an enhanced response, carrying any GitHub URL it came from. */
export type EnhancedResponseCommitRef = {
  readonly sha: string;
  readonly url?: string;
  readonly repository?: string;
};

/** Maximum distinct commits hydrated into inline disclosures per enhanced response. */
export const MAX_ENHANCED_RESPONSE_COMMIT_DISCLOSURES = 3;
/** Maximum commit disclosures attached under a single row or list item. */
export const MAX_ROW_COMMIT_DISCLOSURES = 2;

const BARE_URL_IN_TEXT = /https?:\/\/[^\s<>()]+/g;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

function sameCommitSha(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function upsertCommitRef(
  list: EnhancedResponseCommitRef[],
  incoming: EnhancedResponseCommitRef,
): void {
  const sha = incoming.sha.trim().toLowerCase();
  if (!sha) return;
  const idx = list.findIndex((entry) => sameCommitSha(entry.sha, sha));
  if (idx === -1) {
    list.push({
      sha,
      ...(incoming.url ? { url: incoming.url } : {}),
      ...(incoming.repository ? { repository: incoming.repository } : {}),
    });
    return;
  }
  const prev = list[idx]!;
  list[idx] = {
    sha: sha.length > prev.sha.length ? sha : prev.sha,
    ...(prev.url || incoming.url ? { url: prev.url ?? incoming.url } : {}),
    ...(prev.repository || incoming.repository
      ? { repository: prev.repository ?? incoming.repository }
      : {}),
  };
}

function scanPlainTextCommitRefs(
  text: string,
  out: EnhancedResponseCommitRef[],
): void {
  for (const match of text.matchAll(BARE_URL_IN_TEXT)) {
    const clean = match[0].replace(TRAILING_URL_PUNCT, "");
    const commit = parseGitHubCommitUrl(clean);
    if (commit) {
      upsertCommitRef(out, {
        sha: commit.sha,
        url: commit.url,
        repository: commit.repository,
      });
    }
  }
  for (const part of splitCommitHashes(text)) {
    if (typeof part !== "string") {
      upsertCommitRef(out, { sha: part.sha });
    }
  }
}

function visitRichTextCommitRefs(
  value: RichText | undefined,
  out: EnhancedResponseCommitRef[],
): void {
  if (!value) return;
  if (typeof value === "string") {
    scanPlainTextCommitRefs(value, out);
    return;
  }
  for (const span of value) {
    if (typeof span === "string" || "bold" in span || "italic" in span) {
      const text =
        typeof span === "string"
          ? span
          : "bold" in span
            ? span.bold
            : span.italic;
      scanPlainTextCommitRefs(text, out);
      continue;
    }
    if ("code" in span) {
      const trimmed = span.code.trim();
      if (isCommitHash(trimmed)) upsertCommitRef(out, { sha: trimmed });
      continue;
    }
    if ("url" in span) {
      const commit = parseGitHubCommitUrl(span.url);
      if (commit) {
        upsertCommitRef(out, {
          sha: commit.sha,
          url: commit.url,
          repository: commit.repository,
        });
      }
    }
  }
}

/**
 * Extracts unique commit references (SHAs and GitHub commit URLs) from one or
 * more `RichText` values, merging prefix-matching SHAs to keep full hashes and
 * GitHub URLs.
 */
export function extractRichTextCommitRefs(
  values: readonly (RichText | undefined)[],
): EnhancedResponseCommitRef[] {
  const out: EnhancedResponseCommitRef[] = [];
  for (const value of values) visitRichTextCommitRefs(value, out);
  return out;
}

export type EnhancedResponseCommitPlacement = {
  /** Keyed by `${blockOrModulePath}.items[${itemIndex}]` for `rows` and `list` items. */
  readonly byItem: ReadonlyMap<string, readonly EnhancedResponseCommitRef[]>;
  /** Cited commits not placed under any `rows` or `list` item. */
  readonly trailing: readonly EnhancedResponseCommitRef[];
  /** All placed commits across the brief (capped at `MAX_ENHANCED_RESPONSE_COMMIT_DISCLOSURES`). */
  readonly all: readonly EnhancedResponseCommitRef[];
};

function visitModuleCommitRefs(
  mod: EnhancedResponseModule,
  out: EnhancedResponseCommitRef[],
): void {
  switch (mod.type) {
    case "prose":
      visitRichTextCommitRefs(mod.title, out);
      for (const block of mod.blocks) {
        if (block.type === "paragraph") {
          visitRichTextCommitRefs(block.text, out);
        } else {
          for (const item of block.items) {
            const parts = listItemParts(item);
            visitRichTextCommitRefs(parts.text, out);
            visitRichTextCommitRefs(parts.detail, out);
          }
        }
      }
      break;
    case "rows":
      visitRichTextCommitRefs(mod.title, out);
      for (const item of mod.items) {
        visitRichTextCommitRefs(item.label, out);
        visitRichTextCommitRefs(item.text, out);
        visitRichTextCommitRefs(item.detail, out);
      }
      break;
    case "list":
      visitRichTextCommitRefs(mod.title, out);
      for (const item of mod.items) {
        const parts = listItemParts(item);
        visitRichTextCommitRefs(parts.text, out);
        visitRichTextCommitRefs(parts.detail, out);
      }
      break;
    case "findings":
      for (const section of mod.sections) {
        visitRichTextCommitRefs(section.title, out);
        for (const group of section.groups ?? []) {
          visitRichTextCommitRefs(group.title, out);
          visitRichTextCommitRefs(group.summary, out);
        }
      }
      for (const item of allFindingItems(mod)) {
        visitRichTextCommitRefs(item.summary, out);
        visitRichTextCommitRefs(item.glance, out);
        visitRichTextCommitRefs(item.detail, out);
        visitRichTextCommitRefs(item.action, out);
        visitRichTextCommitRefs(item.verification?.note, out);
        visitRichTextCommitRefs(item.verification?.proof, out);
        for (const block of item.blocks ?? []) {
          if (block.type === "paragraph") {
            visitRichTextCommitRefs(block.title, out);
            visitRichTextCommitRefs(block.text, out);
          } else if (block.type === "list") {
            visitRichTextCommitRefs(block.title, out);
            for (const li of block.items) {
              const parts = listItemParts(li);
              visitRichTextCommitRefs(parts.text, out);
              visitRichTextCommitRefs(parts.detail, out);
            }
          } else if (block.type === "rows") {
            visitRichTextCommitRefs(block.title, out);
            for (const row of block.items) {
              visitRichTextCommitRefs(row.label, out);
              visitRichTextCommitRefs(row.text, out);
              visitRichTextCommitRefs(row.detail, out);
            }
          } else {
            visitRichTextCommitRefs(block.label, out);
            for (const p of block.paragraphs ?? [])
              visitRichTextCommitRefs(p, out);
            for (const ann of block.annotations ?? [])
              visitRichTextCommitRefs(ann.text, out);
          }
        }
      }
      for (const app of mod.appendices ?? []) {
        visitRichTextCommitRefs(app.summary, out);
        for (const p of app.paragraphs ?? []) visitRichTextCommitRefs(p, out);
        for (const entry of app.items ?? []) {
          visitRichTextCommitRefs(entry.text, out);
          visitRichTextCommitRefs(entry.detail, out);
        }
      }
      break;
    case "checks":
      visitRichTextCommitRefs(mod.title, out);
      for (const item of mod.items) {
        visitRichTextCommitRefs(item.name, out);
        visitRichTextCommitRefs(item.detail, out);
      }
      break;
    case "comparison":
      visitRichTextCommitRefs(mod.title, out);
      visitRichTextCommitRefs(mod.note, out);
      for (const row of mod.rows) {
        for (const cell of row.cells) {
          if (typeof cell !== "number") visitRichTextCommitRefs(cell, out);
        }
      }
      break;
    case "caveat":
      visitRichTextCommitRefs(mod.title, out);
      visitRichTextCommitRefs(mod.text, out);
      break;
    case "review":
      visitRichTextCommitRefs(mod.title, out);
      for (const item of mod.items) visitRichTextCommitRefs(item, out);
      break;
    case "discussion":
      visitRichTextCommitRefs(mod.title, out);
      for (const p of mod.paragraphs ?? []) visitRichTextCommitRefs(p, out);
      for (const row of mod.items ?? []) {
        visitRichTextCommitRefs(row.label, out);
        visitRichTextCommitRefs(row.text, out);
        visitRichTextCommitRefs(row.detail, out);
      }
      break;
    case "decisions":
      visitRichTextCommitRefs(mod.title, out);
      visitRichTextCommitRefs(mod.intro, out);
      for (const item of mod.items) {
        visitRichTextCommitRefs(item.prompt, out);
        for (const opt of item.options) {
          visitRichTextCommitRefs(opt.label, out);
          visitRichTextCommitRefs(opt.description, out);
        }
      }
      break;
    case "flow":
      visitRichTextCommitRefs(mod.title, out);
      visitRichTextCommitRefs(mod.intro, out);
      for (const lane of mod.lanes) {
        visitRichTextCommitRefs(lane.label, out);
        for (const step of lane.steps) visitRichTextCommitRefs(step, out);
        for (const exit of lane.exits ?? []) {
          visitRichTextCommitRefs(exit.label, out);
          visitRichTextCommitRefs(exit.detail, out);
        }
      }
      break;
    case "bars":
      visitRichTextCommitRefs(mod.title, out);
      visitRichTextCommitRefs(mod.intro, out);
      for (const item of mod.items) {
        visitRichTextCommitRefs(item.label, out);
        visitRichTextCommitRefs(item.summary, out);
        visitRichTextCommitRefs(item.caption, out);
        for (const seg of item.segments)
          visitRichTextCommitRefs(seg.label, out);
      }
      break;
    case "links":
      for (const item of mod.items) {
        if ("url" in item) {
          const commit = parseGitHubCommitUrl(item.url);
          if (commit) {
            upsertCommitRef(out, {
              sha: commit.sha,
              url: commit.url,
              repository: commit.repository,
            });
          }
        }
      }
      break;
    case "excerpt":
    case "images":
    case "slack":
    case "pull_request":
      break;
  }
}

/**
 * Computes deterministic, deduplicated placement for collapsed git-hydrated
 * commit disclosures across an enhanced response (v2 `modules` or v1 `blocks`). Each
 * unique commit appears at most once: on the first `rows` or `list` item that
 * cites it, or in `trailing` if cited only in the header, artifacts, links, or
 * other modules.
 */
export function extractEnhancedResponseCommitPlacement(
  document: EnhancedDocument,
): EnhancedResponseCommitPlacement {
  const merged: EnhancedResponseCommitRef[] = [];
  const itemCandidates: Array<{
    key: string;
    refs: EnhancedResponseCommitRef[];
  }> = [];

  if (isEnhancedResponseDocument(document)) {
    visitRichTextCommitRefs(document.verdict?.headline, merged);
    visitRichTextCommitRefs(document.lead, merged);
    for (const point of document.leadPoints ?? []) {
      visitRichTextCommitRefs(point, merged);
    }
    for (const artifact of document.artifacts ?? []) {
      if ("url" in artifact) {
        const commit = parseGitHubCommitUrl(artifact.url);
        if (commit) {
          upsertCommitRef(merged, {
            sha: commit.sha,
            url: commit.url,
            repository: commit.repository,
          });
        }
      }
    }
    document.modules.forEach((mod, modIndex) => {
      visitModuleCommitRefs(mod, merged);
      if (mod.type === "rows") {
        mod.items.forEach((item, itemIndex) => {
          const refs = extractRichTextCommitRefs([
            item.label,
            item.text,
            item.detail,
          ]);
          if (refs.length > 0) {
            itemCandidates.push({
              key: `modules[${modIndex}].items[${itemIndex}]`,
              refs,
            });
          }
        });
      } else if (mod.type === "list") {
        mod.items.forEach((item, itemIndex) => {
          const parts = listItemParts(item);
          const refs = extractRichTextCommitRefs([parts.text, parts.detail]);
          if (refs.length > 0) {
            itemCandidates.push({
              key: `modules[${modIndex}].items[${itemIndex}]`,
              refs,
            });
          }
        });
      } else if (mod.type === "prose") {
        mod.blocks.forEach((block, blockIndex) => {
          if (block.type === "paragraph") {
            const refs = extractRichTextCommitRefs([block.text]);
            if (refs.length > 0) {
              itemCandidates.push({
                key: `modules[${modIndex}].blocks[${blockIndex}]`,
                refs,
              });
            }
          } else {
            block.items.forEach((item, itemIndex) => {
              const parts = listItemParts(item);
              const refs = extractRichTextCommitRefs([
                parts.text,
                parts.detail,
              ]);
              if (refs.length > 0) {
                itemCandidates.push({
                  key: `modules[${modIndex}].blocks[${blockIndex}].items[${itemIndex}]`,
                  refs,
                });
              }
            });
          }
        });
      }
    });
  } else if ("blocks" in document) {
    const visitBlocks = (
      blocks: typeof document.blocks,
      prefix: string,
    ): void => {
      blocks.forEach((block, blockIndex) => {
        const at = `${prefix}[${blockIndex}]`;
        switch (block.type) {
          case "rows":
            visitRichTextCommitRefs(block.title, merged);
            block.items.forEach((item, itemIndex) => {
              const refs = extractRichTextCommitRefs([
                item.label,
                item.text,
                item.detail,
              ]);
              for (const ref of refs) upsertCommitRef(merged, ref);
              if (refs.length > 0) {
                itemCandidates.push({
                  key: `${at}.items[${itemIndex}]`,
                  refs,
                });
              }
            });
            break;
          case "list":
            block.items.forEach((item, itemIndex) => {
              const parts = listItemParts(item);
              const refs = extractRichTextCommitRefs([
                parts.text,
                parts.detail,
              ]);
              for (const ref of refs) upsertCommitRef(merged, ref);
              if (refs.length > 0) {
                itemCandidates.push({
                  key: `${at}.items[${itemIndex}]`,
                  refs,
                });
              }
            });
            break;
          case "links":
            for (const item of block.items) {
              if ("url" in item) {
                const commit = parseGitHubCommitUrl(item.url);
                if (commit) {
                  upsertCommitRef(merged, {
                    sha: commit.sha,
                    url: commit.url,
                    repository: commit.repository,
                  });
                }
              }
            }
            break;
          case "callout":
            visitRichTextCommitRefs(block.title, merged);
            visitRichTextCommitRefs(block.text, merged);
            break;
          case "paragraph":
          case "note":
            visitRichTextCommitRefs(block.text, merged);
            break;
          case "checks":
            visitRichTextCommitRefs(block.title, merged);
            for (const item of block.items) {
              visitRichTextCommitRefs(item.name, merged);
              visitRichTextCommitRefs(item.detail, merged);
            }
            break;
          case "table":
            visitRichTextCommitRefs(block.title, merged);
            visitRichTextCommitRefs(block.caption, merged);
            for (const row of block.rows) {
              for (const cell of row) {
                if (typeof cell !== "number")
                  visitRichTextCommitRefs(cell, merged);
              }
            }
            break;
          case "section":
            visitRichTextCommitRefs(block.title, merged);
            visitBlocks(block.blocks, `${at}.blocks`);
            break;
          case "code":
            break;
        }
      });
    };
    visitBlocks(document.blocks, "blocks");
  }

  const canonicalOf = (sha: string): EnhancedResponseCommitRef | undefined =>
    merged.find((entry) => sameCommitSha(entry.sha, sha));

  const byItem = new Map<string, EnhancedResponseCommitRef[]>();
  const placed: EnhancedResponseCommitRef[] = [];
  const isPlaced = (sha: string) =>
    placed.some((entry) => sameCommitSha(entry.sha, sha));

  for (const candidate of itemCandidates) {
    if (placed.length >= MAX_ENHANCED_RESPONSE_COMMIT_DISCLOSURES) break;
    const itemRefs: EnhancedResponseCommitRef[] = [];
    for (const ref of candidate.refs) {
      if (
        itemRefs.length >= MAX_ROW_COMMIT_DISCLOSURES ||
        placed.length >= MAX_ENHANCED_RESPONSE_COMMIT_DISCLOSURES
      ) {
        break;
      }
      const canonical = canonicalOf(ref.sha) ?? ref;
      if (isPlaced(canonical.sha)) continue;
      placed.push(canonical);
      itemRefs.push(canonical);
    }
    if (itemRefs.length > 0) byItem.set(candidate.key, itemRefs);
  }

  const trailing: EnhancedResponseCommitRef[] = [];
  for (const ref of merged) {
    if (placed.length >= MAX_ENHANCED_RESPONSE_COMMIT_DISCLOSURES) break;
    if (isPlaced(ref.sha)) continue;
    placed.push(ref);
    trailing.push(ref);
  }

  return { byItem, trailing, all: placed };
}
