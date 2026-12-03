/**
 * Side-panel Commit viewer: shows a commit's metadata, changed files, and
 * syntax-highlighted diffs using `bb--git` and BB's native `experimental_Diff`.
 * Works for local unpushed commits as well as pushed ones, and links out to
 * GitHub when the checkout's `origin` remote is on GitHub.
 */
import { useEffect, useMemo, useState } from "react";
import {
  UrlLink,
  experimental_Diff as Diff,
  experimental_FileLink as FileLink,
  experimental_copyToClipboard as copyToClipboard,
  experimental_useAppPanel,
  experimental_useRpcQuery,
  experimental_useTabVisible,
  useRpc,
  type DiffViewMode,
  type JsonValue,
  type PluginNavPanelProps,
  type ExperimentalThreadTabProps,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  COMMIT_SHA_PATTERN,
  parseCommitTabParams,
  splitUnifiedDiff,
  type CommitMetadata,
} from "../../domain/commit.ts";
import type { RpcContract } from "../../server/contract.ts";
import { Hint } from "../Hint.tsx";
import { gitCommitContract, type GitCommitFile } from "./gitContract.ts";
import { HOME_COMMIT_TAB, THREAD_COMMIT_TAB, openCommitTab } from "./panel.ts";

/** Auto-expand every file diff when a commit touches this many files or fewer. */
const AUTO_EXPAND_LIMIT = 10;

const CHANGE_BADGE: Record<
  GitCommitFile["changeKind"],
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

function formatCommitDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function isCommitMissingError(message: string): boolean {
  return /unknown revision|bad object|ambiguous argument|not a valid object/i.test(
    message,
  );
}

async function writeClipboard(text: string): Promise<boolean> {
  if (typeof copyToClipboard === "function") {
    try {
      return await copyToClipboard({ text });
    } catch {
      // Fall through to browser clipboard API.
    }
  }
  try {
    await navigator.clipboard?.writeText(text);
    return Boolean(navigator.clipboard?.writeText);
  } catch {
    return false;
  }
}

