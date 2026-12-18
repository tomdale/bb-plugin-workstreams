/**
 * Shared hover / focus popover for inline commit SHA chips across enhanced responses,
 * Recap cards, and Queue cards, mirroring `PullRequestPopover` and
 * `ThreadPopover`'s two-band hovercard layout.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * chip opens the Commit tab, GitHub link, or copies the SHA immediately
 * without toggling the popover. The body mounts only while open so closed SHA
 * chips issue no `commitMetadata` RPCs and do not subscribe to the shared
 * clock.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { Diffstat, FileDiffRow } from "../kits/code/index.ts";
import { shortDiffFileLabels } from "../../domain/postTurn/fileDiffs.ts";
import { Hint } from "../Hint.tsx";
import {
  HoverPopover,
  HoverPopoverBody,
  HoverPopoverSection,
  type HoverPopoverTrigger,
} from "../primitives/index.ts";
import { useClock } from "../clock.ts";
import { GIT_COMMIT_ICON } from "../workstream-icon.ts";
import {
  commitRepositoryLabel,
  formatCommitRelativeDate,
  formatParentSummary,
  normalizeCommitBody,
  useCommitMetadata,
} from "./commitMetadata.ts";

const MAX_POPOVER_FILES = 4;

export type ShaPopoverTrigger = HoverPopoverTrigger;

export function ShaPopover({
  sha,
  url,
  repository,
  environmentId,
  canOpen,
  copied,
  onAvailability,
  children,
}: {
  sha: string;
  url?: string;
  repository?: string;
  environmentId: string | null;
  canOpen: boolean;
  copied: boolean;
  /** Reports whether the commit is available in the local workspace (`true` / `false` / `null`). */
  onAvailability?: (localAvailable: boolean | null) => void;
  children: (trigger: ShaPopoverTrigger) => ReactNode;
}) {
  return (
    <HoverPopover
      side="top"
      align="start"
      allowPen={false}
      content={() => (
        <ShaPopoverBody
          sha={sha}
          url={url}
          repository={repository}
          environmentId={environmentId}
          canOpen={canOpen}
          copied={copied}
          onAvailability={onAvailability}
        />
      )}
    >
      {children}
    </HoverPopover>
  );
}

