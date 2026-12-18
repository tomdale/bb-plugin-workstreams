/**
 * The review and comment triage stepper. In the thread timeline it starts
 * collapsed as a compact summary card showing the title (and pull request
 * context when attached), recommendation/decision breakdown, and clickable
 * progress dots. Opening it launches the wide review modal for stepping
 * through each item beside its code diff, editing drafted GitHub replies,
 * toggling thread resolution, adding Discuss notes, and confirming actions.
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
  type RefObject,
} from "react";
import { UrlLink, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { usePrefersReducedMotion } from "@/components/ui/hooks/use-media-query";
import { cn } from "@/lib/utils";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type { PrReviewCode } from "../../server/prReview/contracts.ts";
import {
  MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH,
  type ReviewTriageAction,
  type ReviewTriageItemDecision,
  type ReviewTriageReplyDraft,
  type ReviewTriageResponse,
  type ReviewTriageSession,
  type ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
  statusHeading,
} from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import type { CodeView } from "../prReview/FindingCode.tsx";
import { PrContextMetaItems } from "../prReview/PrContextHeader.tsx";
import { shortSha, stripInlineMarkdown } from "../prReview/pr-review-state.ts";
import {
  CardActionFooter,
  CardModalShell,
  NoteComposer,
  ReviewModalHeader,
  ReviewModalNavButtons,
  cancelSubmitHold,
  isTypingTarget,
  setSubmitHoldUndoHandler,
  startSubmitHold,
  useSubmitHold,
} from "../kits/cards/index.ts";
import {
  FOOTER_BUTTON_CLASS,
  InlineError,
  KeyChip,
  SectionHeading,
  SegmentedControl,
} from "../primitives/index.ts";
import { ThreadMentionText } from "../thread/ThreadMentionMarkdown.tsx";
import { ReplyEditor, type ReplyView } from "./ReplyEditor.tsx";
import { TriageConfirmStep } from "./TriageConfirmStep.tsx";
import { TriageItemStep } from "./TriageItemStep.tsx";
import { TriageList, TriageRail } from "./TriageRail.tsx";
import {
  buildConfirmResponse,
  buildDiscussResponse,
  canReplyToItem,
  canResolveItem,
  confirmBlockedReason,
  confirmHasGithubWork,
  confirmLabel,
  decidedCount,
  decisionSummary,
  draftsFor,
  effectiveDraft,
  firstLine,
  firstUndecidedId,
  isWithdrawn,
  openTriageLabel,
  plural,
  recommendationBreakdown,
  replyBlockedReason,
  toDecisionInput,
  triageCounts,
  triageGithubBlobUrl,
  triagePrLabel,
  triagePrUrl,
  type TriageFeedbackScope,
  type TriageItemDraft,
  type TriageStep,
} from "./review-triage-state.ts";

export const TRIAGE_UNDO_SECONDS = 5;
const ADVANCE_FILL_MS = 150;
const ADVANCE_PAUSE_MS = 200;
const TEXT_SAVE_MS = 400;

const COLLAPSED_FOOTER_BUTTON_CLASS =
  "h-7 text-xs max-md:pointer-coarse:h-11 max-md:pointer-coarse:text-sm";

export interface SaveTriageDraftInput {
  decision?: ReviewTriageItemDecision;
}

export type ReviewTriageFormLayout = "inline" | "docked";

export interface ReviewTriageFormProps {
  session: ReviewTriageSession;
  submittable: boolean;
  loadCode: (itemId: string, path?: string) => Promise<PrReviewCode>;
  saveDraft: (input: SaveTriageDraftInput) => Promise<void>;
  onSubmit: (response: ReviewTriageResponse) => void;
  onDismiss: () => void;
  busy: boolean;
  error?: string | null;
  environmentId?: string | null;
  trackedPullRequest?: TrackedPullRequest | null;
  defaultExpanded?: boolean;
  layout?: ReviewTriageFormLayout;
}

type CodeEntry = { code: PrReviewCode | null; error: boolean };

function codeKey(item: ReviewTriageStoredItem, head: string, path?: string) {
  return `${item.id}\n${item.revision}\n${head}\n${path ?? ""}`;
}

function useCodeCache(
  loadCode: ReviewTriageFormProps["loadCode"],
  head: string,
) {
  const cache = useRef(new Map<string, CodeEntry>());
  const inflight = useRef(new Set<string>());
  const byPath = useRef(new Map<string, PrReviewCode>());
  const [, bump] = useReducer((v: number) => v + 1, 0);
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
    (item: ReviewTriageStoredItem, path?: string) =>
      cache.current.get(codeKey(item, headRef.current, path)) ?? null,
    [],
  );

  const ensure = useCallback((item: ReviewTriageStoredItem, path?: string) => {
    const filePath = path ?? item.location?.path;
    if (!filePath) return;
    const requestHead = headRef.current;
    const key = codeKey(item, requestHead, path);
    if (cache.current.has(key) || inflight.current.has(key)) return;
    inflight.current.add(key);
    void load
      .current(item.id, path)
      .then((code) => {
        cache.current.set(key, { code, error: false });
        if (!code.error && headRef.current === requestHead) {
          byPath.current.set(filePath, code);
        }
      })
      .catch(() => {
        cache.current.set(key, { code: null, error: true });
      })
      .finally(() => {
        inflight.current.delete(key);
        bump();
      });
  }, []);

  const retry = useCallback(
    (item: ReviewTriageStoredItem, path?: string) => {
      cache.current.delete(codeKey(item, headRef.current, path));
      ensure(item, path);
      bump();
    },
    [ensure],
  );

  const lastFor = useCallback(
    (path: string) => byPath.current.get(path) ?? null,
    [],
  );

  return { read, ensure, retry, lastFor };
}

const REPEATABLE_KEYS = new Set(["j", "k"]);

function DockedNoteComposer({
  feedback,
  feedbackVersion,
  scope,
  undecidedCount,
  replyPreview,
  noteRef,
  disabled,
  onFeedback,
  onScope,
  onSave,
  onSend,
  onClose,
}: {
  feedback: string;
  feedbackVersion: number;
  scope: TriageFeedbackScope;
  undecidedCount: number;
  replyPreview: string | null;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  onFeedback: (value: string) => void;
  onScope: (scope: TriageFeedbackScope) => void;
  onSave: () => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(feedback);
  const [syncedVersion, setSyncedVersion] = useState(feedbackVersion);
  if (feedbackVersion !== syncedVersion) {
    setSyncedVersion(feedbackVersion);
    if (text !== feedback) setText(feedback);
  }
  const empty = text.trim().length === 0;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!empty) onSave();
    }
  };
  return (
    <div data-ws-triage-note="" className="space-y-2">
      {replyPreview ? (
        <p className="m-0 truncate text-xs text-muted-foreground">
          Draft reply: <span className="text-foreground">{replyPreview}</span>
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <SectionHeading variant="title">Note to the agent</SectionHeading>
        {undecidedCount > 1 ? (
          <SegmentedControl<TriageFeedbackScope>
            label="Note applies to"
            variant="subtle"
            value={scope}
            disabled={disabled}
            onChange={onScope}
            options={[
              { value: "item", label: "This item" },
              { value: "undecided", label: "All undecided" },
            ]}
          />
        ) : null}
      </div>
      <NoteComposer
        className="rounded-md bg-background"
        footerClassName="justify-end bg-surface-recessed px-2"
        textareaRef={noteRef}
        ariaLabel="Note to the agent"
        rows={2}
        value={text}
        disabled={disabled}
        maxLength={MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH}
        placeholder="Ask a question or say what to change"
        onChange={(next) => {
          setText(next);
          onFeedback(next);
        }}
        onKeyDown={onKeyDown}
        textareaClassName="ws-t-body max-h-36 py-2"
        footer={
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={disabled}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 bg-background/60 px-2.5 text-xs"
              disabled={disabled || empty}
              onClick={onSave}
              aria-keyshortcuts="Meta+Enter"
            >
              Save note
              <KeyChip variant="quiet">⌘↩</KeyChip>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={disabled || empty}
              onClick={onSend}
            >
              Send now
            </Button>
          </>
        }
      />
    </div>
  );
}

export function ReviewTriageForm({
  session,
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
}: ReviewTriageFormProps) {
  const reducedMotion = usePrefersReducedMotion();
  const navigate = useBbNavigate();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [drafts, setDrafts] = useState<Record<string, TriageItemDraft>>(() =>
    draftsFor(session),
  );
  // Authoritative draft map across keystrokes: `patchDraftText` mutates this
  // ref without re-rendering on every character, so never overwrite it from
  // stale React `drafts` state inside a render/layout effect.
  const draftsRef = useRef(drafts);

  const [step, setStep] = useState<TriageStep>(() => {
    const first = firstUndecidedId(session, draftsFor(session));
    if (first) return { kind: "item", id: first };
    const headItem = session.items[0];
    return headItem ? { kind: "item", id: headItem.id } : { kind: "confirm" };
  });

  const [codeView, setCodeView] = useState<CodeView>("diff");
  const [replyView, setReplyView] = useState<ReplyView>("preview");
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [noteVersion, setNoteVersion] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const holdKey = `review-triage:${session.session}`;
  const holdRemaining = useSubmitHold(holdKey);
  const holdRemainingRef = useRef(holdRemaining);
  const onSubmitRef = useRef(onSubmit);
  useLayoutEffect(() => {
    holdRemainingRef.current = holdRemaining;
    onSubmitRef.current = onSubmit;
  });

  const modalFormRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const saveTimersRef = useRef(
    new Map<
      string,
      { timer: ReturnType<typeof setTimeout>; run: () => void }
    >(),
  );
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncedRevisions = useRef(
    new Map(session.items.map((item) => [item.id, item.revision])),
  );
  const syncedSession = useRef(session.session);

  // Reconcile local drafts when the session ID changes or an item gets a new revision.
  useEffect(() => {
    if (syncedSession.current !== session.session) {
      syncedSession.current = session.session;
      syncedRevisions.current = new Map(
        session.items.map((item) => [item.id, item.revision]),
      );
      const nextDrafts = draftsFor(session);
      draftsRef.current = nextDrafts;
      setDrafts(nextDrafts);
      const first = firstUndecidedId(session, nextDrafts);
      setStep(
        first
          ? { kind: "item", id: first }
          : session.items[0]
            ? { kind: "item", id: session.items[0].id }
            : { kind: "confirm" },
      );
      return;
    }
    let changed = false;
    const next = { ...draftsRef.current };
    for (const item of session.items) {
      const prevRev = syncedRevisions.current.get(item.id);
      if (prevRev === undefined || prevRev !== item.revision) {
        syncedRevisions.current.set(item.id, item.revision);
        next[item.id] = effectiveDraft(
          session,
          item,
          session.decisions[item.id],
        );
        changed = true;
      }
    }
    if (changed) {
      draftsRef.current = next;
      setDrafts(next);
    }
  }, [session]);

  useEffect(() => {
    setSubmitHoldUndoHandler(holdKey, () => {
      setExpanded(true);
    });
    return () => {
      setSubmitHoldUndoHandler(holdKey, null);
    };
  }, [holdKey]);

  useEffect(() => {
    const timers = saveTimersRef.current;
    return () => {
      for (const pending of timers.values()) {
        clearTimeout(pending.timer);
        pending.run();
      }
      timers.clear();
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, []);

  // Fill any newly appended session items during render so children like
  // TriageRail and TriageConfirmStep never read undefined before the sync
  // effect runs.
  const effectiveDrafts = useMemo(() => {
    let missing = false;
    for (const item of session.items) {
      if (!Object.hasOwn(drafts, item.id)) {
        missing = true;
        break;
      }
    }
    if (!missing) return drafts;
    const filled: Record<string, TriageItemDraft> = { ...drafts };
    for (const item of session.items) {
      if (!Object.hasOwn(filled, item.id)) {
        filled[item.id] = effectiveDraft(
          session,
          item,
          session.decisions[item.id],
        );
      }
    }
    return filled;
  }, [drafts, session]);

  const current = useMemo(() => {
    if (step.kind !== "item") return null;
    return session.items.find((item) => item.id === step.id) ?? null;
  }, [session.items, step]);

  const currentDraft = current ? effectiveDrafts[current.id]! : null;

  const head = session.pullRequest?.headSha ?? "workspace";
  const codeCache = useCodeCache(loadCode, head);

  useEffect(() => {
    if (!expanded || !current || !current.location) return;
    codeCache.ensure(current);
    const index = session.items.findIndex((item) => item.id === current.id);
    const nextItem = session.items[index + 1];
    if (nextItem?.location) codeCache.ensure(nextItem);
  }, [expanded, current, session.items, codeCache]);

  const currentCodeEntry = current?.location ? codeCache.read(current) : null;
  const displayCode = current?.location
    ? (currentCodeEntry?.code ??
      (currentCodeEntry?.error
        ? null
        : codeCache.lastFor(current.location.path)))
    : null;
  const codeLoading = Boolean(
    expanded && current?.location && currentCodeEntry === null,
  );

  const counts = useMemo(
    () => triageCounts(session, effectiveDrafts),
    [session, effectiveDrafts],
  );
  const firstUndecided = useMemo(
    () => firstUndecidedId(session, effectiveDrafts),
    [session, effectiveDrafts],
  );
  const doneCount = decidedCount(counts);

  const cancelHold = useCallback(() => {
    if (holdRemainingRef.current === null) return;
    holdRemainingRef.current = null;
    cancelSubmitHold(holdKey);
  }, [holdKey]);

  const persistItem = useCallback(
    (
      item: ReviewTriageStoredItem,
      draft: TriageItemDraft,
      immediate = true,
    ) => {
      const existing = saveTimersRef.current.get(item.id);
      if (existing) {
        clearTimeout(existing.timer);
        saveTimersRef.current.delete(item.id);
      }
      const run = () => {
        saveTimersRef.current.delete(item.id);
        void saveDraft({ decision: toDecisionInput(item, draft) }).then(
          () => setLocalError(null),
          () =>
            setLocalError(
              "Couldn't save your decision. It will retry with your next change.",
            ),
        );
      };
      if (immediate) run();
      else {
        const timer = setTimeout(run, TEXT_SAVE_MS);
        saveTimersRef.current.set(item.id, { timer, run });
      }
    },
    [saveDraft],
  );

  const patchDraft = useCallback(
    (
      item: ReviewTriageStoredItem,
      patch: Partial<TriageItemDraft>,
      immediate = true,
    ) => {
      cancelHold();
      setLocalError(null);
      const base = draftsRef.current[item.id] ?? effectiveDraft(session, item);
      const updated: TriageItemDraft = { ...base, ...patch };
      draftsRef.current = { ...draftsRef.current, [item.id]: updated };
      setDrafts(draftsRef.current);
      persistItem(item, updated, immediate);
      return updated;
    },
    [cancelHold, persistItem, session],
  );

  /**
   * Keystroke path for reply body and note text: keeps `draftsRef` current and
   * schedules persistence without re-rendering the entire modal on every
   * character unless an empty/non-empty visibility boundary changed.
   */
  const patchDraftText = useCallback(
    (item: ReviewTriageStoredItem, patch: Partial<TriageItemDraft>) => {
      cancelHold();
      const base = draftsRef.current[item.id] ?? effectiveDraft(session, item);
      const updated: TriageItemDraft = { ...base, ...patch };
      draftsRef.current = { ...draftsRef.current, [item.id]: updated };
      const feedbackEmptinessFlipped =
        patch.feedback !== undefined &&
        base.feedback.trim().length > 0 !== updated.feedback.trim().length > 0;
      const replyEmptinessFlipped =
        patch.reply !== undefined &&
        base.reply.body.trim().length > 0 !==
          updated.reply.body.trim().length > 0;
      if (feedbackEmptinessFlipped || replyEmptinessFlipped) {
        setDrafts(draftsRef.current);
      }
      persistItem(item, updated, false);
      return updated;
    },
    [cancelHold, persistItem, session],
  );

  const select = useCallback((nextStep: TriageStep) => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    setDrafts(draftsRef.current);
    setLocalError(null);
    setStep(nextStep);
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    });
  }, []);

  const move = useCallback(
    (delta: 1 | -1) => {
      const items = session.items;
      if (items.length === 0) return;
      if (step.kind === "confirm") {
        if (delta === -1) {
          select({ kind: "item", id: items[items.length - 1]!.id });
        }
        return;
      }
      const index = items.findIndex((item) => item.id === step.id);
      if (index < 0) {
        select({ kind: "item", id: items[0]!.id });
        return;
      }
      const target = index + delta;
      if (target < 0) return;
      if (target >= items.length) {
        select({ kind: "confirm" });
        return;
      }
      select({ kind: "item", id: items[target]!.id });
    },
    [select, session.items, step],
  );

  const advanceAfterDecision = useCallback(
    (fromId: string) => {
      const items = session.items;
      const index = items.findIndex((item) => item.id === fromId);
      const nextStep: TriageStep =
        index >= 0 && index + 1 < items.length
          ? { kind: "item", id: items[index + 1]!.id }
          : { kind: "confirm" };
      if (reducedMotion) {
        select(nextStep);
        return;
      }
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = setTimeout(() => {
        advanceTimerRef.current = null;
        select(nextStep);
      }, ADVANCE_FILL_MS + ADVANCE_PAUSE_MS);
    },
    [reducedMotion, select, session.items],
  );

  const decide = useCallback(
    (action: ReviewTriageAction, options?: { advance?: boolean }) => {
      if (!current || !currentDraft) return;
      const latestDraft = draftsRef.current[current.id] ?? currentDraft;
      if (action === "reply") {
        const problem = replyBlockedReason(session, current, latestDraft);
        if (problem) {
          setLocalError(problem);
          setReplyView("markdown");
          requestAnimationFrame(() => replyRef.current?.focus());
          return;
        }
      }
      patchDraft(current, { decision: action }, true);
      if (options?.advance) advanceAfterDecision(current.id);
    },
    [advanceAfterDecision, current, currentDraft, patchDraft, session],
  );

  const openNote = useCallback(() => {
    if (!current) return;
    setNoteOpen((prev) => ({ ...prev, [current.id]: true }));
    setNoteVersion((v) => v + 1);
    requestAnimationFrame(() => noteRef.current?.focus());
  }, [current]);

  const closeNote = useCallback(() => {
    if (!current) return;
    setDrafts(draftsRef.current);
    setNoteOpen((prev) => ({ ...prev, [current.id]: false }));
  }, [current]);

  const sendResponseNow = useCallback(
    (response: ReviewTriageResponse) => {
      if (!submittable) {
        setLocalError("This card is not ready to submit yet.");
        return;
      }
      cancelHold();
      setExpanded(false);
      onSubmit(response);
    },
    [cancelHold, onSubmit, submittable],
  );

  const saveNote = useCallback(
    (sendImmediately: boolean) => {
      if (!current) return;
      const base =
        draftsRef.current[current.id] ?? effectiveDraft(session, current);
      if (!base.feedback.trim()) return;
      const updated = patchDraft(current, { decision: "discuss" }, true);
      setNoteOpen((prev) => ({ ...prev, [current.id]: false }));
      if (sendImmediately) {
        const nextDrafts = { ...draftsRef.current, [current.id]: updated };
        sendResponseNow(buildDiscussResponse(session, nextDrafts));
      } else {
        advanceAfterDecision(current.id);
      }
    },
    [advanceAfterDecision, current, patchDraft, sendResponseNow, session],
  );

  const startConfirm = useCallback(() => {
    if (busy || !submittable || holdRemainingRef.current !== null) return;
    if (counts.discuss > 0) {
      sendResponseNow(buildDiscussResponse(session, draftsRef.current));
      return;
    }
    const blocked = confirmBlockedReason(session, draftsRef.current);
    if (blocked) {
      setLocalError(blocked);
      return;
    }
    const response = buildConfirmResponse(session, draftsRef.current);
    if (!confirmHasGithubWork(counts)) {
      sendResponseNow(response);
      return;
    }
    const actionSummary = confirmLabel(counts);
    const description = session.pullRequest
      ? `${actionSummary} on ${triagePrLabel(session.pullRequest)}`
      : actionSummary;
    holdRemainingRef.current = TRIAGE_UNDO_SECONDS;
    setExpanded(false);
    startSubmitHold({
      key: holdKey,
      seconds: TRIAGE_UNDO_SECONDS,
      formatMessage: (remaining) => `Confirming triage in ${remaining}s`,
      description,
      cancelledMessage: "Triage confirmation cancelled",
      commit: () => onSubmitRef.current(response),
    });
  }, [busy, counts, holdKey, sendResponseNow, session, submittable]);

  const openFile = useCallback(() => {
    if (!current?.location) return;
    const { path, line, startLine } = current.location;
    if (environmentId) {
      const opened = navigate.experimental_openFilePreview({
        target: {
          kind: "workspace",
          environmentId,
          path,
          ...(session.pullRequest?.headSha
            ? { experimental_ref: session.pullRequest.headSha }
            : {}),
        },
        location:
          line !== undefined
            ? {
                kind: "range",
                startLine: Math.min(startLine ?? line, line),
                endLine: Math.max(startLine ?? line, line),
              }
            : null,
      });
      if (opened) return;
    }
    const url = triageGithubBlobUrl(session.pullRequest, path, line, startLine);
    if (url) navigate.openUrl(url);
  }, [current, environmentId, navigate, session.pullRequest]);

  const primaryAction = useCallback(() => {
    if (step.kind === "confirm") {
      startConfirm();
      return;
    }
    if (!current || !currentDraft) return;
    if (noteOpen[current.id]) {
      if (currentDraft.feedback.trim()) saveNote(false);
      else noteRef.current?.focus();
      return;
    }
    decide(current.recommendedAction, { advance: true });
  }, [
    current,
    currentDraft,
    decide,
    noteOpen,
    saveNote,
    startConfirm,
    step.kind,
  ]);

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
    const key = event.key.toLowerCase();
    if (event.repeat && !REPEATABLE_KEYS.has(key)) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      primaryAction();
      return;
    }
    if (isTypingTarget(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;

    const onItem =
      step.kind === "item" && current !== null && currentDraft !== null;
    const allowReply = canReplyToItem(session);
    const handled = (() => {
      switch (key) {
        case "j":
          move(1);
          return true;
        case "k":
          move(-1);
          return true;
        case "g":
          select({ kind: "confirm" });
          return true;
        case "a":
          if (!onItem) return false;
          decide(current.recommendedAction, { advance: true });
          return true;
        case "f":
          if (!onItem || isWithdrawn(current, currentDraft)) return false;
          decide("fix", { advance: true });
          return true;
        case "r":
          if (!onItem || !allowReply || isWithdrawn(current, currentDraft)) {
            return false;
          }
          decide("reply", { advance: true });
          return true;
        case "l":
          if (!onItem || isWithdrawn(current, currentDraft)) return false;
          decide("defer", { advance: true });
          return true;
        case "s":
          if (!onItem) return false;
          decide("skip", { advance: true });
          return true;
        case "d":
          if (!onItem || isWithdrawn(current, currentDraft)) return false;
          openNote();
          return true;
        case "e":
          if (!onItem || !allowReply) return false;
          setReplyView("markdown");
          requestAnimationFrame(() => replyRef.current?.focus());
          return true;
        case "p":
          if (!onItem || !allowReply) return false;
          setReplyView("preview");
          return true;
        case "o":
          if (!onItem || !current.location) return false;
          openFile();
          return true;
        default:
          return false;
      }
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const prUrl = session.pullRequest
    ? safeExternalUrl(triagePrUrl(session.pullRequest))
    : null;
  const prTitle =
    trackedPullRequest?.title ?? session.pullRequest?.title ?? null;
  const footerError = localError ?? error ?? null;
  const currentIndex =
    step.kind === "item"
      ? session.items.findIndex((item) => item.id === step.id)
      : -1;
  const progressReadout = (
    <span className="text-xs tabular-nums text-muted-foreground">
      {step.kind === "confirm"
        ? "Confirm"
        : `${currentIndex + 1} of ${session.items.length}`}
    </span>
  );

  const openModal = (initialStep?: TriageStep) => {
    if (initialStep) select(initialStep);
    setExpanded(true);
  };

  const holdStatus =
    holdRemaining !== null ? (
      <span
        role="status"
        aria-live="polite"
        className="text-xs font-medium tabular-nums text-(--ws-needs-input-text)"
      >
        Confirming in {holdRemaining}s
      </span>
    ) : busy ? (
      <span
        role="status"
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
        Sending
      </span>
    ) : null;

  const summarySentence =
    doneCount > 0 ? decisionSummary(counts) : recommendationBreakdown(session);

  const collapsedCard = (
    <div
      data-ws-review-triage-form=""
      data-ws-review-triage-layout={layout}
      className="flex max-h-[var(--ws-inline-card-max-h,none)] min-h-0 min-w-0 flex-col text-foreground"
    >
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="ws-t-h2 m-0 text-foreground [overflow-wrap:anywhere]">
            <ThreadMentionText text={session.title} />
          </h3>
          {session.pullRequest ? (
            prUrl ? (
              <UrlLink
                href={prUrl}
                className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
              >
                {triagePrLabel(session.pullRequest)}
              </UrlLink>
            ) : (
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                {triagePrLabel(session.pullRequest)}
              </span>
            )
          ) : null}
        </div>

        {prTitle && prTitle !== session.title ? (
          <p className="m-0 line-clamp-1 text-xs text-muted-foreground">
            {prTitle}
          </p>
        ) : null}

        <p className="m-0 text-[13px] leading-[1.45] text-muted-foreground">
          {plural(session.items.length, "item")}. {summarySentence}
        </p>

        <TriageRail
          session={session}
          drafts={effectiveDrafts}
          step={step}
          onSelect={(nextStep) => openModal(nextStep)}
          borderless
          highlightActive={false}
          showProgress={false}
        />

        {session.submissionError ? (
          <InlineError className="whitespace-pre-wrap text-xs leading-4 [overflow-wrap:anywhere]">
            GitHub rejected a previous call: {session.submissionError}
          </InlineError>
        ) : null}
      </div>

      <CardActionFooter
        variant="card"
        className="shrink-0 py-1.5"
        leftClassName="flex-1"
        left={
          <>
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
              <InlineError className="line-clamp-2 min-w-0 flex-1 leading-snug">
                {footerError}
              </InlineError>
            ) : null}
          </>
        }
        hold={
          holdRemaining !== null
            ? {
                label: (
                  <span className="tabular-nums text-(--ws-needs-input-text)">
                    Confirming in {holdRemaining}s
                  </span>
                ),
                onUndo: cancelHold,
                buttonClassName: COLLAPSED_FOOTER_BUTTON_CLASS,
              }
            : null
        }
        status={busy ? holdStatus : null}
        right={
          <Button
            type="button"
            size="sm"
            className={COLLAPSED_FOOTER_BUTTON_CLASS}
            disabled={busy}
            onClick={() => openModal()}
          >
            {openTriageLabel(session, counts)}
          </Button>
        }
      />
    </div>
  );

  const allowReply = canReplyToItem(session);
  const currentWithdrawn = Boolean(
    current && currentDraft && isWithdrawn(current, currentDraft),
  );
  const currentAlreadyFixed = Boolean(current?.assessment.fixedInCommit);
  const currentWillResolve = Boolean(
    current &&
    currentDraft &&
    canResolveItem(session, current) &&
    currentDraft.reply.resolveThread,
  );
  const currentReplyLabel = currentWillResolve
    ? "Reply & resolve"
    : "Post reply";

  const showDockedNote = Boolean(
    step.kind === "item" &&
    current &&
    currentDraft &&
    !currentWithdrawn &&
    noteOpen[current.id],
  );
  const showDockedReply = Boolean(
    step.kind === "item" &&
    current &&
    currentDraft &&
    !currentWithdrawn &&
    !showDockedNote &&
    allowReply,
  );
  const currentReplyPreview =
    allowReply && currentDraft?.reply.body.trim()
      ? stripInlineMarkdown(firstLine(currentDraft.reply.body))
      : null;

  const renderDockedTray = () => {
    if (!showDockedNote && !showDockedReply) return null;
    return (
      <div
        data-ws-triage-tray=""
        className="shrink-0 border-t border-border/70 bg-surface-recessed/40 px-7 py-3.5"
      >
        <div className="mx-auto w-full max-w-[72rem]">
          {showDockedNote && current && currentDraft ? (
            <DockedNoteComposer
              key={`${current.id}:${current.revision}`}
              feedback={currentDraft.feedback}
              feedbackVersion={noteVersion}
              scope={currentDraft.feedbackScope}
              undecidedCount={counts.undecided}
              replyPreview={currentReplyPreview}
              noteRef={noteRef}
              disabled={busy}
              onFeedback={(feedback) => {
                patchDraftText(current, { feedback });
              }}
              onScope={(feedbackScope: TriageFeedbackScope) => {
                patchDraft(current, { feedbackScope }, true);
              }}
              onSave={() => saveNote(false)}
              onSend={() => saveNote(true)}
              onClose={closeNote}
            />
          ) : showDockedReply && current && currentDraft ? (
            <section aria-labelledby={`ws-triage-reply-${current.id}`}>
              <ReplyEditor
                headingId={`ws-triage-reply-${current.id}`}
                session={session}
                item={current}
                draft={currentDraft}
                view={replyView}
                onViewChange={(nextView) => {
                  setDrafts(draftsRef.current);
                  setReplyView(nextView);
                }}
                onReplyChange={(reply: ReviewTriageReplyDraft) => {
                  patchDraft(current, { reply }, true);
                }}
                onReplyBodyChange={(body: string) => {
                  const base =
                    draftsRef.current[current.id] ??
                    effectiveDraft(session, current);
                  patchDraftText(current, { reply: { ...base.reply, body } });
                }}
                textareaRef={replyRef}
                disabled={busy}
                docked
              />
            </section>
          ) : null}
        </div>
      </div>
    );
  };

  const renderModalFooter = () => (
    <CardActionFooter
      variant="modal"
      leftClassName={footerError ? "flex-1 gap-1.5" : undefined}
      left={
        <>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={cn(
              "-ml-2 px-2 text-muted-foreground",
              FOOTER_BUTTON_CLASS,
            )}
            disabled={busy}
            onClick={() => {
              cancelHold();
              setExpanded(false);
              onDismiss();
            }}
          >
            Dismiss
          </Button>
          <ReviewModalNavButtons
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            prevDisabled={busy || (step.kind === "item" && currentIndex <= 0)}
            nextDisabled={busy || step.kind === "confirm"}
          />
          {footerError ? (
            <InlineError className="line-clamp-2 min-w-0 flex-1 leading-snug">
              {footerError}
            </InlineError>
          ) : null}
        </>
      }
      right={
        holdRemaining !== null ? (
          <>
            {holdStatus}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
              onClick={cancelHold}
            >
              Undo
              <KeyChip variant="quiet">Esc</KeyChip>
            </Button>
          </>
        ) : step.kind === "confirm" ? (
          <>
            {busy ? holdStatus : null}
            <Button
              type="button"
              size="sm"
              className={FOOTER_BUTTON_CLASS}
              disabled={busy || !submittable}
              onClick={startConfirm}
            >
              {confirmLabel(counts)}
              <KeyChip variant="quiet" className="text-current opacity-70">
                ⌘↩
              </KeyChip>
            </Button>
          </>
        ) : current && currentDraft ? (
          <>
            <Button
              type="button"
              size="sm"
              variant={currentDraft.decision === "skip" ? "secondary" : "ghost"}
              className={FOOTER_BUTTON_CLASS}
              disabled={busy}
              onClick={() => decide("skip", { advance: true })}
            >
              Skip
              <KeyChip variant="quiet">S</KeyChip>
            </Button>
            {!currentWithdrawn ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    currentDraft.decision === "discuss" || noteOpen[current.id]
                      ? "secondary"
                      : "outline"
                  }
                  className={cn(
                    currentDraft.decision !== "discuss" &&
                      !noteOpen[current.id] &&
                      "bg-background/60",
                    FOOTER_BUTTON_CLASS,
                  )}
                  disabled={busy}
                  onClick={openNote}
                >
                  Discuss
                  <KeyChip variant="quiet">D</KeyChip>
                </Button>
                {(() => {
                  const deferPrimary =
                    currentDraft.decision === "defer" ||
                    (current.recommendedAction === "defer" &&
                      currentDraft.decision === "undecided");
                  const fixPrimary =
                    currentDraft.decision === "fix" ||
                    (current.recommendedAction === "fix" &&
                      currentDraft.decision === "undecided");
                  const replyPrimary =
                    currentDraft.decision === "reply" ||
                    (current.recommendedAction === "reply" &&
                      currentDraft.decision === "undecided");
                  const deferHint =
                    current.recommendedAction === "defer" && deferPrimary
                      ? "A"
                      : "L";
                  const fixHint =
                    current.recommendedAction === "fix" && fixPrimary
                      ? "A"
                      : "F";
                  const replyHint =
                    current.recommendedAction === "reply" && replyPrimary
                      ? "A"
                      : "R";
                  return (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant={deferPrimary ? "default" : "outline"}
                        className={cn(
                          !deferPrimary && "bg-background/60",
                          FOOTER_BUTTON_CLASS,
                        )}
                        disabled={busy}
                        onClick={() => decide("defer", { advance: true })}
                      >
                        Defer
                        <KeyChip
                          variant="quiet"
                          className={
                            deferPrimary ? "text-current opacity-70" : undefined
                          }
                        >
                          {deferHint}
                        </KeyChip>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          fixPrimary
                            ? "default"
                            : currentAlreadyFixed
                              ? "ghost"
                              : "outline"
                        }
                        className={cn(
                          !fixPrimary &&
                            !currentAlreadyFixed &&
                            "bg-background/60",
                          !fixPrimary &&
                            currentAlreadyFixed &&
                            "text-muted-foreground",
                          FOOTER_BUTTON_CLASS,
                        )}
                        disabled={busy}
                        onClick={() => decide("fix", { advance: true })}
                      >
                        Fix
                        <KeyChip
                          variant="quiet"
                          className={
                            fixPrimary ? "text-current opacity-70" : undefined
                          }
                        >
                          {fixHint}
                        </KeyChip>
                      </Button>
                      {allowReply ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={replyPrimary ? "default" : "outline"}
                          className={cn(
                            !replyPrimary && "bg-background/60",
                            FOOTER_BUTTON_CLASS,
                          )}
                          disabled={busy}
                          onClick={() => decide("reply", { advance: true })}
                        >
                          {currentReplyLabel}
                          <KeyChip
                            variant="quiet"
                            className={
                              replyPrimary
                                ? "text-current opacity-70"
                                : undefined
                            }
                          >
                            {replyHint}
                          </KeyChip>
                        </Button>
                      ) : null}
                    </>
                  );
                })()}
              </>
            ) : null}
          </>
        ) : null
      }
    />
  );

  const currentRetryCode = useCallback(() => {
    if (current) codeCache.retry(current);
  }, [codeCache, current]);

  const stepContent =
    step.kind === "confirm" ? (
      <TriageConfirmStep
        session={session}
        drafts={effectiveDrafts}
        counts={counts}
        firstUndecided={firstUndecided}
        onJump={(itemId) => select({ kind: "item", id: itemId })}
      />
    ) : current && currentDraft ? (
      <TriageItemStep
        session={session}
        item={current}
        draft={currentDraft}
        displayCode={displayCode}
        codeLoading={codeLoading}
        onRetryCode={current.location ? currentRetryCode : undefined}
        codeView={codeView}
        onCodeView={setCodeView}
        onRestore={() => {
          patchDraft(current, { restored: true, decision: "undecided" }, true);
        }}
        environmentId={environmentId}
        disabled={busy}
        tall
      />
    ) : null;

  const prShape = trackedPullRequest
    ? pullRequestShape(trackedPullRequest.status)
    : "open";
  const prTone = trackedPullRequest
    ? pullRequestTone(trackedPullRequest)
    : "muted";
  const prStatusLabel = trackedPullRequest
    ? statusHeading(trackedPullRequest, Date.now())
    : null;
  const prBranches =
    trackedPullRequest &&
    trackedPullRequest.headRefName &&
    trackedPullRequest.baseRefName
      ? {
          head: trackedPullRequest.headRefName,
          base: trackedPullRequest.baseRefName,
        }
      : null;
  const prDiffstat =
    trackedPullRequest &&
    (trackedPullRequest.changedFiles > 0 ||
      trackedPullRequest.additions > 0 ||
      trackedPullRequest.deletions > 0)
      ? {
          files: trackedPullRequest.changedFiles,
          additions: trackedPullRequest.additions,
          deletions: trackedPullRequest.deletions,
        }
      : null;
  const prHeadSha = session.pullRequest?.headSha
    ? shortSha(session.pullRequest.headSha)
    : null;

  const modalSurface = expanded ? (
    // Captures bubbled keyboard shortcuts inside the triage modal.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={modalFormRef}
      data-ws-review-triage-form=""
      data-ws-review-triage-layout="dialog"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex h-full min-h-0 flex-1 flex-col text-foreground outline-none"
    >
      <ReviewModalHeader
        icon={
          session.pullRequest ? (
            <span
              data-tone={prTone}
              aria-hidden="true"
              className="ws-pr-toned inline-flex shrink-0 items-center text-[color:var(--ws-pr-tone)]"
            >
              <Icon name={PULL_REQUEST_ICON[prShape]} className="size-4" />
            </span>
          ) : undefined
        }
        title={<ThreadMentionText text={session.title} />}
        meta={
          session.pullRequest ? (
            <>
              <PrContextMetaItems
                label={triagePrLabel(session.pullRequest)}
                url={prUrl}
                tracked={trackedPullRequest}
                statusLabel={prStatusLabel}
                tone={prTone}
                branches={prBranches}
                diffstat={prDiffstat}
                reviewedSha={prHeadSha}
                shaPrefix="Head"
              />
              {!trackedPullRequest && prTitle && prTitle !== session.title ? (
                <span className="min-w-0 truncate text-muted-foreground">
                  {prTitle}
                </span>
              ) : null}
            </>
          ) : session.summary ? (
            <span className="min-w-0 truncate text-muted-foreground">
              <ThreadMentionText text={session.summary} />
            </span>
          ) : undefined
        }
        trailing={progressReadout}
        onClose={() => setExpanded(false)}
      />

      <div className="shrink-0 border-b border-border/70 bg-background px-5 py-1.5 min-[1100px]:hidden">
        <TriageRail
          session={session}
          drafts={effectiveDrafts}
          step={step}
          onSelect={select}
          borderless
        />
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="hidden min-h-0 min-[1100px]:flex">
          <TriageList
            session={session}
            drafts={effectiveDrafts}
            step={step}
            onSelect={select}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            role="presentation"
            ref={scrollRef}
            className="@container/question min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-7 py-6"
            onKeyDown={(event) => {
              if (
                event.target !== event.currentTarget &&
                isTypingTarget(event.target) &&
                event.key === "Escape"
              ) {
                event.stopPropagation();
              }
            }}
          >
            <div className="mx-auto w-full max-w-[72rem]">{stepContent}</div>
          </div>

          {renderDockedTray()}
        </div>
      </div>

      {renderModalFooter()}
    </div>
  ) : null;

  return (
    <>
      {collapsedCard}
      <CardModalShell
        open={expanded}
        onOpenChange={setExpanded}
        title={session.title}
        size="wide"
        focusRef={modalFormRef}
        holdRemainingRef={holdRemainingRef}
        onCancelHold={cancelHold}
      >
        {modalSurface}
      </CardModalShell>
    </>
  );
}
