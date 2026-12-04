/**
 * A sidebar thread row's clickable pull request badge and its floating hover /
 * focus details popover.
 *
 * Inline on the row, the badge draws only the status-colored PR icon (open,
 * draft, merged, or closed shape) paired with the neutral muted `#ID` (plus
 * `+N` when more PRs are linked). Hovering or focusing the badge opens a
 * portaled popover showing the PR title, repository, number, status word, and
 * check/review summary. Clicking opens the PR view directly without starting
 * a row drag or selecting the thread.
 */
import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { useClock } from "../clock.ts";
import {
  checkSummary,
  isStale,
  reReviewReason,
  repositoryName,
  reviewDecisionLabel,
  statusHeading,
  unresolvedThreadsNote,
  type ThreadPullRequestBadge,
} from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { useCloseOnFoldLeave } from "./Fold.tsx";
import { RowPressButton } from "./HoverActions.tsx";

const OPEN_DELAY_MS = 160;
const CLOSE_DELAY_MS = 140;

export function RowPullRequestBadge({
  primary,
  badge,
  others,
  onOpen,
}: {
  primary: TrackedPullRequest;
  badge: ThreadPullRequestBadge;
  others: readonly TrackedPullRequest[];
  onOpen: (id: string) => void;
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
  useCloseOnFoldLeave(open, close);
  const mouse = (event: { pointerType: string }) =>
    event.pointerType === "mouse";

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? null : close())}>
      <Popover.Anchor asChild>
        <RowPressButton
          aria-label={badge.label}
          data-tone={badge.tone}
          data-pr-badge=""
          className="ws-row-pr ws-pr-toned"
          onClick={() => {
            close();
            onOpen(primary.id);
          }}
          onPointerEnter={(event) => {
            if (mouse(event)) schedule(true, open ? 0 : OPEN_DELAY_MS);
          }}
          onPointerLeave={(event) => {
            if (mouse(event)) schedule(false, CLOSE_DELAY_MS);
          }}
          onFocus={() => {
            cancel();
            setOpen(true);
          }}
          onBlur={() => {
            close();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          }}
        >
          <span className="ws-row-pr-icon" aria-hidden>
            <Icon name={PULL_REQUEST_ICON[badge.shape]} className="size-3" />
          </span>
          <span aria-hidden>#{badge.number}</span>
          {badge.more > 0 ? <span aria-hidden>+{badge.more}</span> : null}
        </RowPressButton>
      </Popover.Anchor>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            {...portalScope}
            role="tooltip"
            side="top"
            align="end"
            sideOffset={6}
            collisionPadding={10}
            className="ws-pr-popover"
            onPointerEnter={cancel}
            onPointerLeave={(event) => {
              if (mouse(event)) schedule(false, CLOSE_DELAY_MS);
            }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <PullRequestPopoverBody
              pr={primary}
              badge={badge}
              others={others}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

/** Mounted only while the popover is open so closed badges do not subscribe to the clock. */
function PullRequestPopoverBody({
  pr,
  badge,
  others,
}: {
  pr: TrackedPullRequest;
  badge: ThreadPullRequestBadge;
  others: readonly TrackedPullRequest[];
}) {
  const heading = useClock((now) => statusHeading(pr, now));
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const statusLine = reReviewReason(pr) ?? heading;
  const reason = pr.reason?.trim() || null;
  const redundantReason =
    reason !== null &&
    reason.replace(/\.$/, "").toLowerCase() ===
      statusLine.replace(/\.$/, "").toLowerCase();
  const details = [
    redundantReason ? null : reason,
    pr.checks.length > 0 ? checkSummary(pr.checks) : null,
    reviewDecisionLabel(pr.reviewDecision),
    unresolvedThreadsNote(pr),
    isStale(pr) ? `Can’t refresh: ${pr.error}` : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <div className="ws-pr-toned flex flex-col gap-1.5" data-tone={badge.tone}>
      <div className="flex items-start gap-1.5">
        <span className="ws-row-pr-icon mt-[3px] shrink-0" aria-hidden>
          <Icon name={PULL_REQUEST_ICON[badge.shape]} className="size-3" />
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
