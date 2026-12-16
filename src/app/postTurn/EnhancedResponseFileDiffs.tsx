/**
 * Hydrates collapsed inline file diffs inside enhanced response `rows` and `list`
 * items from `bb--git` without passing raw diffs through the presentation
 * model. Cited commit SHAs are queried across every brief; uncommitted working
 * tree changes are queried only for the thread's latest brief when referenced
 * files are not already covered by a cited commit.
 */
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  experimental_FileLink as FileLink,
  experimental_useRpcQuery,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { splitUnifiedDiff } from "../../domain/commit.ts";
import type { EnhancedDocument } from "../../domain/postTurn/document.ts";
import {
  extractEnhancedResponseDiffContext,
  normalizeWorkspaceFilePath,
} from "../../domain/postTurn/fileDiffs.ts";
import {
  gitCommitContract,
  type GitCommitFile,
  type GitDiffTarget,
} from "../commit/gitContract.ts";
import { openThreadFilePreview } from "../commit/panel.ts";
import { Hint } from "../Hint.tsx";
import { AnimatedCollapse, AnimatedHeight } from "./disclosureMotion.tsx";
import type { CommitOpener } from "../recap/Sha.tsx";
import {
  resolveHighlightFamily,
  tokenizeCodeLine,
  type SyntaxTokenKind,
} from "./codeHighlight.ts";
import {
  RowDiffContext,
  type DocumentRowDiffContextValue,
} from "./DocumentView.tsx";

const MAX_DIFFS_PER_ROW = 3;
const DUMMY_SHA = "0000000";
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

const SYNTAX_TOKEN_CLASS: Record<SyntaxTokenKind, string | undefined> = {
  plain: undefined,
  kw: "text-(--ws-syn-kw)",
  fn: "text-(--ws-syn-fn)",
  str: "text-(--ws-syn-str)",
  num: "text-(--ws-syn-num)",
  type: "text-(--ws-syn-type)",
  attr: "text-(--ws-syn-attr)",
  tag: "text-(--ws-syn-tag)",
  comment: "text-(--ws-syn-comment) italic",
};

type PatchRow =
  | { kind: "hunk"; header: string }
  | {
      kind: "context" | "add" | "remove";
      lineNumber: number;
      text: string;
    };

function parseGitUnifiedPatch(patch: string): PatchRow[] {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const rows: PatchRow[] = [];
  let oldLine = 1;
  let newLine = 1;
  let sawHunk = false;

  for (const line of lines) {
    const hunk = HUNK_HEADER.exec(line);
    if (hunk) {
      if (sawHunk) rows.push({ kind: "hunk", header: line });
      sawHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!sawHunk) continue;
    if (line.startsWith("\\ No newline at end of file")) continue;
    if (line.startsWith("-")) {
      rows.push({ kind: "remove", lineNumber: oldLine++, text: line.slice(1) });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", lineNumber: newLine++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      oldLine++;
      rows.push({
        kind: "context",
        lineNumber: newLine++,
        text: line.slice(1),
      });
    } else {
      oldLine++;
      rows.push({ kind: "context", lineNumber: newLine++, text: line });
    }
  }
  return rows;
}

type IndexedFileDiff = {
  file: GitCommitFile;
  target: GitDiffTarget;
  initialPatch: { patch: string; truncated: boolean } | null;
};

type TargetIndex = {
  target: GitDiffTarget;
  byPath: Map<string, IndexedFileDiff>;
};

export type EnhancedResponseFileDiffResolver = (
  path: string,
  rowCommitShas: readonly string[],
) => IndexedFileDiff | null;

