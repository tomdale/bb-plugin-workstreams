import { useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import {
  isPrApprovalPayload,
  isPrReviewPayload,
  isReviewTriagePayload,
} from "../../server/questions/pending-contracts.ts";
import type { usePendingQuestion } from "./pending.ts";
import { QuestionForm } from "./question-form.tsx";
import { PrApprovalForm } from "../prApproval/PrApprovalForm.tsx";
import {
  PrReviewQueueCard,
  type PrReviewPending,
} from "../prReview/PrReviewCard.tsx";
import {
  ReviewTriageQueueCard,
  type ReviewTriagePending,
} from "../reviewTriage/ReviewTriageCard.tsx";

type Pending = NonNullable<ReturnType<typeof usePendingQuestion>>;

export function QueueQuestion({
  pending,
  projectId,
  onAnswered,
}: {
  pending: Pending;
  projectId: string;
  onAnswered: (dismissed: boolean) => void;
}) {
  const rpc = useRpc<RpcContract>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isPr = isPrApprovalPayload(pending.payload);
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
          ? isPr
            ? "Couldn't dismiss the pull request review."
            : "Couldn't dismiss the question."
          : isPr
            ? "Couldn't submit your review."
            : "Couldn't send your answer.",
      );
      setBusy(false);
    }
  };
  const answer = (
    value: Parameters<typeof rpc.call<"question_answer">>[1]["value"],
  ) =>
    settle(false, () =>
      rpc.call("question_answer", {
        threadId: pending.threadId,
        id: pending.id,
        value,
      }),
    );
  // Dismissing hides the card, ends a live question's wait, and leaves the
  // question open, as the thread's own card does.
  const dismiss = () =>
    settle(true, () =>
      rpc.call("question_hide", {
        threadId: pending.threadId,
        id: pending.id,
        hidden: true,
      }),
    );
  if (isReviewTriagePayload(pending.payload)) {
    return (
      <ReviewTriageQueueCard
        pending={pending as ReviewTriagePending}
        onAnswered={onAnswered}
      />
    );
  }
  if (isPrReviewPayload(pending.payload)) {
    return (
      <PrReviewQueueCard
        pending={pending as PrReviewPending}
        onAnswered={onAnswered}
      />
    );
  }
  if (isPrApprovalPayload(pending.payload)) {
    return (
      <section
        data-queue-question
        aria-label="Pull request needs your approval"
      >
        <PrApprovalForm
          persistenceKey={pending.id}
          projectId={projectId}
          pullRequests={pending.payload.pullRequests}
          summary={pending.payload.summary}
          disabled={busy}
          cancelDisabled={busy}
          error={error}
          onSubmit={(response) => void answer(response)}
          onCancel={() => void dismiss()}
        />
      </section>
    );
  }
  return (
    <section data-queue-question aria-label="Question needs your answer">
      <QuestionForm
        persistenceKey={pending.id}
        projectId={projectId}
        questions={pending.payload.questions}
        disabled={busy}
        cancelDisabled={busy}
        error={error}
        onSubmit={(answers) => void answer({ answers })}
        onCancel={() => void dismiss()}
      />
    </section>
  );
}
