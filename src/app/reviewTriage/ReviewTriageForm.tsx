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
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Hint } from "../Hint.tsx";
import { safeExternalUrl } from "../pullRequests/model.ts";
import type { CodeView } from "../prReview/FindingCode.tsx";
import { stripInlineMarkdown } from "../prReview/pr-review-state.ts";
import {
  cancelSubmitHold,
  setSubmitHoldUndoHandler,
  startSubmitHold,
  useSubmitHold,
} from "../prReview/submitHold.ts";
import {
  FOOTER_BUTTON_CLASS,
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
  "h-7 text-[12px] max-md:pointer-coarse:h-11 max-md:pointer-coarse:text-sm";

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
    const key = codeKey(item, headRef.current, path);
    if (cache.current.has(key) || inflight.current.has(key)) return;
    inflight.current.add(key);
    void load
      .current(item.id, path)
      .then((code) => {
        cache.current.set(key, { code, error: false });
        byPath.current.set(filePath, code);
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

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "TEXTAREA" ||
    tag === "INPUT" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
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
      <div className="overflow-hidden rounded-md border border-border bg-background focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30">
        <DraftTextarea
          ref={noteRef}
          aria-label="Note to the agent"
          rows={2}
          value={text}
          disabled={disabled}
          maxLength={MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH}
          placeholder="Ask a question or say what to change"
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            onFeedback(next);
          }}
          onKeyDown={onKeyDown}
          className="block max-h-36 min-h-14 w-full resize-y bg-transparent px-3 py-2 text-[13px] leading-[1.5] text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
        />
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 bg-surface-recessed px-2 py-1.5">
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
        </div>
      </div>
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
  const draftsRef = useRef(drafts);
  useLayoutEffect(() => {
    draftsRef.current = drafts;
  });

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
  const [advancing, setAdvancing] = useState(false);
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
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (changed) setDrafts(next);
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
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, []);

  const current = useMemo(() => {
    if (step.kind !== "item") return null;
    return session.items.find((item) => item.id === step.id) ?? null;
  }, [session.items, step]);

  const currentDraft = current
    ? (drafts[current.id] ?? effectiveDraft(session, current))
    : null;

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
    ? (currentCodeEntry?.code ?? codeCache.lastFor(current.location.path))
    : null;
  const codeLoading = Boolean(
    expanded && current?.location && currentCodeEntry === null,
  );

  const counts = useMemo(
    () => triageCounts(session, drafts),
    [session, drafts],
  );
  const firstUndecided = useMemo(
    () => firstUndecidedId(session, drafts),
    [session, drafts],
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
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const run = () => {
        void saveDraft({ decision: toDecisionInput(item, draft) }).catch(
          () => {},
        );
      };
      if (immediate) run();
      else saveTimerRef.current = setTimeout(run, TEXT_SAVE_MS);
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

  const select = useCallback((nextStep: TriageStep) => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    setAdvancing(false);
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
      setAdvancing(true);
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
      if (action === "reply") {
        const problem = replyBlockedReason(session, current, currentDraft);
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
      className="min-w-0 text-foreground"
    >
      <div className="space-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="m-0 text-[15px] font-semibold leading-[1.35] text-foreground [overflow-wrap:anywhere]">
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
          drafts={drafts}
          step={step}
          onSelect={(nextStep) => openModal(nextStep)}
          borderless
          highlightActive={false}
          showProgress={false}
        />

        {session.submissionError ? (
          <p
            role="alert"
            className="m-0 whitespace-pre-wrap text-[12.5px] leading-[1.45] text-(--ws-failed-text) [overflow-wrap:anywhere]"
          >
            GitHub rejected a previous call: {session.submissionError}
          </p>
        ) : null}
      </div>

      <div className="-mx-4 -mb-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-lg border-t border-border/70 bg-surface-recessed px-4 py-1.5">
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
              {holdStatus}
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
              {busy ? holdStatus : null}
              <Button
                type="button"
                size="sm"
                className={COLLAPSED_FOOTER_BUTTON_CLASS}
                disabled={busy}
                onClick={() => openModal()}
              >
                {openTriageLabel(session, counts)}
              </Button>
            </>
          )}
        </div>
      </div>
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

  const renderDockedTray = () => (
    <div
      data-ws-triage-tray=""
      className="shrink-0 border-t border-border bg-surface-recessed px-6 py-3"
    >
      <div className="mx-auto w-full max-w-6xl space-y-3">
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
              patchDraft(current, { feedback }, false);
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
              onViewChange={setReplyView}
              onReplyChange={(reply: ReviewTriageReplyDraft) => {
                patchDraft(current, { reply }, true);
              }}
              onReplyBodyChange={(body: string) => {
                const base =
                  draftsRef.current[current.id] ??
                  effectiveDraft(session, current);
                patchDraft(current, { reply: { ...base.reply, body } }, false);
              }}
              textareaRef={replyRef}
              disabled={busy}
              docked
            />
          </section>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={cn("-ml-2 px-2", FOOTER_BUTTON_CLASS)}
              disabled={busy || (step.kind === "item" && currentIndex <= 0)}
              onClick={() => move(-1)}
            >
              Prev
              <KeyChip variant="quiet">K</KeyChip>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={cn("px-2", FOOTER_BUTTON_CLASS)}
              disabled={busy || step.kind === "confirm"}
              onClick={() => move(1)}
            >
              Next
              <KeyChip variant="quiet">J</KeyChip>
            </Button>
          </div>

          {footerError ? (
            <p
              role="alert"
              className="line-clamp-2 min-w-0 flex-1 text-xs text-(--ws-failed-text)"
            >
              {footerError}
            </p>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {holdRemaining !== null ? (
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
                  variant={
                    currentDraft.decision === "skip" ? "secondary" : "ghost"
                  }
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
                        currentDraft.decision === "discuss" ||
                        noteOpen[current.id]
                          ? "secondary"
                          : "outline"
                      }
                      className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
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
                                deferPrimary
                                  ? "text-current opacity-70"
                                  : undefined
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
                                fixPrimary
                                  ? "text-current opacity-70"
                                  : undefined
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
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  const stepContent =
    step.kind === "confirm" ? (
      <TriageConfirmStep
        session={session}
        drafts={drafts}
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
        onRetryCode={
          current.location ? () => codeCache.retry(current) : undefined
        }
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

  const modalSurface = expanded ? (
    // Captures bubbled keyboard shortcuts inside the triage modal.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={modalFormRef}
      data-ws-review-triage-form=""
      data-ws-review-triage-layout="dialog"
      data-advancing={advancing ? "" : undefined}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex h-full min-h-0 flex-1 flex-col text-foreground outline-none"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface-recessed px-5 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="m-0 text-[15px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
              <ThreadMentionText text={session.title} />
            </h2>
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
            <p className="m-0 mt-0.5 line-clamp-1 text-xs text-muted-foreground">
              {prTitle}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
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
        </div>
      </header>

      <div className="shrink-0 border-b border-border/70 bg-background px-5 py-1.5 lg:hidden">
        <TriageRail
          session={session}
          drafts={drafts}
          step={step}
          onSelect={select}
          borderless
        />
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="hidden min-h-0 w-64 shrink-0 border-r border-border/70 bg-surface-recessed/40 lg:flex">
          <TriageList
            session={session}
            drafts={drafts}
            step={step}
            onSelect={select}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            role="presentation"
            ref={scrollRef}
            className="@container/question min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5"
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
            <div className="mx-auto w-full max-w-6xl">{stepContent}</div>
          </div>

          {renderDockedTray()}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {collapsedCard}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent
          hideCloseButton
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            modalFormRef.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            if (holdRemainingRef.current !== null) {
              event.preventDefault();
              cancelHold();
            } else if (isTypingTarget(event.target)) {
              event.preventDefault();
            }
          }}
          className="flex h-[min(92dvh,64rem)] w-[min(96vw,84rem)] max-w-[84rem] flex-col gap-0 overflow-hidden border-border bg-background p-0 sm:max-w-[84rem]"
        >
          <DialogTitle className="sr-only">{session.title}</DialogTitle>
          {modalSurface}
        </DialogContent>
      </Dialog>
    </>
  );
}
