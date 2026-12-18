/**
 * Inline interactive form rendered inside an enhanced response (or at the end of the
 * thread timeline when no enhanced response was produced), plus the calm composing
 * placeholder shown while the enhanced response is generating after a turn ends.
 *
 * Covers all three Workstreams interactive tools (`AskUserQuestion`,
 * `RequestPullRequestApproval`, and `RequestPullRequestReviewApproval`).
 * Submitting calls `question_answer`, which sends the formatted answer as the
 * next user message in the thread while keeping BB's composer unlocked.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { RpcContract } from "../../server/contract.ts";
import {
  isPrApprovalPayload,
  isPrReviewPayload,
  isReviewTriagePayload,
  type PendingInteractionPayload,
} from "../../server/questions/pending-contracts.ts";
import type {
  PrReviewResponse,
  PrReviewSession,
} from "../../server/prReview/contracts.ts";
import type { ReviewTriageResponse } from "../../server/reviewTriage/contracts.ts";
import type { PendingQuestion } from "../question/pending.ts";
import {
  CARD_SURFACE_CLASS,
  INLINE_CARD_MAX_HEIGHT_VAR,
  useContentViewportCap,
} from "../kits/cards/index.ts";
import { QuestionForm } from "../question/question-form.tsx";
import { PrApprovalForm } from "../prApproval/PrApprovalForm.tsx";
import { PrReviewForm } from "../prReview/PrReviewForm.tsx";
import {
  useMatchingPullRequest,
  usePrReviewEnvironmentId,
  usePrReviewSessionIo,
} from "../prReview/PrReviewCard.tsx";
import { usePrReviewSession } from "../prReview/store.ts";
import { ReviewTriageForm } from "../reviewTriage/ReviewTriageForm.tsx";
import {
  useMatchingTriagePullRequest,
  useReviewTriageSessionIo,
} from "../reviewTriage/ReviewTriageCard.tsx";
import { useReviewTriageSession } from "../reviewTriage/store.ts";
import {
  isAltModifierActive,
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  trackWorkstreamsInteraction,
} from "../upNext/advanceOnSend.ts";
import { clearShowFormNow } from "./enhancedResponseFormState.ts";
import { findThreadScroller } from "./enhancedResponseScroll.ts";
import type { DocumentWorkstream } from "../../domain/postTurn/message.ts";
import { workstreamColorStyle } from "../../domain/workstreamColor.ts";
import { useGoalContext } from "../goalContext.ts";

export type InlineFormKind =
  | "question"
  | "pull_request_approval"
  | "pull_request_review"
  | "review_triage";

export function inlineFormKindOf(
  payload: PendingInteractionPayload,
): InlineFormKind {
  if (isReviewTriagePayload(payload)) return "review_triage";
  if (isPrReviewPayload(payload)) return "pull_request_review";
  if (isPrApprovalPayload(payload)) return "pull_request_approval";
  return "question";
}

/**
 * Stable coordination key for an active inline form across `QuestionAnchor` and
 * `PostTurnDocuments`. Pull request reviews use their review session ID so focus
 * and hosting stay continuous from streaming findings through finalization.
 */
export function inlineFormId(
  pending: PendingQuestion | null,
  prReviewSession: PrReviewSession | null,
): string | null {
  if (pending) {
    if (isPrReviewPayload(pending.payload)) return pending.payload.session;
    return pending.id;
  }
  return prReviewSession?.session ?? null;
}

function formAriaLabel(kind: InlineFormKind): string {
  switch (kind) {
    case "pull_request_approval":
      return "Pull request needs your approval";
    case "pull_request_review":
      return "Pull request review needs your decisions";
    case "review_triage":
      return "Review triage needs your decisions";
    case "question":
      return "Question needs your answer";
  }
}

function composingLabel(kind: InlineFormKind): string {
  switch (kind) {
    case "pull_request_approval":
      return "Preparing response and PR approval…";
    case "pull_request_review":
      return "Preparing response and PR review…";
    case "review_triage":
      return "Preparing response and review triage…";
    case "question":
      return "Preparing response and questions…";
  }
}

export function restoreButtonLabel(kind: InlineFormKind): string {
  switch (kind) {
    case "pull_request_approval":
      return "Show PR approval";
    case "pull_request_review":
      return "Show PR review";
    case "review_triage":
      return "Show review triage";
    case "question":
      return "Show question";
  }
}

/** Measures sticky top clearance for PR review sticky code columns inside a thread scroller. */
function stickyClearanceFor(element: HTMLElement): number {
  const scroller = findThreadScroller(element);
  if (!scroller) return 12;
  if (!scroller.querySelector("[data-workstreams-sticky-goal]")) return 12;
  const parsed = Number.parseFloat(
    scroller.style.getPropertyValue("scroll-padding-top"),
  );
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 56) : 52;
}

