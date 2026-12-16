/**
 * The review's last step: what GitHub will receive. The reviewer picks the
 * review event, edits the summary, and scans the approved comments before
 * the footer's button (which names its exact effect) starts a five-second
 * hold they can undo. Request changes stays selectable, and submission waits
 * until every approved blocking comment is independently verified (confirmed
 * or partly confirmed, never refuted).
 */
import type { KeyboardEvent } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Split } from "../layout/index.ts";
import {
  ThreadMentionMarkdown,
  ThreadMentionText,
} from "../thread/ThreadMentionMarkdown.tsx";
import {
  MAX_REVIEW_SUMMARY_LENGTH,
  type PrReviewEvent,
  type PrReviewSession,
  type PrReviewStoredFinding,
} from "../../server/prReview/contracts.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { DETAILS_CLASS } from "../question/question-presentation.tsx";
import {
  EVENT_DESCRIPTION,
  EVENT_LABEL,
  EVENT_ORDER,
  firstLine,
  isWithdrawn,
  pendingReviewView,
  plural,
  priorReviewNotice,
  stripInlineMarkdown,
  targetLocation,
  type EnvelopeState,
  type FindingDraft,
  type ReviewCounts,
} from "./pr-review-state.ts";
import { SectionHeading } from "../primitives/index.ts";
import { Segmented, TextButton } from "./ui.tsx";

export type SummaryView = "preview" | "markdown";