function CopyShaButton({ sha }: { sha: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Hint label={copied ? "Copied" : `Copy ${sha}`} side="bottom">
      <button
        type="button"
        aria-label={`Copy commit ${sha}`}
        onClick={() => {
          void writeClipboard(sha).then((ok) => {
            if (ok) setCopied(true);
          });
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-background/60 px-1.5 font-mono text-[11px] text-foreground/85 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span>{sha.slice(0, 7)}</span>
        <Icon
          name={copied ? "Check" : "Copy"}
          aria-hidden
          className="size-3 shrink-0 opacity-70"
        />
      </button>
    </Hint>
  );
}

function FileRow({
  file,
  patch,
  truncated,
  expanded,
  onToggle,
  view,
  environmentId,
  commitRef,
  loadingFullDiff,
  onLoadDiff,
}: {
  file: GitCommitFile;
  patch: string | null;
  truncated: boolean;
  expanded: boolean;
  onToggle: () => void;
  view: DiffViewMode;
  environmentId: string;
  commitRef: string;
  loadingFullDiff: boolean;
  onLoadDiff: () => void;
}) {
  const badge = CHANGE_BADGE[file.changeKind];
  const displayPath = file.previousPath
    ? `${file.previousPath} → ${file.path}`
    : file.path;

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex min-h-8 items-center gap-1.5 bg-muted/35 px-2.5 py-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon
            name={expanded ? "ChevronDown" : "ChevronRight"}
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span
            aria-label={badge.label}
            className={cn(
              "w-3 shrink-0 text-center font-mono text-[11px] font-semibold",
              badge.tone,
            )}
          >
            {badge.code}
          </span>
          <span
            title={displayPath}
            className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground"
          >
            {displayPath}
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
          {file.additions > 0 ? (
            <span className="text-[color:var(--ws-complete-text)]">
              +{file.additions}
            </span>
          ) : null}
          {file.deletions > 0 ? (
            <span className="text-[color:var(--ws-failed-text)]">
              -{file.deletions}
            </span>
          ) : null}
        </span>
        {file.changeKind !== "deleted" ? (
          <Hint label="Open file at this commit" side="left">
            <FileLink
              target={{
                kind: "workspace",
                environmentId,
                path: file.path,
                experimental_ref: commitRef,
              }}
              aria-label={`Open ${file.path} at ${commitRef.slice(0, 7)}`}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Icon name="ExternalLink" aria-hidden className="size-3" />
            </FileLink>
          </Hint>
        ) : null}
      </div>
      {expanded ? (
        <div className="border-t border-border">
          {file.binary ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              Binary file changed.
            </p>
          ) : patch ? (
            <>
              <Diff patch={patch} path={file.path} view={view} />
              {truncated ? (
                <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
                  Diff truncated for display.
                </p>
              ) : null}
            </>
          ) : (
            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground">
              <span>
                {file.loadMode === "too_large"
                  ? "Large diff not loaded automatically."
                  : "Diff not loaded yet."}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loadingFullDiff}
                onClick={onLoadDiff}
                className="h-6 px-2 text-[11px]"
              >
                {loadingFullDiff ? "Loading…" : "Load diff"}
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function CommitLookupForm({ onOpen }: { onOpen: (sha: string) => void }) {
  const [value, setValue] = useState("");
  const trimmed = value.trim();
  const valid = COMMIT_SHA_PATTERN.test(trimmed);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onOpen(trimmed);
      }}
      className="mx-auto flex max-w-sm flex-col gap-2.5 p-5"
    >
      <p className="text-sm font-medium text-foreground">Inspect a commit</p>
      <p className="text-xs text-muted-foreground">
        Enter a commit SHA from this workspace, or click any commit hash in a
        recap or response.
      </p>
      <div className="flex items-center gap-2">
        <Input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="e.g. a1b2c3d"
          aria-label="Commit SHA"
          className="h-8 font-mono text-xs"
        />
        <Button type="submit" size="sm" disabled={!valid} className="h-8">
          Open
        </Button>
      </div>
    </form>
  );
}

function CommitView({
  sha,
  environmentId,
  workspaceLoading,
  onSelectSha,
}: {
  sha: string | null;
  environmentId: string | null;
  workspaceLoading: boolean;
  onSelectSha: (nextSha: string, envId: string) => void;
}) {
  const visible = experimental_useTabVisible();
  const rpc = useRpc<RpcContract>();
  const [view, setView] = useState<DiffViewMode>("unified");
  const [metadata, setMetadata] = useState<CommitMetadata | null>(null);
  const [metadataLoaded, setMetadataLoaded] = useState(false);
  const [loadFullDiff, setLoadFullDiff] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Reset per-commit UI state when viewing a different commit.
  useEffect(() => {
    setMetadata(null);
    setMetadataLoaded(false);
    setLoadFullDiff(false);
    setExpanded({});
  }, [sha, environmentId]);

  const queryReady = Boolean(visible && sha && environmentId);

  useEffect(() => {
    if (!queryReady || !sha || !environmentId) return;
    let active = true;
    rpc.call("commitMetadata", { environmentId, sha }).then(
      ({ commit }) => {
        if (!active) return;
        setMetadata(commit);
        setMetadataLoaded(true);
      },
      () => {
        if (!active) return;
        setMetadata(null);
        setMetadataLoaded(true);
      },
    );
    return () => {
      active = false;
    };
  }, [rpc, queryReady, sha, environmentId]);

  const filesQuery = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "files",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: sha ?? "0000000" },
      ignoreWhitespace: false,
    },
    enabled: queryReady,
  });

  const diffQuery = experimental_useRpcQuery({
    pluginId: "bb--git",
    contract: gitCommitContract,
    method: "diff",
    input: {
      environmentId: environmentId ?? "",
      target: { type: "commit", sha: sha ?? "0000000" },
    },
    enabled: Boolean(queryReady && loadFullDiff),
  });

  const extraPatches = useMemo(() => {
    if (diffQuery.data?.outcome !== "available") return null;
    return splitUnifiedDiff(diffQuery.data.diff.diff);
  }, [diffQuery.data]);

  const initialPatches = useMemo(() => {
    const map = new Map<string, { patch: string; truncated: boolean }>();
    if (filesQuery.data?.outcome === "available") {
      for (const entry of filesQuery.data.initialPatches) {
        map.set(entry.path, { patch: entry.patch, truncated: entry.truncated });
      }
    }
    return map;
  }, [filesQuery.data]);

  if (!environmentId) {
    if (workspaceLoading) {
      return (
        <div className="flex h-full items-center justify-center p-5 text-xs text-muted-foreground">
          Loading workspace…
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-3 p-5">
        <p className="text-sm font-medium text-foreground">
          {sha ? `Commit ${sha.slice(0, 7)}` : "No Git workspace"}
        </p>
        <p className="text-xs text-muted-foreground">
          This thread has no Git workspace to inspect commits in.
        </p>
        {sha ? (
          <div>
            <CopyShaButton sha={sha} />
          </div>
        ) : null}
      </div>
    );
  }

  if (!sha) {
    return (
      <CommitLookupForm
        onOpen={(nextSha) => onSelectSha(nextSha, environmentId)}
      />
    );
  }

  const displaySha = metadata?.found ? metadata.sha : sha;
  const formattedDate = formatCommitDate(metadata?.authorDate ?? null);
  const filesData = filesQuery.data;
  const files = filesData?.outcome === "available" ? filesData.files : [];
  const defaultExpanded = files.length <= AUTO_EXPAND_LIMIT;
  const isExpanded = (path: string) => expanded[path] ?? defaultExpanded;
  const anyExpanded = files.some((file) => isExpanded(file.path));

  const totals = files.reduce(
    (acc, file) => ({
      additions: acc.additions + file.additions,
      deletions: acc.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  );

  const missingCommit =
    (metadataLoaded && metadata?.found === false) ||
    (filesData?.outcome === "unavailable" &&
      isCommitMissingError(filesData.failure.message));

  const toggleAll = () => {
    const next: Record<string, boolean> = {};
    const target = !anyExpanded;
    for (const file of files) next[file.path] = target;
    setExpanded(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 space-y-2 border-b border-border px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="m-0 break-words text-sm font-medium leading-snug text-foreground">
              {metadata?.subject || `Commit ${displaySha.slice(0, 7)}`}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <CopyShaButton sha={displaySha} />
              {metadata?.authorName ? <span>{metadata.authorName}</span> : null}
              {formattedDate ? <span>{formattedDate}</span> : null}
            </div>
          </div>
          {metadata?.githubUrl ? (
            <UrlLink
              href={metadata.githubUrl}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground/85 no-underline transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span>GitHub</span>
              <Icon name="ExternalLink" aria-hidden className="size-3" />
            </UrlLink>
          ) : null}
        </div>
        {metadata?.body ? (
          <pre className="m-0 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 px-2.5 py-2 font-sans text-xs leading-relaxed text-foreground/85">
            {metadata.body}
          </pre>
        ) : null}
        {metadata && metadata.parents.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>{metadata.parents.length === 1 ? "Parent" : "Parents"}</span>
            {metadata.parents.map((parent) => (
              <button
                key={parent}
                type="button"
                aria-label={`Open parent commit ${parent}`}
                onClick={() => onSelectSha(parent, environmentId)}
                className="cursor-pointer font-mono text-file-accent underline decoration-file-accent/35 underline-offset-[3px] hover:decoration-file-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {parent.slice(0, 7)}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {filesQuery.isLoading && !filesData ? (
          <div className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
            <Icon
              name="Loading"
              aria-hidden
              className="size-3.5 animate-spin"
            />
            <span>Loading commit diff…</span>
          </div>
        ) : missingCommit ? (
          <div className="space-y-2 p-2 text-xs text-muted-foreground">
            <p className="text-foreground">
              Commit <code className="font-mono">{sha.slice(0, 7)}</code> wasn’t
              found in this workspace.
            </p>
            <p>
              It may belong to another branch or repository that hasn’t been
              fetched here.
            </p>
          </div>
        ) : filesQuery.error ? (
          <div className="space-y-2 p-2 text-xs text-muted-foreground">
            <p role="alert" className="text-destructive">
              Couldn’t load commit diff.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void filesQuery.refetch()}
              className="h-7 text-xs"
            >
              Retry
            </Button>
          </div>
        ) : filesData?.outcome === "not_applicable" ? (
          <p className="p-2 text-xs text-muted-foreground">
            {filesData.message}
          </p>
        ) : filesData?.outcome === "unavailable" ? (
          <div className="space-y-2 p-2 text-xs text-muted-foreground">
            <p role="alert" className="text-foreground">
              {filesData.failure.message}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void filesQuery.refetch()}
              className="h-7 text-xs"
            >
              Retry
            </Button>
          </div>
        ) : files.length === 0 ? (
          <p className="p-2 text-xs text-muted-foreground">
            No file changes in this commit.
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground">
              <div className="flex items-center gap-2 tabular-nums">
                <span>
                  {files.length} {files.length === 1 ? "file" : "files"} changed
                </span>
                {totals.additions > 0 ? (
                  <span className="font-mono text-[11px] text-[color:var(--ws-complete-text)]">
                    +{totals.additions}
                  </span>
                ) : null}
                {totals.deletions > 0 ? (
                  <span className="font-mono text-[11px] text-[color:var(--ws-failed-text)]">
                    -{totals.deletions}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {files.length > 1 ? (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {anyExpanded ? "Collapse all" : "Expand all"}
                  </button>
                ) : null}
                <div
                  role="group"
                  aria-label="Diff layout"
                  className="inline-flex rounded-md border border-border p-0.5"
                >
                  {(["unified", "split"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={view === mode}
                      onClick={() => setView(mode)}
                      className={cn(
                        "cursor-pointer rounded-sm px-1.5 py-0.5 text-[11px] capitalize transition-colors",
                        view === mode
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {filesData?.outcome === "available" && filesData.truncated ? (
              <p className="px-0.5 text-[11px] text-muted-foreground">
                Showing the first {files.length} changed files.
              </p>
            ) : null}
            <div className="space-y-2">
              {files.map((file) => {
                const initial = initialPatches.get(file.path);
                const extra = extraPatches?.get(file.path) ?? null;
                const patch = initial?.patch ?? extra;
                const truncated =
                  initial?.truncated ??
                  (extra !== null &&
                    diffQuery.data?.outcome === "available" &&
                    diffQuery.data.diff.truncated);
                return (
                  <FileRow
                    key={file.path}
                    file={file}
                    patch={patch}
                    truncated={truncated}
                    expanded={isExpanded(file.path)}
                    onToggle={() =>
                      setExpanded((previous) => ({
                        ...previous,
                        [file.path]: !isExpanded(file.path),
                      }))
                    }
                    view={view}
                    environmentId={environmentId}
                    commitRef={displaySha}
                    loadingFullDiff={diffQuery.isFetching}
                    onLoadDiff={() => setLoadFullDiff(true)}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ThreadCommitTab({
  environment,
  params,
}: ExperimentalThreadTabProps & { params: JsonValue | null }) {
  const panel = experimental_useAppPanel();
  const parsed = parseCommitTabParams(params);
  const environmentId = parsed?.environmentId ?? environment?.id ?? null;
  return (
    <CommitView
      sha={parsed?.sha ?? null}
      environmentId={environmentId}
      workspaceLoading={false}
      onSelectSha={(nextSha, envId) => {
        openCommitTab(panel, THREAD_COMMIT_TAB, nextSha, envId);
      }}
    />
  );
}

export function HomeCommitTab({
  params,
}: PluginNavPanelProps & { params: JsonValue | null }) {
  const panel = experimental_useAppPanel();
  const parsed = parseCommitTabParams(params);
  return (
    <CommitView
      sha={parsed?.sha ?? null}
      environmentId={parsed?.environmentId ?? null}
      workspaceLoading={false}
      onSelectSha={(nextSha, envId) => {
        openCommitTab(panel, HOME_COMMIT_TAB, nextSha, envId);
      }}
    />
  );
}
