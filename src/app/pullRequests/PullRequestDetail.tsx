/**
 * One tracked pull request in full, as the Workstreams page and a thread's
 * side panel both show it: the status and why, what the viewer owes it, the
 * checks, the reviews and review threads, the latest comments, the rendered
 * description, and the facts around it.
 *
 * Its actions read or unlink; nothing here merges, closes, or reviews.
 * **Refresh** reads the pull request now, **Open on GitHub** hands the
 * canonical address to BB's browser preference, and **Copy URL** copies it.
 * Beside a thread, **Unlink** removes that thread's link; on the Workstreams
 * page, **Untrack** stops tracking it for every thread.
 *
 * A failed read never blanks the view. It shows the last status GitHub gave,
 * with a banner naming the machine that reads the pull request and the
 * reason it can't. A merged or closed one says when it leaves the sidebar.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Markdown,
  ThreadTitle,
  UrlLink,
  experimental_showErrorToast as showErrorToast,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { KeyValueList, KeyValueRow, MarkRow } from "../layout/index.ts";
import {
  hasMergeConflicts,
  type PullRequestCheck,
  type PullRequestComment,
  type PullRequestReview,
  type PullRequestReviewThread,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import type { RpcContract } from "../../server/contract.ts";
import { relativeAge, relativeAgeLabel } from "../../domain/presentation.ts";
import { writeClipboard } from "../clipboard.ts";
import { useNow } from "../useWorkstreams.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import {
  CHECK_FAILED_ICON,
  CHECK_PASSED_ICON,
  PULL_REQUEST_ICON,
} from "../workstream-icon.ts";
import {
  CHECK_STATE_LABEL,
  STATUS_TONE_CLASS,
  checkDuration,
  isSettled,
  isStale,
  pullRequestShape,
  reReviewReason,
  reviewDecisionLabel,
  reviewStateLabel,
  reviewedOlderCommit,
  reviewerName,
  safeExternalUrl,
  sortChecks,
  statusDetail,
  statusHeading,
  statusTone,
} from "./model.ts";
import { usePullRequestRefresh, usePullRequestsReload } from "./store.ts";

const TEXT = "text-[13px] leading-[1.45]";
const HEADING = "m-0 mb-1.5 mt-7 text-[13px] font-semibold leading-[1.3]";
const MUTED = cn("m-0 text-muted-foreground", TEXT);

/**
 * Where the view is shown, which decides how it lets go of the pull request:
 * beside a thread it unlinks that thread; on the Workstreams page it stops
 * tracking the pull request altogether.
 */
export type PullRequestDetailPlace =
  { kind: "page" } | { kind: "thread"; threadId: string };

