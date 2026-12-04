/**
 * Shared hover / focus popover for tracked pull requests across the sidebar
 * thread row badges, thread composer chips, Info tab row, and Overview links.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * element opens the pull request's GitHub URL directly without toggling the
 * popover. The popover body mounts only while open so closed badges and chips
 * do not subscribe to the shared clock.
 */
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { useClock } from "../clock.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  checkSummary,
  isStale,
  pullRequestShape,
  pullRequestTone,
  reReviewReason,
  repositoryName,
  reviewDecisionLabel,
  statusHeading,
  statusReason,
  unresolvedThreadsNote,
  type PullRequestShape,
  type PullRequestTone,
} from "./model.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

const isMouse = (event: { pointerType: string }) =>
  event.pointerType === "mouse";

export type PullRequestPopoverTrigger = {
  readonly open: boolean;
  readonly close: () => void;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export function PullRequestPopover({
  pr,
  shape,
  tone,
  others = [],
  side = "top",
  align = "start",
  closeWhen = false,
  children,
}: {
  pr: TrackedPullRequest;
  shape?: PullRequestShape;
  tone?: PullRequestTone;
  others?: readonly TrackedPullRequest[];
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  /** Immediately closes an open popover while true (e.g., when a sidebar fold leaves). */
  closeWhen?: boolean;
  children: (trigger: PullRequestPopoverTrigger) => ReactNode;
}) {
  const portalScope = usePortalScopeProps();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  const schedule = (next: boolean, delay: number) => {
    cancel();
    timer.current = setTimeout(() => setOpen(next), delay);
  };
  useEffect(() => cancel, []);
  const close = () => {
    cancel();
    setOpen(false);
  };
  useEffect(() => {
    if (closeWhen && open) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeWhen, open]);

  const resolvedShape = shape ?? pullRequestShape(pr.status);
  const resolvedTone = tone ?? pullRequestTone(pr);

  const trigger: PullRequestPopoverTrigger = {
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
            <PullRequestPopoverBody
              pr={pr}
              shape={resolvedShape}
              tone={resolvedTone}
              others={others}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

/** Mounted only while the popover is open so closed triggers do not subscribe to the clock. */
function PullRequestPopoverBody({
  pr,
  shape,
  tone,
  others,
}: {
  pr: TrackedPullRequest;
  shape: PullRequestShape;
  tone: PullRequestTone;
  others: readonly TrackedPullRequest[];
}) {
  const heading = useClock((now) => statusHeading(pr, now));
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const statusLine = reReviewReason(pr) ?? heading;
  const details = [
    statusReason(pr, statusLine),
    pr.checks.length > 0 ? checkSummary(pr.checks) : null,
    reviewDecisionLabel(pr.reviewDecision),
    unresolvedThreadsNote(pr),
    isStale(pr) ? `Can’t refresh: ${pr.error}` : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <div className="ws-pr-toned flex flex-col gap-1.5" data-tone={tone}>
      <div className="flex items-start gap-1.5">
        <span className="ws-row-pr-icon mt-[3px] shrink-0" aria-hidden>
          <Icon name={PULL_REQUEST_ICON[shape]} className="size-3" />
        </span>
        <span className="text-[13px] font-semibold leading-[17px] text-foreground">
          {title}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2 text-[11px] leading-[14px] tabular-nums text-muted-foreground">
        <span className="min-w-0 truncate">
          {repositoryName(pr.repository)}
        </span>
        <span className="shrink-0">#{pr.number}</span>
      </div>
      <div className="ws-pr-pop-status text-[12px] font-medium leading-[16px]">
        {statusLine}
      </div>
      {details.length > 0 ? (
        <div className="flex flex-col gap-0.5 text-[12px] leading-[16px] text-muted-foreground">
          {details.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className="border-t border-border pt-1.5 text-[11px] leading-[14px] tabular-nums text-muted-foreground">
          Also linked: {others.map((item) => `#${item.number}`).join(", ")}
        </div>
      ) : null}
    </div>
  );
}
