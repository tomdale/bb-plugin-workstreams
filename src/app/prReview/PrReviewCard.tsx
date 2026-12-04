/**
 * Where the pull request review card lives and how it talks to the server.
 *
 * The composer's question banner (`QuestionAnchor`) draws the card from the
 * first streamed finding on and keeps that one instance mounted while the
 * review moves from streaming to awaiting review to recoverable. When the
 * agent finalizes, BB mounts `PrReviewInteraction` in its pending-interaction
 * shell; it registers BB's `submit` and `cancel` with the bridge in
 * `active.ts` and leaves only the marker that hides the shell. A composer
 * without the banner gets the card inside the shell instead, and the Queue
 * draws it with `PrReviewQueueCard`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
} from "../../server/prReview/contracts.ts";
import { QUESTION_CARD_CLASS } from "../question/question-presentation.tsx";
import { useAnchor } from "../question/QuestionCard.tsx";
import { usePendingQuestion } from "../question/pending.ts";
import {
  registerLiveReview,
  useLiveReview,
  type LiveReview,
} from "./active.ts";
import { PrReviewForm, type SaveDraftInput } from "./PrReviewForm.tsx";
import { usePrReviewSession, usePublishPrReviewSession } from "./store.ts";
import { hostProvides } from "./ui.tsx";

type Pending = NonNullable<ReturnType<typeof usePendingQuestion>>;
export type PrReviewPending = Pending & { payload: PrReviewPayload };

const CARD_LABEL = "Pull request review needs your decisions";

/** The thread's environment, for opening files at the reviewed commit. */
function useEnvironmentId(threadId: string): string | null {
  // The host either always or never supplies the hook within a session.
  const state = hostProvides("experimental_useThread")
    ? // eslint-disable-next-line react-hooks/rules-of-hooks
      experimental_useThread(threadId)
    : null;
  return state?.status === "ready"
    ? ((state.thread as { environmentId?: string | null }).environmentId ??
        null)
    : null;
}

/** RPC-backed loaders and savers for one session's card. */
function useSessionIo(threadId: string, session: string | null) {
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

function ShowButton({
  onShow,
  error,
}: {
  onShow: () => void;
  error: string | null;
}) {
  return (
    <div className="relative mx-auto h-0 w-full max-w-4xl">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="absolute bottom-3 right-1 h-8 gap-2 rounded-full border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-md hover:bg-accent max-md:pointer-coarse:h-10" // slop-ok: 2 Matches QuestionCard and RecapCard restore pill
        onClick={onShow}
      >
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-current text-(--ws-needs-input-text)"
        />
        Show PR review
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
  /** BB's interaction callbacks when this mount received them itself. */
  directLive?: LiveReview | null;
  /** BB holds a native waiter for this thread (recovery is not available). */
  native?: boolean;
}

/**
 * The review card for a thread: the active streaming or awaiting session,
 * or the pending review's session. Rendered by the composer banner, or by
 * the interaction shell when the composer has no banner.
 */
export function PrReviewSurface({
  threadId,
  pending,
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
  const { rpc, loadCode, saveDraft } = useSessionIo(threadId, sessionId);
  const environmentId = useEnvironmentId(threadId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new interaction (or none) after a send means the agent took it.
  useEffect(() => setBusy(false), [live?.interactionId, pending?.id]);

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
    setError(null);
    const calls: Promise<unknown>[] = [saveDraft({ hidden })];
    if (pending)
      calls.push(
        rpc.call("question_hide", { threadId, id: pending.id, hidden }),
      );
    void Promise.all(calls).catch(() =>
      setError(
        hidden
          ? "Couldn't dismiss the pull request review."
          : "Couldn't show the pull request review.",
      ),
    );
  };

  if (!session) return null;
  if (
    session.status !== "streaming" &&
    session.status !== "awaiting_review" &&
    !pending
  )
    return null;
  if (session.hidden || pending?.hidden)
    return <ShowButton onShow={() => setHidden(false)} error={error} />;
  const streaming = session.status === "streaming" && !live && !recoverable;
  return (
    <div
      className={cn(QUESTION_CARD_CLASS, "overflow-hidden")}
      role="region"
      aria-label={CARD_LABEL}
      data-ws-pr-review-card=""
      style={{ order: -1 }}
    >
      <PrReviewForm
        key={session.session}
        session={session}
        streaming={streaming}
        submittable={Boolean(live) || recoverable}
        loadCode={loadCode}
        saveDraft={saveDraft}
        onSubmit={onSubmit}
        onDismiss={() => setHidden(true)}
        busy={busy}
        error={error}
        environmentId={environmentId}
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
  calls.current = { submit, cancel };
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
  const { rpc, loadCode, saveDraft } = useSessionIo(
    threadId,
    pending.payload.session,
  );
  const environmentId = useEnvironmentId(threadId);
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