/** Mounted only while the popover is open so closed chips stay lightweight. */
function ShaPopoverBody({
  sha,
  url,
  repository,
  environmentId,
  canOpen,
  copied,
  onAvailability,
}: {
  sha: string;
  url?: string;
  repository?: string;
  environmentId: string | null;
  canOpen: boolean;
  copied: boolean;
  onAvailability?: (localAvailable: boolean | null) => void;
}) {
  const lookup = useCommitMetadata(environmentId, sha, url);
  const commit = lookup.status === "ready" ? lookup.commit : null;
  const found = commit?.found === true ? commit : null;
  const authorDateIso = found?.authorDate ?? null;
  const relativeDate = useClock((now) =>
    formatCommitRelativeDate(authorDateIso, now),
  );

  useEffect(() => {
    if (!onAvailability) return;
    if (lookup.status === "ready") {
      onAvailability(
        commit ? commit.found && commit.source !== "github" : null,
      );
    }
  }, [lookup.status, commit, onAvailability]);

  const files = found?.files ?? [];
  const shownFiles = files.slice(0, MAX_POPOVER_FILES);
  const fileLabels = useMemo(
    () => shortDiffFileLabels(shownFiles.map((file) => file.path)),
    [shownFiles],
  );

  const short = (found?.sha ?? sha).slice(0, 7);
  const repoLabel =
    repository ?? commitRepositoryLabel(commit?.githubUrl ?? null);
  const headerLabel = repoLabel ?? "Commit";

  if (found) {
    const body = normalizeCommitBody(found.body);
    const parents = formatParentSummary(found.parents);
    const hasMeta = Boolean(found.authorName || relativeDate);
    const stats = found.stats ?? null;
    const totalFiles = stats?.filesChanged ?? files.length;
    const moreFiles = Math.max(0, totalFiles - shownFiles.length);
    const hasDiffstat =
      Boolean(
        stats &&
        (stats.filesChanged > 0 || stats.additions > 0 || stats.deletions > 0),
      ) || shownFiles.length > 0;

    return (
      <HoverPopoverBody gap="none">
        <div className="px-3.5 pb-2.5 pt-3">
          <div className="flex items-center justify-between gap-3 text-[12px] leading-[16px]">
            <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className="ws-sha-chip-icon shrink-0" aria-hidden="true">
                <Icon name={GIT_COMMIT_ICON} aria-hidden className="size-3.5" />
              </span>
              <span className="min-w-0 truncate">{headerLabel}</span>
            </div>
            {copied ? (
              <span className="shrink-0 font-medium text-[color:var(--ws-complete-text)]">
                Copied
              </span>
            ) : (
              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                {short}
              </span>
            )}
          </div>

          <p className="ws-pr-popover-title m-0 mt-1.5 line-clamp-3 font-semibold text-foreground [overflow-wrap:anywhere] [text-wrap:balance]">
            {found.subject || `Commit ${short}`}
          </p>

          {hasMeta ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-[12px] leading-[16px] text-muted-foreground">
              <span className="min-w-0 truncate">{found.authorName ?? ""}</span>
              {relativeDate ? (
                <span className="shrink-0 tabular-nums">{relativeDate}</span>
              ) : null}
            </div>
          ) : null}
        </div>

        <HoverPopoverSection className="flex flex-col gap-2 px-3.5 py-2.5">
          {body ? (
            <p className="ws-pr-popover-wrap m-0 line-clamp-3 whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
              {body}
            </p>
          ) : null}

          {hasDiffstat ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[11px] leading-4 tabular-nums text-muted-foreground">
                <span>
                  {totalFiles} {totalFiles === 1 ? "file" : "files"} changed
                </span>
                {stats ? (
                  <Diffstat
                    additions={stats.additions}
                    deletions={stats.deletions}
                  />
                ) : null}
              </div>
              {shownFiles.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {shownFiles.map((file) => {
                    const shortPath = fileLabels.get(file.path) ?? file.path;
                    return (
                      <FileDiffRow
                        as="li"
                        key={file.path}
                        path={file.path}
                        status={file.changeKind}
                        badgeClassName="w-3"
                        pathNode={
                          <Hint label={file.path}>
                            <span className="min-w-0 flex-1 truncate font-mono text-foreground/85">
                              {shortPath}
                            </span>
                          </Hint>
                        }
                        additions={file.binary ? undefined : file.additions}
                        deletions={file.binary ? undefined : file.deletions}
                        diffstatClassName="gap-1"
                        statsFallback={
                          file.binary ? (
                            <span className="shrink-0 text-muted-foreground">
                              bin
                            </span>
                          ) : undefined
                        }
                        className="gap-1.5 text-[11px] leading-4"
                      />
                    );
                  })}
                </ul>
              ) : null}
              {moreFiles > 0 ? (
                <span className="text-[11px] leading-4 tabular-nums text-muted-foreground">
                  +{moreFiles} more {moreFiles === 1 ? "file" : "files"}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-0.5">
            <p className="m-0 break-all font-mono text-[11px] leading-4 text-muted-foreground">
              {found.sha}
            </p>

            {parents ? (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
                <span>{parents.label}</span>
                <span className="font-mono text-foreground/80">
                  {parents.shas.join(", ")}
                  {parents.extra > 0 ? ` +${parents.extra}` : ""}
                </span>
              </div>
            ) : null}
          </div>
        </HoverPopoverSection>
      </HoverPopoverBody>
    );
  }

  const notInWorkspace = lookup.status === "ready" && commit?.found === false;
  const fallbackHint = copied
    ? "Copied to clipboard"
    : lookup.status === "loading"
      ? "Loading commit details…"
      : url && (notInWorkspace || !canOpen)
        ? "Click to open on GitHub"
        : canOpen
          ? "Click to open commit"
          : "Click to copy";

  return (
    <HoverPopoverBody gap="none">
      <div className="px-3.5 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-3 text-[12px] leading-[16px]">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className="ws-sha-chip-icon shrink-0" aria-hidden="true">
              <Icon name={GIT_COMMIT_ICON} aria-hidden className="size-3.5" />
            </span>
            <span className="min-w-0 truncate">{headerLabel}</span>
          </div>
          {copied ? (
            <span className="shrink-0 font-medium text-[color:var(--ws-complete-text)]">
              Copied
            </span>
          ) : notInWorkspace ? (
            <span className="shrink-0 text-muted-foreground">
              Not in workspace
            </span>
          ) : (
            <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
              {short}
            </span>
          )}
        </div>

        <p className="m-0 mt-1.5 break-all font-mono text-[11px] font-medium leading-4 text-foreground">
          {sha}
        </p>
      </div>

      <HoverPopoverSection className="px-3.5 py-2.5 text-muted-foreground">
        {fallbackHint}
      </HoverPopoverSection>
    </HoverPopoverBody>
  );
}