export function PullRequestDetail({
  pr,
  place,
  focusTitle = true,
}: {
  pr: TrackedPullRequest;
  place: PullRequestDetailPlace;
  /**
   * Move reading to the title when the pull request opens. The page does; a
   * side panel beside the thread leaves focus in the thread.
   */
  focusTitle?: boolean;
}) {
  const now = useNow(30_000);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusTitle) heading.current?.focus({ preventScroll: true });
  }, [pr.id, focusTitle]);
  const url = safeExternalUrl(pr.url);
  const stale = isStale(pr);
  const settled = isSettled(pr);
  const reReview = reReviewReason(pr);
  const conflicts = !settled && hasMergeConflicts(pr);
  return (
    <article aria-labelledby={`pr-title-${pr.id}`} className="mt-3">
      <header>
        <h1
          ref={heading}
          id={`pr-title-${pr.id}`}
          tabIndex={-1}
          className="m-0 text-[15px] font-semibold leading-[1.35] tracking-tight [overflow-wrap:anywhere] outline-none"
        >
          {pr.title}
        </h1>
        <p className="m-0 mt-0.5 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          {pr.repository} #{pr.number}
        </p>
        <Actions pr={pr} url={url} place={place} />
      </header>

      <MarkRow
        data-status={pr.status}
        mark={
          /* slop-ok: 1 the requested design pairs the status shape, tone, and word */
          <span
            className={cn(
              "mt-px flex size-4 items-center",
              STATUS_TONE_CLASS[statusTone(pr.status)],
            )}
          >
            <Icon
              name={PULL_REQUEST_ICON[pullRequestShape(pr.status)]}
              aria-hidden
              className="size-4"
            />
          </span>
        }
        className="mt-5"
      >
        <div className={TEXT}>
          <p className="m-0 font-semibold leading-[18px]">
            {statusHeading(pr, now)}
          </p>
          <p className="m-0 mt-0.5 max-w-[60ch] text-muted-foreground [text-wrap:pretty]">
            {statusDetail(pr, now)}
          </p>
          {reReview ? (
            <p
              data-attention="re-review"
              className="m-0 mt-1.5 font-medium text-warning-text"
            >
              {reReview}.
            </p>
          ) : null}
          {conflicts ? (
            <p
              data-attention="conflicts"
              className="m-0 mt-1.5 font-medium text-warning-text"
            >
              This branch has conflicts with {pr.baseRefName || "its base"}.
            </p>
          ) : null}
          {stale ? <RefreshError pr={pr} /> : null}
        </div>
      </MarkRow>

      <h2 className={HEADING}>Checks</h2>
      <Checks checks={pr.checks} now={now} />

      <h2 className={HEADING}>Reviews</h2>
      <Reviews pr={pr} now={now} />

      {pr.reviewThreads.length > 0 ? (
        <>
          <h2 className={HEADING}>Review threads</h2>
          <ReviewThreads
            threads={pr.reviewThreads}
            total={pr.reviewThreadsTotal}
          />
        </>
      ) : null}

      {pr.comments.length > 0 ? (
        <>
          <h2 className={HEADING}>Comments</h2>
          <Comments comments={pr.comments} total={pr.commentsTotal} now={now} />
        </>
      ) : null}

      <h2 className={HEADING}>Description</h2>
      {pr.body.trim() ? (
        <div
          data-pr-description=""
          className={cn("max-w-[72ch] [overflow-wrap:anywhere]", TEXT)}
        >
          <Markdown content={pr.body} />
        </div>
      ) : (
        <p className={MUTED}>No description.</p>
      )}

      <h2 className={HEADING}>Details</h2>
      <KeyValueList divided={false} labelWidth="wide" className={TEXT}>
        {pr.author ? <Fact label="Author">{pr.author}</Fact> : null}
        <Fact label="Branch">
          <code className="font-mono text-[12px]">{pr.headRefName}</code> into{" "}
          <code className="font-mono text-[12px]">{pr.baseRefName}</code>
        </Fact>
        <Fact label="Changes">
          <Changes pr={pr} />
        </Fact>
        {reviewDecisionLabel(pr.reviewDecision) ? (
          <Fact label="Review">{reviewDecisionLabel(pr.reviewDecision)}</Fact>
        ) : null}
        {pr.autoMerge ? (
          <Fact label="Auto-merge">
            {autoMergeText(pr.autoMerge.mergeMethod)}
          </Fact>
        ) : null}
        <Fact label={pr.links.length === 1 ? "Thread" : "Threads"}>
          <LinkedThreads pr={pr} />
        </Fact>
        {stale || settled ? null : (
          <Fact label="Checked">
            {pr.lastSuccessAt
              ? relativeAgeLabel(pr.lastSuccessAt, now)
              : "Not yet"}
          </Fact>
        )}
      </KeyValueList>
    </article>
  );
}

function Changes({ pr }: { pr: TrackedPullRequest }) {
  const files = `${pr.changedFiles} ${pr.changedFiles === 1 ? "file" : "files"}`;
  const commits =
    pr.commitsCount > 0
      ? `${pr.commitsCount} ${pr.commitsCount === 1 ? "commit" : "commits"}, `
      : "";
  return (
    <>
      {commits}
      {files}, <span className="tabular-nums">+{pr.additions}</span>{" "}
      <span className="tabular-nums">−{pr.deletions}</span>
    </>
  );
}

function autoMergeText(method: string | null): string {
  switch (method) {
    case "SQUASH":
      return "Squash and merge when ready";
    case "REBASE":
      return "Rebase and merge when ready";
    case "MERGE":
      return "Merge when ready";
    default:
      return "Merges when ready";
  }
}

function Actions({
  pr,
  url,
  place,
}: {
  pr: TrackedPullRequest;
  url: string | null;
  place: PullRequestDetailPlace;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {url ? (
        <Button asChild variant="outline" size="sm" className="h-7 px-2.5">
          <UrlLink href={url}>Open on GitHub</UrlLink>
        </Button>
      ) : null}
      <RefreshButton id={pr.id} />
      {url ? <CopyUrlButton url={url} /> : null}
      <ReleaseButton id={pr.id} place={place} />
    </div>
  );
}