function buildTargetIndex(
  target: GitDiffTarget,
  data:
    | {
        outcome: "available";
        files: readonly GitCommitFile[];
        initialPatches: readonly {
          path: string;
          patch: string;
          truncated: boolean;
        }[];
      }
    | { outcome: string }
    | undefined,
): TargetIndex | null {
  if (!data || data.outcome !== "available") return null;
  const available = data as {
    outcome: "available";
    files: readonly GitCommitFile[];
    initialPatches: readonly {
      path: string;
      patch: string;
      truncated: boolean;
    }[];
  };
  const patches = new Map(
    available.initialPatches.map((entry) => [
      entry.path,
      { patch: entry.patch, truncated: entry.truncated },
    ]),
  );
  const byPath = new Map<string, IndexedFileDiff>();
  for (const file of available.files) {
    byPath.set(file.path, {
      file,
      target,
      initialPatch: patches.get(file.path) ?? null,
    });
  }
  return { target, byPath };
}

function shaMatches(a: string, b: string): boolean {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left === right || left.startsWith(right) || right.startsWith(left);
}

/**
 * Queries `bb--git` for changed files referenced by an enhanced response and returns a
 * resolver for matching per-row file references, or null when no diffs apply.
 */
export function useEnhancedResponseFileDiffs(options: {
  document: EnhancedDocument;
  environmentId: string | null;
  workspaceRoot: string | null;
  isLatestEnhancedResponse: boolean;
}): EnhancedResponseFileDiffResolver | null {
  const { document, environmentId, workspaceRoot, isLatestEnhancedResponse } =
    options;
  const context = useMemo(
    () => extractEnhancedResponseDiffContext(document, workspaceRoot),
    [document, workspaceRoot],
  );
  const active = Boolean(environmentId && context.referencedFiles.length > 0);
  const sha0 = context.commitShas[0] ?? null;
  const sha1 = context.commitShas[1] ?? null;
  const sha2 = context.commitShas[2] ?? null;

  const commit0 = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: sha0 ?? DUMMY_SHA },
      ignoreWhitespace: false,
    },
    enabled: Boolean(active && sha0),
  });
  const commit1 = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: sha1 ?? DUMMY_SHA },
      ignoreWhitespace: false,
    },
    enabled: Boolean(active && sha1),
  });
  const commit2 = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: sha2 ?? DUMMY_SHA },
      ignoreWhitespace: false,
    },
    enabled: Boolean(active && sha2),
  });

  const commitIndices = useMemo(() => {
    const out: TargetIndex[] = [];
    const pairs: Array<[string | null, typeof commit0.data]> = [
      [sha0, commit0.data],
      [sha1, commit1.data],
      [sha2, commit2.data],
    ];
    for (const [sha, data] of pairs) {
      if (!sha) continue;
      const index = buildTargetIndex({ type: "commit", sha }, data);
      if (index && index.byPath.size > 0) out.push(index);
    }
    return out;
  }, [sha0, sha1, sha2, commit0.data, commit1.data, commit2.data]);

  const commitsPending =
    (Boolean(sha0) && commit0.isLoading) ||
    (Boolean(sha1) && commit1.isLoading) ||
    (Boolean(sha2) && commit2.isLoading);

  const hasUnmatchedReferencedFile = useMemo(() => {
    if (!active || !isLatestEnhancedResponse || commitsPending) return false;
    if (context.commitShas.length === 0) return true;
    return context.referencedFiles.some(
      (filePath) => !commitIndices.some((idx) => idx.byPath.has(filePath)),
    );
  }, [
    active,
    commitsPending,
    commitIndices,
    context.commitShas.length,
    context.referencedFiles,
    isLatestEnhancedResponse,
  ]);

  const uncommitted = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "uncommitted" },
      ignoreWhitespace: false,
    },
    enabled: hasUnmatchedReferencedFile,
  });

  const uncommittedIndex = useMemo(
    () => buildTargetIndex({ type: "uncommitted" }, uncommitted.data),
    [uncommitted.data],
  );

  return useMemo<EnhancedResponseFileDiffResolver | null>(() => {
    if (!active) return null;
    if (commitIndices.length === 0 && !uncommittedIndex?.byPath.size) {
      return null;
    }
    return (rawPath, rowCommitShas) => {
      const normalized = normalizeWorkspaceFilePath(rawPath, workspaceRoot);
      if (!normalized) return null;
      for (const rowSha of rowCommitShas) {
        for (const idx of commitIndices) {
          if (
            idx.target.type === "commit" &&
            shaMatches(idx.target.sha, rowSha)
          ) {
            const hit = idx.byPath.get(normalized);
            if (hit) return hit;
          }
        }
      }
      for (const idx of commitIndices) {
        const hit = idx.byPath.get(normalized);
        if (hit) return hit;
      }
      if (isLatestEnhancedResponse && uncommittedIndex) {
        return uncommittedIndex.byPath.get(normalized) ?? null;
      }
      return null;
    };
  }, [
    active,
    commitIndices,
    isLatestEnhancedResponse,
    uncommittedIndex,
    workspaceRoot,
  ]);
}

