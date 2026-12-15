/**
 * The pull requests a thread links, shown in two coordinated surfaces:
 *
 * - `ThreadPullRequestsCardSection`: a foldable "Pull requests" section in the
 *   thread context card beside the transcript (and in the narrow-pane header
 *   popover), using BB's `InfoSection`, `InfoList`, and `ThreadContextCardRow`.
 * - `ThreadPullRequests`: a quiet row of chips just above the composer, shown
 *   only when the pane's inline thread context card is not visible (narrow
 *   panes, side panels, or when the user unpins the card).
 *
 * Both surfaces share `PullRequestPopover` on hover or focus and open the pull
 * request's GitHub URL in the browser on click. A thread that links none draws
 * nothing on either surface.
 */
import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  UrlLink,
  experimental_InfoList as InfoList,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useBbNavigate,
  useComposer,
  type ExperimentalThreadContextCardProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type { PrWatchSummary } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { Hint } from "../Hint.tsx";
import { useSharedServerStateSelector } from "../serverState.ts";
import { PULL_REQUEST_ICON, WATCH_ICON } from "../workstream-icon.ts";
import { PullRequestPopover } from "./PullRequestPopover.tsx";
import {
  activeWatchForPullRequest,
  prWatchExpiresLabel,
  prWatchStatus,
  prWatchTone,
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
  type PullRequestWatchTone,
} from "./model.ts";
import { linkedPullRequests, usePullRequestSelector } from "./store.ts";

/**
 * Above any other banner but the fused recap crown, which stays flush with
 * the composer (`RecapCard`'s `CROWN_ORDER`).
 */
const ORDER = { order: 5 } as const;

const THREAD_WINDOW = "[data-thread-window]";
const SCROLL_OVERLAY = "[data-scroll-overlay]";
const INLINE_CONTEXT_CARD = ":scope > [data-thread-context-card]";

/**
 * Tracks whether this pane's inline thread context card is currently visible.
 * Scoped to the enclosing `[data-thread-window]` so sibling split panes and
 * portaled narrow-pane popovers on `document.body` do not affect this composer.
 */
function useInlineContextCardVisible(
  anchorRef: RefObject<HTMLElement | null>,
  active: boolean,
  threadId: string | null,
): boolean {
  const threadWindowRef = useRef<HTMLElement | null>(null);
  const [observed, setObserved] = useState<{
    threadId: string | null;
    visible: boolean;
  }>({ threadId: null, visible: false });

  if (!active && (observed.threadId !== null || observed.visible)) {
    setObserved({ threadId: null, visible: false });
  }

  useLayoutEffect(() => {
    if (!active) {
      threadWindowRef.current = null;
      return;
    }
    const threadWindow =
      anchorRef.current?.closest<HTMLElement>(THREAD_WINDOW) ??
      (threadWindowRef.current?.isConnected ? threadWindowRef.current : null);
    threadWindowRef.current = threadWindow;
    if (!threadWindow) {
      setObserved((prev) =>
        prev.threadId === threadId && !prev.visible
          ? prev
          : { threadId, visible: false },
      );
      return;
    }

    const findOverlay = () =>
      threadWindow.querySelector<HTMLElement>(SCROLL_OVERLAY);
    const findCard = (overlay: HTMLElement | null) =>
      overlay?.querySelector<HTMLElement>(INLINE_CONTEXT_CARD) ?? null;

    let overlay = findOverlay();
    let card = findCard(overlay);

    const report = () => {
      const visible = Boolean(card && !card.hidden);
      setObserved((prev) =>
        prev.threadId === threadId && prev.visible === visible
          ? prev
          : { threadId, visible },
      );
    };

    const observer = new MutationObserver(() => {
      const nextOverlay = findOverlay();
      const nextCard = findCard(nextOverlay);
      if (nextOverlay !== overlay || nextCard !== card) {
        overlay = nextOverlay;
        card = nextCard;
        rebind();
      }
      report();
    });

    const rebind = () => {
      observer.disconnect();
      if (overlay) {
        observer.observe(overlay, { childList: true });
        if (card) {
          observer.observe(card, {
            attributes: true,
            attributeFilter: ["hidden"],
          });
        }
      } else {
        observer.observe(threadWindow, { childList: true, subtree: true });
      }
    };

    rebind();
    report();
    return () => observer.disconnect();
  }, [anchorRef, active, threadId]);

  return observed.threadId === threadId && observed.visible;
}