const QUIET_BUTTON = "h-7 gap-1.5 px-2.5 text-muted-foreground";

function RefreshButton({ id }: { id: string }) {
  const refresh = usePullRequestRefresh();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={QUIET_BUTTON}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        refresh(id)
          .catch((error: unknown) =>
            showErrorToast({
              error,
              fallbackMessage: "Couldn’t refresh the pull request",
            }),
          )
          .finally(() => setBusy(false));
      }}
    >
      {busy ? (
        <Icon
          name="Loading"
          aria-hidden
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
      ) : null}
      Refresh
    </Button>
  );
}

function CopyUrlButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={QUIET_BUTTON}
      aria-label="Copy URL"
      onClick={() => {
        void writeClipboard(url).then((ok) => {
          if (ok) setCopied(true);
        });
      }}
    >
      <Icon name={copied ? "Check" : "Copy"} aria-hidden className="size-3.5" />
      {copied ? "Copied" : "Copy URL"}
    </Button>
  );
}

/** Unlink from the thread beside it, or stop tracking from the page. */
function ReleaseButton({
  id,
  place,
}: {
  id: string;
  place: PullRequestDetailPlace;
}) {
  const rpc = useRpc<RpcContract>();
  const reload = usePullRequestsReload();
  const [busy, setBusy] = useState(false);
  const thread = place.kind === "thread";
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={QUIET_BUTTON}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        const request =
          place.kind === "thread"
            ? rpc.call("pullRequestUnlink", { id, threadId: place.threadId })
            : rpc.call("pullRequestUntrack", { id });
        request
          .then(() => reload())
          .catch((error: unknown) =>
            showErrorToast({
              error,
              fallbackMessage: thread
                ? "Couldn’t unlink the pull request"
                : "Couldn’t stop tracking the pull request",
            }),
          )
          .finally(() => setBusy(false));
      }}
    >
      {thread ? "Unlink" : "Untrack"}
    </Button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <KeyValueRow
      label={label}
      className="py-1"
      labelClassName="text-[13px] font-normal leading-[1.45]"
      valueClassName="[overflow-wrap:anywhere]"
    >
      {children}
    </KeyValueRow>
  );
}

/** A GitHub timestamp's age, or null when it is missing or unreadable. */
function ageOf(iso: string | null, now: number) {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return { short: relativeAge(at, now), label: relativeAgeLabel(at, now) };
}

function Age({ iso, now }: { iso: string | null; now: number }) {
  const age = ageOf(iso, now);
  if (!age) return null;
  return (
    <span
      aria-label={age.label}
      className="text-[12px] tabular-nums text-muted-foreground"
    >
      {age.short}
    </span>
  );
}

const REVIEW_TONE: Readonly<Record<string, string>> = {
  APPROVED: "text-[color:var(--ws-complete-text)]",
  CHANGES_REQUESTED: "text-[color:var(--ws-failed-text)]",
};

/** Each reviewer's latest verdict, then who is still asked to review. */
function Reviews({ pr, now }: { pr: TrackedPullRequest; now: number }) {
  if (pr.reviews.length === 0 && pr.reviewRequests.length === 0)
    return <p className={MUTED}>No reviews yet.</p>;
  return (
    <>
      {pr.reviews.length > 0 ? (
        <ul aria-label="Reviews" className="m-0 grid list-none gap-1 p-0">
          {pr.reviews.map((review) => (
            <ReviewRow key={review.id} review={review} pr={pr} now={now} />
          ))}
        </ul>
      ) : null}
      {pr.reviewRequests.length > 0 ? (
        <p
          data-review-requests=""
          className={cn(MUTED, pr.reviews.length > 0 && "mt-1.5")}
        >
          Review requested from{" "}
          <span className="text-foreground">
            {listFormat(pr.reviewRequests.map(reviewerName))}
          </span>
          .
        </p>
      ) : null}
    </>
  );
}

