/**
 * Where the pull request review card lives and how it talks to the server.
 *
 * Inside a BB thread, `QuestionAnchor` owns one `PrReviewSurface` from the
 * first streamed finding on and portals it inline into the end of BB's
 * timeline column (`timelineHost.ts`), so the review scrolls naturally below
 * the agent's response instead of floating over thread content above the
 * composer. When the reader scrolls away from the inline review, a
 * zero-height jump button floats at the bottom edge of the thread.
 *
 * When the agent finalizes, BB mounts `PrReviewInteraction` in its
 * pending-interaction shell; it registers BB's `submit` and `cancel` with
 * the bridge in `active.ts` and leaves only the marker that hides the shell.
 * A surface without a thread timeline falls back to rendering docked in
 * place, and the Queue draws it with `PrReviewQueueCard`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  experimental_useThread,
  useRpc,
  type PluginPendingInteractionProps,
} from "@get-bb/plugin-sdk/app";
import type { JsonValue } from "@get-bb/plugin-sdk";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RpcContract } from "../../server/contract.ts";
import {
  prReviewPayloadSchema,
  type PrReviewPayload,
  type PrReviewResponse,
  type PrReviewSession,
  type PrReviewTarget,
} from "../../server/prReview/contracts.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { usePullRequestSelector } from "../pullRequests/store.ts";
import { findTrackedPullRequest } from "./pr-review-state.ts";
import { QUESTION_CARD_CLASS } from "../question/question-presentation.tsx";
import { useAnchor } from "../question/QuestionCard.tsx";
import { usePendingQuestion } from "../question/pending.ts";
import {
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import {
  registerLiveReview,
  useLiveReview,
  type LiveReview,
} from "./active.ts";
import { PrReviewForm, type SaveDraftInput } from "./PrReviewForm.tsx";
import { usePrReviewSession, usePublishPrReviewSession } from "./store.ts";
import { useTimelineReviewHost } from "./timelineHost.ts";
import { hostProvides } from "./ui.tsx";

type Pending = NonNullable<ReturnType<typeof usePendingQuestion>>;
export type PrReviewPending = Pending & { payload: PrReviewPayload };

const CARD_LABEL = "Pull request review needs your decisions";

/**
 * Inline timeline container for an active pull request review. Uses
 * `overflow-x-clip` rather than `overflow-hidden` so sticky code columns
 * still stick against BB's thread scroller, and pairs a neutral timeline
 * card surface with a quiet active-review border.
 */
export const INLINE_REVIEW_CARD_CLASS =
  "@container/question relative mx-auto my-3 w-full min-w-0 max-w-4xl overflow-x-clip rounded-lg border border-[color-mix(in_oklab,var(--ws-needs-input)_28%,var(--border))] bg-[color-mix(in_oklab,var(--foreground)_2.5%,var(--background))] px-4 py-3 text-foreground";

/** Live tracked pull request matching a review target, when tracked in Workstreams. */
export function useMatchingPullRequest(
  target: PrReviewTarget | null | undefined,
): TrackedPullRequest | null {
  const key = target
    ? `${target.repository}#${target.number}:${target.url ?? ""}`
    : "";
  return usePullRequestSelector(
    (state) => findTrackedPullRequest(state.items, target),
    key,
  );
}

/** The thread's environment, for opening files at the reviewed commit. */
export function usePrReviewEnvironmentId(threadId: string): string | null {
  // The host either always or never supplies the hook within a session.
  const state = hostProvides("experimental_useThread")
    ? // workstreams-allow-conditional-hook (session-constant host capability)
      experimental_useThread(threadId)
    : null;
  return state?.status === "ready"
    ? ((state.thread as { environmentId?: string | null }).environmentId ??
        null)
    : null;
}

/** RPC-backed loaders and savers for one session's card. */
export function usePrReviewSessionIo(threadId: string, session: string | null) {
  const rpc = useRpc<RpcContract>();
  const publish = usePublishPrReviewSession();
  const loadCode = useCallback(
    (findingId: string, path?: string) =>
      rpc.call("pr_review_code", {
        threadId,
        session: session ?? "",
        findingId,
        ...(path ? { path } : {}),
      }),
    [rpc, threadId, session],
  );
  const saveDraft = useCallback(
    async (input: SaveDraftInput & { hidden?: boolean }) => {
      if (!session) return;
      const result = await rpc.call("pr_review_save_draft", {
        threadId,
        session,
        ...input,
      });
      publish(result.session);
    },
    [rpc, threadId, session, publish],
  );
  return { rpc, loadCode, saveDraft };
}