export interface EnhancedResponseComposingPlaceholderProps {
  kind: InlineFormKind;
  onShowNow: () => void;
}

const COMPOSING_PLACEHOLDER_DELAY_MS = 150;

/**
 * Quiet inline bar shown at the end of a finished turn while its enhanced response
 * composes, with an immediate "Show now" escape hatch.
 */
export function EnhancedResponseComposingPlaceholder({
  kind,
  onShowNow,
}: EnhancedResponseComposingPlaceholderProps) {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setElapsed(true),
      COMPOSING_PLACEHOLDER_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, []);
  if (!elapsed) return null;
  return (
    <div
      data-ws-enhanced-form-placeholder=""
      className="mx-auto my-4 w-full min-w-0 max-w-4xl px-2"
    >
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-surface-recessed/50 px-3.5 py-2 text-[13px] leading-[18px] text-muted-foreground"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Icon
            name="Spinner"
            aria-hidden
            className="size-3.5 shrink-0 animate-spin text-muted-foreground"
          />
          <span className="truncate">{composingLabel(kind)}</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 px-2 text-xs font-medium text-foreground hover:bg-state-hover"
          onClick={onShowNow}
        >
          Show now
        </Button>
      </div>
    </div>
  );
}

function InlinePrReviewBody({
  threadId,
  pending,
  sessionOverride,
  containerRef,
  onStepChange,
  onExpandedChange,
  busy,
  error,
  onSubmit,
  onDismiss,
}: {
  threadId: string;
  pending: PendingQuestion | null;
  sessionOverride?: PrReviewSession | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onStepChange?: () => void;
  onExpandedChange?: (expanded: boolean) => void;
  busy: boolean;
  error: string | null;
  onSubmit: (response: PrReviewResponse) => void;
  onDismiss: (saveHidden?: () => Promise<void>) => void;
}) {
  const wantedSession =
    pending && isPrReviewPayload(pending.payload)
      ? pending.payload.session
      : (sessionOverride?.session ?? null);
  const fetchedSession = usePrReviewSession(threadId, wantedSession);
  const session =
    fetchedSession &&
    sessionOverride &&
    fetchedSession.session === sessionOverride.session
      ? sessionOverride.updatedAt > fetchedSession.updatedAt
        ? sessionOverride
        : fetchedSession
      : (fetchedSession ?? sessionOverride ?? null);
  const sessionId = session?.session ?? wantedSession;
  const { loadCode, saveDraft } = usePrReviewSessionIo(threadId, sessionId);
  const environmentId = usePrReviewEnvironmentId(threadId);
  const trackedPullRequest = useMatchingPullRequest(
    session?.pullRequest ??
      (pending && isPrReviewPayload(pending.payload)
        ? pending.payload.pullRequest
        : null),
  );

  const revealTopIfClipped = useCallback(() => {
    if (onStepChange) {
      onStepChange();
      return;
    }
    const host = containerRef.current;
    if (!host) return;
    const scroller = findThreadScroller(host);
    if (!scroller) return;
    const hostRect = host.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    if (hostRect.height === 0 || scrollerRect.height === 0) return;
    const clearance = stickyClearanceFor(host);
    if (hostRect.top < scrollerRect.top + clearance) {
      if (typeof host.scrollIntoView === "function") {
        host.scrollIntoView({ behavior: "auto", block: "start" });
      }
    }
  }, [containerRef, onStepChange]);

  useLayoutEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    const px = stickyClearanceFor(host);
    host.style.scrollMarginTop = `${px + 8}px`;
    host.style.setProperty("--ws-pr-review-sticky-top", `${px}px`);
  }, [containerRef, sessionId]);

  if (!session) {
    const pr =
      pending && isPrReviewPayload(pending.payload)
        ? pending.payload.pullRequest
        : null;
    return (
      <p className="m-0 text-[13px] text-muted-foreground">
        {pr
          ? `Loading the review for ${pr.repository}#${pr.number}…`
          : "Loading pull request review…"}
      </p>
    );
  }

  const streaming = session.status === "streaming" && !pending;
  const submittable = Boolean(pending);

  return (
    <PrReviewForm
      key={session.session}
      session={session}
      streaming={streaming}
      submittable={submittable}
      loadCode={loadCode}
      saveDraft={saveDraft}
      onSubmit={onSubmit}
      onDismiss={() => onDismiss(() => saveDraft({ hidden: true }))}
      busy={busy}
      error={error}
      environmentId={environmentId}
      trackedPullRequest={trackedPullRequest}
      layout="inline"
      onStepChange={revealTopIfClipped}
      onExpandedChange={onExpandedChange}
    />
  );
}