export function ThreadPullRequests() {
  const { scope } = useComposer();
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const items = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId ?? "",
  );
  const anchorRef = useRef<HTMLUListElement | null>(null);
  const cardVisible = useInlineContextCardVisible(
    anchorRef,
    items.length > 0,
    threadId,
  );
  if (items.length === 0 || cardVisible) return null;
  return (
    <ul
      ref={anchorRef}
      aria-label="Linked pull requests"
      data-ws-thread-prs=""
      data-multiple={items.length > 1 ? "" : undefined}
      className="ws-thread-prs"
      style={ORDER}
    >
      {items.map((pr) => (
        <li key={pr.id} className="ws-thread-pr-item">
          <PullRequestChip pr={pr} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Foldable "Pull requests" section in the thread context card beside the
 * transcript. Returns null when the thread links no pull requests so BB omits
 * the section and its divider.
 */
export function ThreadPullRequestsCardSection({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const items = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );
  if (items.length === 0) return null;
  return (
    <InfoSection label="Pull requests" count={items.length}>
      <InfoList
        items={items}
        getKey={(pr) => pr.id}
        limit={5}
        renderItem={(pr) => <PullRequestCardRow pr={pr} threadId={threadId} />}
      />
    </InfoSection>
  );
}

const WATCH_ICON_CLASS: Readonly<Record<PullRequestWatchTone, string>> = {
  active: "text-muted-foreground hover:text-foreground",
  warning: "text-warning-text",
  error: "text-[color:var(--ws-failed-text)]",
};

const WATCH_HINT_HEADING_CLASS: Readonly<Record<PullRequestWatchTone, string>> =
  {
    active: "text-foreground",
    warning: "text-warning-text",
    error: "text-[color:var(--ws-failed-text)]",
  };

/** Mounted only while the watch tooltip is open so closed icons do not subscribe to the clock. */
function PrWatchHintBody({ watch }: { watch: PrWatchSummary }) {
  const expires = useClock((now) => prWatchExpiresLabel(watch.expiresAt, now));
  const status = prWatchStatus(watch);
  return (
    <div
      className="flex flex-col gap-1 py-0.5 text-left font-normal"
      data-ws-pr-watch-tooltip=""
    >
      <div className="flex items-baseline justify-between gap-3">
        <span
          className={cn("font-medium", WATCH_HINT_HEADING_CLASS[status.tone])}
        >
          {status.heading}
        </span>
        {expires ? (
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {expires}
          </span>
        ) : null}
      </div>
      {status.notice ? (
        <p className="m-0 text-muted-foreground">{status.notice}</p>
      ) : null}
      <p className="m-0 text-muted-foreground">{status.events}</p>
      {status.note ? (
        <p className="m-0 text-foreground">{status.note}</p>
      ) : null}
      {status.autoArchive ? (
        <p className="m-0 text-muted-foreground">{status.autoArchive}</p>
      ) : null}
    </div>
  );
}

function PrWatchIndicator({
  watch,
  suppressed,
  onPointerEnter,
  onPointerLeave,
}: {
  watch: PrWatchSummary;
  suppressed: boolean;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
}) {
  const tone = prWatchTone(watch);
  return (
    <Hint
      side="top"
      delay={160}
      disableHoverableContent
      suppressed={suppressed}
      label={<PrWatchHintBody watch={watch} />}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <span
        data-ws-pr-watch-indicator=""
        data-watch-tone={tone}
        className={cn(
          "-my-1 inline-flex items-center px-0.5 py-1 transition-colors",
          WATCH_ICON_CLASS[tone],
        )}
      >
        <Icon name={WATCH_ICON} aria-hidden className="size-3.5" />
      </span>
    </Hint>
  );
}

const PullRequestCardRow = memo(function PullRequestCardRow({
  pr,
  threadId,
}: {
  pr: TrackedPullRequest;
  threadId: string;
}) {
  const navigate = useBbNavigate();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const selectWatch = useCallback(
    (server: { pullRequestWatches?: readonly PrWatchSummary[] }) =>
      activeWatchForPullRequest(server.pullRequestWatches, threadId, pr),
    [threadId, pr],
  );
  const watch = useSharedServerStateSelector(selectWatch);
  const cue = pullRequestCue(pr);
  const watchAriaLabel = watch ? prWatchStatus(watch).ariaLabel : null;
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const url = safeExternalUrl(pr.url);
  const tone = pullRequestTone(pr);
  const shape = pullRequestShape(pr.status);
  return (
    <li className="list-none">
      <PullRequestPopover
        pr={pr}
        watch={watch}
        shape={shape}
        tone={tone}
        side="left"
        align="start"
      >
        {(trigger) => (
          <div
            ref={rowRef}
            role="presentation"
            className="min-w-0"
            onPointerEnter={trigger.onPointerEnter}
            onPointerLeave={trigger.onPointerLeave}
            onFocus={url ? trigger.onFocus : undefined}
            onBlur={url ? trigger.onBlur : undefined}
            onKeyDown={url ? trigger.onKeyDown : undefined}
          >
            <ThreadContextCardRow
              leading={
                <span
                  data-status={pr.status}
                  data-tone={tone}
                  aria-hidden
                  className="ws-pr-toned inline-flex items-center text-[color:var(--ws-pr-tone)]"
                >
                  <Icon
                    name={PULL_REQUEST_ICON[shape]}
                    aria-hidden
                    className="size-3.5"
                  />
                </span>
              }
              label={title}
              trailing={
                <span className="inline-flex items-center gap-1 tabular-nums">
                  {watch ? (
                    <PrWatchIndicator
                      watch={watch}
                      suppressed={trigger.open}
                      onPointerEnter={() => trigger.close()}
                      onPointerLeave={(event) => {
                        const next = event.relatedTarget;
                        if (
                          next instanceof Node &&
                          rowRef.current?.contains(next)
                        ) {
                          trigger.onPointerEnter(event);
                        }
                      }}
                    />
                  ) : null}
                  <span>
                    #{pr.number}
                    {cue ? <span className="sr-only">, {cue}</span> : null}
                    {watchAriaLabel ? (
                      <span className="sr-only">, {watchAriaLabel}</span>
                    ) : null}
                  </span>
                </span>
              }
              onClick={
                url
                  ? () => {
                      trigger.close();
                      if (!navigate.openUrl(url)) {
                        window.open(url, "_blank", "noopener,noreferrer");
                      }
                    }
                  : undefined
              }
            />
          </div>
        )}
      </PullRequestPopover>
    </li>
  );
});

const PullRequestChip = memo(function PullRequestChip({
  pr,
}: {
  pr: TrackedPullRequest;
}) {
  const cue = pullRequestCue(pr);
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const url = safeExternalUrl(pr.url);
  const label = `Pull request ${pr.number}: ${title}${cue ? `, ${cue}` : ""}`;
  const tone = pullRequestTone(pr);
  const shape = pullRequestShape(pr.status);
  const content = (
    <>
      <span className="ws-thread-pr-icon" aria-hidden>
        <Icon
          name={PULL_REQUEST_ICON[shape]}
          aria-hidden
          className="size-3.5"
        />
      </span>
      <span className="ws-thread-pr-id" aria-hidden>
        #{pr.number}
      </span>
      <span className="ws-thread-pr-title" aria-hidden>
        {title}
      </span>
    </>
  );
  return (
    <PullRequestPopover
      pr={pr}
      shape={shape}
      tone={tone}
      side="top"
      align="start"
    >
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0">
          {url ? (
            <UrlLink
              href={url}
              data-status={pr.status}
              data-tone={tone}
              aria-label={label}
              aria-describedby={trigger["aria-describedby"]}
              className="ws-thread-pr-chip ws-pr-toned"
              onClick={trigger.close}
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
              onFocus={trigger.onFocus}
              onBlur={trigger.onBlur}
              onKeyDown={trigger.onKeyDown}
            >
              {content}
            </UrlLink>
          ) : (
            <span
              data-status={pr.status}
              data-tone={tone}
              aria-label={label}
              className="ws-thread-pr-chip ws-pr-toned"
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
            >
              {content}
            </span>
          )}
        </span>
      )}
    </PullRequestPopover>
  );
});
