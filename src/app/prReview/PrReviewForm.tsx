/**
 * The pull request review stepper. In the thread timeline it starts collapsed
 * as a compact summary card showing the current pull request's context and
 * review progress; opening it launches the expanded review modal, which is the
 * main workspace for stepping through findings, inspecting diffs, editing
 * comments, discussing with the agent, and submitting the review.
 *
 * The same instance stays mounted when the agent finalizes the review and BB's
 * pending interaction takes over, so nothing the reviewer has open (an edit,
 * the expanded modal, the scroll position) resets at the handoff.
 *
 * Shortcuts act while focus is inside the review modal and outside a text
 * field: J and K move between findings, A approves the comment and advances,
 * S skips, D opens a Discuss note, E and P edit and preview the comment, O
 * opens the file, [ and ] move the anchor (with Shift to extend it), G goes
 * to Submit, and Cmd+Enter does the step's primary action. Held keys repeat
 * only navigation and anchor moves. Submitting closes the review modal
 * immediately and runs the five-second undo countdown in a toast (clicking
 * Undo cancels submission and reopens the modal while this thread is open).
 * If reopened during the hold, Escape or any edit cancels it.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { UrlLink, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { usePrefersReducedMotion } from "@/components/ui/hooks/use-media-query";
import { cn } from "@/lib/utils";
import {
  FOOTER_BUTTON_CLASS,
  KeyChip,
  TextButton,
} from "../primitives/index.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type {
  PrReviewCode,
  PrReviewComment,
  PrReviewEnvelopeDraft,
  PrReviewEvent,
  PrReviewFindingDecision,
  PrReviewResponse,
  PrReviewSession,
  PrReviewStoredFinding,
} from "../../server/prReview/contracts.ts";
import { Hint } from "../Hint.tsx";
import { safeExternalUrl } from "../pullRequests/model.ts";
import type { CommentView } from "./CommentEditor.tsx";
import { patchShowsRange, type CodeView } from "./FindingCode.tsx";
import {
  FindingList,
  FindingRail,
  InlineFindingIndex,
} from "./FindingRail.tsx";
import { FindingStep, type Peek } from "./FindingStep.tsx";
import {
  PrBranchesAndStats,
  PrContextHeader,
  resolvePrContext,
} from "./PrContextHeader.tsx";
import { SubmitStep, type SummaryView } from "./SubmitStep.tsx";
import {
  EVENT_LABEL,
  VERIFY_NOTE,
  anchorRange,
  approveBlockedReason,
  buildDiscussResponse,
  buildSubmitResponse,
  decidedCount,
  decisionSummary,
  dispositionBreakdown,
  draftsFor,
  effectiveDraft,
  firstUndecidedId,
  githubBlobUrl,
  isWithdrawn,
  moveAnchor,
  notesLabel,
  openReviewLabel,
  partlyConfirmedBlocking,
  plural,
  priorReviewNotice,
  pullRequestLabel,
  refutedBlocking,
  reviewCounts,
  submitBlockedReason,
  submitCommentCount,
  submitLabel,
  toDecisionInput,
  unverifiedBlocking,
  type AnchorMove,
  type EnvelopeState,
  type FeedbackScope,
  type FindingDraft,
  type ReviewStep,
} from "./pr-review-state.ts";
import {
  cancelSubmitHold,
  setSubmitHoldUndoHandler,
  startSubmitHold,
  useSubmitHold,
} from "./submitHold.ts";

/** Seconds the reviewer has to undo a submission. */
export const UNDO_SECONDS = 5;
/** The dot fills, then the card pauses before moving on. */
const ADVANCE_FILL_MS = 150;
const ADVANCE_PAUSE_MS = 200;
const TEXT_SAVE_MS = 400;
const PEEK_CLEAR_MS = 120;

const COLLAPSED_FOOTER_BUTTON_CLASS =
  "h-7 text-[12px] max-md:pointer-coarse:h-11 max-md:pointer-coarse:text-sm";

export interface SaveDraftInput {
  decision?: PrReviewFindingDecision;
  envelope?: PrReviewEnvelopeDraft;
}

export type PrReviewFormLayout = "inline" | "docked";

export interface PrReviewFormProps {
  session: PrReviewSession;
  /** Findings are still arriving; submission waits for the last one. */
  streaming: boolean;
  /** A live or recoverable interaction can take a response now. */
  submittable: boolean;
  loadCode: (findingId: string, path?: string) => Promise<PrReviewCode>;
  saveDraft: (input: SaveDraftInput) => Promise<void>;
  onSubmit: (response: PrReviewResponse) => void;
  onDismiss: () => void;
  busy: boolean;
  error?: string | null;
  environmentId?: string | null;
  /** Live tracked pull request metadata, when this PR is tracked in Workstreams. */
  trackedPullRequest?: TrackedPullRequest | null;
  /** Open the expanded review modal on mount instead of starting collapsed. */
  defaultExpanded?: boolean;
  /** Inline sits inside the timeline or enhanced response; docked sits in fallback shells or Queue. */
  layout?: PrReviewFormLayout;
  /** Called after navigating to another step so clipped hosts can adjust if needed. */
  onStepChange?: () => void;
  /** Reports when the expanded review modal opens or closes so inline hosts keep this mount intact. */
  onExpandedChange?: (expanded: boolean) => void;
}

type CodeEntry = { code: PrReviewCode | null; error: boolean };

function codeKey(finding: PrReviewStoredFinding, head: string, path?: string) {
  return `${finding.id}\n${finding.revision}\n${head}\n${path ?? ""}`;
}

/**
 * Loads finding code once per finding revision, path, and pull request head,
 * so a moved head reloads the anchor checks. A failed load stays failed
 * until `retry`.
 */
function useCodeCache(
  loadCode: PrReviewFormProps["loadCode"],
  head: string,
): {
  read: (finding: PrReviewStoredFinding, path?: string) => CodeEntry | null;
  ensure: (finding: PrReviewStoredFinding, path?: string) => void;
  retry: (finding: PrReviewStoredFinding, path?: string) => void;
  lastFor: (path: string) => PrReviewCode | null;
} {
  const cache = useRef(new Map<string, CodeEntry>());
  const inflight = useRef(new Set<string>());
  const byPath = useRef(new Map<string, PrReviewCode>());
  const [, bump] = useReducer((value: number) => value + 1, 0);
  const load = useRef(loadCode);
  const headRef = useRef(head);
  useLayoutEffect(() => {
    load.current = loadCode;
    if (headRef.current !== head) {
      headRef.current = head;
      byPath.current.clear();
    }
  });
  const read = useCallback(
    (finding: PrReviewStoredFinding, path?: string) =>
      cache.current.get(codeKey(finding, headRef.current, path)) ?? null,
    [],
  );
  const ensure = useCallback(
    (finding: PrReviewStoredFinding, path?: string) => {
      const key = codeKey(finding, headRef.current, path);
      if (cache.current.has(key) || inflight.current.has(key)) return;
      inflight.current.add(key);
      load
        .current(finding.id, path)
        .then(
          (code) => {
            cache.current.set(key, { code, error: false });
            if (!code.error) {
              byPath.current.set(
                code.path || path || finding.orientation.path,
                code,
              );
            }
          },
          () => cache.current.set(key, { code: null, error: true }),
        )
        .finally(() => {
          inflight.current.delete(key);
          bump();
        });
    },
    [],
  );
  const retry = useCallback(
    (finding: PrReviewStoredFinding, path?: string) => {
      const key = codeKey(finding, headRef.current, path);
      const entry = cache.current.get(key);
      if (!entry?.error && !entry?.code?.error) return;
      cache.current.delete(key);
      ensure(finding, path);
      bump();
    },
    [ensure],
  );
  const lastFor = useCallback(
    (path: string) => byPath.current.get(path) ?? null,
    [],
  );
  return useMemo(
    () => ({ read, ensure, retry, lastFor }),
    [read, ensure, retry, lastFor],
  );
}

