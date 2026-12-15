/**
 * Shared hover / focus popover for thread reference chips across enhanced responses,
 * Recap cards, Activity, and model call details — mirroring
 * `PullRequestPopover`'s two-band hovercard layout.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * chip navigates directly to the thread without toggling the popover. The body
 * mounts only while open so closed chips do not subscribe to the shared clock,
 * thread records, or pull request store.
 */
import {
  useCallback,
  useEffect,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { ThreadTitle, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  relativeAgeLabel,
  STATUS_LABEL,
  type ThreadStatus,
} from "../../domain/presentation.ts";
import { plainText, type Recap } from "../../domain/recap.ts";
import { workView } from "../../domain/status.ts";
import { useClock } from "../clock.ts";
import { useGoalContext } from "../goalContext.ts";
import { pullRequestShape, pullRequestTone } from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { rowDetail } from "../sidebar/presentation.ts";
import { MentionText } from "../sidebar/MentionText.tsx";
import { useSidebarThreadsSelector } from "../useStableSidebarThreads.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import type { UnlistedThread } from "./unlistedThreads.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

const isMouse = (event: { pointerType: string }) =>
  event.pointerType === "mouse";

export type ThreadChipTone = ThreadStatus | "muted";

export type ThreadPopoverTrigger = {
  readonly open: boolean;
  readonly close: () => void;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export function ThreadPopover({
  threadId,
  thread,
  unlisted,
  title,
  tone,
  statusLabel,
  side = "top",
  align = "start",
  children,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  children: (trigger: ThreadPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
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

  const trigger: ThreadPopoverTrigger = {
    open,
    close,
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
            <ThreadPopoverBody
              threadId={threadId}
              thread={thread}
              unlisted={unlisted}
              title={title}
              tone={tone}
              statusLabel={statusLabel}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

function summarizeThread(
  thread: PluginSidebarThread | undefined,
  analysis: StoredAnalysis | undefined,
  recap: Recap | null | undefined,
  title: string,
): string | null {
  let raw: string | null = null;
  if (thread) {
    const work = workView(thread, analysis, recap ?? undefined);
    const detail = rowDetail(thread, work);
    const statusValues = new Set<string>(Object.values(STATUS_LABEL));
    if (detail && !statusValues.has(detail)) raw = detail;
    else raw = analysis?.goal?.trim() || analysis?.digest?.trim() || null;
  } else {
    raw =
      recap?.headline?.trim() ||
      analysis?.recap?.trim() ||
      analysis?.goal?.trim() ||
      analysis?.digest?.trim() ||
      null;
  }
  if (!raw) return null;
  const cleaned = plainText(raw).trim();
  if (!cleaned || cleaned === title.trim()) return null;
  return cleaned;
}

/** Mounted only while the popover is open so closed chips stay lightweight. */
function ThreadPopoverBody({
  threadId,
  thread,
  unlisted,
  title,
  tone,
  statusLabel,
}: {
  threadId: string;
  thread: PluginSidebarThread | undefined;
  unlisted: UnlistedThread | null | undefined;
  title: string;
  tone: ThreadChipTone;
  statusLabel: string | null;
}) {
  const goalContext = useGoalContext(thread ? threadId : null);
  const outsideRecord = useThreadRecordSelector(
    thread ? null : threadId,
    (record) => record,
  );
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[threadId],
  );
  const snapshotRecap = useSharedServerStateSelector(
    (server) => server.recaps[threadId],
  );
  const recap = thread ? snapshotRecap : outsideRecord?.recap;
  const projectId = thread?.projectId ?? unlisted?.projectId ?? null;
  const projectName = useSidebarThreadsSelector(
    useCallback(
      ({ projects }) =>
        projectId && projectId !== "proj_personal"
          ? (projects.find((p) => p.id === projectId)?.name ?? null)
          : null,
      [projectId],
    ),
  );
  const workstreamName =
    goalContext?.workstream?.name ?? outsideRecord?.assignment.label ?? null;
  const age = useClock((now) =>
    thread?.latestAttentionAt
      ? relativeAgeLabel(thread.latestAttentionAt, now)
      : null,
  );
  const linkedPrs = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );

  const headerLabel = workstreamName ?? projectName ?? "Thread";
  const secondaryLeft =
    workstreamName && projectName
      ? projectName
      : !workstreamName && !projectName
        ? threadId
        : null;
  const hasMeta = Boolean(secondaryLeft || age);
  const summary = summarizeThread(thread, analysis, recap, title);

  return (
    <div className="ws-thread-toned" data-tone={tone}>
      <div className="px-3.5 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-3 text-[12px] leading-[16px]">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className="ws-thread-chip-icon shrink-0" aria-hidden="true">
              <Icon name="UserRound" className="size-3.5" />
            </span>
            <span className="min-w-0 truncate">{headerLabel}</span>
          </div>
          {statusLabel ? (
            <span className="ws-thread-pop-status shrink-0 font-medium">
              {statusLabel}
            </span>
          ) : null}
        </div>

        <p className="m-0 mt-1.5 line-clamp-3 text-[13px] font-semibold leading-[18px] text-foreground [overflow-wrap:anywhere] [text-wrap:balance]">
          {thread ? <ThreadTitle threadId={threadId} /> : title}
        </p>

        {hasMeta ? (
          <div className="mt-2 flex items-center justify-between gap-3 text-[12px] leading-[16px] text-muted-foreground">
            <span className="min-w-0 truncate">{secondaryLeft ?? ""}</span>
            {age ? <span className="shrink-0 tabular-nums">{age}</span> : null}
          </div>
        ) : null}
      </div>

      {summary ? (
        <div className="ws-pr-popover-band px-3.5 py-2.5 text-[12px] leading-[16px]">
          <p className="m-0 line-clamp-3 text-muted-foreground [overflow-wrap:anywhere]">
            <MentionText text={summary} />
          </p>
        </div>
      ) : null}

      {linkedPrs.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/70 px-3.5 py-2 text-[12px] leading-[16px] text-muted-foreground">
          <span>
            {linkedPrs.length === 1 ? "Pull request" : "Pull requests"}
          </span>
          {linkedPrs.map((item) => (
            <span
              key={item.id}
              data-tone={pullRequestTone(item)}
              className="ws-pr-toned inline-flex items-center gap-1 tabular-nums"
            >
              <span className="ws-row-pr-icon" aria-hidden="true">
                <Icon
                  name={PULL_REQUEST_ICON[pullRequestShape(item.status)]}
                  className="size-3"
                />
              </span>
              <span>#{item.number}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