export interface EnhancedResponseInlineFormProps {
  threadId: string;
  pending: PendingQuestion | null;
  /** Optional active PR review session when findings streamed without finalization yet. */
  prReviewSession?: PrReviewSession | null;
  /** Thread workstream, used to tint the inline card from the workstream accent ladder. */
  workstream?: DocumentWorkstream | null;
  /** `"enhanced"` renders flush inside an enhanced response; `"standalone"` renders inline in the timeline. */
  variant: "enhanced" | "standalone";
  /** Docked fallback when no thread timeline column exists. */
  docked?: boolean;
  onStepChange?: () => void;
  onFocusWithinChange?: (focused: boolean) => void;
}

export function EnhancedResponseInlineForm({
  threadId,
  pending,
  prReviewSession = null,
  workstream,
  variant,
  docked = false,
  onStepChange,
  onFocusWithinChange,
}: EnhancedResponseInlineFormProps) {
  const rpc = useRpc<RpcContract>();
  const goalContext = useGoalContext(threadId);
  const resolvedWorkstream =
    workstream !== undefined ? workstream : (goalContext?.workstream ?? null);
  const accented = Boolean(resolvedWorkstream?.color);
  const containerRef = useRef<HTMLDivElement>(null);
  const maxInnerHeightPx = useContentViewportCap(containerRef, !docked);
  const cardStyle = useMemo(() => {
    const base = resolvedWorkstream?.color
      ? (workstreamColorStyle(resolvedWorkstream.color) as CSSProperties)
      : undefined;
    if (maxInnerHeightPx === null) return base;
    return {
      ...base,
      [INLINE_CARD_MAX_HEIGHT_VAR]: `${maxInnerHeightPx}px`,
    } as CSSProperties;
  }, [resolvedWorkstream?.color, maxInnerHeightPx]);
  const focusedRef = useRef(false);
  const modalExpandedRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingId = pending?.id ?? prReviewSession?.session ?? null;
  const formId = inlineFormId(pending, prReviewSession);
  const [prevPendingId, setPrevPendingId] = useState(pendingId);
  if (prevPendingId !== pendingId) {
    setPrevPendingId(pendingId);
    setBusy(false);
    setError(null);
  }

  useLayoutEffect(() => trackWorkstreamsInteraction(threadId), [threadId]);

  const reportActive = useCallback(() => {
    onFocusWithinChange?.(focusedRef.current || modalExpandedRef.current);
  }, [onFocusWithinChange]);

  const handleModalExpandedChange = useCallback(
    (expanded: boolean) => {
      modalExpandedRef.current = expanded;
      reportActive();
    },
    [reportActive],
  );

  useEffect(() => {
    return () => {
      focusedRef.current = false;
      modalExpandedRef.current = false;
      onFocusWithinChange?.(false);
    };
  }, [onFocusWithinChange]);

  const kind: InlineFormKind = pending
    ? inlineFormKindOf(pending.payload)
    : "pull_request_review";

  const submitAnswer = async (
    value: Parameters<typeof rpc.call<"question_answer">>[1]["value"],
    failureMessage: string,
  ) => {
    if (!pending || busy) return;
    const invertAdvance = isAltModifierActive();
    setBusy(true);
    setError(null);
    try {
      await rpc.call("question_answer", {
        threadId,
        id: pending.id,
        value,
      });
      if (formId) clearShowFormNow(formId);
      if (pending.id !== formId) clearShowFormNow(pending.id);
      notifyThreadSubmitted(threadId, {
        preserveComposerDraft: true,
        invertAdvance,
      });
    } catch {
      setError(failureMessage);
      setBusy(false);
    }
  };

  const dismiss = (extraSave?: () => Promise<void>) => {
    markWorkstreamsInteractionDismissed(threadId);
    setError(null);
    const calls: Promise<unknown>[] = [];
    if (extraSave) calls.push(extraSave());
    if (pending) {
      calls.push(
        rpc.call("question_hide", {
          threadId,
          id: pending.id,
          hidden: true,
        }),
      );
    }
    if (calls.length === 0) return;
    void Promise.all(calls).catch(() => {
      setError(
        kind === "question"
          ? "Couldn't dismiss the question."
          : "Couldn't dismiss the pull request review.",
      );
    });
  };

  if (!pending && !prReviewSession) return null;

  const dataAttrs =
    kind === "pull_request_review"
      ? { "data-ws-pr-review-card": "" }
      : kind === "review_triage"
        ? { "data-ws-review-triage-card": "" }
        : kind === "pull_request_approval"
          ? { "data-ws-pr-approval-card": "" }
          : { "data-ws-question-card": "" };

  const inner = (
    <div
      ref={containerRef}
      role="region"
      aria-label={formAriaLabel(kind)}
      data-ws-inline-form={kind}
      data-ws-inline-form-placement={
        variant === "enhanced" ? "enhanced" : docked ? "docked" : "timeline"
      }
      data-ws-accented={accented ? "" : undefined}
      style={cardStyle}
      {...dataAttrs}
      onFocusCapture={() => {
        focusedRef.current = true;
        reportActive();
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || !event.currentTarget.contains(next)) {
          focusedRef.current = false;
          reportActive();
        }
      }}
      className={cn(CARD_SURFACE_CLASS, docked ? "mx-auto mb-3 max-w-4xl" : "")}
    >
      {kind === "pull_request_review" ? (
        <InlinePrReviewBody
          threadId={threadId}
          pending={pending}
          sessionOverride={prReviewSession}
          containerRef={containerRef}
          onStepChange={onStepChange}
          onExpandedChange={handleModalExpandedChange}
          busy={busy}
          error={error}
          onSubmit={(response) =>
            void submitAnswer(
              response,
              response.outcome === "discuss"
                ? "Couldn't send your notes."
                : "Couldn't submit your review.",
            )
          }
          onDismiss={dismiss}
        />
      ) : pending && isReviewTriagePayload(pending.payload) ? (
        <InlineReviewTriageBody
          threadId={threadId}
          sessionId={pending.payload.session}
          pullRequest={pending.payload.pullRequest}
          docked={docked}
          busy={busy}
          error={error}
          onSubmit={(response) =>
            void submitAnswer(
              response,
              response.outcome === "discuss"
                ? "Couldn't send your notes."
                : "Couldn't confirm your decisions.",
            )
          }
          onDismiss={dismiss}
        />
      ) : pending && isPrApprovalPayload(pending.payload) ? (
        <PrApprovalForm
          key={pending.id}
          persistenceKey={pending.id}
          pullRequests={pending.payload.pullRequests}
          summary={pending.payload.summary}
          disabled={busy}
          cancelDisabled={busy}
          onSubmit={(response) =>
            void submitAnswer(response, "Couldn't submit your review.")
          }
          onCancel={() => dismiss()}
          error={error}
        />
      ) : pending && "questions" in pending.payload ? (
        <QuestionForm
          key={pending.id}
          persistenceKey={pending.id}
          questions={pending.payload.questions}
          disabled={busy}
          cancelDisabled={busy}
          onSubmit={(answers) =>
            void submitAnswer({ answers }, "Couldn't send your answer.")
          }
          onCancel={() => dismiss()}
          error={error}
          layout={docked ? "docked" : "inline"}
          maxHeightPx={docked ? undefined : maxInnerHeightPx}
        />
      ) : null}
    </div>
  );

  if (variant === "enhanced" || docked) return inner;
  return (
    <div className="mx-auto my-4 w-full min-w-0 max-w-4xl px-2">{inner}</div>
  );
}