function FloatingReviewButton({
  label,
  onClick,
  error,
}: {
  label: string;
  onClick: () => void;
  error?: string | null;
}) {
  return (
    <div className="relative mx-auto h-0 w-full max-w-4xl">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="absolute bottom-3 right-1 h-8 gap-2 rounded-full border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-md hover:bg-accent max-md:pointer-coarse:h-10" // slop-ok: 2 Matches QuestionCard and RecapCard restore pill
        onClick={onClick}
      >
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-current text-(--ws-needs-input-text)"
        />
        {label}
      </Button>
      {error ? (
        <p role="alert" className="sr-only">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface PrReviewSurfaceProps {
  threadId: string;
  /** The durable pending review, when the agent has finalized it. */
  pending: PrReviewPending | null;
  /** The composer banner element, used to resolve this pane's timeline column. */
  anchor?: HTMLElement | null;
  /** Wait for `anchor` to attach on mount before mounting the form, avoiding portal remounts. */
  expectAnchor?: boolean;
  /** BB's interaction callbacks when this mount received them itself. */
  directLive?: LiveReview | null;
  /** BB holds a native waiter for this thread (recovery is not available). */
  native?: boolean;
}

/**
 * The review card for a thread: the active streaming or awaiting session,
 * or the pending review's session. Portaled inline into the thread's
 * timeline column when available, with a docked fallback when mounted
 * outside a thread timeline scroller.
 */
export function PrReviewSurface({
  threadId,
  pending,
  anchor = null,
  expectAnchor = false,
  directLive = null,
  native = false,
}: PrReviewSurfaceProps) {
  const active = usePrReviewSession(threadId);
  const bridged = useLiveReview(threadId);
  const wanted =
    pending?.payload.session ?? directLive?.session ?? bridged?.session ?? null;
  const byId = usePrReviewSession(
    threadId,
    wanted && wanted !== active?.session ? wanted : null,
  );
  const session: PrReviewSession | null =
    wanted && active?.session !== wanted ? (byId ?? active) : (active ?? byId);
  const sessionId = session?.session ?? null;
  const live =
    directLive ?? (bridged && bridged.session === sessionId ? bridged : null);
  const recoverable =
    !live &&
    !native &&
    pending !== null &&
    pending.recoverable &&
    pending.payload.session === sessionId;
  const { rpc, loadCode, saveDraft } = usePrReviewSessionIo(
    threadId,
    sessionId,
  );
  const environmentId = usePrReviewEnvironmentId(threadId);
  const trackedPullRequest = useMatchingPullRequest(session?.pullRequest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollOnShowRef = useRef(false);

  // A new interaction (or none) after a send means the agent took it.
  const interactionKey = `${live?.interactionId ?? ""}:${pending?.id ?? ""}`;
  const [prevInteractionKey, setPrevInteractionKey] = useState(interactionKey);
  if (prevInteractionKey !== interactionKey) {
    setPrevInteractionKey(interactionKey);
    setBusy(false);
  }

  const hasOpenSession = Boolean(
    session &&
    (session.status === "streaming" ||
      session.status === "awaiting_review" ||
      pending),
  );
  const isHidden = Boolean(session?.hidden || pending?.hidden);
  const timeline = useTimelineReviewHost(anchor, hasOpenSession && !isHidden);

  useEffect(() => {
    if (!timeline.target || !scrollOnShowRef.current) return;
    scrollOnShowRef.current = false;
    timeline.scrollToReview("smooth");
  }, [timeline]);

  const onSubmit = (response: PrReviewResponse) => {
    setBusy(true);
    setError(null);
    const value = JSON.parse(JSON.stringify(response)) as JsonValue;
    const sent = live
      ? live.submit(value)
      : recoverable && pending
        ? rpc
            .call("question_recover", {
              threadId,
              id: pending.id,
              value: response,
              dismiss: false,
            })
            .then(() => undefined)
        : Promise.reject(new Error("No review is waiting."));
    sent.then(
      () => {
        if (!live) setBusy(false);
        notifyThreadSubmitted(threadId, { preserveComposerDraft: true });
      },
      () => {
        setError(
          response.outcome === "discuss"
            ? "Couldn't send your notes."
            : "Couldn't submit your review.",
        );
        setBusy(false);
      },
    );
  };

  const setHidden = (hidden: boolean) => {
    if (hidden) markWorkstreamsInteractionDismissed(threadId);
    setError(null);
    if (!hidden) scrollOnShowRef.current = true;
    const calls: Promise<unknown>[] = [saveDraft({ hidden })];
    if (pending)
      calls.push(
        rpc.call("question_hide", { threadId, id: pending.id, hidden }),
      );
    void Promise.all(calls).catch(() => {
      scrollOnShowRef.current = false;
      setError(
        hidden
          ? "Couldn't dismiss the pull request review."
          : "Couldn't show the pull request review.",
      );
    });
  };

  if (!session || !hasOpenSession) return null;
  if (isHidden) {
    return (
      <FloatingReviewButton
        label="Show PR review"
        onClick={() => setHidden(false)}
        error={error}
      />
    );
  }
  if (expectAnchor && !timeline.resolved) return null;

  const streaming = session.status === "streaming" && !live && !recoverable;
  const submittable = Boolean(live) || recoverable;

  if (timeline.target) {
    return (
      <>
        {createPortal(
          <div
            className={INLINE_REVIEW_CARD_CLASS}
            role="region"
            aria-label={CARD_LABEL}
            data-ws-pr-review-card=""
            data-ws-pr-review-placement="timeline"
          >
            <PrReviewForm
              key={session.session}
              session={session}
              streaming={streaming}
              submittable={submittable}
              loadCode={loadCode}
              saveDraft={saveDraft}
              onSubmit={onSubmit}
              onDismiss={() => setHidden(true)}
              busy={busy}
              error={error}
              environmentId={environmentId}
              trackedPullRequest={trackedPullRequest}
              layout="inline"
              onStepChange={timeline.revealTopIfClipped}
            />
          </div>,
          timeline.target,
        )}
        {!timeline.inView ? (
          <FloatingReviewButton
            label="Jump to PR review"
            onClick={() => timeline.scrollToReview()}
          />
        ) : null}
      </>
    );
  }

  return (
    <div
      className={cn(QUESTION_CARD_CLASS, "overflow-hidden")}
      role="region"
      aria-label={CARD_LABEL}
      data-ws-pr-review-card=""
      data-ws-pr-review-placement="docked"
      style={{ order: -1 }}
    >
      <PrReviewForm
        key={session.session}
        session={session}
        streaming={streaming}
        submittable={submittable}
        loadCode={loadCode}
        saveDraft={saveDraft}
        onSubmit={onSubmit}
        onDismiss={() => setHidden(true)}
        busy={busy}
        error={error}
        environmentId={environmentId}
        trackedPullRequest={trackedPullRequest}
        layout="docked"
      />
    </div>
  );
}

/** Pending-interaction renderer for RequestPullRequestReviewApproval. */
export function PrReviewInteraction({
  interaction,
  submit,
  cancel,
}: PluginPendingInteractionProps) {
  const parsed = useMemo(
    () => prReviewPayloadSchema.safeParse(interaction.payload),
    [interaction.payload],
  );
  const threadId = interaction.threadId;
  const anchor = useAnchor(threadId);
  const pending = usePendingQuestion(threadId);
  const calls = useRef({ submit, cancel });
  useEffect(() => {
    calls.current = { submit, cancel };
  });
  const session = parsed.success ? parsed.data.session : null;
  const live = useMemo<LiveReview | null>(
    () =>
      session
        ? {
            interactionId: interaction.id,
            session,
            submit: (value) => calls.current.submit(value),
            cancel: () => calls.current.cancel(),
          }
        : null,
    [interaction.id, session],
  );
  useLayoutEffect(() => trackWorkstreamsInteraction(threadId), [threadId]);
  useEffect(
    () => (live ? registerLiveReview(threadId, live) : undefined),
    [threadId, live],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!parsed.success) {
    return (
      <div className="text-foreground">
        <p className="text-[14px] text-muted-foreground max-md:pointer-coarse:text-base">
          This pull request review could not be displayed.
        </p>
        {error ? (
          <p role="alert" className="mt-2 text-xs text-(--ws-failed-text)">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={busy}
          onClick={() => {
            markWorkstreamsInteractionDismissed(threadId);
            setBusy(true);
            setError(null);
            void cancel()
              .catch(() =>
                setError("Couldn't dismiss the pull request review."),
              )
              .finally(() => setBusy(false));
          }}
        >
          Dismiss
        </Button>
      </div>
    );
  }
  // The composer banner draws the card; the shell keeps only its marker.
  if (anchor) return <span className="ws-question-portaled" hidden />;
  const prPending =
    pending &&
    pending.payload &&
    "kind" in pending.payload &&
    pending.payload.kind === "pull-request-review"
      ? (pending as PrReviewPending)
      : null;
  return (
    <div className="text-foreground">
      <PrReviewSurface
        threadId={threadId}
        pending={prPending}
        directLive={live}
      />
    </div>
  );
}

/** The review card in the Queue, answered through the durable question. */
export function PrReviewQueueCard({
  pending,
  onAnswered,
}: {
  pending: PrReviewPending;
  onAnswered: (dismissed: boolean) => void;
}) {
  const threadId = pending.threadId;
  const session = usePrReviewSession(threadId, pending.payload.session);
  const { rpc, loadCode, saveDraft } = usePrReviewSessionIo(
    threadId,
    pending.payload.session,
  );
  const environmentId = usePrReviewEnvironmentId(threadId);
  const trackedPullRequest = useMatchingPullRequest(
    session?.pullRequest ?? pending.payload.pullRequest,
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
          ? "Couldn't dismiss the pull request review."
          : "Couldn't submit your review.",
      );
      setBusy(false);
    }
  };
  return (
    <section data-queue-question role="region" aria-label={CARD_LABEL}>
      {session ? (
        <PrReviewForm
          key={session.session}
          session={session}
          streaming={false}
          submittable
          loadCode={loadCode}
          saveDraft={saveDraft}
          onSubmit={(response) =>
            void settle(false, () =>
              rpc.call("question_answer", {
                threadId,
                id: pending.id,
                value: response,
              }),
            )
          }
          onDismiss={() =>
            void settle(true, () =>
              rpc.call("question_hide", {
                threadId,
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
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">
          Loading the review for {pending.payload.pullRequest.repository}#
          {pending.payload.pullRequest.number}
        </p>
      )}
    </section>
  );
}
