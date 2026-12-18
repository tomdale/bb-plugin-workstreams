/**
 * Hosts the review triage card inside BB's pending interaction shell, inline
 * enhanced response, standalone timeline fallback, and Workstreams Queue.
 */
import { useCallback, useLayoutEffect, useState } from "react";
import {
  useRpc,
  type PluginPendingInteractionProps,
} from "@get-bb/plugin-sdk/app";
import type { JsonValue } from "@get-bb/plugin-sdk";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { InlineError } from "../primitives/index.ts";
import type { RpcContract } from "../../server/contract.ts";
import {
  reviewTriagePayloadSchema,
  type ReviewTriagePayload,
  type ReviewTriageResponse,
  type ReviewTriageSession,
} from "../../server/reviewTriage/contracts.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { usePullRequestSelector } from "../pullRequests/store.ts";
import { usePrReviewEnvironmentId } from "../prReview/PrReviewCard.tsx";
import { findTrackedPullRequest } from "../prReview/pr-review-state.ts";
import { QUESTION_CARD_CLASS } from "../question/question-presentation.tsx";
import type { usePendingQuestion } from "../question/pending.ts";
import {
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import {
  ReviewTriageForm,
  type SaveTriageDraftInput,
} from "./ReviewTriageForm.tsx";
import {
  usePublishReviewTriageSession,
  useReviewTriageSession,
} from "./store.ts";

type Pending = NonNullable<ReturnType<typeof usePendingQuestion>>;
export type ReviewTriagePending = Pending & { payload: ReviewTriagePayload };

export function useMatchingTriagePullRequest(
  target: ReviewTriageSession["pullRequest"],
): TrackedPullRequest | null {
  const key = target
    ? `${target.repository}#${target.number}:${target.url ?? ""}`
    : "";
  return usePullRequestSelector(
    (state) =>
      target
        ? findTrackedPullRequest(state.items, {
            repository: target.repository,
            number: target.number,
            headSha: target.headSha ?? "0000000",
            ...(target.url ? { url: target.url } : {}),
          })
        : null,
    key,
  );
}

export function useReviewTriageSessionIo(
  threadId: string,
  session: string | null,
) {
  const rpc = useRpc<RpcContract>();
  const publish = usePublishReviewTriageSession();

  const loadCode = useCallback(
    (itemId: string, path?: string) =>
      rpc.call("review_triage_code", {
        threadId,
        session: session ?? "",
        itemId,
        ...(path ? { path } : {}),
      }),
    [rpc, threadId, session],
  );

  const saveDraft = useCallback(
    async (input: SaveTriageDraftInput & { hidden?: boolean }) => {
      if (!session) return;
      const result = await rpc.call("review_triage_save_draft", {
        threadId,
        session,
        ...input,
      });
      publish(result.session);
    },
    [publish, rpc, session, threadId],
  );

  return { loadCode, saveDraft };
}

/** Pending interaction slot renderer for `review-triage`. */
export function ReviewTriageInteraction({
  interaction,
  submit,
  cancel,
}: PluginPendingInteractionProps) {
  const threadId = interaction.threadId;
  const parsed = reviewTriagePayloadSchema.safeParse(interaction.payload);
  const payload = parsed.success ? parsed.data : null;
  const session = useReviewTriageSession(threadId, payload?.session ?? null);
  const environmentId = usePrReviewEnvironmentId(threadId);
  const trackedPullRequest = useMatchingTriagePullRequest(
    session?.pullRequest ?? payload?.pullRequest,
  );
  const { loadCode, saveDraft } = useReviewTriageSessionIo(
    threadId,
    payload?.session ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => trackWorkstreamsInteraction(threadId), [threadId]);

  const handleDismiss = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    markWorkstreamsInteractionDismissed(threadId);
    void cancel().catch(() => {
      setError("Couldn't dismiss the triage card.");
      setBusy(false);
    });
  };

  if (!payload) {
    return (
      <section
        className={QUESTION_CARD_CLASS}
        aria-label="Review triage unavailable"
      >
        <p className="text-[14px] text-muted-foreground max-md:pointer-coarse:text-base">
          This review triage card could not be displayed.
        </p>
        {error ? <InlineError className="mt-2">{error}</InlineError> : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={busy}
          onClick={handleDismiss}
        >
          Dismiss
        </Button>
      </section>
    );
  }

  const handleSubmit = (response: ReviewTriageResponse) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void submit(response as unknown as JsonValue)
      .then(() => {
        notifyThreadSubmitted(threadId, { preserveComposerDraft: true });
      })
      .catch(() => {
        setError("Couldn't send your triage decisions.");
        setBusy(false);
      });
  };

  if (!session) {
    return (
      <section
        className={QUESTION_CARD_CLASS}
        aria-label="Review triage loading"
      >
        <div
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Icon name="Spinner" className="size-3.5 animate-spin" aria-hidden />
          Loading triage items…
        </div>
      </section>
    );
  }

  return (
    <section
      className={QUESTION_CARD_CLASS}
      aria-label="Review triage needs your decisions"
    >
      <ReviewTriageForm
        session={session}
        submittable
        loadCode={loadCode}
        saveDraft={saveDraft}
        onSubmit={handleSubmit}
        onDismiss={handleDismiss}
        busy={busy}
        error={error}
        environmentId={environmentId}
        trackedPullRequest={trackedPullRequest}
        layout="docked"
      />
    </section>
  );
}

/** Queue card renderer for `review-triage`. */
export function ReviewTriageQueueCard({
  pending,
  onAnswered,
}: {
  pending: ReviewTriagePending;
  onAnswered: (dismissed: boolean) => void;
}) {
  const rpc = useRpc<RpcContract>();
  const session = useReviewTriageSession(
    pending.threadId,
    pending.payload.session,
  );
  const environmentId = usePrReviewEnvironmentId(pending.threadId);
  const trackedPullRequest = useMatchingTriagePullRequest(
    session?.pullRequest ?? pending.payload.pullRequest,
  );
  const { loadCode, saveDraft } = useReviewTriageSessionIo(
    pending.threadId,
    pending.payload.session,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const settle = async (dismissed: boolean, call: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await call();
      onAnswered(dismissed);
    } catch {
      setError(
        dismissed
          ? "Couldn't dismiss the triage card."
          : "Couldn't send your triage decisions.",
      );
      setBusy(false);
    }
  };

  if (!session) {
    return (
      <section data-queue-question aria-label="Review triage loading">
        <div
          role="status"
          className="flex items-center gap-2 py-2 text-xs text-muted-foreground"
        >
          <Icon name="Spinner" className="size-3.5 animate-spin" aria-hidden />
          Loading triage items…
        </div>
      </section>
    );
  }

  return (
    <section
      data-queue-question
      aria-label="Review triage needs your decisions"
    >
      <ReviewTriageForm
        session={session}
        submittable
        loadCode={loadCode}
        saveDraft={saveDraft}
        onSubmit={(response) =>
          void settle(false, () =>
            rpc.call("question_answer", {
              threadId: pending.threadId,
              id: pending.id,
              value: response,
            }),
          )
        }
        onDismiss={() =>
          void settle(true, () =>
            rpc.call("question_hide", {
              threadId: pending.threadId,
              id: pending.id,
              hidden: true,
            }),
          )
        }
        busy={busy}
        error={error}
        environmentId={environmentId}
        trackedPullRequest={trackedPullRequest}
        layout="docked"
      />
    </section>
  );
}
