/**
 * Shared hover / focus popover for tracked pull requests across sidebar thread
 * row badges, thread composer chips, enhanced response PR chips, the Info tab row, and
 * Overview links.
 *
 * Uses `Popover.Anchor` (never `Popover.Trigger`) so clicking the anchored
 * element opens the pull request's GitHub URL directly without toggling the
 * popover, and wires `aria-describedby` explicitly so screen readers receive
 * the popover details. The popover body mounts only while open so closed
 * triggers do not subscribe to the shared clock.
 */
import {
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import {
  hasMergeConflicts,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { Diffstat } from "../kits/code/index.ts";
import type { PrWatchSummary } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { PULL_REQUEST_ICON, WATCH_ICON } from "../workstream-icon.ts";
import {
  autoMergeLabel,
  checkSummary,
  failingCheckNames,
  isSettled,
  popoverReason,
  prWatchExpiresLabel,
  prWatchStatus,
  pullRequestShape,
  pullRequestTone,
  reReviewReason,
  reviewDecisionLabel,
  reviewRowValue,
  staleNotice,
  statusHeading,
  type PullRequestShape,
  type PullRequestTone,
  type PullRequestWatchTone,
} from "./model.ts";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

const isHoverPointer = (event: { pointerType: string }) =>
  event.pointerType === "mouse" || event.pointerType === "pen";

const formatCount = (value: number) => value.toLocaleString("en-US");

const normalize = (value: string) =>
  value.trim().replace(/\.$/, "").toLowerCase();

export type PullRequestPopoverTrigger = {
  readonly open: boolean;
  readonly close: () => void;
  readonly "aria-describedby": string | undefined;
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

export function PullRequestPopover({
  pr,
  watch,
  shape,
  tone,
  others = [],
  side = "top",
  align = "start",
  closeWhen = false,
  children,
}: {
  pr: TrackedPullRequest;
  watch?: PrWatchSummary | null;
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
  if (closeWhen && open) {
    setOpen(false);
  }
  useEffect(() => {
    if (closeWhen) cancel();
  }, [closeWhen, cancel]);

  const resolvedShape = shape ?? pullRequestShape(pr.status);
  const resolvedTone = tone ?? pullRequestTone(pr);

  const trigger: PullRequestPopoverTrigger = {
    open,
    close,
    "aria-describedby": open ? popoverId : undefined,
    onPointerEnter: (event) => {
      if (isHoverPointer(event)) schedule(true, open ? 0 : OPEN_DELAY_MS);
    },
    onPointerLeave: (event) => {
      if (isHoverPointer(event)) schedule(false, CLOSE_DELAY_MS);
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
              if (isHoverPointer(event)) schedule(false, CLOSE_DELAY_MS);
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <PullRequestPopoverBody
              pr={pr}
              watch={watch ?? null}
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

const WATCH_HEADING_CLASS: Readonly<Record<PullRequestWatchTone, string>> = {
  active: "text-foreground",
  warning: "text-warning-text",
  error: "text-[color:var(--ws-failed-text)]",
};

/** Mounted only while the popover is open so closed triggers do not subscribe to the clock. */
function PullRequestPopoverBody({
  pr,
  watch,
  shape,
  tone,
  others,
}: {
  pr: TrackedPullRequest;
  watch: PrWatchSummary | null;
  shape: PullRequestShape;
  tone: PullRequestTone;
  others: readonly TrackedPullRequest[];
}) {
  const heading = useClock((now) => statusHeading(pr, now));
  const stale = useClock((now) => staleNotice(pr, now));
  const activeWatch = watch && watch.status === "active" ? watch : null;
  const watchExpires = useClock((now) =>
    activeWatch ? prWatchExpiresLabel(activeWatch.expiresAt, now) : null,
  );
  const watchStatus = activeWatch ? prWatchStatus(activeWatch) : null;
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const statusLine = reReviewReason(pr) ?? heading;
  const settled = isSettled(pr);
  const reason = settled ? null : popoverReason(pr, statusLine);
  const failed = failingCheckNames(pr.checks, 2);

  // Skip rows already stated by the top-right status verdict.
  const normalizedStatus = normalize(statusLine);
  const fullReview = reviewDecisionLabel(pr.reviewDecision);
  const showReview =
    !settled &&
    Boolean(fullReview) &&
    normalizedStatus !== normalize(fullReview!);
  const reviewValue = showReview ? reviewRowValue(pr.reviewDecision) : null;

  const showConflicts =
    !settled &&
    hasMergeConflicts(pr) &&
    !normalizedStatus.startsWith("conflicts with ") &&
    normalizedStatus !== "merge conflicts";

  const showChecks = !settled && pr.checks.length > 0;
  const showThreads = !settled && pr.unresolvedReviewThreads > 0;
  const autoMerge = !settled ? autoMergeLabel(pr.autoMerge) : null;
  const settledSummary =
    settled && pr.status === "merged" && pr.baseRefName
      ? `Merged into ${pr.baseRefName}`
      : settled && pr.status === "closed"
        ? "Closed without merging"
        : null;

  const hasDiff = pr.changedFiles > 0 || pr.additions > 0 || pr.deletions > 0;
  const hasMeta = Boolean(pr.author) || hasDiff;
  const hasGridRows =
    showChecks ||
    Boolean(reviewValue) ||
    showConflicts ||
    showThreads ||
    Boolean(autoMerge);
  const hasSecondary = Boolean(reason) || hasGridRows || others.length > 0;
  const hasRowsAfterChecks =
    Boolean(reviewValue) || showConflicts || showThreads || Boolean(autoMerge);

  return (
    <div className="ws-pr-toned" data-tone={tone}>
      <div className="px-3.5 pb-2.5 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 max-w-full items-center gap-1.5 text-muted-foreground">
            <span className="ws-row-pr-icon shrink-0" aria-hidden>
              <Icon name={PULL_REQUEST_ICON[shape]} className="size-3.5" />
            </span>
            <span className="min-w-0 truncate">{pr.repository}</span>
            <span className="shrink-0 tabular-nums">#{pr.number}</span>
          </div>
          <span className="ws-pr-pop-status ml-auto shrink-0 font-medium tabular-nums">
            {statusLine}
          </span>
        </div>

        <p className="ws-pr-popover-title m-0 mt-1.5 line-clamp-3 font-semibold text-foreground [overflow-wrap:anywhere] [text-wrap:balance]">
          {title}
        </p>

        {stale ? (
          <p className="ws-pr-popover-wrap m-0 mt-1.5 text-warning-text">
            {stale}
          </p>
        ) : null}

        {settledSummary ? (
          <p className="m-0 mt-1.5 text-muted-foreground">{settledSummary}</p>
        ) : null}

        {hasMeta ? (
          <div className="mt-2 flex items-center justify-between gap-3 text-muted-foreground">
            <span className="min-w-0 truncate">{pr.author ?? ""}</span>
            {hasDiff ? (
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {pr.changedFiles > 0 ? (
                  <span>
                    {formatCount(pr.changedFiles)}{" "}
                    {pr.changedFiles === 1 ? "file" : "files"}
                  </span>
                ) : null}
                <Diffstat
                  additions={pr.additions}
                  deletions={pr.deletions}
                  showZero
                  className="gap-1"
                />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasSecondary ? (
        <div className="ws-pr-popover-section flex flex-col gap-2 px-3.5 py-2.5">
          {reason ? (
            <p className="ws-pr-popover-wrap m-0 text-muted-foreground">
              {reason}
            </p>
          ) : null}

          {hasGridRows ? (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
              {showChecks ? (
                <>
                  <dt className="text-muted-foreground">Checks</dt>
                  <dd className="m-0 text-right tabular-nums text-foreground">
                    {checkSummary(pr.checks)}
                  </dd>
                  {failed.names.length > 0 ? (
                    <dd
                      className={`col-span-2 m-0 flex flex-col items-end gap-0.5 text-[color:var(--ws-failed-text)]${hasRowsAfterChecks ? " mb-1" : ""}`}
                    >
                      {failed.names.map((name, index) => (
                        <span key={index} className="max-w-full truncate">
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

              {reviewValue ? (
                <>
                  <dt className="text-muted-foreground">Review</dt>
                  <dd
                    className={`m-0 text-right ${REVIEW_VALUE_CLASS[pr.reviewDecision ?? ""] ?? "text-foreground"}`}
                  >
                    {reviewValue}
                  </dd>
                </>
              ) : null}

              {showConflicts ? (
                <>
                  <dt className="text-muted-foreground">Conflicts</dt>
                  <dd className="m-0 truncate text-right font-medium text-warning-text">
                    With {pr.baseRefName || "base"}
                  </dd>
                </>
              ) : null}

              {showThreads ? (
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

          {others.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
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
      ) : null}

      {watchStatus ? (
        <div
          className="ws-pr-popover-section flex flex-col gap-1 px-3.5 py-2.5"
          data-ws-pr-watch-section=""
        >
          <div className="flex items-baseline justify-between gap-3">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 font-medium",
                WATCH_HEADING_CLASS[watchStatus.tone],
              )}
            >
              <Icon
                name={WATCH_ICON}
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0",
                  watchStatus.tone === "active" && "text-muted-foreground",
                )}
              />
              <span>{watchStatus.heading}</span>
            </span>
            {watchExpires ? (
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {watchExpires}
              </span>
            ) : null}
          </div>
          {watchStatus.notice ? (
            <p className="ws-pr-popover-wrap m-0 text-muted-foreground">
              {watchStatus.notice}
            </p>
          ) : null}
          <p className="ws-pr-popover-wrap m-0 text-muted-foreground">
            {watchStatus.events}
          </p>
          {watchStatus.note ? (
            <p className="ws-pr-popover-wrap m-0 text-foreground">
              {watchStatus.note}
            </p>
          ) : null}
          {watchStatus.autoArchive ? (
            <p className="m-0 text-muted-foreground">
              {watchStatus.autoArchive}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