function readStorage(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    /* Storage may be unavailable in embedded composers. */
  }
}

/** Keys whose auto-repeat moves on; deciding keys act once per press. */
const REPEATABLE_KEYS = new Set(["j", "k", "[", "]", "{", "}"]);

function envelopeOf(
  session: PrReviewSession,
  event: PrReviewEvent | null,
  summary: string | null,
): EnvelopeState {
  return {
    event: event ?? session.envelope.event,
    summary: summary ?? session.envelope.summary,
    ...(session.envelope.pendingReviewStrategy
      ? { pendingReviewStrategy: session.envelope.pendingReviewStrategy }
      : {}),
  };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    (target.tagName === "INPUT" &&
      !["button", "checkbox", "radio"].includes(
        (target as HTMLInputElement).type,
      ))
  );
}

function initialStep(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
  saved: string | null,
): ReviewStep {
  if (saved === "submit") return { kind: "submit" };
  if (saved && session.findings.some((finding) => finding.id === saved))
    return { kind: "finding", id: saved };
  const undecided = firstUndecidedId(session, drafts);
  const id = undecided ?? session.findings[0]?.id;
  return id ? { kind: "finding", id } : { kind: "submit" };
}

export function PrReviewForm({
  session,
  streaming,
  submittable,
  loadCode,
  saveDraft,
  onSubmit,
  onDismiss,
  busy,
  error,
  environmentId = null,
  trackedPullRequest = null,
  defaultExpanded = false,
  layout = "inline",
  onStepChange,
  onExpandedChange,
}: PrReviewFormProps) {
  const storageKey = `ws-pr-review:${session.session}`;
  const indexId = `ws-pr-review-index-${session.session}`;
  const reducedMotion = usePrefersReducedMotion();
  const navigate = useBbNavigate();

  const [local, setLocal] = useState<Record<string, FindingDraft>>({});
  const drafts = useMemo(() => draftsFor(local, session), [local, session]);
  const counts = useMemo(
    () => reviewCounts(session, drafts),
    [session, drafts],
  );

  const [step, setStep] = useState<ReviewStep>(() =>
    initialStep(session, drafts, readStorage(`${storageKey}:step`)),
  );
  const [expanded, setExpandedState] = useState(
    () => readStorage(`${storageKey}:expanded`) === "1" || defaultExpanded,
  );
  const [indexOpen, setIndexOpen] = useState(false);
  const [queuedSend, setQueuedSendState] = useState(
    () => readStorage(`${storageKey}:queued`) === "1",
  );
  const [codeView, setCodeView] = useState<CodeView>("diff");
  const [codeViewFor, setCodeViewFor] = useState<Record<string, CodeView>>({});
  const [commentViews, setCommentViews] = useState<Record<string, CommentView>>(
    {},
  );
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [peek, setPeekState] = useState<Peek | null>(null);
  // The event and the summary are edited independently, so choosing an
  // event while the agent streams never pins the summary it writes later.
  const [eventEdit, setEventEdit] = useState<PrReviewEvent | null>(null);
  const [summaryEdit, setSummaryEdit] = useState<string | null>(null);
  const [summaryView, setSummaryView] = useState<SummaryView>("preview");
  const holdKey = `pr-review:${session.session}`;
  const holdRemaining = useSubmitHold(holdKey);
  const [advancing, setAdvancing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [noteSyncVersion, bumpNoteSyncVersion] = useReducer(
    (value: number) => value + 1,
    0,
  );
  const [waitingForNext, setWaitingForNext] = useState(false);
  // Holds in-progress NoteDrawer and CommentEditor text without re-rendering
  // PrReviewForm on every keystroke; merged into `local` on save, view switch,
  // close, or navigation.
  const textDraftsRef = useRef<
    Record<
      string,
      { revision: number; feedback?: string; commentBody?: string }
    >
  >({});

  const modalFormRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const peekTimer = useRef<number | null>(null);
  const advanceTimer = useRef<number | null>(null);
  const saveTimers = useRef(new Map<string, number>());
  const envelopeTimer = useRef<number | null>(null);

  const sessionRef = useRef(session);
  const localRef = useRef(local);
  const saveRef = useRef(saveDraft);
  const onSubmitRef = useRef(onSubmit);
  const holdRemainingRef = useRef(holdRemaining);
  const eventEditRef = useRef(eventEdit);
  const summaryEditRef = useRef(summaryEdit);
  const onStepChangeRef = useRef(onStepChange);
  const isInline = layout === "inline" && !expanded;
  const inlineRef = useRef(isInline);
  useLayoutEffect(() => {
    sessionRef.current = session;
    localRef.current = local;
    saveRef.current = saveDraft;
    onSubmitRef.current = onSubmit;
    holdRemainingRef.current = holdRemaining;
    eventEditRef.current = eventEdit;
    summaryEditRef.current = summaryEdit;
    onStepChangeRef.current = onStepChange;
    inlineRef.current = isInline;
  });

  const codes = useCodeCache(loadCode, session.currentHeadSha ?? "");

  /** Undoes a pending submission; any edit during the hold calls it. */
  const cancelHold = useCallback(() => {
    if (holdRemainingRef.current === null) return;
    holdRemainingRef.current = null;
    cancelSubmitHold(holdKey);
  }, [holdKey]);

  const readDraft = useCallback((finding: PrReviewStoredFinding) => {
    const base = effectiveDraft(localRef.current, sessionRef.current, finding);
    const pending = textDraftsRef.current[finding.id];
    if (!pending || pending.revision !== finding.revision) return base;
    const nextFeedback = pending.feedback ?? base.feedback;
    const nextBody = pending.commentBody ?? base.comment.body;
    if (nextFeedback === base.feedback && nextBody === base.comment.body)
      return base;
    return {
      ...base,
      feedback: nextFeedback,
      comment:
        nextBody === base.comment.body
          ? base.comment
          : { ...base.comment, body: nextBody },
    };
  }, []);

  const syncTextDrafts = useCallback(() => {
    if (summaryEditRef.current !== summaryEdit) {
      setSummaryEdit(summaryEditRef.current);
    }
    const entries = Object.entries(textDraftsRef.current);
    if (entries.length === 0) return localRef.current;
    textDraftsRef.current = {};
    const current = sessionRef.current;
    let nextLocal: Record<string, FindingDraft> | null = null;
    for (const [id, pending] of entries) {
      const finding = current.findings.find((f) => f.id === id);
      if (!finding || finding.revision !== pending.revision) continue;
      const source = nextLocal ?? localRef.current;
      const base = effectiveDraft(source, current, finding);
      const nextFeedback = pending.feedback ?? base.feedback;
      const nextBody = pending.commentBody ?? base.comment.body;
      if (nextFeedback === base.feedback && nextBody === base.comment.body)
        continue;
      nextLocal ??= { ...localRef.current };
      nextLocal[id] = {
        ...base,
        feedback: nextFeedback,
        comment:
          nextBody === base.comment.body
            ? base.comment
            : { ...base.comment, body: nextBody },
      };
    }
    if (nextLocal) {
      localRef.current = nextLocal;
      setLocal(nextLocal);
      return nextLocal;
    }
    return localRef.current;
  }, [summaryEdit]);

  const setExpanded = useCallback(
    (value: boolean) => {
      syncTextDrafts();
      setExpandedState(value);
      writeStorage(`${storageKey}:expanded`, value ? "1" : null);
    },
    [storageKey, syncTextDrafts],
  );
  const setExpandedRef = useRef(setExpanded);
  const onExpandedChangeRef = useRef(onExpandedChange);
  useLayoutEffect(() => {
    setExpandedRef.current = setExpanded;
    onExpandedChangeRef.current = onExpandedChange;
  });
  useLayoutEffect(() => {
    onExpandedChangeRef.current?.(expanded);
  }, [expanded]);
  useLayoutEffect(() => {
    return () => {
      onExpandedChangeRef.current?.(false);
    };
  }, []);
  useEffect(() => {
    setSubmitHoldUndoHandler(holdKey, () => {
      setExpandedRef.current(true);
    });
    return () => {
      setSubmitHoldUndoHandler(holdKey, null);
    };
  }, [holdKey]);
  const setQueuedSend = (value: boolean) => {
    setQueuedSendState(value);
    writeStorage(`${storageKey}:queued`, value ? "1" : null);
  };
  useEffect(() => {
    writeStorage(
      `${storageKey}:step`,
      step.kind === "submit" ? "submit" : step.id,
    );
  }, [step, storageKey]);

  // Saving ---------------------------------------------------------------

  const persist = useCallback(
    (finding: PrReviewStoredFinding, draft: FindingDraft) => {
      saveRef
        .current({ decision: toDecisionInput(finding.id, draft, finding) })
        .then(
          () => setSaveError(null),
          () =>
            setSaveError(
              "Couldn't save your decision. It will retry with your next change.",
            ),
        );
    },
    [],
  );

  const flushSave = useCallback(
    (findingId: string) => {
      const timer = saveTimers.current.get(findingId);
      if (timer === undefined) return;
      window.clearTimeout(timer);
      saveTimers.current.delete(findingId);
      const finding = sessionRef.current.findings.find(
        (f) => f.id === findingId,
      );
      if (!finding) return;
      persist(finding, readDraft(finding));
    },
    [persist, readDraft],
  );

  /** Updates a finding's draft and saves it, at once or after typing pauses. */
  const updateDraft = useCallback(
    (
      findingId: string,
      update: (draft: FindingDraft) => FindingDraft,
      immediate: boolean,
    ) => {
      const current = sessionRef.current;
      const finding = current.findings.find((f) => f.id === findingId);
      if (!finding) return null;
      cancelHold();
      const next = update(readDraft(finding));
      delete textDraftsRef.current[findingId];
      localRef.current = { ...localRef.current, [findingId]: next };
      setLocal(localRef.current);
      const pending = saveTimers.current.get(findingId);
      if (pending !== undefined) window.clearTimeout(pending);
      saveTimers.current.delete(findingId);
      if (immediate) persist(finding, next);
      else
        saveTimers.current.set(
          findingId,
          window.setTimeout(() => {
            saveTimers.current.delete(findingId);
            const latestFinding = sessionRef.current.findings.find(
              (f) => f.id === findingId,
            );
            if (!latestFinding) return;
            persist(latestFinding, readDraft(latestFinding));
          }, TEXT_SAVE_MS),
        );
      return next;
    },
    [persist, cancelHold, readDraft],
  );

  const scheduleFindingSave = useCallback(
    (findingId: string) => {
      const pending = saveTimers.current.get(findingId);
      if (pending !== undefined) window.clearTimeout(pending);
      saveTimers.current.set(
        findingId,
        window.setTimeout(() => {
          saveTimers.current.delete(findingId);
          const latestFinding = sessionRef.current.findings.find(
            (f) => f.id === findingId,
          );
          if (!latestFinding) return;
          persist(latestFinding, readDraft(latestFinding));
        }, TEXT_SAVE_MS),
      );
    },
    [persist, readDraft],
  );

  /** Records NoteDrawer typing in a ref and schedules a debounced save without re-rendering the form. */
  const updateFeedback = useCallback(
    (findingId: string, feedback: string) => {
      const current = sessionRef.current;
      const finding = current.findings.find((f) => f.id === findingId);
      if (!finding) return;
      cancelHold();
      const prev = textDraftsRef.current[findingId];
      textDraftsRef.current[findingId] = {
        ...(prev && prev.revision === finding.revision ? prev : {}),
        revision: finding.revision,
        feedback,
      };
      scheduleFindingSave(findingId);
    },
    [cancelHold, scheduleFindingSave],
  );

  /** Records CommentEditor Markdown typing in a ref; syncs React state only when blank/edited flips. */
  const updateCommentBody = useCallback(
    (findingId: string, body: string) => {
      const current = sessionRef.current;
      const finding = current.findings.find((f) => f.id === findingId);
      if (!finding) return;
      cancelHold();
      const committed = effectiveDraft(localRef.current, current, finding);
      const prev = textDraftsRef.current[findingId];
      textDraftsRef.current[findingId] = {
        ...(prev && prev.revision === finding.revision ? prev : {}),
        revision: finding.revision,
        commentBody: body,
      };
      scheduleFindingSave(findingId);
      const blankChanged =
        (committed.comment.body.trim().length === 0) !==
        (body.trim().length === 0);
      const editedChanged =
        (committed.comment.body !== finding.comment.body) !==
        (body !== finding.comment.body);
      if (blankChanged || editedChanged) {
        syncTextDrafts();
      }
    },
    [cancelHold, scheduleFindingSave, syncTextDrafts],
  );

  /** Saves the envelope as the card shows it now. */
  const saveEnvelope = useCallback(() => {
    if (envelopeTimer.current !== null) {
      window.clearTimeout(envelopeTimer.current);
      envelopeTimer.current = null;
    }
    const next = envelopeOf(
      sessionRef.current,
      eventEditRef.current,
      summaryEditRef.current,
    );
    saveRef
      .current({
        envelope: {
          event: next.event,
          summary: next.summary,
          ...(next.pendingReviewStrategy
            ? { pendingReviewStrategy: next.pendingReviewStrategy }
            : {}),
        },
      })
      .catch(() => setSaveError("Couldn't save the review summary."));
  }, []);

  useEffect(
    () => () => {
      for (const id of [...saveTimers.current.keys()]) flushSave(id);
      if (envelopeTimer.current !== null) saveEnvelope();
      if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
      if (advanceTimer.current !== null)
        window.clearTimeout(advanceTimer.current);
    },
    [flushSave, saveEnvelope],
  );

  const envelope = envelopeOf(session, eventEdit, summaryEdit);
  const updateEnvelope = (patch: Partial<EnvelopeState>) => {
    cancelHold();
    if (patch.event !== undefined) {
      eventEditRef.current = patch.event;
      setEventEdit(patch.event);
      if (summaryEditRef.current !== summaryEdit)
        setSummaryEdit(summaryEditRef.current);
    }
    if (patch.summary !== undefined) {
      const prevSummary = envelopeOf(
        sessionRef.current,
        eventEditRef.current,
        summaryEdit,
      ).summary;
      summaryEditRef.current = patch.summary;
      const emptyChanged =
        (prevSummary.trim().length === 0) !==
        (patch.summary.trim().length === 0);
      if (patch.event !== undefined || emptyChanged) {
        setSummaryEdit(patch.summary);
      }
    }
    if (patch.event === undefined && patch.summary !== undefined) {
      if (envelopeTimer.current !== null)
        window.clearTimeout(envelopeTimer.current);
      envelopeTimer.current = window.setTimeout(saveEnvelope, TEXT_SAVE_MS);
    } else saveEnvelope();
  };

  // Navigation -----------------------------------------------------------

  const findings = session.findings;
  const stepIndex =
    step.kind === "finding" ? findings.findIndex((f) => f.id === step.id) : -1;
  const current = stepIndex >= 0 ? findings[stepIndex]! : null;
  const currentRef = useRef(current);
  useLayoutEffect(() => {
    currentRef.current = current;
  });
  const currentDraft = current ? drafts[current.id]! : null;

  const select = useCallback(
    (next: ReviewStep) => {
      syncTextDrafts();
      if (advanceTimer.current !== null) {
        window.clearTimeout(advanceTimer.current);
        advanceTimer.current = null;
      }
      setAdvancing(false);
      setPeekState(null);
      setIndexOpen(false);
      setWaitingForNext(false);
      setStep(next);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      else if (inlineRef.current) onStepChangeRef.current?.();
    },
    [syncTextDrafts],
  );

  // A finding id that vanished (a revised session) falls back to the first.
  if (step.kind === "finding" && stepIndex < 0) {
    const first = findings[0];
    setStep(first ? { kind: "finding", id: first.id } : { kind: "submit" });
  }

  // Reaching Submit by approving the last finding while more are streaming
  // waits there for the next one and opens it as it arrives.
  const findingCount = findings.length;
  const [prevFindingCount, setPrevFindingCount] = useState(findingCount);
  const [autoAdvanceTick, setAutoAdvanceTick] = useState(0);
  if (prevFindingCount !== findingCount) {
    setPrevFindingCount(findingCount);
    if (waitingForNext && step.kind === "submit") {
      const next = firstUndecidedId(session, drafts);
      if (next) {
        setWaitingForNext(false);
        setStep({ kind: "finding", id: next });
        setAutoAdvanceTick((n) => n + 1);
      }
    }
  }
  useEffect(() => {
    if (autoAdvanceTick > 0) onStepChangeRef.current?.();
  }, [autoAdvanceTick]);

  const nextAfter = (
    fromId: string,
    decided: Record<string, FindingDraft>,
  ): ReviewStep => {
    const next = firstUndecidedId(session, decided, fromId);
    if (next && next !== fromId) return { kind: "finding", id: next };
    return { kind: "submit" };
  };

  const advanceFrom = (
    fromId: string,
    decided: Record<string, FindingDraft>,
    animate: boolean,
  ) => {
    const target = nextAfter(fromId, decided);
    const go = () => {
      select(target);
      if (target.kind === "submit" && streaming) setWaitingForNext(true);
    };
    if (!animate || reducedMotion) {
      go();
      return;
    }
    setAdvancing(true);
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null;
      go();
    }, ADVANCE_FILL_MS + ADVANCE_PAUSE_MS);
  };

  const move = (delta: 1 | -1) => {
    const steps: ReviewStep[] = [
      ...findings.map((f) => ({ kind: "finding" as const, id: f.id })),
      { kind: "submit" },
    ];
    const index = step.kind === "submit" ? steps.length - 1 : stepIndex;
    const next = steps[Math.max(0, Math.min(steps.length - 1, index + delta))];
    if (next) select(next);
  };

  // Decisions ------------------------------------------------------------

  const decide = (
    decision: FindingDraft["decision"],
    options: { advance: boolean },
  ) => {
    if (!current || busy) return;
    const draft = readDraft(current);
    if (
      decision === "post" &&
      (isWithdrawn(current, draft) ||
        approveBlockedReason(draft, codes.read(current)?.code ?? null))
    )
      return;
    const next = updateDraft(
      current.id,
      (draft) => ({ ...draft, decision }),
      true,
    );
    if (!next) return;
    setNoteOpen((prev) => ({ ...prev, [current.id]: false }));
    if (options.advance)
      advanceFrom(
        current.id,
        { ...drafts, [current.id]: next },
        decision === "post",
      );
  };

  const openNote = (prefill?: string) => {
    if (!current) return;
    syncTextDrafts();
    if (prefill !== undefined) {
      updateDraft(
        current.id,
        (draft) => ({ ...draft, feedback: prefill }),
        false,
      );
      bumpNoteSyncVersion();
    }
    setNoteOpen((prev) => ({ ...prev, [current.id]: true }));
    requestAnimationFrame(() => {
      const node = noteRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(node.value.length, node.value.length);
    });
  };

  const sendDiscuss = (decided: Record<string, FindingDraft>) => {
    if (busy) return;
    if (submittable && !streaming) {
      setQueuedSend(false);
      setExpanded(false);
      onSubmit(buildDiscussResponse(session, decided));
    } else {
      setQueuedSend(true);
    }
  };

  const saveNote = (send: boolean) => {
    if (!current) return;
    const latest = readDraft(current);
    if (!latest.feedback.trim()) return;
    const next = updateDraft(
      current.id,
      (draft) => ({ ...draft, decision: "discuss" }),
      true,
    );
    if (!next) return;
    const syncedLocal = syncTextDrafts();
    setNoteOpen((prev) => ({ ...prev, [current.id]: false }));
    const decided = draftsFor(syncedLocal, session);
    if (send) sendDiscuss(decided);
    else advanceFrom(current.id, decided, false);
  };

  const unverified = useMemo(
    () => unverifiedBlocking(session, drafts),
    [session, drafts],
  );
  const refuted = useMemo(
    () => refutedBlocking(session, drafts),
    [session, drafts],
  );
  const partlyConfirmed = useMemo(
    () => partlyConfirmedBlocking(session, drafts),
    [session, drafts],
  );

  const askVerify = () => {
    const decided = { ...drafts };
    for (const finding of unverified) {
      const next = updateDraft(
        finding.id,
        (draft) => ({
          ...draft,
          decision: "discuss",
          feedback: draft.feedback.trim() ? draft.feedback : VERIFY_NOTE,
          feedbackScope: "finding",
        }),
        true,
      );
      if (next) decided[finding.id] = next;
    }
    sendDiscuss(decided);
  };

  // Queued Discuss notes go out once the last finding arrives.
  useEffect(() => {
    if (!queuedSend || !submittable || streaming || busy) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setQueuedSend(false);
      if (counts.discuss > 0) onSubmit(buildDiscussResponse(session, drafts));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedSend, submittable, streaming, busy]);

  // Submission hold --------------------------------------------------------

  const reviewEvent = envelope.event;
  const gatedEvent =
    reviewEvent === "REQUEST_CHANGES" &&
    (unverified.length > 0 || refuted.length > 0);
  // Approved comments GitHub would reject: an empty body, or a line the
  // diff doesn't show (checked once that finding's code has loaded).
  const postProblems: Record<string, string> = {};
  for (const finding of findings) {
    const draft = drafts[finding.id]!;
    if (isWithdrawn(finding, draft) || draft.decision !== "post") continue;
    const reason = approveBlockedReason(
      draft,
      codes.read(finding)?.code ?? null,
    );
    if (reason) postProblems[finding.id] = reason;
  }
  const blockedReason =
    submitBlockedReason(reviewEvent, counts, envelope.summary, session) ??
    (Object.keys(postProblems).length > 0
      ? "Fix or skip the approved comments that can't post."
      : gatedEvent
        ? refuted.length > 0 && unverified.length === 0
          ? "Request changes can't include a refuted blocking comment."
          : "Request changes needs every blocking comment verified first."
        : null);
  const hasNotes = counts.discuss > 0;
  const canPost =
    submittable &&
    !streaming &&
    !busy &&
    !blockedReason &&
    !gatedEvent &&
    holdRemaining === null;

  const startSubmit = () => {
    const syncedDrafts = draftsFor(syncTextDrafts(), session);
    const latestEnvelope = envelopeOf(
      sessionRef.current,
      eventEditRef.current,
      summaryEditRef.current,
    );
    if (hasNotes) {
      sendDiscuss(syncedDrafts);
      return;
    }
    if (!canPost) return;
    for (const id of [...saveTimers.current.keys()]) flushSave(id);
    if (envelopeTimer.current !== null) saveEnvelope();
    const response = buildSubmitResponse(session, syncedDrafts, latestEnvelope);
    const syncedCounts = reviewCounts(session, syncedDrafts);
    const actionSummary = submitLabel(
      latestEnvelope.event,
      submitCommentCount(latestEnvelope.event, syncedCounts, session),
    );
    const prLabel = pullRequestLabel(session.pullRequest);
    holdRemainingRef.current = UNDO_SECONDS;
    setExpanded(false);
    startSubmitHold({
      key: holdKey,
      seconds: UNDO_SECONDS,
      formatMessage: (remaining) => `Submitting review in ${remaining}s`,
      description: `${actionSummary} on ${prLabel}`,
      cancelledMessage: "Review submission cancelled",
      commit: () => onSubmitRef.current(response),
    });
  };

  // Code -----------------------------------------------------------------

  const freshEntry = current ? codes.read(current) : null;
  const freshCode = freshEntry?.code ?? null;
  const displayCode =
    freshCode ??
    (current && !freshEntry?.error
      ? codes.lastFor(current.orientation.path)
      : null);
  const peekEntry =
    current && peek && peek.path !== current.orientation.path
      ? codes.read(current, peek.path)
      : null;
  useEffect(() => {
    if (!current) return;
    codes.ensure(current);
    const following = findings[stepIndex + 1];
    if (following) codes.ensure(following);
    if (peek && peek.path !== current.orientation.path)
      codes.ensure(current, peek.path);
  }, [codes, current, findings, stepIndex, peek]);

  const setPeek = useCallback((next: Peek | null) => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    peekTimer.current = null;
    if (next) setPeekState(next);
    else
      peekTimer.current = window.setTimeout(() => {
        peekTimer.current = null;
        setPeekState(null);
      }, PEEK_CLEAR_MS);
  }, []);

  // A finding opens on the diff unless the diff can't show its anchored
  // lines; then it opens on the whole file, where they are highlighted. A
  // view the reviewer picked for this finding stays.
  const chosenCodeView = current ? codeViewFor[current.id] : undefined;
  const preferredCodeView = chosenCodeView ?? codeView;
  const currentRange =
    current && currentDraft ? anchorRange(current, currentDraft) : null;
  const displayPatch = displayCode?.patch ?? null;
  const hasDisplayFile =
    displayCode !== null &&
    (displayCode.files.new ?? displayCode.files.old) !== null;
  const rangeSide = currentRange?.side ?? null;
  const rangeStart = currentRange?.start ?? null;
  const rangeEnd = currentRange?.end ?? null;
  const effectiveCodeView = useMemo<CodeView>(() => {
    if (
      preferredCodeView !== "diff" ||
      !displayCode ||
      rangeSide === null ||
      rangeStart === null ||
      rangeEnd === null
    )
      return preferredCodeView;
    if (!displayPatch) return "file";
    if (chosenCodeView) return "diff";
    return hasDisplayFile &&
      !patchShowsRange(displayPatch, rangeSide, {
        start: rangeStart,
        end: rangeEnd,
      })
      ? "file"
      : "diff";
  }, [
    preferredCodeView,
    displayCode,
    displayPatch,
    chosenCodeView,
    hasDisplayFile,
    rangeSide,
    rangeStart,
    rangeEnd,
  ]);
  const chooseCodeView = useCallback((view: CodeView) => {
    setCodeView(view);
    const active = currentRef.current;
    if (active) setCodeViewFor((prev) => ({ ...prev, [active.id]: view }));
  }, []);
  const retryCurrentCode = useCallback(() => {
    const active = currentRef.current;
    if (active) codes.retry(active);
  }, [codes]);

  // Comment --------------------------------------------------------------

  const setComment = (comment: PrReviewComment) => {
    if (!current) return;
    updateDraft(current.id, (draft) => ({ ...draft, comment }), false);
  };
  const commentView: CommentView = current
    ? (commentViews[current.id] ?? "preview")
    : "preview";
  const setCommentView = (view: CommentView) => {
    if (!current) return;
    syncTextDrafts();
    setCommentViews((prev) => ({ ...prev, [current.id]: view }));
  };
  const adjustAnchor = (direction: AnchorMove) => {
    if (!current || !currentDraft) return;
    const target = currentDraft.comment.target;
    if (target.kind !== "line" || !freshCode) return;
    const next = moveAnchor(
      target,
      freshCode.commentable[target.side],
      direction,
    );
    if (next !== target) setComment({ ...currentDraft.comment, target: next });
  };

  const openFile = () => {
    if (!current || !currentDraft) return;
    const target = currentDraft.comment.target;
    const line =
      target.kind === "line" ? target.line : current.orientation.line;
    const start =
      target.kind === "line" ? (target.startLine ?? target.line) : line;
    if (environmentId) {
      const opened = navigate.experimental_openFilePreview({
        target: {
          kind: "workspace",
          environmentId,
          path: current.orientation.path,
          experimental_ref: session.pullRequest.headSha,
        },
        location: {
          kind: "range",
          startLine: Math.min(start, line),
          endLine: Math.max(start, line),
        },
      });
      if (opened) return;
    }
    const url = githubBlobUrl(
      session.pullRequest,
      current.orientation.path,
      line,
      start,
      current.orientation.side,
    );
    if (url) navigate.openUrl(url);
  };

  // Keyboard -------------------------------------------------------------

  const primary = () => {
    if (step.kind === "submit") startSubmit();
    else if (current && noteOpen[current.id]) {
      if (readDraft(current).feedback.trim()) saveNote(false);
      else noteRef.current?.focus();
    } else decide("post", { advance: true });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (holdRemainingRef.current !== null) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelHold();
      }
      return;
    }
    const repeatable = REPEATABLE_KEYS.has(event.key.toLowerCase());
    if (event.repeat && !repeatable) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      primary();
      return;
    }
    if (isTypingTarget(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const bracket =
      event.key === "[" || event.key === "{" || event.code === "BracketLeft"
        ? "left"
        : event.key === "]" ||
            event.key === "}" ||
            event.code === "BracketRight"
          ? "right"
          : null;
    if (bracket && step.kind === "finding") {
      event.preventDefault();
      adjustAnchor(
        bracket === "left"
          ? event.shiftKey
            ? "extendUp"
            : "up"
          : event.shiftKey
            ? "extendDown"
            : "down",
      );
      return;
    }
    if (event.shiftKey) return;
    const key = event.key.toLowerCase();
    const onFinding = step.kind === "finding" && current !== null;
    const handled = (() => {
      switch (key) {
        case "j":
          move(1);
          return true;
        case "k":
          move(-1);
          return true;
        case "g":
          select({ kind: "submit" });
          return true;
        case "a":
          if (!onFinding) return false;
          decide("post", { advance: true });
          return true;
        case "s":
          if (!onFinding) return false;
          decide("skip", { advance: true });
          return true;
        case "d":
          if (!onFinding || isWithdrawn(current, currentDraft!)) return false;
          openNote();
          return true;
        case "e":
          if (!onFinding) return false;
          setCommentView("markdown");
          requestAnimationFrame(() => commentRef.current?.focus());
          return true;
        case "p":
          if (!onFinding) return false;
          setCommentView("preview");
          return true;
        case "o":
          if (!onFinding) return false;
          openFile();
          return true;
        default:
          return false;
      }
    })();
    if (handled) event.preventDefault();
  };

  // Render ---------------------------------------------------------------

  const prContext = resolvePrContext(
    session.pullRequest,
    session.currentHeadSha,
    trackedPullRequest,
  );
  const priorNotice = priorReviewNotice(session);
  const priorReviewUrl = priorNotice ? safeExternalUrl(priorNotice.url) : null;
  const heading = `${priorNotice ? "Re-review" : "Review comments"} for ${pullRequestLabel(session.pullRequest)}`;
  const priorNoticeElement = priorNotice ? (
    <p
      className={cn(
        "m-0 text-xs leading-snug",
        priorNotice.sameCommit
          ? "text-(--ws-needs-input-text)"
          : "text-muted-foreground",
      )}
    >
      {priorNotice.message}
      {priorReviewUrl ? (
        <>
          {" "}
          <UrlLink
            href={priorReviewUrl}
            className="font-medium underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
          >
            View prior review
          </UrlLink>
        </>
      ) : null}
    </p>
  ) : null;
  const undecidedCount = counts.undecided;
  const decided = decidedCount(counts);
  const expected = Math.max(
    session.expectedCount ?? findings.length,
    findings.length,
  );
  const breakdown = dispositionBreakdown(findings);
  const decisionLine = decisionSummary(counts);
  const disabled = busy || holdRemaining !== null;
  const waitingOnAgent = !streaming && !submittable;

  const openModal = (target?: ReviewStep) => {
    if (target) select(target);
    else if (
      findings.length === 0 ||
      (findings.length > 0 && counts.undecided === 0)
    ) {
      select({ kind: "submit" });
    }
    setExpanded(true);
  };

  const progressReadout = streaming ? (
    <span
      role="status"
      aria-live="polite"
      className="flex items-center gap-1.5 text-xs font-medium tabular-nums text-muted-foreground"
    >
      <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
      {findings.length} of {expected} ready
    </span>
  ) : findings.length > 0 ? (
    <span className="text-xs font-medium tabular-nums text-muted-foreground">
      {decided > 0
        ? `${decided} of ${findings.length} decided`
        : plural(findings.length, "finding")}
    </span>
  ) : (
    <span className="text-xs font-medium text-muted-foreground">
      {submittable ? "Ready to submit" : "No inline comments"}
    </span>
  );

  const footerStatus =
    holdRemaining !== null ? (
      <span
        role="status"
        aria-live="polite"
        className="text-[13px] font-medium tabular-nums text-(--ws-needs-input-text)"
      >
        Submitting in {holdRemaining}s
      </span>
    ) : busy ? (
      <span
        role="status"
        className="flex items-center gap-1.5 text-[13px] text-muted-foreground"
      >
        <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
        Sending
      </span>
    ) : waitingOnAgent ? (
      <span role="status" className="text-[13px] text-muted-foreground">
        Waiting for the agent's reply
      </span>
    ) : null;

  const footerError = error ?? saveError;
  const approveReason =
    current && currentDraft
      ? approveBlockedReason(currentDraft, freshCode)
      : null;

  const renderModalFooter = () => (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-surface-recessed px-5 py-2.5">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn("-ml-2 px-2", FOOTER_BUTTON_CLASS)}
        disabled={busy}
        onClick={() => {
          cancelHold();
          setExpanded(false);
          onDismiss();
        }}
      >
        Dismiss
      </Button>
      {footerError ? (
        <p
          role="alert"
          className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-(--ws-failed-text)"
        >
          {footerError}
        </p>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {footerStatus}
        {holdRemaining !== null ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
            onClick={cancelHold}
            aria-keyshortcuts="Escape"
          >
            Undo
          </Button>
        ) : step.kind === "submit" ? (
          <>
            {findings.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
                disabled={disabled}
                onClick={() => move(-1)}
              >
                Back
              </Button>
            ) : null}
            <Hint
              label={
                blockedReason ??
                (streaming ? "Waiting for remaining findings" : "Submit")
              }
            >
              <span>
                <Button
                  type="button"
                  size="sm"
                  className={FOOTER_BUTTON_CLASS}
                  disabled={
                    hasNotes
                      ? disabled || streaming || (!submittable && !streaming)
                      : !canPost
                  }
                  onClick={startSubmit}
                  aria-keyshortcuts="Meta+Enter"
                >
                  {hasNotes
                    ? notesLabel(counts.discuss)
                    : submitLabel(
                        reviewEvent,
                        submitCommentCount(reviewEvent, counts, session),
                      )}
                </Button>
              </span>
            </Hint>
          </>
        ) : current && currentDraft ? (
          <>
            <Hint
              label={
                <>
                  Skip this finding<KeyChip variant="quiet">S</KeyChip>
                </>
              }
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-pressed={currentDraft.decision === "skip"}
                aria-keyshortcuts="S"
                className={cn(
                  "bg-background/60",
                  FOOTER_BUTTON_CLASS,
                  currentDraft.decision === "skip" && "bg-accent",
                )}
                disabled={disabled}
                onClick={() => decide("skip", { advance: true })}
              >
                {currentDraft.decision === "skip" ? "Skipped" : "Skip"}
              </Button>
            </Hint>
            <Hint
              label={
                <>
                  Ask the agent about this finding
                  <KeyChip variant="quiet">D</KeyChip>
                </>
              }
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-pressed={currentDraft.decision === "discuss"}
                aria-keyshortcuts="D"
                className={cn(
                  "bg-background/60",
                  FOOTER_BUTTON_CLASS,
                  currentDraft.decision === "discuss" && "bg-accent",
                )}
                disabled={disabled || isWithdrawn(current, currentDraft)}
                onClick={() => openNote()}
              >
                Discuss
              </Button>
            </Hint>
            <Hint
              label={
                approveReason ?? (
                  <>
                    Approve and go to the next finding
                    <KeyChip variant="quiet">A</KeyChip>
                  </>
                )
              }
            >
              <span>
                <Button
                  type="button"
                  size="sm"
                  aria-pressed={currentDraft.decision === "post"}
                  aria-keyshortcuts="A"
                  className={FOOTER_BUTTON_CLASS}
                  disabled={
                    disabled ||
                    advancing ||
                    isWithdrawn(current, currentDraft) ||
                    approveReason !== null
                  }
                  onClick={() => decide("post", { advance: true })}
                >
                  {currentDraft.decision === "post" ? (
                    <Icon name="Check" className="size-3.5" aria-hidden />
                  ) : null}
                  {currentDraft.decision === "post"
                    ? "Approved"
                    : "Approve comment"}
                </Button>
              </span>
            </Hint>
          </>
        ) : null}
      </div>
    </div>
  );

  const stepContent = !expanded ? null : step.kind === "submit" ? (
    <SubmitStep
      session={session}
      drafts={drafts}
      counts={counts}
      streaming={streaming}
      envelope={envelope}
      onEnvelope={updateEnvelope}
      summaryView={summaryView}
      onSummaryView={(view) => {
        syncTextDrafts();
        setSummaryView(view);
      }}
      unverified={unverified}
      refuted={refuted}
      partlyConfirmed={partlyConfirmed}
      postProblems={postProblems}
      onAskVerify={askVerify}
      onJump={(id) => select({ kind: "finding", id })}
      firstUndecided={firstUndecidedId(session, drafts)}
      queuedSend={queuedSend}
      onCancelQueued={() => setQueuedSend(false)}
      disabled={disabled}
      tall
      inline={false}
    />
  ) : !current || !currentDraft ? (
    <p className="m-0 flex items-center gap-2 py-4 text-[13px] text-muted-foreground">
      <Icon name="Spinner" className="size-3.5 animate-spin" aria-hidden />
      Waiting for the first finding
    </p>
  ) : (
    <FindingStep
      session={session}
      finding={current}
      draft={currentDraft}
      code={freshCode}
      displayCode={displayCode}
      codeLoading={
        !freshEntry || (freshEntry.code === null && !freshEntry.error)
      }
      onRetryCode={
        freshEntry?.error || freshEntry?.code?.error
          ? retryCurrentCode
          : undefined
      }
      codeView={effectiveCodeView}
      onCodeView={chooseCodeView}
      peek={peek}
      peekCode={peekEntry?.code ?? null}
      onPeek={setPeek}
      commentView={commentView}
      onCommentView={setCommentView}
      onComment={setComment}
      onCommentBody={(body) => updateCommentBody(current.id, body)}
      onRecheck={(note) => openNote(note)}
      onRestore={() =>
        updateDraft(
          current.id,
          (draft) => ({ ...draft, decision: "undecided", restored: true }),
          true,
        )
      }
      note={{
        open: noteOpen[current.id] === true,
        feedback: currentDraft.feedback,
        feedbackVersion: noteSyncVersion,
        scope: currentDraft.feedbackScope,
        undecidedCount,
        canSendNow: submittable && !streaming,
        noteRef,
        onFeedback: (feedback) => updateFeedback(current.id, feedback),
        onScope: (feedbackScope: FeedbackScope) =>
          updateDraft(
            current.id,
            (draft) => ({ ...draft, feedbackScope }),
            true,
          ),
        onSave: () => saveNote(false),
        onSend: () => saveNote(true),
        onClose: () => {
          syncTextDrafts();
          setNoteOpen((prev) => ({ ...prev, [current.id]: false }));
        },
      }}
      commentRef={commentRef}
      environmentId={environmentId}
      disabled={disabled}
      tall
      inline={false}
    />
  );

  const renderCollapsedCard = () => (
    <div
      data-ws-pr-review-form=""
      data-ws-pr-review-collapsed=""
      data-ws-pr-review-layout={layout}
      className="flex min-w-0 flex-col text-foreground"
    >
      <PrContextHeader
        variant="card"
        pullRequest={session.pullRequest}
        currentHeadSha={session.currentHeadSha}
        trackedPullRequest={trackedPullRequest}
        trailing={
          holdRemaining !== null ? (
            <span
              role="status"
              aria-live="polite"
              className="text-xs font-medium tabular-nums text-(--ws-needs-input-text)"
            >
              Submitting in {holdRemaining}s
            </span>
          ) : (
            progressReadout
          )
        }
      />

      <div className="min-w-0 space-y-2">
        <div className="min-w-0">
          <h3 className="m-0 text-[15px] font-semibold leading-[1.4] tracking-[-0.008em] text-foreground max-md:pointer-coarse:text-[17px] [text-wrap:pretty]">
            {prContext.title ??
              (priorNotice ? "Re-review pull request" : "Pull request review")}
          </h3>
          <PrBranchesAndStats
            branches={prContext.branches}
            diffstat={prContext.diffstat}
            className="mt-1"
          />
          {priorNoticeElement ? (
            <div className="mt-1">{priorNoticeElement}</div>
          ) : null}
        </div>

        {findings.length > 0 ? (
          <div className="space-y-1">
            <p className="m-0 text-[13px] leading-[1.45] text-muted-foreground">
              {breakdown.map((item, index) => (
                <span key={item.disposition}>
                  {index > 0 ? ", " : null}
                  <span
                    className={cn(
                      item.disposition === "blocking" &&
                        "font-medium text-(--ws-failed-text)",
                    )}
                  >
                    {item.label}
                  </span>
                </span>
              ))}
              {decisionLine ? (
                <span className="block text-xs text-muted-foreground">
                  {decisionLine}
                </span>
              ) : null}
            </p>
            <div className="-mb-1">
              <FindingRail
                session={session}
                drafts={drafts}
                step={step}
                streaming={streaming}
                onSelect={(next) => openModal(next)}
                borderless
                highlightActive={false}
                showProgress={false}
              />
            </div>
          </div>
        ) : streaming ? (
          <p className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
            <Icon
              name="Spinner"
              className="size-3.5 animate-spin"
              aria-hidden
            />
            Waiting for the first finding
          </p>
        ) : (
          <p className="m-0 text-[13px] leading-[1.45] text-muted-foreground">
            No inline comments. Proposed review: {EVENT_LABEL[envelope.event]}.
          </p>
        )}

        {session.submissionError ? (
          <p
            role="alert"
            className="m-0 whitespace-pre-wrap text-[12.5px] leading-[1.45] text-(--ws-failed-text) [overflow-wrap:anywhere]"
          >
            GitHub rejected the review: {session.submissionError}
          </p>
        ) : null}
        {queuedSend && counts.discuss > 0 ? (
          <p className="m-0 text-[12.5px] text-(--ws-needs-input-text)">
            Notes go out when the last finding arrives.{" "}
            <TextButton onClick={() => setQueuedSend(false)}>
              Keep them here
            </TextButton>
          </p>
        ) : null}
        {waitingOnAgent ? (
          <p role="status" className="m-0 text-[12.5px] text-muted-foreground">
            Waiting for the agent's reply
          </p>
        ) : null}
      </div>

      <div className="-mx-4 -mb-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t border-border/70 bg-surface-recessed px-4 py-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={cn("-ml-2 px-2", COLLAPSED_FOOTER_BUTTON_CLASS)}
          disabled={busy}
          onClick={() => {
            cancelHold();
            setExpanded(false);
            onDismiss();
          }}
        >
          Dismiss
        </Button>
        {footerError ? (
          <p
            role="alert"
            className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-(--ws-failed-text)"
          >
            {footerError}
          </p>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {holdRemaining !== null ? (
            <>
              {footerStatus}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  "bg-background/60",
                  COLLAPSED_FOOTER_BUTTON_CLASS,
                )}
                onClick={cancelHold}
              >
                Undo
              </Button>
            </>
          ) : (
            <>
              {busy ? footerStatus : null}
              <Button
                type="button"
                size="sm"
                className={COLLAPSED_FOOTER_BUTTON_CLASS}
                disabled={busy}
                onClick={() => openModal()}
              >
                {openReviewLabel(counts, streaming)}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  const showModalIndex = indexOpen && findings.length > 1;
  const modalIndexToggle = {
    open: showModalIndex,
    onToggle: () => setIndexOpen((open) => !open),
    controlsId: indexId,
  };
  const modalSurface = expanded ? (
    // Captures bubbled keyboard shortcuts from focusable controls inside the review dialog.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={modalFormRef}
      data-ws-pr-review-form=""
      data-ws-pr-review-layout="dialog"
      data-advancing={advancing ? "" : undefined}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex h-full min-h-0 flex-1 flex-col text-foreground outline-none"
    >
      <PrContextHeader
        variant="modal"
        pullRequest={session.pullRequest}
        currentHeadSha={session.currentHeadSha}
        trackedPullRequest={trackedPullRequest}
        notice={priorNoticeElement}
        trailing={
          <>
            {progressReadout}
            <Hint
              label={
                <>
                  Close<KeyChip variant="quiet">Esc</KeyChip>
                </>
              }
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close"
                onClick={() => setExpanded(false)}
                className="size-7 text-muted-foreground hover:text-foreground"
              >
                <Icon name="X" className="size-4" aria-hidden />
              </Button>
            </Hint>
          </>
        }
      />

      <div className="shrink-0 border-b border-border/70 bg-background px-5 py-1.5 min-[1100px]:hidden">
        <FindingRail
          session={session}
          drafts={drafts}
          step={step}
          streaming={streaming}
          onSelect={select}
          borderless
          indexToggle={modalIndexToggle}
        />
      </div>
      {showModalIndex ? (
        <div className="min-[1100px]:hidden">
          <InlineFindingIndex
            id={indexId}
            session={session}
            drafts={drafts}
            step={step}
            streaming={streaming}
            onSelect={select}
          />
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="hidden min-h-0 min-[1100px]:flex">
          <FindingList
            session={session}
            drafts={drafts}
            step={step}
            streaming={streaming}
            onSelect={select}
          />
        </div>
        <div
          role="presentation"
          ref={scrollRef}
          className="@container/question min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5"
          onKeyDown={(event) => {
            // Enter and Escape inside a field stay with that field.
            if (
              event.target !== event.currentTarget &&
              isTypingTarget(event.target) &&
              event.key === "Escape"
            )
              event.stopPropagation();
          }}
        >
          <div className="mx-auto w-full max-w-6xl">{stepContent}</div>
        </div>
      </div>

      {renderModalFooter()}
    </div>
  ) : null;

  return (
    <>
      {renderCollapsedCard()}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent
          hideCloseButton
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            modalFormRef.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            // Escape undoes a pending submission rather than hiding it, and
            // inside a field it leaves that field's mode, not the dialog.
            if (holdRemainingRef.current !== null) {
              event.preventDefault();
              cancelHold();
            } else if (isTypingTarget(event.target)) event.preventDefault();
          }}
          className="flex h-[min(92dvh,64rem)] w-[min(96vw,84rem)] max-w-[84rem] flex-col gap-0 overflow-hidden border-border bg-background p-0 sm:max-w-[84rem]"
        >
          <DialogTitle className="sr-only">{heading}</DialogTitle>
          {modalSurface}
        </DialogContent>
      </Dialog>
    </>
  );
}
