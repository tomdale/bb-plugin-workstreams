/**
 * Hydrates collapsed inline commit disclosures inside enhanced responses from local
 * git (`commitMetadata` + lazy `bb--git` patches) or GitHub (`gh` CLI
 * fallback), matching `EnhancedResponseFileDiffs`'s quiet disclosure toggle and
 * syntax-highlighted `UnifiedPatchView` without sending commit metadata or
 * diffs through the presentation model.
 */
import { useEffect, useMemo, useState } from "react";
import {
  UrlLink,
  experimental_FileLink as FileLink,
  experimental_useRpcQuery,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import {
  splitUnifiedDiff,
  type CommitFileChange,
  type CommitMetadata,
} from "../../domain/commit.ts";
import {
  shortDiffFileLabels,
  type EnhancedResponseCommitRef,
} from "../../domain/postTurn/fileDiffs.ts";
import { useClock } from "../clock.ts";
import { writeClipboard } from "../clipboard.ts";
import {
  commitRepositoryLabel,
  formatCommitRelativeDate,
  formatParentSummary,
  normalizeCommitBody,
  useCommitMetadata,
} from "../commit/commitMetadata.ts";
import { gitCommitContract } from "../commit/gitContract.ts";
import { openThreadFilePreview } from "../commit/panel.ts";
import {
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
} from "../Disclosure.tsx";
import { AnimatedCollapse, AnimatedHeight } from "./disclosureMotion.tsx";
import { Hint } from "../Hint.tsx";
import type { CommitOpener, CommitUrlOpener } from "../recap/Sha.tsx";
import { GIT_COMMIT_ICON } from "../workstream-icon.ts";
import { UnifiedPatchView } from "./EnhancedResponseFileDiffs.tsx";

const MAX_DISPLAY_FILES = 25;

const CHANGE_BADGE: Record<
  CommitFileChange["changeKind"],
  { code: string; label: string; tone: string }
> = {
  added: {
    code: "A",
    label: "Added",
    tone: "text-[color:var(--ws-complete-text)]",
  },
  modified: { code: "M", label: "Modified", tone: "text-muted-foreground" },
  deleted: {
    code: "D",
    label: "Deleted",
    tone: "text-[color:var(--ws-failed-text)]",
  },
  renamed: { code: "R", label: "Renamed", tone: "text-muted-foreground" },
  copied: { code: "C", label: "Copied", tone: "text-muted-foreground" },
  type_changed: {
    code: "T",
    label: "Type changed",
    tone: "text-muted-foreground",
  },
};

function isPlainPrimaryClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

function CommitExpandedFileRow({
  file,
  shortPath,
  patch,
  truncated,
  loadingPatch,
  expanded,
  onOpenChange,
  environmentId,
  threadId,
  commitRef,
  isLocal,
}: {
  file: CommitFileChange;
  shortPath: string;
  patch: string | null;
  truncated: boolean;
  loadingPatch: boolean;
  expanded: boolean;
  onOpenChange: (open: boolean) => void;
  environmentId: string | null;
  threadId: string | null;
  commitRef: string;
  isLocal: boolean;
}) {
  const badge = CHANGE_BADGE[file.changeKind];
  const displayPath = file.previousPath
    ? `${file.previousPath} → ${file.path}`
    : file.path;
  const fileTarget =
    isLocal && environmentId
      ? {
          kind: "workspace" as const,
          environmentId,
          path: file.path,
          experimental_ref: commitRef,
        }
      : null;

  return (
    <Disclosure
      open={expanded}
      onOpenChange={onOpenChange}
      data-ws-commit-file={file.path}
      className="border-b border-border/50 last:border-b-0"
    >
      <div className="flex min-h-7 items-center gap-1.5 px-2.5 py-1">
        <DisclosureTrigger
          chevronClassName="size-3"
          className="flex min-w-0 flex-1 items-center gap-1.5"
        >
          <span
            aria-label={badge.label}
            className={`w-3 shrink-0 text-center font-mono text-[11px] font-semibold ${badge.tone}`}
          >
            {badge.code}
          </span>
          <Hint label={displayPath}>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
              {file.previousPath ? displayPath : shortPath}
            </span>
          </Hint>
        </DisclosureTrigger>
        {file.binary ? (
          <span className="shrink-0 text-[11px] text-muted-foreground">
            bin
          </span>
        ) : file.additions > 0 || file.deletions > 0 ? (
          <span className="flex shrink-0 items-center gap-1 text-[11px] tabular-nums">
            {file.additions > 0 ? (
              <span className="text-[color:var(--ws-complete-text)]">
                +{file.additions}
              </span>
            ) : null}
            {file.deletions > 0 ? (
              <span className="text-[color:var(--ws-failed-text)]">
                −{file.deletions}
              </span>
            ) : null}
          </span>
        ) : null}
        {fileTarget && file.changeKind !== "deleted" ? (
          <Hint label="Open file at this commit" side="top">
            <FileLink
              target={fileTarget}
              aria-label={`Open ${file.path} at ${commitRef.slice(0, 7)}`}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={(event) => {
                if (!isPlainPrimaryClick(event)) return;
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
      <DisclosureContent forceMount>
        <AnimatedCollapse open={expanded} className="border-t border-border/50">
          <AnimatedHeight
            watchKey={
              file.binary
                ? "binary"
                : patch
                  ? "patch"
                  : loadingPatch
                    ? "loading"
                    : "unavailable"
            }
          >
            {file.binary ? (
              <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
                Binary file changed.
              </p>
            ) : patch ? (
              <div className="ws-doc-fade-in">
                <UnifiedPatchView patch={patch} filePath={file.path} />
                {truncated ? (
                  <p className="m-0 border-t border-border/60 px-2.5 py-1 text-[11px] text-muted-foreground">
                    Diff truncated for display.
                  </p>
                ) : null}
              </div>
            ) : loadingPatch ? (
              <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
                Loading diff…
              </p>
            ) : (
              <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
                Diff unavailable inline.
              </p>
            )}
          </AnimatedHeight>
        </AnimatedCollapse>
      </DisclosureContent>
    </Disclosure>
  );
}

/** Mounted only while a commit disclosure is expanded so closed rows issue no `bb--git` or clock subscriptions. */
function ExpandedCommitPanel({
  commit,
  repository,
  environmentId,
  threadId,
  openCommit,
  openUrl,
}: {
  commit: CommitMetadata;
  repository?: string;
  environmentId: string | null;
  threadId: string | null;
  openCommit: CommitOpener | null;
  openUrl: CommitUrlOpener | null;
}) {
  const [copied, setCopied] = useState(false);
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>(
    {},
  );
  const isLocal = Boolean(environmentId && commit.source !== "github");

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_200);
    return () => clearTimeout(timer);
  }, [copied]);

  const relativeDate = useClock((now) =>
    formatCommitRelativeDate(commit.authorDate, now),
  );

  // Lazy `bb--git` queries for local commits (only while expanded).
  const localFilesQuery = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: commit.sha },
      ignoreWhitespace: false,
    },
    enabled: isLocal,
  });

  const initialPatches = useMemo(() => {
    const map = new Map<string, { patch: string; truncated: boolean }>();
    if (localFilesQuery.data?.outcome === "available") {
      for (const entry of localFilesQuery.data.initialPatches) {
        map.set(entry.path, { patch: entry.patch, truncated: entry.truncated });
      }
    }
    return map;
  }, [localFilesQuery.data]);

  const files: readonly CommitFileChange[] = useMemo(() => {
    if (commit.files && commit.files.length > 0) return commit.files;
    if (localFilesQuery.data?.outcome === "available") {
      return localFilesQuery.data.files.map((file) => ({
        path: file.path,
        previousPath: file.previousPath,
        changeKind: file.changeKind,
        additions: file.additions,
        deletions: file.deletions,
        binary: file.binary,
      }));
    }
    return [];
  }, [commit.files, localFilesQuery.data]);

  const needsFullLocalDiff = useMemo(() => {
    if (!isLocal) return false;
    return files.some(
      (file) =>
        expandedFiles[file.path] &&
        !file.binary &&
        !initialPatches.has(file.path),
    );
  }, [expandedFiles, files, initialPatches, isLocal]);

  const fullDiffQuery = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "diff",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: commit.sha },
    },
    enabled: needsFullLocalDiff,
  });

  const extraPatches = useMemo(() => {
    if (fullDiffQuery.data?.outcome !== "available") return null;
    return splitUnifiedDiff(fullDiffQuery.data.diff.diff);
  }, [fullDiffQuery.data]);

  const shownFiles = files.slice(0, MAX_DISPLAY_FILES);
  const shortLabels = useMemo(
    () => shortDiffFileLabels(shownFiles.map((file) => file.path)),
    [shownFiles],
  );

  const short = commit.sha.slice(0, 7);
  const repoLabel = repository ?? commitRepositoryLabel(commit.githubUrl);
  const body = normalizeCommitBody(commit.body);
  const parents = formatParentSummary(commit.parents);
  const stats =
    commit.stats ??
    (files.length > 0
      ? {
          filesChanged: files.length,
          additions: files.reduce((sum, f) => sum + f.additions, 0),
          deletions: files.reduce((sum, f) => sum + f.deletions, 0),
        }
      : null);
  const hiddenCount = Math.max(
    0,
    (stats?.filesChanged ?? files.length) - shownFiles.length,
  );

  return (
    <div
      data-ws-inline-commit-panel=""
      className="mt-1.5 overflow-hidden rounded-md border border-border/70 bg-card"
    >
      <div className="border-b border-border/60 bg-muted/30 px-3 py-2">
        <div className="flex items-start justify-between gap-2">
          <p className="m-0 min-w-0 flex-1 break-words text-[12.5px] font-semibold leading-snug text-foreground">
            {commit.subject || `Commit ${short}`}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            <Hint label={copied ? "Copied" : `Copy ${commit.sha}`} side="top">
              <button
                type="button"
                aria-label={`Copy commit ${commit.sha}`}
                onClick={() => {
                  void writeClipboard(commit.sha).then((ok) => {
                    if (ok) setCopied(true);
                  });
                }}
                className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span>{short}</span>
                <Icon
                  name={copied ? "Check" : "Copy"}
                  aria-hidden
                  className="size-3 shrink-0"
                />
              </button>
            </Hint>
            {isLocal && openCommit ? (
              <button
                type="button"
                onClick={() => openCommit(commit.sha)}
                className="inline-flex h-5 cursor-pointer items-center rounded px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                Commit tab
              </button>
            ) : null}
            {commit.githubUrl ? (
              <UrlLink
                href={commit.githubUrl}
                aria-label={`Open commit ${short} on GitHub`}
                className="inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-muted-foreground no-underline transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onClick={(event) => {
                  if (!isPlainPrimaryClick(event)) return;
                  if (openUrl?.(commit.githubUrl!)) {
                    event.preventDefault();
                  }
                }}
              >
                <span>GitHub</span>
                <Icon name="ExternalLink" aria-hidden className="size-3" />
              </UrlLink>
            ) : null}
          </div>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
          {repoLabel ? <span>{repoLabel}</span> : null}
          {commit.authorName ? <span>{commit.authorName}</span> : null}
          {relativeDate ? (
            <span className="tabular-nums">{relativeDate}</span>
          ) : null}
          {parents ? (
            <span className="inline-flex items-center gap-1">
              <span>{parents.label}</span>
              <span className="font-mono text-foreground/80">
                {parents.shas.join(", ")}
                {parents.extra > 0 ? ` +${parents.extra}` : ""}
              </span>
            </span>
          ) : null}
        </div>

        {body ? (
          <pre className="m-0 mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-foreground/85">
            {body}
          </pre>
        ) : null}
      </div>

      {shownFiles.length > 0 ? (
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5 text-[11px] tabular-nums text-muted-foreground">
            <span>
              {stats?.filesChanged ?? files.length}{" "}
              {(stats?.filesChanged ?? files.length) === 1 ? "file" : "files"}{" "}
              changed
            </span>
            {stats && (stats.additions > 0 || stats.deletions > 0) ? (
              <span className="flex items-center gap-1.5">
                {stats.additions > 0 ? (
                  <span className="text-[color:var(--ws-complete-text)]">
                    +{stats.additions}
                  </span>
                ) : null}
                {stats.deletions > 0 ? (
                  <span className="text-[color:var(--ws-failed-text)]">
                    −{stats.deletions}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <div>
            {shownFiles.map((file) => {
              const localInitial = initialPatches.get(file.path);
              const localExtra = extraPatches?.get(file.path) ?? null;
              const patch =
                file.patch ?? localInitial?.patch ?? localExtra ?? null;
              const truncated =
                localInitial?.truncated ??
                (localExtra !== null &&
                  fullDiffQuery.data?.outcome === "available" &&
                  fullDiffQuery.data.diff.truncated);
              const loadingPatch =
                isLocal &&
                !patch &&
                (localFilesQuery.isLoading ||
                  fullDiffQuery.isLoading ||
                  fullDiffQuery.isFetching);

              return (
                <CommitExpandedFileRow
                  key={file.path}
                  file={file}
                  shortPath={shortLabels.get(file.path) ?? file.path}
                  patch={patch}
                  truncated={truncated}
                  loadingPatch={loadingPatch}
                  expanded={Boolean(expandedFiles[file.path])}
                  onOpenChange={(next) =>
                    setExpandedFiles((prev) => ({
                      ...prev,
                      [file.path]: next,
                    }))
                  }
                  environmentId={environmentId}
                  threadId={threadId}
                  commitRef={commit.sha}
                  isLocal={isLocal}
                />
              );
            })}
          </div>
          {hiddenCount > 0 ? (
            <p className="m-0 border-t border-border/50 px-3 py-1.5 text-[11px] tabular-nums text-muted-foreground">
              +{hiddenCount} more {hiddenCount === 1 ? "file" : "files"}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function InlineCommitDisclosure({
  commitRef,
  environmentId,
  threadId,
  openCommit,
  openUrl,
}: {
  commitRef: EnhancedResponseCommitRef;
  environmentId: string | null;
  threadId: string | null;
  openCommit: CommitOpener | null;
  openUrl: CommitUrlOpener | null;
}) {
  const [open, setOpen] = useState(false);
  const lookup = useCommitMetadata(environmentId, commitRef.sha, commitRef.url);
  const commit = lookup.status === "ready" ? lookup.commit : null;

  // Show the collapsed disclosure only once git or GitHub hydrates real commit info.
  if (!commit?.found) return null;

  const short = commit.sha.slice(0, 7);
  const stats = commit.stats ?? null;
  const filesCount = stats?.filesChanged ?? commit.files?.length ?? 0;

  return (
    <Disclosure
      open={open}
      onOpenChange={setOpen}
      data-ws-inline-commit=""
      data-ws-commit-sha={commit.sha}
      className="min-w-0"
    >
      <DisclosureTrigger
        data-ws-inline-commit-toggle=""
        className="ws-enhanced-disclosure inline-flex max-w-full items-center gap-1.5 rounded py-0.5 pr-1.5 text-[12px] leading-[18px] text-muted-foreground transition-colors hover:text-foreground data-[state=open]:text-foreground"
      >
        <Icon
          name={GIT_COMMIT_ICON}
          aria-hidden
          className="size-3.5 shrink-0 opacity-80"
        />
        <span className="shrink-0 font-mono text-[11px] font-medium text-foreground/85">
          {short}
        </span>
        {commit.subject ? (
          <span className="min-w-0 truncate text-foreground/80">
            {commit.subject}
          </span>
        ) : null}
        {filesCount > 0 ||
        (stats && (stats.additions > 0 || stats.deletions > 0)) ? (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
            {filesCount > 0 ? (
              <span>
                {filesCount} {filesCount === 1 ? "file" : "files"}
              </span>
            ) : null}
            {stats && stats.additions > 0 ? (
              <span className="text-[color:var(--ws-complete-text)]">
                +{stats.additions}
              </span>
            ) : null}
            {stats && stats.deletions > 0 ? (
              <span className="text-[color:var(--ws-failed-text)]">
                −{stats.deletions}
              </span>
            ) : null}
          </span>
        ) : null}
      </DisclosureTrigger>
      <DisclosureContent forceMount>
        <AnimatedCollapse open={open}>
          <ExpandedCommitPanel
            commit={commit}
            repository={commitRef.repository}
            environmentId={environmentId}
            threadId={threadId}
            openCommit={openCommit}
            openUrl={openUrl}
          />
        </AnimatedCollapse>
      </DisclosureContent>
    </Disclosure>
  );
}

/**
 * Renders one collapsed git-hydrated commit disclosure per commit reference
 * that resolves in local git or GitHub. Renders nothing when none resolve.
 */
export function EnhancedResponseCommitDisclosures({
  commits,
  environmentId,
  threadId,
  openCommit,
  openUrl,
}: {
  commits: readonly EnhancedResponseCommitRef[];
  environmentId: string | null;
  threadId: string | null;
  openCommit: CommitOpener | null;
  openUrl: CommitUrlOpener | null;
}) {
  if (commits.length === 0) return null;
  return (
    <div
      data-ws-inline-commits=""
      className="mt-1.5 flex min-w-0 flex-col gap-0.5 empty:hidden"
    >
      {commits.map((commitRef) => (
        <InlineCommitDisclosure
          key={`${commitRef.sha}:${commitRef.url ?? ""}`}
          commitRef={commitRef}
          environmentId={environmentId}
          threadId={threadId}
          openCommit={openCommit}
          openUrl={openUrl}
        />
      ))}
    </div>
  );
}
