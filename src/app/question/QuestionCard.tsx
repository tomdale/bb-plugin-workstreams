import { QUESTION_CARD_CLASS } from "./question-presentation.tsx";
/**
 * Coordinates interactive question, PR approval, and PR review forms for a
 * thread.
 *
 * When a turn has an enhanced response, `PostTurnDocuments` embeds the form inline
 * inside the response itself (`EnhancedResponseInlineForm`). `QuestionAnchor` handles
 * the remaining states cleanly:
 * - Renders pull request review cards (`AddPullRequestReviewFinding` and
 *   `RequestPullRequestReviewApproval`) immediately in the timeline, including
 *   live streaming findings while the turn is still running, without waiting for
 *   enhanced response composition.
 * - Suppresses other mid-turn popups while the thread is still running.
 * - Shows a quiet inline composing placeholder ("Preparing response… · Show now")
 *   at the end of the timeline while non-review enhanced responses generate.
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
import { FloatingRestorePill, InlineError } from "../primitives/index.ts";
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
  isAltModifierActive,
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
  useIsStandaloneFormFocused,
  useThreadPresentationStatus,
} from "../postTurn/enhancedResponseFormState.ts";
import {
  EnhancedResponseComposingPlaceholder,
  EnhancedResponseInlineForm,
  inlineFormId,
  inlineFormKindOf,
  restoreButtonLabel,
} from "../postTurn/EnhancedResponseInlineForm.tsx";
import type { RpcContract } from "../../server/contract.ts";
import type { JsonValue } from "@get-bb/plugin-sdk";

/**
 * Short hold window right after `isRunning` flips `true -> false` while
 * waiting for `thread.idle`'s first `presentations` status update to arrive.
 */
const POST_IDLE_HOLD_MS = 1_500;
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
  const activeFormId = inlineFormId(
    pending,
    hasOpenReviewSession ? activeReview : null,
  );
  const formKind = pending
    ? inlineFormKindOf(pending.payload)
    : "pull_request_review";
  const isPrReview = formKind === "pull_request_review";

  const enhancedResponseStatus = useThreadPresentationStatus(threadId);
  const isEnhancedResponseHosting = useIsEnhancedResponseHostingForm(
    threadId,
    activeFormId,
    anchor,
  );
  const shownNow = useIsShownNow(activeFormId);
  const standaloneFocused = useIsStandaloneFormFocused(activeFormId, anchor);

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

  // Remember a PR review that already mounted live during a running turn so
  // the running -> idle transition never yanks it off screen while waiting for
  // presentation status.
  const [liveShownFormId, setLiveShownFormId] = useState<string | null>(null);
  if (
    isPrReview &&
    isRunning &&
    activeFormId &&
    liveShownFormId !== activeFormId
  ) {
    setLiveShownFormId(activeFormId);
  } else if (!activeFormId && liveShownFormId !== null) {
    setLiveShownFormId(null);
  }
  const alreadyShownLive = Boolean(
    activeFormId && liveShownFormId === activeFormId,
  );

  // Track running -> idle transition so we hold briefly until
  // `presentations` reports whether composition started or skipped.
  const [prevRunning, setPrevRunning] = useState(isRunning);
  const [holdingPostIdle, setHoldingPostIdle] = useState(false);
  if (prevRunning !== isRunning) {
    setPrevRunning(isRunning);
    if (!threadId || isRunning) {
      setHoldingPostIdle(false);
    } else if (activeFormId && enhancedResponseStatus.enabled && !isPrReview) {
      setHoldingPostIdle(true);
    }
  }
  if (
    holdingPostIdle &&
    (isEnhancedResponseHosting || !enhancedResponseStatus.enabled || !threadId)
  ) {
    setHoldingPostIdle(false);
  }
  useEffect(() => {
    if (!holdingPostIdle || !threadId) return;
    void requestPresentationRefresh(threadId);
    const timer = setTimeout(
      () => setHoldingPostIdle(false),
      POST_IDLE_HOLD_MS,
    );
    return () => clearTimeout(timer);
  }, [holdingPostIdle, threadId]);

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
    (!isRunning || isPrReview) &&
    !isLegacyNativeCard &&
    !isLegacyNativeReview &&
    !isEnhancedResponseHosting,
  );

  // PR reviews render immediately during a turn and while an enhanced response
  // composes; when opening an already-idle thread they only wait for the local
  // presentation read (or an already-stored enhanced response mount) so they do
  // not flash standalone before mounting inside an existing enhanced response.
  const waitingForEnhancedResponse = Boolean(
    shouldRenderManaged &&
    !isRunning &&
    !shownNow &&
    !alreadyShownLive &&
    !standaloneFocused &&
    enhancedResponseStatus.enabled &&
    (isPrReview
      ? !enhancedResponseStatus.loaded ||
        (enhancedResponseStoredForTurn && !enhancedResponseMountTimedOut)
      : !enhancedResponseStatus.loaded ||
        enhancedResponseStatus.checking ||
        pendingTurnComposing ||
        holdingPostIdle ||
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
      {hasForm &&
      isHidden &&
      (!isRunning || isPrReview) &&
      !isLegacyNativeReview ? (
        <FloatingRestorePill
          label={restoreButtonLabel(formKind)}
          onClick={restoreHidden}
          error={error}
        />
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
    <InlineError className="mt-2">{error}</InlineError>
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
          const invertAdvance = isAltModifierActive();
          setBusy(true);
          setError(null);
          void submit(
            JSON.parse(JSON.stringify({ answers })) as JsonValue,
          ).then(
            () =>
              notifyThreadSubmitted(interaction.threadId, {
                preserveComposerDraft: true,
                invertAdvance,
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
