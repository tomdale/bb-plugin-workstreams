/**
 * Shared hover / focus popover for tracked pull requests across sidebar thread
 * row badges, thread composer chips, brief PR chips, the Info tab row, and
 * Overview links.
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
import {
  hasMergeConflicts,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { useClock } from "../clock.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  autoMergeLabel,
  checkSummary,
  failingCheckNames,
  isSettled,
  isStale,
  popoverReason,
  pullRequestShape,
  pullRequestTone,
  reReviewReason,
  reviewDecisionLabel,
  statusHeading,
  type PullRequestShape,
  type PullRequestTone,
} from "./model.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

const isMouse = (event: { pointerType: string }) =>
  event.pointerType === "mouse";

const formatCount = (value: number) => value.toLocaleString("en-US");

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

const REVIEW_VALUE_CLASS: Readonly<Record<string, string>> = {
  APPROVED: "font-medium text-[color:var(--ws-complete-text)]",
  CHANGES_REQUESTED: "font-medium text-[color:var(--ws-failed-text)]",
  REVIEW_REQUIRED: "text-foreground",
};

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
  const reason = popoverReason(pr, statusLine);
  const failed = failingCheckNames(pr.checks, 2);
  const reviewLabel = reviewDecisionLabel(pr.reviewDecision);
  const conflicts = !isSettled(pr) && hasMergeConflicts(pr);
  const autoMerge = !isSettled(pr) ? autoMergeLabel(pr.autoMerge) : null;
  const hasDiff = pr.changedFiles > 0 || pr.additions > 0 || pr.deletions > 0;
  const hasMeta = Boolean(pr.author) || hasDiff;
  const hasGridRows =
    pr.checks.length > 0 ||
    Boolean(reviewLabel) ||
    conflicts ||
    pr.unresolvedReviewThreads > 0 ||
    Boolean(autoMerge);
  const hasReadiness = Boolean(reason) || hasGridRows;

  return (
    <div className="ws-pr-toned" data-tone={tone}>
      <div className="px-3.5 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-3 text-[12px] leading-[16px]">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className="ws-row-pr-icon shrink-0" aria-hidden>
              <Icon name={PULL_REQUEST_ICON[shape]} className="size-3.5" />
            </span>
            <span className="min-w-0 truncate">{pr.repository}</span>
            <span className="shrink-0 tabular-nums">#{pr.number}</span>
          </div>
          <span className="ws-pr-pop-status shrink-0 font-medium tabular-nums">
            {statusLine}
          </span>
        </div>

        <p className="m-0 mt-1.5 line-clamp-3 text-[13px] font-semibold leading-[18px] text-foreground [overflow-wrap:anywhere] [text-wrap:balance]">
          {title}
        </p>

        {hasMeta ? (
          <div className="mt-2 flex items-center justify-between gap-3 text-[12px] leading-[16px] text-muted-foreground">
            <span className="min-w-0 truncate">{pr.author ?? ""}</span>
            {hasDiff ? (
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {pr.changedFiles > 0 ? (
                  <span>
                    {formatCount(pr.changedFiles)}{" "}
                    {pr.changedFiles === 1 ? "file" : "files"}
                  </span>
                ) : null}
                <span className="flex items-center gap-1 font-medium">
                  <span className="text-[color:var(--ws-complete-text)]">
                    +{formatCount(pr.additions)}
                  </span>
                  <span className="text-[color:var(--ws-failed-text)]">
                    −{formatCount(pr.deletions)}
                  </span>
                </span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasReadiness ? (
        <div className="ws-pr-popover-band px-3.5 py-2.5 text-[12px] leading-[16px]">
          {reason ? (
            <p
              className={`m-0 text-muted-foreground${hasGridRows ? " mb-1.5" : ""}`}
            >
              {reason}
            </p>
          ) : null}
          {hasGridRows ? (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
              {pr.checks.length > 0 ? (
                <>
                  <dt className="text-muted-foreground">Checks</dt>
                  <dd
                    className={
                      failed.names.length > 0
                        ? "m-0 text-right font-medium tabular-nums text-[color:var(--ws-failed-text)]"
                        : "m-0 text-right tabular-nums text-foreground"
                    }
                  >
                    {checkSummary(pr.checks)}
                  </dd>
                  {failed.names.length > 0 ? (
                    <dd className="col-span-2 m-0 flex flex-col gap-0.5 pl-3 text-[color:var(--ws-failed-text)]">
                      {failed.names.map((name, index) => (
                        <span key={index} className="truncate">
                          {name}
                        </span>
                      ))}
                      {failed.more > 0 ? (
                        <span className="tabular-nums text-muted-foreground">
                          +{failed.more} more failing
                        </span>
                      ) : null}
                    </dd>
                  ) : null}
                </>
              ) : null}

              {reviewLabel ? (
                <>
                  <dt className="text-muted-foreground">Review</dt>
                  <dd
                    className={`m-0 text-right ${REVIEW_VALUE_CLASS[pr.reviewDecision ?? ""] ?? "text-foreground"}`}
                  >
                    {reviewLabel}
                  </dd>
                </>
              ) : null}

              {conflicts ? (
                <>
                  <dt className="text-muted-foreground">Conflicts</dt>
                  <dd className="m-0 truncate text-right font-medium text-warning-text">
                    Conflicts with {pr.baseRefName || "base"}
                  </dd>
                </>
              ) : null}

              {pr.unresolvedReviewThreads > 0 ? (
                <>
                  <dt className="text-muted-foreground">Review threads</dt>
                  <dd className="m-0 text-right tabular-nums text-foreground">
                    {pr.unresolvedReviewThreads} unresolved
                  </dd>
                </>
              ) : null}

              {autoMerge ? (
                <>
                  <dt className="text-muted-foreground">Auto-merge</dt>
                  <dd className="m-0 text-right text-foreground">
                    {autoMerge}
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}
        </div>
      ) : null}

      {isStale(pr) ? (
        <div className="border-t border-border/70 px-3.5 py-2 text-[12px] leading-[16px] text-warning-text">
          <p className="m-0 line-clamp-2 [overflow-wrap:anywhere]">
            Can’t refresh: {pr.error}
          </p>
        </div>
      ) : null}

      {others.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/70 px-3.5 py-2 text-[12px] leading-[16px] text-muted-foreground">
          <span>Also linked</span>
          {others.map((item) => (
            <span
              key={item.id}
              data-tone={pullRequestTone(item)}
              className="ws-pr-toned inline-flex items-center gap-1 tabular-nums"
            >
              <span className="ws-row-pr-icon" aria-hidden>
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