function ReviewRow({
  review,
  pr,
  now,
}: {
  review: PullRequestReview;
  pr: TrackedPullRequest;
  now: number;
}) {
  const older = reviewedOlderCommit(review, pr);
  return (
    <li data-state={review.state} className={TEXT}>
      <div className="flex items-baseline gap-x-3">
        <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
          {review.author ?? "Someone"}
        </span>
        <span
          className={cn(
            "shrink-0",
            REVIEW_TONE[review.state] ?? "text-muted-foreground",
          )}
        >
          {reviewStateLabel(review.state)}
        </span>
        <span className="w-10 shrink-0 text-right">
          <Age iso={review.submittedAt} now={now} />
        </span>
      </div>
      {older ? (
        <span className="block text-[12px] text-muted-foreground">
          On an older commit
        </span>
      ) : null}
    </li>
  );
}

const listFormat = (items: readonly string[]) =>
  typeof Intl.ListFormat === "function"
    ? new Intl.ListFormat("en", { type: "conjunction" }).format(items)
    : items.join(", ");

/** The open review threads, each where it sits and what was said last. */
function ReviewThreads({
  threads,
  total,
}: {
  threads: readonly PullRequestReviewThread[];
  /** Every review thread on the pull request; `threads` is the latest read. */
  total: number;
}) {
  const open = threads.filter((thread) => !thread.isResolved);
  const resolved = threads.length - open.length;
  // GitHub gave only the latest threads, so counts speak for those alone.
  const partial = total > threads.length;
  return (
    <>
      {partial ? (
        <p data-review-threads-partial="" className={cn(MUTED, "mb-1.5")}>
          Showing the latest {threads.length} of {total} review threads.
        </p>
      ) : null}
      {open.length > 0 ? (
        <ul
          aria-label="Unresolved review threads"
          className="m-0 grid list-none gap-2.5 p-0"
        >
          {open.map((thread) => (
            <ReviewThreadRow key={thread.id} thread={thread} />
          ))}
        </ul>
      ) : null}
      {resolved > 0 ? (
        <p className={cn(MUTED, open.length > 0 && "mt-2")}>
          {open.length > 0
            ? `${resolved} more ${resolved === 1 ? "is" : "are"} resolved.`
            : partial
              ? `All ${resolved} shown are resolved.`
              : resolved === 1
                ? "The review thread is resolved."
                : `All ${resolved} review threads are resolved.`}
        </p>
      ) : null}
    </>
  );
}

function ReviewThreadRow({ thread }: { thread: PullRequestReviewThread }) {
  const latest = thread.comments.at(-1);
  return (
    <li data-outdated={thread.isOutdated ? "" : undefined} className={TEXT}>
      <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
        {thread.path ? (
          <code className="font-mono text-[12px]">
            {thread.path}
            {thread.line !== null ? `:${thread.line}` : ""}
          </code>
        ) : (
          <span>On the pull request</span>
        )}
        {thread.isOutdated ? (
          <span className="text-muted-foreground"> outdated</span>
        ) : null}
      </p>
      {latest ? (
        <p className="m-0 mt-0.5 line-clamp-2 max-w-[72ch] text-muted-foreground [overflow-wrap:anywhere]">
          <span className="text-foreground">{latest.author ?? "Someone"}:</span>{" "}
          {snippet(latest.body)}
        </p>
      ) : null}
    </li>
  );
}

/** A comment body on one line: whitespace collapsed, for a clipped preview. */
const snippet = (body: string) => body.replace(/\s+/g, " ").trim();

