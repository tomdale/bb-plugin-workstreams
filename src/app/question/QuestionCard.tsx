import { QUESTION_CARD_CLASS } from "./question-presentation.tsx";
/**
 * Coordinates interactive question, PR approval, and PR review forms for a
 * thread.
 *
 * When a turn has an enhanced response, `PostTurnDocuments` embeds the form inline
 * inside the brief itself (`EnhancedResponseInlineForm`). `QuestionAnchor` handles the
 * remaining states cleanly:
 * - Suppresses mid-turn popups while the thread is still running.
 * - Shows a quiet inline composing placeholder ("Preparing response… · Show now")
 *   at the end of the timeline while the enhanced response generates.
 * - Falls back to rendering the inline form at the end of the timeline when
 *   enhanced responses are off, skipped, or failed (or when the user clicks Show now).
 * - Renders a floating restore pill when the user explicitly dismissed a form.
 * - Keeps `QuestionInteraction` for any pre-reload native BB interaction.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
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
import { interactionPayloadSchema } from "../../server/questions/contracts.ts";
import { isPrReviewPayload } from "../../server/questions/pending-contracts.ts";
import {
  isEnhancedResponseDocument,
  validateDocument,
} from "../../domain/postTurn/document.ts";
import { parseAssistantRowId } from "../../domain/postTurn/message.ts";
import { QuestionForm } from "./question-form.tsx";
import {
  PrReviewSurface,
  type PrReviewPending,
} from "../prReview/PrReviewCard.tsx";
import { useLiveReview } from "../prReview/active.ts";
import { usePrReviewSession } from "../prReview/store.ts";
import { useTimelineReviewHost } from "../prReview/timelineHost.ts";
import { QuestionComposerPickers } from "./QuestionComposerPickers.tsx";
import { usePendingQuestion, useRefreshPendingQuestion } from "./pending.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import {
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  registerThreadComposerDraft,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import {
  markShowFormNow,
  threadPane,
  requestPresentationRefresh,
  setStandaloneFormFocused,
  setThreadPresentationStatus,
  useIsEnhancedResponseHostingForm,
  useIsShownNow,
  useThreadPresentationStatus,
} from "../postTurn/enhancedResponseFormState.ts";
import {
  EnhancedResponseComposingPlaceholder,
  EnhancedResponseInlineForm,
  inlineFormKindOf,
  restoreButtonLabel,
} from "../postTurn/EnhancedResponseInlineForm.tsx";
import type { RpcContract } from "../../server/contract.ts";
import type { JsonValue } from "@get-bb/plugin-sdk";

/**
 * Brief grace window right after `isRunning` flips `true -> false` while
 * waiting for `thread.idle`'s first `presentations` status update to arrive.
 */
const POST_IDLE_GRACE_MS = 1_500;
/**
 * Safety timeout if the server reports a stored brief for this turn yet no
 * matching timeline row mounted in the DOM (for example, changed row markup).
 */
const ENHANCED_RESPONSE_MOUNT_TIMEOUT_MS = 1_000;