function InlineReviewTriageBody({
  threadId,
  sessionId,
  pullRequest,
  docked,
  busy,
  error,
  onSubmit,
  onDismiss,
}: {
  threadId: string;
  sessionId: string;
  pullRequest?: import("../../server/reviewTriage/contracts.ts").ReviewTriagePullRequest;
  docked: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (response: ReviewTriageResponse) => void;
  onDismiss: (extraSave?: () => Promise<void>) => void;
}) {
  const session = useReviewTriageSession(threadId, sessionId);
  const environmentId = usePrReviewEnvironmentId(threadId);
  const trackedPullRequest = useMatchingTriagePullRequest(
    session?.pullRequest ?? pullRequest,
  );
  const { loadCode, saveDraft } = useReviewTriageSessionIo(threadId, sessionId);

  if (!session) {
    return (
      <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
        <Icon name="Spinner" className="size-3.5 animate-spin" aria-hidden />
        Loading triage items
      </div>
    );
  }

  return (
    <ReviewTriageForm
      session={session}
      submittable
      loadCode={loadCode}
      saveDraft={saveDraft}
      onSubmit={onSubmit}
      onDismiss={() => onDismiss(() => saveDraft({ hidden: true }))}
      busy={busy}
      error={error}
      environmentId={environmentId}
      trackedPullRequest={trackedPullRequest}
      layout={docked ? "docked" : "inline"}
    />
  );
}