function Comments({
  comments,
  total,
  now,
}: {
  comments: readonly PullRequestComment[];
  total: number;
  now: number;
}) {
  const earlier = total - comments.length;
  return (
    <>
      {earlier > 0 ? (
        <p className={cn(MUTED, "mb-1.5")}>
          {earlier} earlier {earlier === 1 ? "comment is" : "comments are"} on
          GitHub.
        </p>
      ) : null}
      <ul aria-label="Comments" className="m-0 grid list-none gap-2.5 p-0">
        {comments.map((comment) => (
          <li key={comment.id} className={TEXT}>
            <p className="m-0 flex items-baseline justify-between gap-x-3">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                {comment.author ?? "Someone"}
              </span>
              <span className="shrink-0">
                <Age iso={comment.createdAt} now={now} />
              </span>
            </p>
            <p className="m-0 mt-0.5 line-clamp-3 max-w-[72ch] text-muted-foreground [overflow-wrap:anywhere]">
              {snippet(comment.body)}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Every thread that links the pull request, oldest link first. */
function LinkedThreads({ pr }: { pr: TrackedPullRequest }) {
  if (pr.links.length === 0)
    return <span className="text-muted-foreground">None</span>;
  return (
    <ul aria-label="Linked threads" className="m-0 grid list-none gap-0.5 p-0">
      {pr.links.map((link) => (
        <li key={link.threadId}>
          <LinkedThread threadId={link.threadId} />
        </li>
      ))}
    </ul>
  );
}

/** One thread that links the pull request, as a link that opens it. */
function LinkedThread({ threadId }: { threadId: string }) {
  const navigate = useBbNavigate();
  const thread = useSidebarThread(threadId);
  if (!thread)
    return (
      <span className="text-muted-foreground">
        A thread that’s no longer listed
      </span>
    );
  return (
    <button
      type="button"
      onClick={() => navigate.toThread(threadId)}
      className="cursor-pointer rounded-sm text-left text-foreground underline decoration-foreground/35 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ThreadTitle threadId={threadId} />
    </button>
  );
}

/**
 * The last read failed, so everything above is from the last one that worked.
 * The machine's name comes from the connected machines when it is among them.
 */
function RefreshError({ pr }: { pr: TrackedPullRequest }) {
  const rpc = useRpc<RpcContract>();
  const [machine, setMachine] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void rpc
      .call("machines", null)
      .then(({ machines }) => {
        if (active)
          setMachine(machines.find((m) => m.id === pr.hostId)?.name ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [rpc, pr.hostId]);
  const since = pr.lastSuccessAt
    ? new Date(pr.lastSuccessAt).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;
  return (
    <p
      role="alert"
      className="m-0 mt-2 max-w-[60ch] text-warning-text [text-wrap:pretty]"
    >
      <span className="font-semibold">
        Can’t refresh{since ? ` since ${since}` : ""}.
      </span>{" "}
      {machine ? `${machine} reads this pull request. ` : ""}
      {pr.error}
    </p>
  );
}

function Checks({
  checks,
  now,
}: {
  checks: readonly PullRequestCheck[];
  now: number;
}) {
  if (checks.length === 0) return <p className={MUTED}>No checks.</p>;
  return (
    <ul aria-label="Checks" className="m-0 grid list-none p-0">
      {sortChecks(checks).map((check) => (
        <CheckRow key={check.id} check={check} now={now} />
      ))}
    </ul>
  );
}

function CheckRow({ check, now }: { check: PullRequestCheck; now: number }) {
  const url = safeExternalUrl(check.url);
  const duration = checkDuration(check, now);
  const name = url ? (
    <UrlLink
      href={url}
      className="underline decoration-current/35 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {check.name}
    </UrlLink>
  ) : (
    check.name
  );
  return (
    <MarkRow
      as="li"
      data-state={check.state}
      mark={
        /* slop-ok: 1 a check's result is a shape and a word as well as a tone */
        <CheckGlyph state={check.state} />
      }
      trailing={
        <span className="text-[12px] tabular-nums">
          {CHECK_STATE_LABEL[check.state]}
          {duration ? ` ${duration}` : ""}
        </span>
      }
      className={cn(
        "min-h-[26px] items-center",
        TEXT,
        check.state === "failed" ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <span className="block [overflow-wrap:anywhere]">{name}</span>
    </MarkRow>
  );
}

/** A check's result as a shape as well as a color: tick, cross, spinner, or empty ring. */
function CheckGlyph({ state }: { state: PullRequestCheck["state"] }) {
  const box = "flex size-[14px] items-center justify-center";
  switch (state) {
    case "passed":
      return (
        <span className={cn(box, "text-muted-foreground")}>
          <Icon name={CHECK_PASSED_ICON} aria-hidden className="size-[13px]" />
        </span>
      );
    case "failed":
      return (
        <span className={cn(box, "text-[color:var(--ws-failed-text)]")}>
          <Icon name={CHECK_FAILED_ICON} aria-hidden className="size-[13px]" />
        </span>
      );
    case "running":
      return (
        <span className={cn(box, "text-warning-text")}>
          <Icon
            name="Loading"
            aria-hidden
            className="size-[13px] animate-spin motion-reduce:animate-none"
          />
        </span>
      );
    case "unknown":
      return (
        <span className={box}>
          <span
            aria-hidden
            className="size-[9px] rounded-full border border-muted-foreground"
          />
        </span>
      );
  }
}