function EventOption({
  event,
  checked,
  disabled,
  onSelect,
}: {
  event: PrReviewEvent;
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      tabIndex={checked ? 0 : -1}
      onClick={disabled ? undefined : onSelect}
      className={cn(
        "group -mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 max-md:pointer-coarse:py-3",
        disabled
          ? "cursor-default opacity-55"
          : "cursor-pointer hover:bg-state-hover hover:duration-0",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 motion-reduce:transition-none",
          checked
            ? "border-(--ws-needs-input-strong) bg-(--ws-needs-input-strong) text-(--ws-needs-input-on-strong)"
            : "border-foreground/55",
        )}
      >
        {checked ? (
          <span className="size-1.5 rounded-full bg-current" aria-hidden />
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium leading-[1.4] text-foreground">
          {EVENT_LABEL[event]}
        </span>
        <span className="mt-px block text-[12px] leading-[1.45] text-muted-foreground">
          {EVENT_DESCRIPTION[event]}
        </span>
      </span>
    </button>
  );
}

export interface SubmitStepProps {
  session: PrReviewSession;
  drafts: Readonly<Record<string, FindingDraft>>;
  counts: ReviewCounts;
  streaming: boolean;
  envelope: EnvelopeState;
  onEnvelope: (patch: Partial<EnvelopeState>) => void;
  summaryView: SummaryView;
  onSummaryView: (view: SummaryView) => void;
  unverified: readonly PrReviewStoredFinding[];
  refuted?: readonly PrReviewStoredFinding[];
  partlyConfirmed?: readonly PrReviewStoredFinding[];
  /** Why an approved comment can't post, by finding ID. */
  postProblems: Readonly<Record<string, string>>;
  onAskVerify: () => void;
  onJump: (findingId: string) => void;
  firstUndecided: string | null;
  queuedSend: boolean;
  onCancelQueued: () => void;
  disabled: boolean;
  tall: boolean;
  inline?: boolean;
}

export function SubmitStep({
  session,
  drafts,
  counts,
  streaming,
  envelope,
  onEnvelope,
  summaryView,
  onSummaryView,
  unverified,
  refuted = [],
  partlyConfirmed = [],
  postProblems,
  onAskVerify,
  onJump,
  firstUndecided,
  queuedSend,
  onCancelQueued,
  disabled,
  tall,
  inline = false,
}: SubmitStepProps) {
  const posted = session.findings.filter((finding) => {
    const draft = drafts[finding.id]!;
    return !isWithdrawn(finding, draft) && draft.decision === "post";
  });
  const skipped = session.findings.filter((finding) => {
    const draft = drafts[finding.id]!;
    return isWithdrawn(finding, draft) || draft.decision === "skip";
  });
  const isRequestChanges = envelope.event === "REQUEST_CHANGES";
  const showUnverified = isRequestChanges && unverified.length > 0;
  const showRefuted = isRequestChanges && refuted.length > 0;
  const showPartlyConfirmed = isRequestChanges && partlyConfirmed.length > 0;
  const pendingView = pendingReviewView(session, drafts);
  const pending = pendingView?.review ?? null;
  const pendingUrl = pending?.url ? safeExternalUrl(pending.url) : null;
  const pendingSummary = pending?.body?.trim() ? pending.body : null;
  const priorNotice = priorReviewNotice(session);
  const priorUrl = priorNotice ? safeExternalUrl(priorNotice.url) : null;
  // Save as pending keeps the drafts; every other event publishes them.
  const publishesDrafts = envelope.event !== "PENDING";
  const expected = Math.max(
    session.expectedCount ?? session.findings.length,
    session.findings.length,
  );

  const moveEvent = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const index = EVENT_ORDER.indexOf(envelope.event);
    const next =
      EVENT_ORDER[(index + step + EVENT_ORDER.length) % EVENT_ORDER.length]!;
    onEnvelope({ event: next });
    const group = event.currentTarget;
    requestAnimationFrame(() => {
      const radios =
        group.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      radios[EVENT_ORDER.indexOf(next)]?.focus();
    });
  };

  return (
    <article
      aria-labelledby="ws-pr-review-submit"
      data-ws-pr-review-submit=""
      className="min-w-0 space-y-4"
    >
      <div>
        <h3
          id="ws-pr-review-submit"
          className="m-0 text-[16px] font-semibold leading-[1.35] text-foreground"
        >
          Submit review
        </h3>
        {streaming ? (
          <p
            role="status"
            className="m-0 mt-1 flex items-center gap-2 text-[13px] text-muted-foreground"
          >
            <Icon
              name="Spinner"
              className="size-3.5 animate-spin"
              aria-hidden
            />
            Waiting for remaining findings. {session.findings.length} of{" "}
            {expected} ready.
          </p>
        ) : null}
        {counts.undecided > 0 && firstUndecided ? (
          <p className="m-0 mt-1 flex flex-wrap items-center gap-x-1 text-[13px] text-(--ws-needs-input-text)">
            {plural(counts.undecided, "finding")} still undecided.{" "}
            {streaming ? "" : "They will be skipped."}
            <TextButton onClick={() => onJump(firstUndecided)}>
              Go to the first one
            </TextButton>
          </p>
        ) : null}
        {counts.discuss > 0 ? (
          <p className="m-0 mt-1 text-[13px] text-(--ws-needs-input-text)">
            {plural(counts.discuss, "finding")}{" "}
            {counts.discuss === 1 ? "has" : "have"} a note for the agent.
            {queuedSend ? (
              <>
                {" "}
                Notes go out when the last finding arrives.{" "}
                <TextButton onClick={onCancelQueued}>Keep them here</TextButton>
              </>
            ) : null}
          </p>
        ) : null}
        {session.submissionError ? (
          <p
            role="alert"
            className="m-0 mt-1 whitespace-pre-wrap text-[13px] text-(--ws-failed-text) [overflow-wrap:anywhere]"
          >
            GitHub rejected the review: {session.submissionError}
          </p>
        ) : null}
      </div>

      <Split ratio="sidebar" stackAt="wide" gap="module">
        <section aria-labelledby="ws-pr-review-event">
          <SectionHeading
            variant="title"
            id="ws-pr-review-event"
            className="mb-1"
          >
            Review
          </SectionHeading>
          <div
            role="radiogroup"
            aria-labelledby="ws-pr-review-event"
            tabIndex={-1}
            onKeyDown={moveEvent}
            className="space-y-0.5"
          >
            {EVENT_ORDER.map((event) => (
              <EventOption
                key={event}
                event={event}
                checked={envelope.event === event}
                disabled={disabled}
                onSelect={() => onEnvelope({ event })}
              />
            ))}
          </div>
          {showUnverified ? (
            <div
              role="status"
              className="mt-2 text-[12.5px] leading-[1.45] text-muted-foreground"
            >
              <p className="m-0">
                Request changes needs an independent verifier to check every
                blocking comment.{" "}
                {unverified.length === 1
                  ? "This one isn't verified yet:"
                  : "These aren't verified yet:"}
              </p>
              <ul className="m-0 mt-1 list-disc space-y-0.5 pl-5 text-foreground">
                {unverified.map((finding) => (
                  <li key={finding.id}>
                    <button
                      type="button"
                      onClick={() => onJump(finding.id)}
                      className="block cursor-pointer text-left underline decoration-border underline-offset-2 hover:decoration-foreground"
                    >
                      {finding.title}
                    </button>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                className="mt-2 h-7 bg-background/60 text-xs"
                onClick={onAskVerify}
              >
                Ask agent to verify
              </Button>
            </div>
          ) : null}
          {showRefuted ? (
            <div
              role="status"
              className="mt-2 text-[12.5px] leading-[1.45] text-muted-foreground"
            >
              <p className="m-0">
                An independent verifier refuted{" "}
                {refuted.length === 1
                  ? "this blocking comment. Skip or revise it"
                  : "these blocking comments. Skip or revise them"}{" "}
                before requesting changes:
              </p>
              <ul className="m-0 mt-1 list-disc space-y-0.5 pl-5 text-foreground">
                {refuted.map((finding) => (
                  <li key={finding.id}>
                    <button
                      type="button"
                      onClick={() => onJump(finding.id)}
                      className="block cursor-pointer text-left underline decoration-border underline-offset-2 hover:decoration-foreground"
                    >
                      {finding.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {showPartlyConfirmed ? (
            <div
              role="status"
              className="mt-2 text-[12.5px] leading-[1.45] text-muted-foreground"
            >
              <p className="m-0">
                Partly confirmed by an independent verifier. Check the caveats
                on{" "}
                {partlyConfirmed.length === 1
                  ? "this blocking comment:"
                  : "these blocking comments:"}
              </p>
              <ul className="m-0 mt-1 list-disc space-y-0.5 pl-5 text-foreground">
                {partlyConfirmed.map((finding) => (
                  <li key={finding.id}>
                    <button
                      type="button"
                      onClick={() => onJump(finding.id)}
                      className="block cursor-pointer text-left underline decoration-border underline-offset-2 hover:decoration-foreground"
                    >
                      {finding.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {priorNotice ? (
            <p
              className={cn(
                "m-0 mt-3 text-[12.5px] leading-[1.45]",
                priorNotice.sameCommit
                  ? "text-(--ws-needs-input-text)"
                  : "text-muted-foreground",
              )}
            >
              {priorNotice.message}
              {priorUrl ? (
                <>
                  {" "}
                  <UrlLink
                    href={priorUrl}
                    className="font-medium underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                  >
                    View prior review
                  </UrlLink>
                </>
              ) : null}
            </p>
          ) : null}
          {pending ? (
            <p className="m-0 mt-3 text-[12.5px] leading-[1.45] text-muted-foreground">
              You have a pending review here with{" "}
              {plural(pending.commentCount, "comment")}.{" "}
              {pendingView?.complete
                ? "Approved comments join it."
                : "This card couldn't read all of it, so it can't submit into it."}
              {pendingUrl ? (
                <>
                  {" "}
                  <UrlLink
                    href={pendingUrl}
                    className="font-medium underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                  >
                    View it on GitHub
                  </UrlLink>
                </>
              ) : null}
            </p>
          ) : null}
        </section>

        <div className="min-w-0 space-y-4">
          {pendingSummary ? (
            <section aria-labelledby="ws-pr-review-pending-summary">
              <SectionHeading variant="title" id="ws-pr-review-pending-summary">
                Pending review summary
              </SectionHeading>
              <p className="m-0 mt-0.5 text-[12.5px] leading-[1.45] text-muted-foreground">
                This stays. The summary below is added after it.
              </p>
              <div className="mt-1.5 max-h-32 min-w-0 overflow-y-auto rounded-md border border-border bg-background px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground">
                <ThreadMentionMarkdown
                  content={pendingSummary}
                  className={DETAILS_CLASS}
                />
              </div>
            </section>
          ) : null}
          {pending?.comments?.length ? (
            <section aria-labelledby="ws-pr-review-pending-drafts">
              <SectionHeading variant="title" id="ws-pr-review-pending-drafts">
                In your pending review
              </SectionHeading>
              <p className="m-0 mt-0.5 text-[12.5px] leading-[1.45] text-muted-foreground">
                {publishesDrafts
                  ? "Submitting publishes these drafts."
                  : "These stay as drafts."}
              </p>
              <ul className="m-0 mt-1 max-h-48 list-none space-y-1.5 overflow-y-auto p-0">
                {pending.comments.map((draft) => (
                  <li
                    key={draft.id}
                    className="min-w-0 text-[12.5px] leading-[1.45]"
                  >
                    <code className="font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                      {draft.subjectType === "FILE" || draft.line === null
                        ? draft.path
                        : draft.startLine !== null &&
                            draft.startLine !== draft.line
                          ? `${draft.path}:${draft.startLine}-${draft.line}`
                          : `${draft.path}:${draft.line}`}
                    </code>
                    <span className="block whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                      <ThreadMentionText text={draft.body} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section aria-label="Review summary">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <SectionHeading variant="title">Summary</SectionHeading>
              <Segmented<SummaryView>
                label="Summary view"
                value={summaryView}
                disabled={disabled}
                onChange={onSummaryView}
                options={[
                  { value: "preview", label: "Preview" },
                  { value: "markdown", label: "Markdown" },
                ]}
              />
            </div>
            <div
              className={cn(
                "mt-1.5 min-w-0 overflow-y-auto rounded-md border border-border bg-background",
                tall
                  ? "max-h-[min(40dvh,24rem)]"
                  : inline
                    ? "max-h-[min(24rem,45dvh)]"
                    : "max-h-48",
              )}
            >
              {summaryView === "markdown" ? (
                <DraftTextarea
                  aria-label="Review summary markdown"
                  value={envelope.summary}
                  disabled={disabled}
                  maxLength={MAX_REVIEW_SUMMARY_LENGTH}
                  onChange={(event) =>
                    onEnvelope({ summary: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.blur();
                    onSummaryView("preview");
                  }}
                  className="block min-h-24 w-full resize-none bg-transparent px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-foreground outline-none field-sizing-content" // slop-ok: 2 Matches the PR approval card's Markdown body editor
                />
              ) : envelope.summary.trim() ? (
                <div className="px-3 py-2.5 text-[13px] leading-[1.5] text-foreground">
                  <ThreadMentionMarkdown
                    content={envelope.summary}
                    className={DETAILS_CLASS}
                  />
                </div>
              ) : (
                <p className="m-0 flex items-center justify-between gap-3 px-3 py-2.5 text-[13px] text-muted-foreground">
                  No summary.
                  <TextButton onClick={() => onSummaryView("markdown")}>
                    Write one
                  </TextButton>
                </p>
              )}
            </div>
          </section>

          <section aria-labelledby="ws-pr-review-posted">
            <SectionHeading variant="title" id="ws-pr-review-posted">
              {pending
                ? posted.length > 0
                  ? "Approved comments"
                  : "No new comments to add"
                : posted.length > 0
                  ? "Comments to post"
                  : "No comments to post"}
            </SectionHeading>
            {posted.length > 0 ? (
              <ul className="m-0 mt-1 list-none space-y-1 p-0">
                {posted.map((finding) => {
                  const draft = drafts[finding.id]!;
                  const location = targetLocation(draft.comment.target);
                  const preview = stripInlineMarkdown(
                    firstLine(draft.comment.body),
                  );
                  const problem = postProblems[finding.id];
                  const alreadyPending =
                    pendingView?.approvedInDraft.has(finding.id) ?? false;
                  return (
                    <li
                      key={finding.id}
                      className="flex min-w-0 items-baseline gap-2 text-[12.5px] leading-[1.45]"
                    >
                      <span className="min-w-0 flex-1">
                        {location ? (
                          <code className="font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                            {location}
                          </code>
                        ) : (
                          <span className="font-medium text-foreground">
                            Review body
                          </span>
                        )}
                        {preview ? (
                          <span className="block truncate text-muted-foreground">
                            <ThreadMentionText text={preview} />
                          </span>
                        ) : null}
                        {alreadyPending ? (
                          <span className="block text-muted-foreground">
                            Already in your pending review
                          </span>
                        ) : null}
                        {problem ? (
                          <span className="block text-(--ws-failed-text)">
                            {problem}
                          </span>
                        ) : null}
                      </span>
                      <TextButton
                        onClick={() => onJump(finding.id)}
                        aria-label={`Edit ${finding.title}`}
                      >
                        Edit
                      </TextButton>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>

          {skipped.length > 0 ? (
            <section aria-labelledby="ws-pr-review-skipped">
              <SectionHeading
                variant="title"
                id="ws-pr-review-skipped"
                className="text-muted-foreground"
              >
                Not posting
              </SectionHeading>
              <ul className="m-0 mt-1 list-none space-y-0.5 p-0 text-[12.5px] text-muted-foreground">
                {skipped.map((finding) => (
                  <li key={finding.id} className="[overflow-wrap:anywhere]">
                    {finding.title}
                    {isWithdrawn(finding, drafts[finding.id]!)
                      ? ". Withdrawn"
                      : ""}
                    {pendingView?.skippedInDraft.has(finding.id) ? (
                      <span className="block text-(--ws-needs-input-text)">
                        {publishesDrafts
                          ? "Already in your pending review, so submitting publishes it. Delete the draft on GitHub to leave it out."
                          : "Already in your pending review as a draft."}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </Split>
    </article>
  );
}
