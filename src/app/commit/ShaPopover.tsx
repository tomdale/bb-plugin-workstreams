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
import {
  useEffect,
  useId,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { CommitFileChange } from "../../domain/commit.ts";
import { shortDiffFileLabels } from "../../domain/postTurn/fileDiffs.ts";
import { Hint } from "../Hint.tsx";
import { useClock } from "../clock.ts";
import { GIT_COMMIT_ICON } from "../workstream-icon.ts";
import {
  commitRepositoryLabel,
  formatCommitRelativeDate,
  formatParentSummary,
  normalizeCommitBody,
  useCommitMetadata,
} from "./commitMetadata.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;
const MAX_POPOVER_FILES = 4;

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

const isMouse = (event: { pointerType: string }) =>
  event.pointerType === "mouse";

export type ShaPopoverTrigger = {
  readonly open: boolean;
  readonly close: () => void;
  readonly "aria-describedby": string | undefined;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export function ShaPopover({
  sha,
  url,
  repository,
  environmentId,
  canOpen,
  copied,
  onAvailability,
  side = "top",
  align = "start",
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
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  children: (trigger: ShaPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const [hoverTimer] = useState(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    return {
      cancel: () => clearTimeout(id),
      schedule: (fn: () => void, delay: number) => {
        clearTimeout(id);
        id = setTimeout(fn, delay);
      },
    };
  });
  const cancel = hoverTimer.cancel;
  const schedule = (next: boolean, delay: number) =>
    hoverTimer.schedule(() => setOpen(next), delay);
  useEffect(() => cancel, [cancel]);
  const close = () => {
    cancel();
    setOpen(false);
  };

  const trigger: ShaPopoverTrigger = {
    open,
    close,
    "aria-describedby": open ? popoverId : undefined,
    onPointerEnter: (event) => {
      if (isMouse(event)) schedule(true, open ? 0 : OPEN_DELAY_MS);
    },
    onPointerLeave: (event) => {
      if (isMouse(event)) schedule(false, CLOSE_DELAY_MS);
    },
    onFocus: () => {
      cancel();
      setOpen(true);
    },
    onBlur: () => {
      close();
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    },
  };

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? null : close())}>
      <Popover.Anchor asChild>{children(trigger)}</Popover.Anchor>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            {...portalScope}
            id={popoverId}
            role="tooltip"
            side={side}
            align={align}
            sideOffset={6}
            collisionPadding={10}
            className="ws-pr-popover"
            onPointerEnter={cancel}
            onPointerLeave={(event) => {
              if (isMouse(event)) schedule(false, CLOSE_DELAY_MS);
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <ShaPopoverBody
              sha={sha}
              url={url}
              repository={repository}
              environmentId={environmentId}
              canOpen={canOpen}
              copied={copied}
              onAvailability={onAvailability}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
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
      <div>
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

        <div className="ws-pr-popover-section flex flex-col gap-2 px-3.5 py-2.5">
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
                {stats && (stats.additions > 0 || stats.deletions > 0) ? (
                  <span className="flex shrink-0 items-center gap-1.5">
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
              {shownFiles.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {shownFiles.map((file) => {
                    const badge = CHANGE_BADGE[file.changeKind];
                    const shortPath = fileLabels.get(file.path) ?? file.path;
                    return (
                      <li
                        key={file.path}
                        className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4"
                      >
                        <span
                          aria-label={badge.label}
                          className={`w-3 shrink-0 text-center font-mono font-semibold ${badge.tone}`}
                        >
                          {badge.code}
                        </span>
                        <Hint label={file.path}>
                          <span className="min-w-0 flex-1 truncate font-mono text-foreground/85">
                            {shortPath}
                          </span>
                        </Hint>
                        {file.binary ? (
                          <span className="shrink-0 text-muted-foreground">
                            bin
                          </span>
                        ) : file.additions > 0 || file.deletions > 0 ? (
                          <span className="flex shrink-0 items-center gap-1 tabular-nums">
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
                      </li>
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
        </div>
      </div>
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
    <div>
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

      <div className="ws-pr-popover-section px-3.5 py-2.5 text-muted-foreground">
        {fallbackHint}
      </div>
    </div>
  );
}
