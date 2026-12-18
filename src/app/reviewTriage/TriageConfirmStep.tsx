/**
 * Final confirmation step for a review triage session. Groups every item by
 * chosen action (GitHub replies to post, items to fix in code, deferred
 * follow-ups, skipped items, and any Discuss notes) so the user verifies the
 * exact effects before confirming.
 */
import { cn } from "@/lib/utils";
import { stripInlineMarkdown } from "../prReview/pr-review-state.ts";
import {
  InlineError,
  SectionHeading,
  TextButton,
} from "../primitives/index.ts";
import { ThreadMentionText } from "../thread/ThreadMentionMarkdown.tsx";
import type {
  ReviewTriageSession,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  canResolveItem,
  firstLine,
  isWithdrawn,
  lineRangeLabel,
  plural,
  replyBlockedReason,
  type TriageDraftCounts,
  type TriageItemDraft,
} from "./review-triage-state.ts";

export interface TriageConfirmStepProps {
  session: ReviewTriageSession;
  drafts: Readonly<Record<string, TriageItemDraft>>;
  counts: TriageDraftCounts;
  firstUndecided: string | null;
  onJump: (itemId: string) => void;
}

function ItemLocationLine({ item }: { item: ReviewTriageStoredItem }) {
  if (!item.location) return null;
  return (
    <span className="font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
      {item.location.path}
      {item.location.line !== undefined ? `:${item.location.line}` : ""}
    </span>
  );
}

export function TriageConfirmStep({
  session,
  drafts,
  counts,
  firstUndecided,
  onJump,
}: TriageConfirmStepProps) {
  const replies: ReviewTriageStoredItem[] = [];
  const fixes: ReviewTriageStoredItem[] = [];
  const deferred: ReviewTriageStoredItem[] = [];
  const skipped: ReviewTriageStoredItem[] = [];
  const discussed: ReviewTriageStoredItem[] = [];

  for (const item of session.items) {
    const draft = drafts[item.id]!;
    if (
      isWithdrawn(item, draft) ||
      draft.decision === "skip" ||
      draft.decision === "undecided"
    ) {
      skipped.push(item);
      continue;
    }
    if (draft.decision === "reply") replies.push(item);
    else if (draft.decision === "fix") fixes.push(item);
    else if (draft.decision === "defer") deferred.push(item);
    else if (draft.decision === "discuss") discussed.push(item);
  }

  return (
    <article
      aria-labelledby="ws-triage-confirm"
      data-ws-triage-confirm=""
      className="min-w-0 max-w-3xl space-y-5"
    >
      <div>
        <h3
          id="ws-triage-confirm"
          className="m-0 text-[17px] font-semibold leading-[1.3] tracking-[-0.015em] text-foreground"
        >
          {counts.discuss > 0 ? "Send discussion notes" : "Confirm decisions"}
        </h3>
        {session.summary ? (
          <p className="m-0 mt-1 text-[13px] leading-[1.5] text-muted-foreground">
            <ThreadMentionText text={session.summary} />
          </p>
        ) : null}
        {counts.undecided > 0 && firstUndecided ? (
          <p className="m-0 mt-1.5 flex flex-wrap items-center gap-x-1 text-[13px] text-(--ws-needs-input-text)">
            {plural(counts.undecided, "item")} still undecided and will be
            skipped.{" "}
            <TextButton onClick={() => onJump(firstUndecided)}>
              Go to the first one
            </TextButton>
          </p>
        ) : null}
        {counts.discuss > 0 ? (
          <p className="m-0 mt-1.5 text-[13px] text-(--ws-needs-input-text)">
            {plural(counts.discuss, "item")}{" "}
            {counts.discuss === 1 ? "has" : "have"} a note for the agent.
            Sending notes pauses GitHub posts and code changes while keeping
            your other decisions.
          </p>
        ) : null}
        {session.submissionError ? (
          <InlineError className="mt-1.5 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">
            GitHub rejected a previous call: {session.submissionError}
          </InlineError>
        ) : null}
      </div>

      {discussed.length > 0 ? (
        <section
          aria-labelledby="ws-triage-confirm-discuss"
          className="space-y-2 border-t border-border/60 pt-4"
        >
          <SectionHeading variant="title" id="ws-triage-confirm-discuss">
            Notes to send
          </SectionHeading>
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {discussed.map((item) => {
              const draft = drafts[item.id]!;
              return (
                <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => onJump(item.id)}
                    className="block w-full cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="block text-[13px] font-medium text-foreground">
                      {item.title}
                    </span>
                    {draft.feedback.trim() ? (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {draft.feedback.trim()}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {replies.length > 0 ? (
        <section
          aria-labelledby="ws-triage-confirm-replies"
          className="space-y-2 border-t border-border/60 pt-4"
        >
          <SectionHeading variant="title" id="ws-triage-confirm-replies">
            Replies to post on GitHub
          </SectionHeading>
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {replies.map((item) => {
              const draft = drafts[item.id]!;
              const willResolve =
                canResolveItem(session, item) && draft.reply.resolveThread;
              const problem = replyBlockedReason(session, item, draft);
              const preview = stripInlineMarkdown(firstLine(draft.reply.body));
              return (
                <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => onJump(item.id)}
                    className="group block w-full cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <span className="text-[13px] font-medium text-foreground group-hover:underline">
                        {item.title}
                      </span>
                      <span
                        className={cn(
                          "text-xs",
                          willResolve
                            ? "font-medium text-(--ws-complete-text)"
                            : "text-muted-foreground",
                        )}
                      >
                        {willResolve ? "Resolves thread" : "Leaves thread open"}
                      </span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                      {item.source?.author ? (
                        <span>Replying to {item.source.author}</span>
                      ) : null}
                      <ItemLocationLine item={item} />
                    </span>
                    {preview ? (
                      <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-foreground/90">
                        {preview}
                      </span>
                    ) : null}
                    {problem ? (
                      <span className="mt-1 block text-xs text-(--ws-failed-text)">
                        {problem}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {fixes.length > 0 ? (
        <section
          aria-labelledby="ws-triage-confirm-fixes"
          className="space-y-2 border-t border-border/60 pt-4"
        >
          <SectionHeading variant="title" id="ws-triage-confirm-fixes">
            Items to fix in code
          </SectionHeading>
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {fixes.map((item) => (
              <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => onJump(item.id)}
                  className="group block w-full cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="block text-[13px] font-medium text-foreground group-hover:underline">
                    {item.title}
                  </span>
                  {item.location ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      <ItemLocationLine item={item} />
                      {item.location.line !== undefined
                        ? ` (${lineRangeLabel(item.location.line, item.location.startLine)})`
                        : ""}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {deferred.length > 0 ? (
        <section
          aria-labelledby="ws-triage-confirm-defer"
          className="space-y-2 border-t border-border/60 pt-4"
        >
          <SectionHeading variant="title" id="ws-triage-confirm-defer">
            Deferred as follow-ups
          </SectionHeading>
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {deferred.map((item) => (
              <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => onJump(item.id)}
                  className="group block w-full cursor-pointer rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="block text-[13px] font-medium text-foreground group-hover:underline">
                    {item.title}
                  </span>
                  <ItemLocationLine item={item} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {skipped.length > 0 ? (
        <section
          aria-labelledby="ws-triage-confirm-skip"
          className="space-y-1.5 border-t border-border/60 pt-4"
        >
          <SectionHeading variant="title" id="ws-triage-confirm-skip">
            Skipped
          </SectionHeading>
          <ul className="m-0 list-none space-y-1 p-0">
            {skipped.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onJump(item.id)}
                  className="block w-full cursor-pointer rounded text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