const anchors = new Map<HTMLElement, string>();
const listeners = new Set<() => void>();
function notifyAnchors() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useAnchor(
  threadId: string,
  interaction?: HTMLElement | null,
): HTMLElement | null {
  const anchor = useSyncExternalStore(
    subscribe,
    () => {
      if (interaction === null) return null;
      const pane = threadPane(interaction ?? null);
      let match: HTMLElement | null = null;
      for (const [node, id] of anchors) {
        if (
          id !== threadId ||
          !node.isConnected ||
          (interaction && threadPane(node) !== pane)
        )
          continue;
        if (match) return null;
        match = node;
      }
      return match;
    },
    () => null,
  );
  useEffect(() => {
    if (!interaction) return;
    // BB can detach or move a slot's container without unmounting the slot.
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of [...record.removedNodes, ...record.addedNodes]) {
          if (!(node instanceof Element)) continue;
          if (
            node.contains(interaction) ||
            [...anchors.keys()].some((anchor) => node.contains(anchor))
          ) {
            notifyAnchors();
            return;
          }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [interaction]);
  return anchor;
}

/**
 * Composer banner anchor for interactive forms. Yields to `PostTurnDocuments`
 * whenever the form's enhanced response is mounted in the timeline, renders the calm
 * composing placeholder while the brief generates, and falls back to rendering
 * the inline form at the end of the timeline when no brief is produced.
 */
export function QuestionAnchor() {
  const composer = useComposer();
  const composerRef = useRef(composer);
  useEffect(() => {
    composerRef.current = composer;
  });
  const { scope } = composer;
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const pending = usePendingQuestion(threadId);
  const refreshPending = useRefreshPendingQuestion(threadId);
  const thread = useSidebarThread(threadId);
  const native = thread?.hasPendingInteraction === true;
  const isRunning = composer.isRunning || thread?.status === "active";
  const [anchor, setAnchorElement] = useState<HTMLElement | null>(null);
  const rpc = useRpc<RpcContract>();
  const [error, setError] = useState<string | null>(null);

  const activeReview = usePrReviewSession(threadId);
  const liveReview = useLiveReview(threadId);
  const prReview: PrReviewPending | null =
    pending && isPrReviewPayload(pending.payload)
      ? (pending as PrReviewPending)
      : null;

  const hasOpenReviewSession = Boolean(
    activeReview &&
    (activeReview.status === "streaming" ||
      activeReview.status === "awaiting_review"),
  );
  const activeFormId =
    pending?.id ?? (hasOpenReviewSession ? activeReview!.session : null);

  const enhancedResponseStatus = useThreadPresentationStatus(threadId);
  const isEnhancedResponseHosting = useIsEnhancedResponseHostingForm(
    threadId,
    activeFormId,
    anchor,
  );
  const shownNow = useIsShownNow(activeFormId);

  // Legacy native interactions (for example, open across a plugin reload
  // before durable-only forms) keep using the native bridge path.
  const isLegacyNativeReview = Boolean(
    threadId && (liveReview || (native && prReview && !prReview.recoverable)),
  );
  const isLegacyNativeCard = Boolean(native && pending);

  const [prevPendingId, setPrevPendingId] = useState(pending?.id);
  if (prevPendingId !== pending?.id) {
    setPrevPendingId(pending?.id);
    setError(null);
  }

  useEffect(() => {
    if (!native && pending && !pending.recoverable) refreshPending();
  }, [native, pending, refreshPending]);

  // Track running -> idle transition so we hold for a brief grace period until
  // `presentations` reports whether composition started or skipped.
  const [prevRunning, setPrevRunning] = useState(isRunning);
  const [inPostIdleGrace, setInPostIdleGrace] = useState(false);
  if (prevRunning !== isRunning) {
    setPrevRunning(isRunning);
    if (!threadId || isRunning) {
      setInPostIdleGrace(false);
    } else if (activeFormId && enhancedResponseStatus.enabled) {
      setInPostIdleGrace(true);
    }
  }
  if (
    inPostIdleGrace &&
    (isEnhancedResponseHosting || !enhancedResponseStatus.enabled || !threadId)
  ) {
    setInPostIdleGrace(false);
  }
  useEffect(() => {
    if (!inPostIdleGrace || !threadId) return;
    void requestPresentationRefresh(threadId);
    const timer = setTimeout(
      () => setInPostIdleGrace(false),
      POST_IDLE_GRACE_MS,
    );
    return () => clearTimeout(timer);
  }, [inPostIdleGrace, threadId]);

  // Ensure presentation status is loaded even when PostTurnDocuments has no
  // assistant rows to scan (for example, a tool-only turn or isolated mount).
  const needsStatusProbe = Boolean(
    threadId &&
    activeFormId &&
    !isRunning &&
    !enhancedResponseStatus.loaded &&
    !isLegacyNativeCard &&
    !isLegacyNativeReview,
  );
  useEffect(() => {
    if (!needsStatusProbe || !threadId) return;
    let cancelled = false;
    void rpc.call("presentations", { threadId }).then(
      (result) => {
        if (cancelled) return;
        const enhancedResponseTurnIds = new Set<string>();
        if (result?.enabled) {
          for (const entry of result.items ?? []) {
            const valid = validateDocument(entry.document);
            if (valid.ok && isEnhancedResponseDocument(valid.document)) {
              const parsed = parseAssistantRowId(entry.messageId);
              if (parsed) enhancedResponseTurnIds.add(parsed.turnId);
            }
          }
        }
        setThreadPresentationStatus(threadId, {
          enabled: Boolean(result?.enabled),
          checking: Boolean(result?.checking),
          pendingTurnIds: result?.enabled ? (result.pendingTurns ?? []) : [],
          enhancedResponseTurnIds,
        });
      },
      () => {
        if (cancelled) return;
        setThreadPresentationStatus(threadId, {
          enabled: false,
          checking: false,
          pendingTurnIds: [],
          enhancedResponseTurnIds: [],
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [needsStatusProbe, rpc, threadId]);

  const enhancedResponseStoredForTurn = Boolean(
    enhancedResponseStatus.enabled &&
    (pending?.turnId
      ? enhancedResponseStatus.enhancedResponseTurnIds.has(pending.turnId)
      : enhancedResponseStatus.enhancedResponseTurnIds.size > 0),
  );
  const [enhancedResponseMountTimedOut, setEnhancedResponseMountTimedOut] =
    useState(false);
  const waitingForEnhancedResponseMount = Boolean(
    enhancedResponseStoredForTurn && !isEnhancedResponseHosting && !isRunning,
  );
  if (!waitingForEnhancedResponseMount && enhancedResponseMountTimedOut) {
    setEnhancedResponseMountTimedOut(false);
  }
  useEffect(() => {
    if (!waitingForEnhancedResponseMount) return;
    const timer = setTimeout(
      () => setEnhancedResponseMountTimedOut(true),
      ENHANCED_RESPONSE_MOUNT_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [waitingForEnhancedResponseMount, activeFormId]);

  const hasForm = Boolean(pending || hasOpenReviewSession);
  const isHidden = Boolean(
    pending?.hidden ||
    (!pending && hasOpenReviewSession && activeReview?.hidden),
  );
  const formKind = pending
    ? inlineFormKindOf(pending.payload)
    : "pull_request_review";

  const pendingTurnComposing = Boolean(
    enhancedResponseStatus.enabled &&
    (pending?.turnId
      ? enhancedResponseStatus.pendingTurnIds.has(pending.turnId)
      : enhancedResponseStatus.pendingTurnIds.size > 0),
  );

  const shouldRenderManaged = Boolean(
    threadId &&
    hasForm &&
    !isHidden &&
    !isRunning &&
    !isLegacyNativeCard &&
    !isLegacyNativeReview &&
    !isEnhancedResponseHosting,
  );

  const waitingForEnhancedResponse = Boolean(
    shouldRenderManaged &&
    !shownNow &&
    enhancedResponseStatus.enabled &&
    (!enhancedResponseStatus.loaded ||
      enhancedResponseStatus.checking ||
      pendingTurnComposing ||
      inPostIdleGrace ||
      (enhancedResponseStoredForTurn && !enhancedResponseMountTimedOut)),
  );

  const showsStandalone = shouldRenderManaged && !waitingForEnhancedResponse;
  const needsTimeline = waitingForEnhancedResponse || showsStandalone;
  const timeline = useTimelineReviewHost(anchor, needsTimeline);

  useEffect(() => {
    if (!threadId) return;
    return registerThreadComposerDraft(threadId, () => {
      if (anchor?.closest("[data-inline-message-editor-frame]")) return false;
      const current = composerRef.current;
      return !current.isEmpty || current.attachmentCount > 0;
    });
  }, [anchor, threadId]);

  // If the user submits their own message in the unlocked composer while a
  // durable question is open, clear it right away on the client too (the
  // server's `onDispatch` also supersedes it).
  useEffect(() => {
    if (!pending || !pending.recoverable || isLegacyNativeCard) return;
    return composer.onSubmitted(() => {
      void rpc
        .call("question_recover", {
          threadId: pending.threadId,
          id: pending.id,
          value: null,
          dismiss: true,
        })
        .catch(() => undefined);
    });
  }, [composer, pending, rpc, isLegacyNativeCard]);

  const restoreHidden = () => {
    setError(null);
    const calls: Promise<unknown>[] = [];
    if (pending) {
      calls.push(
        rpc.call("question_hide", {
          threadId: pending.threadId,
          id: pending.id,
          hidden: false,
        }),
      );
    }
    if (
      threadId &&
      activeReview &&
      (pending ? isPrReviewPayload(pending.payload) : hasOpenReviewSession)
    ) {
      calls.push(
        rpc.call("pr_review_save_draft", {
          threadId,
          session: activeReview.session,
          hidden: false,
        }),
      );
    }
    if (calls.length === 0) return;
    void Promise.all(calls).catch(() =>
      setError(
        formKind === "question"
          ? "Couldn't show the question."
          : "Couldn't show the pull request review.",
      ),
    );
  };

  const anchorRef = useCallback(
    (node: HTMLElement | null) => {
      setAnchorElement(node);
      if (!threadId || !node) return;
      anchors.set(node, threadId);
      notifyAnchors();
      return () => {
        anchors.delete(node);
        notifyAnchors();
      };
    },
    [threadId],
  );

  const handleFocusWithinChange = useCallback(
    (focused: boolean) => {
      if (activeFormId && anchor)
        setStandaloneFormFocused(activeFormId, anchor, focused);
    },
    [activeFormId, anchor],
  );

  const handleShowNow = useCallback(() => {
    if (activeFormId) markShowFormNow(activeFormId);
  }, [activeFormId]);

  const managedContent = waitingForEnhancedResponse ? (
    <EnhancedResponseComposingPlaceholder
      kind={formKind}
      onShowNow={handleShowNow}
    />
  ) : showsStandalone && threadId ? (
    <EnhancedResponseInlineForm
      threadId={threadId}
      pending={pending}
      prReviewSession={pending ? null : activeReview}
      variant="standalone"
      docked={!timeline.target}
      onStepChange={timeline.revealTopIfClipped}
      onFocusWithinChange={handleFocusWithinChange}
    />
  ) : null;

  return (
    <div ref={anchorRef} className="contents">
      <QuestionComposerPickers anchor={anchor} thread={thread} />
      {isLegacyNativeReview && threadId ? (
        <PrReviewSurface
          threadId={threadId}
          pending={prReview}
          anchor={anchor}
          expectAnchor
          native={native}
        />
      ) : null}
      {managedContent
        ? timeline.target
          ? createPortal(managedContent, timeline.target)
          : timeline.resolved
            ? managedContent
            : null
        : null}
      {hasForm && isHidden && !isRunning && !isLegacyNativeReview ? (
        // Like Show recap: a zero-height anchor whose button floats over the
        // thread's bottom edge and takes no space of its own.
        <div className="relative mx-auto h-0 w-full max-w-4xl">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="absolute bottom-3 right-1 h-8 gap-2 rounded-full border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-md hover:bg-accent max-md:pointer-coarse:h-10"
            onClick={restoreHidden}
          >
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-current text-(--ws-needs-input-text)"
            />
            {restoreButtonLabel(formKind)}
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
  const [shell, setShell] = useState<HTMLDivElement | null>(null);
  const anchor = useAnchor(interaction.threadId, shell);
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
            () =>
              notifyThreadSubmitted(interaction.threadId, {
                preserveComposerDraft: true,
              }),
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
  return (
    <div ref={setShell} className="text-foreground">
      {!anchor ? (
        body
      ) : (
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
      )}
    </div>
  );
}