export function UnifiedPatchView({
  patch,
  filePath,
}: {
  patch: string;
  filePath: string;
}) {
  const family = resolveHighlightFamily(undefined, filePath);
  const rows = useMemo(() => parseGitUnifiedPatch(patch), [patch]);

  if (rows.length === 0) {
    return (
      <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
        No line changes.
      </p>
    );
  }

  return (
    <div
      data-doc-diff=""
      className="ws-t-code-dense max-h-[380px] overflow-auto bg-surface-recessed py-1.5"
    >
      {rows.map((row, index) => {
        if (row.kind === "hunk") {
          return (
            <div
              key={index}
              className="mt-1 border-y border-border/50 bg-muted/25 px-3 py-0.5 font-mono text-[11px] text-muted-foreground first:mt-0"
            >
              {row.header}
            </div>
          );
        }
        const rowBg =
          row.kind === "remove"
            ? "bg-(--ws-failed-surface)"
            : row.kind === "add"
              ? "bg-(--ws-complete-surface)"
              : "";
        const sign =
          row.kind === "remove" ? "-" : row.kind === "add" ? "+" : " ";
        const signClass =
          row.kind === "remove"
            ? "text-(--ws-failed-text)"
            : row.kind === "add"
              ? "text-(--ws-complete-text)"
              : "text-muted-foreground";
        const tokens = tokenizeCodeLine(row.text, family);
        return (
          <div
            key={index}
            data-diff-line={row.kind}
            className={`flex whitespace-pre pr-3 ${rowBg}`}
          >
            <span
              aria-hidden="true"
              className="ws-t-micro w-11 shrink-0 select-none pr-2 text-right leading-(--ws-t-code-dense-lh) text-muted-foreground"
            >
              {row.lineNumber}
            </span>
            <span
              aria-hidden="true"
              className={`w-4 shrink-0 select-none text-center ${signClass}`}
            >
              {sign}
            </span>
            <span className="min-w-0 flex-1 text-foreground">
              {tokens.length === 0
                ? " "
                : tokens.map((token, tokenIndex) => {
                    const cls = SYNTAX_TOKEN_CLASS[token.kind];
                    return cls ? (
                      <span
                        key={tokenIndex}
                        data-syn={token.kind}
                        className={cls}
                      >
                        {token.text}
                      </span>
                    ) : (
                      <span key={tokenIndex}>{token.text}</span>
                    );
                  })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function diffStatSummary(file: GitCommitFile): string {
  if (file.binary) return "binary file";
  const parts: string[] = [];
  if (file.additions > 0) {
    parts.push(
      `${file.additions} ${file.additions === 1 ? "addition" : "additions"}`,
    );
  }
  if (file.deletions > 0) {
    parts.push(
      `${file.deletions} ${file.deletions === 1 ? "deletion" : "deletions"}`,
    );
  }
  return parts.length > 0 ? parts.join(", ") : file.changeKind;
}

function InlineFileDiffPanel({
  panelId,
  entry,
  environmentId,
  threadId,
  openCommit,
  onClose,
}: {
  panelId: string;
  entry: IndexedFileDiff;
  environmentId: string;
  threadId: string;
  openCommit: CommitOpener | null;
  onClose: () => void;
}) {
  const { file, target, initialPatch } = entry;
  const needsFullDiff = !initialPatch && !file.binary;

  const fullDiffQuery = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "diff",
    input: {
      environmentId,
      target,
    },
    enabled: needsFullDiff,
  });

  const resolvedPatch = useMemo(() => {
    if (initialPatch) return initialPatch;
    if (fullDiffQuery.data?.outcome !== "available") return null;
    const patch = splitUnifiedDiff(fullDiffQuery.data.diff.diff).get(file.path);
    if (!patch) return null;
    return { patch, truncated: fullDiffQuery.data.diff.truncated };
  }, [file.path, fullDiffQuery.data, initialPatch]);

  const commitRef = target.type === "commit" ? target.sha : undefined;
  const fileTarget = {
    kind: "workspace" as const,
    environmentId,
    path: file.path,
    ...(commitRef ? { experimental_ref: commitRef } : {}),
  };
  const displayPath = file.previousPath
    ? `${file.previousPath} \u2192 ${file.path}`
    : file.path;

  return (
    // Handles Escape bubbling from focusable controls inside the open inline diff panel.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      id={panelId}
      data-ws-inline-diff-panel=""
      data-ws-diff-path={file.path}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className="overflow-hidden rounded-md border border-border/70 bg-card"
    >
      <div className="flex min-h-7 items-center gap-2 border-b border-border/60 bg-muted/30 px-2.5 py-1">
        <button
          type="button"
          onClick={onClose}
          aria-label={`Hide diff for ${file.path}`}
          className="min-w-0 flex-1 cursor-pointer truncate rounded text-left font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {displayPath}
        </button>
        {commitRef && openCommit ? (
          <Hint label="Open commit diff" side="top">
            <button
              type="button"
              onClick={() => openCommit(commitRef)}
              className="shrink-0 cursor-pointer rounded px-1 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {commitRef.slice(0, 7)}
            </button>
          </Hint>
        ) : null}
        {file.changeKind !== "deleted" ? (
          <Hint
            label={commitRef ? "Open file at this commit" : "Open file preview"}
            side="top"
          >
            <FileLink
              target={fileTarget}
              aria-label={`Open ${file.path}`}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={(event) => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.altKey ||
                  event.shiftKey
                ) {
                  return;
                }
                if (
                  openThreadFilePreview(threadId, {
                    target: fileTarget,
                    location: null,
                  })
                ) {
                  event.preventDefault();
                }
              }}
            >
              <Icon name="ExternalLink" aria-hidden className="size-3" />
            </FileLink>
          </Hint>
        ) : null}
      </div>
      <AnimatedHeight
        watchKey={
          file.binary
            ? "binary"
            : resolvedPatch
              ? "patch"
              : fullDiffQuery.isLoading || fullDiffQuery.isFetching
                ? "loading"
                : "unavailable"
        }
      >
        {file.binary ? (
          <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
            Binary file changed.
          </p>
        ) : resolvedPatch ? (
          <div className="ws-doc-fade-in">
            <UnifiedPatchView
              patch={resolvedPatch.patch}
              filePath={file.path}
            />
            {resolvedPatch.truncated ? (
              <p className="m-0 border-t border-border/60 px-2.5 py-1 text-[11px] text-muted-foreground">
                Diff truncated for display.
              </p>
            ) : null}
          </div>
        ) : fullDiffQuery.isLoading || fullDiffQuery.isFetching ? (
          <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
            Loading diff…
          </p>
        ) : (
          <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
            Diff unavailable.
          </p>
        )}
      </AnimatedHeight>
    </div>
  );
}

/**
 * Provides Option A inline `+N −N` stat chips beside file mentions inside one
 * enhanced response `rows` or `list` item, and draws any expanded patch panels
 * directly beneath that item.
 */
export function EnhancedResponseRowDiffScope({
  files,
  commitShas,
  resolve,
  environmentId,
  threadId,
  openCommit,
  children,
}: {
  files: readonly string[];
  commitShas: readonly string[];
  resolve: EnhancedResponseFileDiffResolver;
  environmentId: string;
  threadId: string;
  openCommit: CommitOpener | null;
  children: ReactNode;
}) {
  const scopeId = useId();
  const [openPaths, setOpenPaths] = useState<string[]>([]);
  const chipRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const { matched, byPath } = useMemo(() => {
    const list: IndexedFileDiff[] = [];
    const map = new Map<string, IndexedFileDiff>();
    for (const raw of files) {
      const hit = resolve(raw, commitShas);
      if (!hit || map.has(hit.file.path)) continue;
      map.set(hit.file.path, hit);
      list.push(hit);
      if (list.length >= MAX_DIFFS_PER_ROW) break;
    }
    return { matched: list, byPath: map };
  }, [commitShas, files, resolve]);

  const togglePath = useCallback((path: string) => {
    setOpenPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  }, []);

  const closePath = useCallback((path: string) => {
    setOpenPaths((prev) => prev.filter((p) => p !== path));
    chipRefs.current.get(path)?.focus();
  }, []);

  const contextValue = useMemo<DocumentRowDiffContextValue | null>(() => {
    if (matched.length === 0) return null;
    const panelIdFor = (path: string) =>
      `${scopeId}-${path.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    return {
      renderStatChip: (rawFile: string) => {
        const hit = resolve(rawFile, commitShas);
        if (!hit) return null;
        const entry = byPath.get(hit.file.path);
        if (!entry) return null;
        const { file } = entry;
        const isOpen = openPaths.includes(file.path);
        const panelId = panelIdFor(file.path);
        const hasCounts =
          !file.binary && (file.additions > 0 || file.deletions > 0);
        const word = file.binary
          ? "Binary"
          : file.changeKind === "renamed"
            ? "Renamed"
            : "Changed";
        const label = `${isOpen ? "Hide" : "Show"} diff for ${file.path}, ${diffStatSummary(file)}`;

        return (
          <button
            ref={(el) => {
              if (el) chipRefs.current.set(file.path, el);
              else chipRefs.current.delete(file.path);
            }}
            type="button"
            aria-expanded={isOpen}
            aria-controls={panelId}
            aria-label={label}
            data-ws-inline-diff-toggle=""
            data-ws-diff-path={file.path}
            onClick={() => togglePath(file.path)}
            className="ws-diff-stat-chip" /* slop-ok: 1 Tom selected Option A inline stat chip matching ws-sha-chip */
          >
            {hasCounts ? (
              <>
                {file.additions > 0 ? (
                  <span className="text-(--ws-complete-text)">
                    +{file.additions}
                  </span>
                ) : null}
                {file.deletions > 0 ? (
                  <span className="text-(--ws-failed-text)">
                    {"\u2212"}
                    {file.deletions}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-muted-foreground">{word}</span>
            )}
          </button>
        );
      },
      renderPanels: () => {
        if (matched.length === 0) return null;
        return (
          <div
            data-ws-inline-diffs=""
            className="mt-2 flex min-w-0 flex-col gap-1.5 empty:hidden"
          >
            {matched.map((entry) => (
              <AnimatedCollapse
                key={`${entry.target.type === "commit" ? entry.target.sha : "uncommitted"}:${entry.file.path}`}
                open={openPaths.includes(entry.file.path)}
              >
                <InlineFileDiffPanel
                  panelId={panelIdFor(entry.file.path)}
                  entry={entry}
                  environmentId={environmentId}
                  threadId={threadId}
                  openCommit={openCommit}
                  onClose={() => closePath(entry.file.path)}
                />
              </AnimatedCollapse>
            ))}
          </div>
        );
      },
    };
  }, [
    byPath,
    closePath,
    commitShas,
    environmentId,
    matched,
    openCommit,
    openPaths,
    resolve,
    scopeId,
    threadId,
    togglePath,
  ]);

  if (!contextValue) return <>{children}</>;
  return (
    <RowDiffContext.Provider value={contextValue}>
      {children}
    </RowDiffContext.Provider>
  );
}
