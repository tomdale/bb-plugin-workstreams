/**
 * Interactive thread reference chip shared across enhanced responses, Recap cards,
 * Activity entries, and model call details. Matches `.ws-enhanced-pr-chip`'s
 * borderless 5px chip geometry, subtle status-color wash, and two-band hover
 * popover (`ThreadPopover`).
 */
import { memo } from "react";
import {
  ThreadTitle,
  UrlLink,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  STATUS_LABEL,
  threadStatus,
  type ThreadStatus,
} from "../../domain/presentation.ts";
import type { Recap } from "../../domain/recap.ts";
import { workView } from "../../domain/status.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import {
  ThreadPopover,
  type ThreadChipTone,
  type ThreadPopoverPreview,
} from "./ThreadPopover.tsx";
import { useUnlistedThread, type UnlistedThread } from "./unlistedThreads.ts";

const STARTING_STATUSES = new Set(["starting", "starting-environment"]);

function threadHref(
  projectId: string | null,
  threadId: string,
  hash?: string,
): string {
  const base =
    projectId && projectId !== "proj_personal"
      ? `/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}`
      : `/threads/${encodeURIComponent(threadId)}`;
  return hash ? `${base}${hash}` : base;
}

export type ThreadChipInfo = {
  readonly href: string;
  readonly title: string;
  readonly status: ThreadStatus | null;
  readonly tone: ThreadChipTone;
  readonly statusLabel: string | null;
};

/** Derives link target, label, status, and chip tone from live or fetched thread state. */
export function deriveThreadChipInfo(input: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted: UnlistedThread | null | undefined;
  analysis: StoredAnalysis | undefined;
  recap: Recap | undefined;
  fallback?: string;
  fallbackHref?: string;
  hash?: string;
}): ThreadChipInfo {
  const {
    threadId,
    thread,
    unlisted,
    analysis,
    recap,
    fallback,
    fallbackHref,
    hash,
  } = input;

  if (thread) {
    const work = workView(thread, analysis, recap);
    const status =
      threadStatus(thread, work) ??
      (thread.status === "active" || thread.status === "stopping"
        ? "working"
        : null);
    return {
      href: threadHref(thread.projectId, threadId, hash),
      title: thread.displayTitle || fallback || threadId,
      status,
      tone: status ?? "muted",
      statusLabel: status ? STATUS_LABEL[status] : null,
    };
  }

  if (unlisted) {
    let status: ThreadStatus | null = null;
    let tone: ThreadChipTone = "muted";
    let statusLabel: string | null = null;
    if (unlisted.isArchived) {
      statusLabel = "Archived";
    } else if (unlisted.hasPendingInteraction) {
      status = "needs-input";
      tone = "needs-input";
      statusLabel = STATUS_LABEL["needs-input"];
    } else if (
      unlisted.status === "error" ||
      unlisted.runtimeStatus === "error"
    ) {
      status = "failed";
      tone = "failed";
      statusLabel = STATUS_LABEL.failed;
    } else if (
      unlisted.status === "active" ||
      unlisted.status === "stopping" ||
      STARTING_STATUSES.has(unlisted.status) ||
      STARTING_STATUSES.has(unlisted.runtimeStatus)
    ) {
      status = "working";
      tone = "working";
      statusLabel = STATUS_LABEL.working;
    } else {
      status = "complete";
      tone = "complete";
      statusLabel = STATUS_LABEL.complete;
    }
    return {
      href: threadHref(unlisted.projectId, threadId, hash),
      title: unlisted.title || fallback || threadId,
      status,
      tone,
      statusLabel,
    };
  }

  return {
    href: fallbackHref
      ? hash && !fallbackHref.includes("#")
        ? `${fallbackHref}${hash}`
        : fallbackHref
      : threadHref(null, threadId, hash),
    title: fallback ?? "Unavailable thread",
    status: null,
    tone: "muted",
    statusLabel: null,
  };
}

export type ThreadChipPreview = {
  readonly title: string;
  readonly status?: ThreadStatus | null;
  readonly tone?: ThreadChipTone;
  readonly statusLabel?: string | null;
  readonly workstreamName?: string | null;
  readonly hasDraft?: boolean;
  readonly popover?: ThreadPopoverPreview;
  readonly onClick?: () => void;
};

export const ThreadChip = memo(function ThreadChip({
  threadId,
  fallback,
  href: fallbackHref,
  hash,
  inline = false,
  preview,
}: {
  threadId: string;
  fallback?: string;
  href?: string;
  /** Optional fragment such as `#msg=42` from `@thread:<id>#msg=42`. */
  hash?: string;
  /** Cap width for inline prose (enhanced responses, RecapCard) so long titles stay scannable. */
  inline?: boolean;
  /** Sample overrides for rendering live chips and popovers outside real threads. */
  preview?: ThreadChipPreview;
}) {
  const thread = useSidebarThread(preview ? "" : threadId);
  const unlisted = useUnlistedThread(preview || thread ? null : threadId);
  const analysis = useSharedServerStateSelector((server) =>
    !preview && thread ? server.analysis[threadId] : undefined,
  );
  const recap = useSharedServerStateSelector((server) =>
    !preview && thread ? server.recaps[threadId] : undefined,
  );

  const info: ThreadChipInfo = preview
    ? {
        href: fallbackHref ?? `#${encodeURIComponent(threadId)}`,
        title: preview.title,
        status: preview.status ?? null,
        tone: preview.tone ?? preview.status ?? "muted",
        statusLabel:
          preview.statusLabel !== undefined
            ? preview.statusLabel
            : preview.status
              ? STATUS_LABEL[preview.status]
              : null,
      }
    : deriveThreadChipInfo({
        threadId,
        thread,
        unlisted,
        analysis,
        recap,
        fallback,
        fallbackHref,
        hash,
      });

  return (
    <ThreadPopover
      threadId={threadId}
      thread={thread}
      unlisted={unlisted}
      title={info.title}
      tone={info.tone}
      statusLabel={info.statusLabel}
      workstreamName={preview?.workstreamName}
      hasDraft={preview?.hasDraft}
      preview={preview?.popover}
      side="top"
      align="start"
    >
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0 align-baseline">
          <UrlLink
            href={info.href}
            data-doc-thread={threadId}
            data-status={info.status ?? undefined}
            data-tone={info.tone}
            data-inline={inline ? "" : undefined}
            className="ws-thread-chip ws-thread-toned"
            onClick={(event) => {
              trigger.close();
              if (preview?.onClick) {
                event.preventDefault();
                preview.onClick();
              }
            }}
            onPointerEnter={trigger.onPointerEnter}
            onPointerLeave={trigger.onPointerLeave}
            onFocus={trigger.onFocus}
            onBlur={trigger.onBlur}
            onKeyDown={trigger.onKeyDown}
          >
            <span className="ws-thread-chip-icon" aria-hidden="true">
              <Icon name="UserRound" aria-hidden className="size-[0.95em]" />
            </span>
            <span className="min-w-0 truncate">
              {preview ? (
                info.title
              ) : thread ? (
                <ThreadTitle threadId={threadId} />
              ) : (
                info.title
              )}
            </span>
          </UrlLink>
        </span>
      )}
    </ThreadPopover>
  );
});
