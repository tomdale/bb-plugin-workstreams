import { QUESTION_CARD_CLASS } from "./question-presentation.tsx";
/**
 * The AskUserQuestion card, drawn above the composer where the recap card
 * goes, in the recap card's style.
 *
 * BB mounts a plugin's form only inside its pending-interaction shell, and
 * only that mount receives `submit`, `cancel`, and the host's answer
 * shortcuts. So the form stays mounted there and renders through a portal
 * into an anchor the `QuestionAnchor` composer banner provides; while it
 * does, styles.css hides the shell (it holds only the `ws-question-portaled`
 * marker). Without an anchor, as in a composer that shows no banners, the
 * form renders inside the shell as usual.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
  useComposer,
  useRpc,
  type PluginPendingInteractionProps,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { interactionPayloadSchema } from "../../server/questions/contracts.ts";
import {
  isPrApprovalPayload,
  isPrReviewPayload,
} from "../../server/questions/pending-contracts.ts";
import { QuestionForm } from "./question-form.tsx";
import { PrApprovalForm } from "../prApproval/PrApprovalForm.tsx";
import {
  PrReviewSurface,
  type PrReviewPending,
} from "../prReview/PrReviewCard.tsx";
import { useLiveReview } from "../prReview/active.ts";
import { usePrReviewSession } from "../prReview/store.ts";
import { QuestionComposerPickers } from "./QuestionComposerPickers.tsx";
import { usePendingQuestion, useRefreshPendingQuestion } from "./pending.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import {
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import type { RpcContract } from "../../server/contract.ts";
import type { JsonValue } from "@get-bb/plugin-sdk";

/** Banner anchors by thread; one composer per thread shows banners. */
const anchors = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
function setAnchor(threadId: string, node: HTMLElement | null) {
  if (node) anchors.set(threadId, node);
  else if (anchors.has(threadId)) anchors.delete(threadId);
  else return;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useAnchor(threadId: string): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => anchors.get(threadId) ?? null,
    () => null,
  );
}

/**
 * The composer banner that holds the card. It goes first in the stack, in
 * the recap card's place; the recap hides while a question is pending.
 *
 * A card outlives its turn so an interrupted question stays answerable. It
 * does not outlive the user writing their own message instead, which
 * supersedes the question; that send closes the card.
 *
 * Dismiss hides the card and leaves the question open, as a recap card's
 * dismissal does: Show question brings it back. Dismissing a live question
 * also ends the agent's wait, because BB blocks the composer's Send while a
 * native waiter holds the thread. The question is then recoverable: an answer
 * reaches the agent as a message, and the user's own message closes it.
 */
