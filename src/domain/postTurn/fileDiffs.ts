/**
 * Pure helpers that discover workspace file references and commit SHAs in a
 * Turn Brief so the live host can hydrate collapsed `bb--git` inline diffs for
 * referenced file changes without sending diffs through the presentation model.
 */
import {
  isCommitHash,
  parseGitHubCommitUrl,
  splitCommitHashes,
} from "../commitHash.ts";
import {
  isBriefDocument,
  listItemParts,
  type BriefModule,
  type EnhancedDocument,
  type RichText,
} from "./document.ts";

/** Maximum distinct commit SHAs queried per brief for inline file diffs. */
export const MAX_BRIEF_DIFF_COMMITS = 3;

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
    if (typeof span === "string" || "url" in span) continue;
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
      if (typeof span === "string" || "url" in span) continue;
      if ("file" in span) {
        const trimmed = span.file.trim();
        if (trimmed && !URL_SCHEME.test(trimmed)) addUnique(out, seen, trimmed);
        continue;
      }
      const candidate = span.code.trim();
      const stripped = candidate.replace(LINE_SUFFIX, "");
      if (
        !/\s/.test(stripped) &&
        !URL_SCHEME.test(stripped) &&
        (LIKELY_FILE_PATH.test(stripped) || ABSOLUTE_FILE_PATH.test(stripped))
      ) {
        addUnique(out, seen, stripped);
      }
    }
  }
  return out;
}

/**
 * Extracts workspace-relative file paths referenced by `FileSpan`s or
 * path-shaped code spans in one or more `RichText` values.
 */
export function extractRichTextFileRefs(
  values: readonly (RichText | undefined)[],
  workspaceRoot?: string | null,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of extractRawRichTextFileRefs(values)) {
    addUnique(out, seen, normalizeWorkspaceFilePath(raw, workspaceRoot));
  }
  return out;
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
    if (typeof span === "string") {
      for (const part of splitCommitHashes(span)) {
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

function visitModuleShas(mod: BriefModule, out: string[], seen: Set<string>) {
  switch (mod.type) {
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
      visitRichTextShas(mod.title, out, seen);
      for (const item of mod.items) {
        visitRichTextShas(item.summary, out, seen);
        visitRichTextShas(item.glance, out, seen);
        visitRichTextShas(item.detail, out, seen);
        visitRichTextShas(item.action, out, seen);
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
      for (const p of mod.paragraphs) visitRichTextShas(p, out, seen);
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

export type BriefDiffContext = {
  /** Up to `MAX_BRIEF_DIFF_COMMITS` commit SHAs cited anywhere in the brief. */
  commitShas: string[];
  /** Workspace-relative file paths referenced inside `rows` or `list` items. */
  referencedFiles: string[];
};

/**
 * Scans a document once to find commit SHAs and row/list file references
 * eligible for collapsed `bb--git` inline diffs.
 */
export function extractBriefDiffContext(
  document: EnhancedDocument,
  workspaceRoot?: string | null,
): BriefDiffContext {
  if (!isBriefDocument(document)) {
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
    }
  }

  return {
    commitShas: commitShas.slice(0, MAX_BRIEF_DIFF_COMMITS),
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