export function QuestionAnchor() {
  const composer = useComposer();
  const { scope } = composer;
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const pending = usePendingQuestion(threadId);
  const refreshPending = useRefreshPendingQuestion(threadId);
  const thread = useSidebarThread(threadId);
  const native = thread?.hasPendingInteraction === true;
  const [anchor, setAnchorElement] = useState<HTMLElement | null>(null);
  const rpc = useRpc<RpcContract>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setBusy(false);
    setError(null);
  }, [pending?.id]);
  useEffect(() => {
    // If BB drops the native pending interaction (for example, on plugin
    // reload) before a fresh realtime signal arrives, re-read `question_pending`
    // so the durable card switches straight into recoverable mode.
    if (!native && pending && !pending.recoverable) refreshPending();
  }, [native, pending, refreshPending]);
  const recover = async (
    value: Parameters<typeof rpc.call<"question_recover">>[1]["value"],
    dismiss: boolean,
  ) => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      await rpc.call("question_recover", {
        threadId: pending.threadId,
        id: pending.id,
        value,
        dismiss,
      });
      if (!dismiss) notifyThreadSubmitted(pending.threadId);
    } catch {
      setError("Couldn't send your answer.");
      setBusy(false);
    }
  };
  const recoverable = Boolean(pending?.recoverable) && !native;
  const showsCard = recoverable && !pending?.hidden;
  // A pull request review card opens with its first streamed finding and
  // stays this banner's one mounted card through finalization and recovery.
  const prReview: PrReviewPending | null =
    pending && isPrReviewPayload(pending.payload)
      ? (pending as PrReviewPending)
      : null;
  const activeReview = usePrReviewSession(threadId);
  const liveReview = useLiveReview(threadId);
  const showsReview = Boolean(
    threadId && (prReview || activeReview || liveReview),
  );
  useEffect(() => {
    if (!recoverable || !pending) return;
    // Only a recoverable question leaves the composer free to send: BB blocks
    // sending while a native waiter holds the thread, which is why dismissing
    // a live question ends the wait. A submission here is the user answering
    // the thread in their own words.
    return composer.onSubmitted(() => {
      void rpc
        .call("question_recover", {
          threadId: pending.threadId,
          id: pending.id,
          value: null,
          dismiss: true,
        })
        // A question resolved elsewhere simply closes on the next poll.
        .catch(() => undefined);
    });
  }, [composer, pending, rpc, recoverable]);
  const setHidden = (hidden: boolean) => {
    if (!pending) return;
    if (hidden) markWorkstreamsInteractionDismissed(pending.threadId);
    setError(null);
    void rpc
      .call("question_hide", {
        threadId: pending.threadId,
        id: pending.id,
        hidden,
      })
      .catch(() =>
        setError(
          hidden
            ? "Couldn't dismiss the question."
            : "Couldn't show the question.",
        ),
      );
  };
  const anchorRef = useCallback(
    (node: HTMLElement | null) => {
      setAnchorElement(node);
      if (!threadId) return;
      setAnchor(threadId, node);
      return () => setAnchor(threadId, null);
    },
    [threadId],
  );
  const isPrPending = pending ? isPrApprovalPayload(pending.payload) : false;
  return (
    <div ref={anchorRef} className="contents">
      <QuestionComposerPickers anchor={anchor} thread={thread} />
      {showsReview && threadId ? (
        <PrReviewSurface
          threadId={threadId}
          pending={prReview}
          anchor={anchor}
          expectAnchor
          native={native}
        />
      ) : null}
      {prReview ? null : showsCard && pending ? (
        isPrApprovalPayload(pending.payload) ? (
          <div
            className={cn(QUESTION_CARD_CLASS, "overflow-hidden")}
            role="region"
            aria-label="Pull request needs your approval"
            data-ws-pr-approval-card=""
          >
            <PrApprovalForm
              key={pending.id}
              persistenceKey={pending.id}
              pullRequests={pending.payload.pullRequests}
              summary={pending.payload.summary}
              disabled={busy}
              cancelDisabled={busy}
              onSubmit={(response) => void recover(response, false)}
              onCancel={() => setHidden(true)}
              error={error}
            />
          </div>
        ) : (
          <div
            className={QUESTION_CARD_CLASS}
            role="region"
            aria-label="Question needs your answer"
            data-ws-question-card=""
          >
            <QuestionForm
              key={pending.id}
              persistenceKey={pending.id}
              questions={
                "questions" in pending.payload ? pending.payload.questions : []
              }
              disabled={busy}
              cancelDisabled={busy}
              onSubmit={(answers) => void recover({ answers }, false)}
              onCancel={() => setHidden(true)}
              error={error}
            />
          </div>
        )
      ) : null}
      {pending?.hidden && !prReview ? (
        // Like Show recap: a zero-height anchor whose button floats over the
        // thread's bottom edge and takes no space of its own.
        <div className="relative mx-auto h-0 w-full max-w-4xl">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="absolute bottom-3 right-1 h-8 gap-2 rounded-full border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-md hover:bg-accent max-md:pointer-coarse:h-10"
            onClick={() => setHidden(false)}
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-current text-(--ws-needs-input-text)"
            />
            {isPrPending ? "Show PR review" : "Show question"}
          </Button>
          {error ? (
            <p role="alert" className="sr-only">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function QuestionInteraction({
  interaction,
  submit,
  cancel,
}: PluginPendingInteractionProps) {
  const parsed = useMemo(
    () => interactionPayloadSchema.safeParse(interaction.payload),
    [interaction.payload],
  );
  const anchor = useAnchor(interaction.threadId);
  const pending = usePendingQuestion(interaction.threadId);
  const rpc = useRpc<RpcContract>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(
    () => trackWorkstreamsInteraction(interaction.threadId),
    [interaction.threadId],
  );
  const handleCancel = () => {
    markWorkstreamsInteractionDismissed(interaction.threadId);
    setBusy(true);
    setError(null);
    void cancel()
      .catch(() => setError("Couldn't dismiss the question."))
      .finally(() => setBusy(false));
  };
  /** Dismiss hides the card and ends the wait; the question stays open (see QuestionAnchor). */
  const handleDismiss = () => {
    if (!pending) return handleCancel();
    markWorkstreamsInteractionDismissed(interaction.threadId);
    setError(null);
    void rpc
      .call("question_hide", {
        threadId: pending.threadId,
        id: pending.id,
        hidden: true,
      })
      .catch(() => setError("Couldn't dismiss the question."));
  };
  const alert = error ? (
    <p role="alert" className="mt-2 text-xs text-(--ws-failed-text)">
      {error}
    </p>
  ) : null;
  const body = parsed.success ? (
    <>
      <QuestionForm
        key={interaction.id}
        persistenceKey={
          typeof (interaction.payload as { durableId?: unknown }).durableId ===
          "string"
            ? (interaction.payload as { durableId: string }).durableId
            : undefined
        }
        questions={parsed.data.questions}
        disabled={busy}
        cancelDisabled={busy}
        onSubmit={(answers) => {
          setBusy(true);
          setError(null);
          void submit(
            JSON.parse(JSON.stringify({ answers })) as JsonValue,
          ).then(
            () => notifyThreadSubmitted(interaction.threadId),
            () => {
              setError("Couldn't send your answer.");
              setBusy(false);
            },
          );
        }}
        onCancel={handleDismiss}
        error={error}
      />
    </>
  ) : (
    <>
      <p className="text-[14px] text-muted-foreground max-md:pointer-coarse:text-base">
        This question could not be displayed.
      </p>
      {alert}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2"
        disabled={busy}
        onClick={handleCancel}
      >
        Dismiss
      </Button>
    </>
  );
  if (!anchor) return <div className="text-foreground">{body}</div>;
  return (
    <>
      <span className="ws-question-portaled" hidden />
      {pending?.hidden
        ? null
        : createPortal(
            <div
              className={QUESTION_CARD_CLASS}
              role="region"
              aria-label="Question needs your answer"
              data-ws-question-card=""
              // First in the composer stack, like the recap card it replaces.
              style={{ order: -1 }}
            >
              {body}
            </div>,
            anchor,
          )}
    </>
  );
}
