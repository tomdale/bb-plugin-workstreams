import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { UrlLink, useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { cn } from "@/lib/utils";
import {
  MAX_PR_BODY_LENGTH,
  MAX_PR_FEEDBACK_LENGTH,
  MAX_PR_TITLE_LENGTH,
  type PrApprovalDraft,
  type PrApprovalResponse,
} from "../../server/prApproval/contracts.ts";
import { Diffstat } from "../kits/code/index.ts";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  AttachmentChipList,
  CARD_DETAILS_CLASS,
  CardActionFooter,
  CardModalShell,
  NoteComposer,
  ReviewModalHeader,
} from "../kits/cards/index.ts";
import { ThreadMentionMarkdown } from "../thread/ThreadMentionMarkdown.tsx";
import { Hint } from "../Hint.tsx";
import {
  FOOTER_BUTTON_CLASS,
  InlineError,
  SegmentedControl,
  type SegmentedOption,
} from "../primitives/index.ts";
import { PrCodeEvidenceView } from "./PrCodeEvidenceView.tsx";
import { PrDiffView } from "./PrDiffView.tsx";
import {
  actionHeading,
  allPrTitlesValid,
  approveButtonLabel,
  buildPrApprovalResponse,
  canSubmitChanges,
  codeEvidenceTabLabel,
  draftStateFor,
  firstUnviewedPrIndex,
  githubCompareUrl,
  hasCodeEvidence,
  hasCodeEvidenceLists,
  isPrEdited,
  isStackChainBroken,
  restorePrApprovalState,
  serializePrApprovalState,
  viewedPrCount,
  type PrApprovalFormState,
  type PrBodyMode,
  type PrFeedbackScope,
  type PrDraftEditState,
} from "./pr-approval-state.ts";

const TITLE_COUNT_THRESHOLD = Math.floor(MAX_PR_TITLE_LENGTH * 0.85);
const FEEDBACK_COUNT_THRESHOLD = Math.floor(MAX_PR_FEEDBACK_LENGTH * 0.8);

const FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

/**
 * Bounded description panel in the docked composer card: caps at
 * `min(20rem, 38dvh)` and shrinks cleanly on short cards without reporting a
 * large `max-content` intrinsic size to BB's sticky composer container.
 */
const DOCKED_BODY_PANEL_CLASS = "min-h-0 max-h-[min(20rem,38dvh)] shrink";

interface StackRailProps {
  currentIndex: number;
  pullRequests: readonly PrApprovalDraft[];
  state: PrApprovalFormState;
  onSelect: (index: number) => void;
}

/**
 * Stack navigation rail showing the base-to-tip chain, reviewed progress,
 * and per-PR edited/invalid indicators. Arrow keys move between PR steps.
 */
function StackRail({
  currentIndex,
  pullRequests,
  state,
  onSelect,
}: StackRailProps) {
  const compact = useIsCompactViewport();
  const rootBase = pullRequests[0]?.base ?? "";
  const reviewed = viewedPrCount(pullRequests, state);
  const steps = pullRequests.map((pr, index) => {
    const draft = draftStateFor(state, pr);
    const edited = isPrEdited(pr, draft);
    const invalid = draft.title.trim().length === 0;
    const viewed = state.viewed[pr.id] === true;
    const label = draft.title.trim() || pr.head;
    const statusParts = [
      viewed ? "reviewed" : "not yet reviewed",
      ...(edited ? ["edited"] : []),
      ...(invalid ? ["title required"] : []),
    ];
    return {
      pr,
      index,
      active: index === currentIndex,
      edited,
      invalid,
      viewed,
      label,
      ariaLabel: `Pull request ${index + 1} of ${pullRequests.length}: ${label}, ${statusParts.join(", ")}`,
    };
  });
  const current = steps[currentIndex];

  const moveStep = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        "[data-ws-stack-step]",
      ),
    );
    const currentPos = buttons.indexOf(event.target as HTMLButtonElement);
    if (currentPos < 0) return;
    event.preventDefault();
    const nextIndex = (currentPos + step + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
    onSelect(nextIndex);
  };

  if (compact) {
    return (
      <div
        role="group"
        aria-label="Pull requests in stack"
        className="mb-1.5 flex shrink-0 items-center gap-2.5"
      >
        <div className="flex items-center">
          {steps.map(
            ({ pr, index, active, edited, invalid, viewed, ariaLabel }) => (
              <button
                key={pr.id}
                type="button"
                data-ws-stack-step=""
                onClick={() => onSelect(index)}
                aria-current={active ? "step" : undefined}
                aria-label={ariaLabel}
                className="group flex cursor-pointer items-center px-1 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-4"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "block h-[7px] rounded-full transition-[width,background-color] duration-150 motion-reduce:transition-none",
                    active
                      ? "w-[18px] bg-(--ws-needs-input-strong)"
                      : invalid
                        ? "w-[7px] bg-(--ws-failed-text)"
                        : edited
                          ? "w-[7px] bg-(--ws-needs-input-strong)"
                          : viewed
                            ? "w-[7px] bg-(--ws-complete-text)"
                            : "w-[7px] bg-foreground/20 group-hover:bg-foreground/40",
                  )}
                />
              </button>
            ),
          )}
        </div>
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
          {current?.label}
        </span>
        <span className="ml-auto shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
          {currentIndex + 1} of {pullRequests.length}
        </span>
      </div>
    );
  }

  return (
    <div className="mb-2 flex shrink-0 items-center gap-2 border-b border-border pb-1.5">
      <div
        role="toolbar"
        aria-label="Pull request stack"
        tabIndex={-1}
        onKeyDown={moveStep}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden"
      >
        {rootBase ? (
          /* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */
          <code className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
            {rootBase}
          </code>
        ) : null}
        {steps.map(
          ({
            pr,
            index,
            active,
            edited,
            invalid,
            viewed,
            label,
            ariaLabel,
          }) => {
            const broken = isStackChainBroken(pullRequests, index);
            return (
              <div
                key={pr.id}
                className="flex min-w-0 shrink-0 items-center gap-1"
              >
                <Icon
                  name="ChevronRight"
                  aria-hidden
                  className={cn(
                    "size-3 shrink-0",
                    broken
                      ? "text-(--ws-failed-text)"
                      : "text-muted-foreground/70",
                  )}
                />
                <Hint label={`${label} (${pr.head} into ${pr.base})`}>
                  <button
                    type="button"
                    data-ws-stack-step=""
                    onClick={() => onSelect(index)}
                    aria-current={active ? "step" : undefined}
                    aria-label={ariaLabel}
                    className={cn(
                      "flex max-w-[200px] cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] font-medium leading-[1.35] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                      active
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
                    )}
                  >
                    {!active && viewed && !invalid ? (
                      <Icon
                        name="Check"
                        aria-hidden
                        className="size-3 shrink-0 text-(--ws-complete-text)"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="shrink-0 tabular-nums text-muted-foreground"
                      >
                        {index + 1}.
                      </span>
                    )}
                    <span className="truncate">{label}</span>
                    {invalid ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-(--ws-failed-text)"
                      />
                    ) : edited ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-(--ws-needs-input-strong)"
                      />
                    ) : null}
                  </button>
                </Hint>
              </div>
            );
          },
        )}
      </div>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {reviewed} of {pullRequests.length} reviewed
      </span>
    </div>
  );
}

interface TitleFieldProps {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

/**
 * Wraps long pull request titles across lines while staying single-line
 * (newlines are stripped). Displays a subtle edit cue at rest so touch and
 * desktop reviewers can spot click-to-edit immediately.
 */
function PrTitleField({ value, disabled, onChange }: TitleFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (FIELD_SIZING || !node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);
  return (
    <div className="group/title relative flex items-start gap-1.5">
      <DraftTextarea
        ref={ref}
        aria-label="Pull request title"
        rows={1}
        value={value}
        disabled={disabled}
        maxLength={MAX_PR_TITLE_LENGTH}
        placeholder="Pull request title"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const node = event.currentTarget;
          if (!FIELD_SIZING) {
            node.style.height = "auto";
            node.style.height = `${node.scrollHeight}px`;
          }
          onChange(node.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className={cn(
          "-mx-1.5 block min-h-[calc(1lh+0.25rem+2px)] flex-1 resize-none rounded-md field-sizing-content border border-transparent bg-transparent px-1.5 py-0.5 text-[18px] font-semibold leading-[1.35] tracking-[-0.01em] text-foreground outline-none transition-colors duration-100 placeholder:text-muted-foreground max-md:pointer-coarse:border-border/50 max-md:pointer-coarse:text-[20px]",
          "hover:border-border/70 hover:bg-background/40",
          "focus-visible:border-ring/50 focus-visible:bg-background/70 focus-visible:ring-1 focus-visible:ring-ring/30",
          "disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent",
        )}
      />
      {!disabled && !focused ? (
        <button
          type="button"
          aria-label="Edit pull request title"
          onClick={() => ref.current?.focus()}
          className="mt-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon name="Edit" className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

const PrBodyPreview = memo(function PrBodyPreview({ body }: { body: string }) {
  return (
    <div className="px-4 py-3 text-[13px] leading-[1.55] text-foreground">
      <ThreadMentionMarkdown content={body} className={CARD_DETAILS_CLASS} />
    </div>
  );
});

interface PrApprovalFormProps {
  persistenceKey?: string;
  projectId?: string | null;
  onUploadAttachment?: (
    file: File,
  ) => Promise<PrApprovalFormState["attachments"][number]>;
  pullRequests: readonly PrApprovalDraft[];
  summary?: string;
  disabled: boolean;
  cancelDisabled: boolean;
  onSubmit: (response: PrApprovalResponse) => void;
  onCancel: () => void;
  error?: string | null;
}

export function PrApprovalForm({
  persistenceKey,
  projectId: targetProjectId,
  onUploadAttachment,
  pullRequests,
  summary,
  disabled,
  cancelDisabled,
  onSubmit,
  onCancel,
  error,
}: PrApprovalFormProps) {
  const storageKey = persistenceKey
    ? `ws-pr-approval-draft:${persistenceKey}`
    : null;
  const [formState, setFormState] = useState<PrApprovalFormState>(() => {
    try {
      const saved = storageKey ? sessionStorage.getItem(storageKey) : null;
      return restorePrApprovalState(saved, pullRequests);
    } catch {
      return restorePrApprovalState(null, pullRequests);
    }
  });
  const [currentIndex, setCurrentIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [submittingKind, setSubmittingKind] = useState<
    "approved" | "changes_requested" | null
  >(null);
  const [uploading, setUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const bodyEditorRef = useRef<HTMLTextAreaElement>(null);
  const feedbackRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isCompactViewport = useIsCompactViewport();
  const pointerCoarse = usePointerCoarse();
  const softKeyboard = isCompactViewport && pointerCoarse;
  const context = useBbContext();
  const projectId = targetProjectId ?? context.projectId;
  const canAttach = Boolean(onUploadAttachment || projectId);
  const sdk = useSdk();

  const latestState = useRef(formState);
  useLayoutEffect(() => {
    latestState.current = formState;
  });
  // Keeps in-progress title, body, and feedback typing off React state until a
  // visible boundary (edited/valid/submittable state, counter, mode switch, or
  // submit) needs it, so keystrokes do not re-render Markdown or diffs.
  const pendingTextRef = useRef<{
    feedback?: string;
    drafts: Record<string, { title?: string; body?: string }>;
  }>({ drafts: {} });
  const persistTimerRef = useRef<number | null>(null);

  const mergePendingText = useCallback(
    (base: PrApprovalFormState): PrApprovalFormState => {
      const pending = pendingTextRef.current;
      const draftEntries = Object.entries(pending.drafts);
      const hasFeedback =
        pending.feedback !== undefined && pending.feedback !== base.feedback;
      if (!hasFeedback && draftEntries.length === 0) return base;
      let nextDrafts = base.drafts;
      let draftsChanged = false;
      for (const [id, patch] of draftEntries) {
        const pr = pullRequests.find((item) => item.id === id);
        if (!pr) continue;
        const prev = draftStateFor(base, pr);
        const nextTitle = patch.title ?? prev.title;
        const nextBody = patch.body ?? prev.body;
        if (nextTitle === prev.title && nextBody === prev.body) continue;
        if (!draftsChanged) nextDrafts = Object.assign({}, nextDrafts);
        nextDrafts[id] = { ...prev, title: nextTitle, body: nextBody };
        draftsChanged = true;
      }
      if (!hasFeedback && !draftsChanged) return base;
      return {
        ...base,
        ...(hasFeedback ? { feedback: pending.feedback! } : {}),
        ...(draftsChanged ? { drafts: nextDrafts } : {}),
      };
    },
    [pullRequests],
  );

  const syncPendingText = useCallback(() => {
    const merged = mergePendingText(latestState.current);
    pendingTextRef.current = { drafts: {} };
    if (merged !== latestState.current) {
      latestState.current = merged;
      setFormState(merged);
    }
    return merged;
  }, [mergePendingText]);

  const setExpandedSynced = useCallback(
    (value: boolean) => {
      syncPendingText();
      setExpanded(value);
    },
    [syncPendingText],
  );

  const persist = useCallback(
    (state: PrApprovalFormState) => {
      if (!storageKey) return;
      try {
        sessionStorage.setItem(
          storageKey,
          serializePrApprovalState(state, pullRequests),
        );
      } catch {
        /* Storage may be unavailable in embedded composers. */
      }
    },
    [storageKey, pullRequests],
  );
  const schedulePersist = useCallback(() => {
    if (!storageKey) return;
    if (persistTimerRef.current !== null)
      window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      persist(mergePendingText(latestState.current));
    }, 250);
  }, [storageKey, persist, mergePendingText]);
  useEffect(() => {
    schedulePersist();
  }, [formState, schedulePersist]);
  useEffect(
    () => () => {
      if (persistTimerRef.current !== null)
        window.clearTimeout(persistTimerRef.current);
      persist(mergePendingText(latestState.current));
    },
    [persist, mergePendingText],
  );
  if (!disabled && submittingKind !== null) {
    setSubmittingKind(null);
  }

  const safeIndex = Math.min(
    currentIndex,
    Math.max(0, pullRequests.length - 1),
  );
  const currentPr = pullRequests[safeIndex] ?? null;
  const currentDraft = currentPr ? draftStateFor(formState, currentPr) : null;

  const selectPr = useCallback(
    (index: number) => {
      const merged = syncPendingText();
      const clamped = Math.max(0, Math.min(index, pullRequests.length - 1));
      setCurrentIndex(clamped);
      const target = pullRequests[clamped];
      if (!target || merged.viewed[target.id]) return;
      const next: PrApprovalFormState = {
        ...merged,
        viewed: { ...merged.viewed, [target.id]: true },
      };
      latestState.current = next;
      setFormState(next);
    },
    [pullRequests, syncPendingText],
  );

  const updateCurrentDraft = useCallback(
    (update: (draft: PrDraftEditState) => PrDraftEditState) => {
      if (!currentPr) return;
      const base = mergePendingText(latestState.current);
      pendingTextRef.current = { drafts: {} };
      const next = {
        ...base,
        drafts: {
          ...base.drafts,
          [currentPr.id]: update(draftStateFor(base, currentPr)),
        },
      };
      latestState.current = next;
      setFormState(next);
    },
    [currentPr, mergePendingText],
  );

  const handleTitleDraft = useCallback(
    (raw: string) => {
      if (!currentPr) return;
      const value = raw.replace(/[\r\n]+/g, " ");
      const prevDraft = draftStateFor(latestState.current, currentPr);
      pendingTextRef.current.drafts[currentPr.id] = {
        ...pendingTextRef.current.drafts[currentPr.id],
        title: value,
      };
      schedulePersist();
      const nextDraft = { ...prevDraft, title: value };
      const blankChanged =
        (prevDraft.title.trim().length === 0) !== (value.trim().length === 0);
      const editedChanged =
        isPrEdited(currentPr, prevDraft) !== isPrEdited(currentPr, nextDraft);
      const countVisible =
        prevDraft.title.length >= TITLE_COUNT_THRESHOLD ||
        value.length >= TITLE_COUNT_THRESHOLD;
      if (blankChanged || editedChanged || countVisible || raw !== value) {
        syncPendingText();
      }
    },
    [currentPr, schedulePersist, syncPendingText],
  );

  const handleBodyDraft = useCallback(
    (value: string) => {
      if (!currentPr) return;
      const prevDraft = draftStateFor(latestState.current, currentPr);
      pendingTextRef.current.drafts[currentPr.id] = {
        ...pendingTextRef.current.drafts[currentPr.id],
        body: value,
      };
      schedulePersist();
      const nextDraft = { ...prevDraft, body: value };
      const bodyEditedChanged =
        (prevDraft.body !== currentPr.body) !== (value !== currentPr.body);
      const editedChanged =
        isPrEdited(currentPr, prevDraft) !== isPrEdited(currentPr, nextDraft);
      if (bodyEditedChanged || editedChanged) {
        syncPendingText();
      }
    },
    [currentPr, schedulePersist, syncPendingText],
  );

  const handleFeedbackDraft = useCallback(
    (value: string) => {
      const prev = latestState.current;
      pendingTextRef.current.feedback = value;
      schedulePersist();
      const submittableChanged =
        canSubmitChanges(prev) !==
        canSubmitChanges({ ...prev, feedback: value });
      const countVisible =
        prev.feedback.length >= FEEDBACK_COUNT_THRESHOLD ||
        value.length >= FEEDBACK_COUNT_THRESHOLD;
      if (submittableChanged || countVisible) {
        syncPendingText();
      }
    },
    [schedulePersist, syncPendingText],
  );

  const titlesValid = useMemo(
    () => allPrTitlesValid(pullRequests, formState),
    [pullRequests, formState],
  );
  const changesSubmittable = canSubmitChanges(formState);
  const nextUnviewed = useMemo(
    () => firstUnviewedPrIndex(pullRequests, formState),
    [pullRequests, formState],
  );
  const heading = useMemo(
    () => actionHeading(pullRequests, formState),
    [pullRequests, formState],
  );
  const approveText = useMemo(
    () => approveButtonLabel(pullRequests, formState),
    [pullRequests, formState],
  );

  const attachFiles = async (files: File[]) => {
    if (!canAttach || files.length === 0) return;
    setUploading(true);
    setAttachmentError(null);
    try {
      const uploaded = await Promise.all(
        files.map(async (file) => {
          if (onUploadAttachment) return onUploadAttachment(file);
          const attachment = await sdk.projects.attachments.upload({
            projectId: projectId!,
            clientFile: file,
          });
          return { ...attachment, projectId: projectId! };
        }),
      );
      const base = mergePendingText(latestState.current);
      pendingTextRef.current = { drafts: {} };
      const next = {
        ...base,
        attachments: [...base.attachments, ...uploaded],
      };
      latestState.current = next;
      setFormState(next);
    } catch (uploadError) {
      setAttachmentError(
        uploadError instanceof Error
          ? uploadError.message
          : String(uploadError),
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleApprove = () => {
    const latest = syncPendingText();
    if (disabled || !allPrTitlesValid(pullRequests, latest)) return;
    setExpanded(false);
    setSubmittingKind("approved");
    onSubmit(
      buildPrApprovalResponse(pullRequests, latest, "approved", currentPr?.id),
    );
  };

  const handleSendChanges = () => {
    const latest = syncPendingText();
    if (disabled || !canSubmitChanges(latest)) return;
    setExpanded(false);
    setSubmittingKind("changes_requested");
    onSubmit(
      buildPrApprovalResponse(
        pullRequests,
        latest,
        "changes_requested",
        currentPr?.id,
      ),
    );
  };

  const openRequestChanges = () => {
    const base = syncPendingText();
    const next = { ...base, requestingChanges: true };
    latestState.current = next;
    setFormState(next);
    requestAnimationFrame(() => feedbackRef.current?.focus());
  };

  const closeRequestChanges = () => {
    const base = syncPendingText();
    const next = { ...base, requestingChanges: false };
    latestState.current = next;
    setFormState(next);
  };

  const openBodyEdit = () => {
    updateCurrentDraft((draft) => ({ ...draft, mode: "edit" }));
    requestAnimationFrame(() => bodyEditorRef.current?.focus());
  };

  const handleFeedbackKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeRequestChanges();
      return;
    }
    if (
      softKeyboard ||
      event.nativeEvent.isComposing ||
      event.key !== "Enter" ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    handleSendChanges();
  };

  const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key === "Enter" &&
      !event.nativeEvent.isComposing &&
      !disabled
    ) {
      if (formState.requestingChanges) {
        if (changesSubmittable) {
          event.preventDefault();
          handleSendChanges();
        }
      } else if (nextUnviewed < 0 && titlesValid) {
        event.preventDefault();
        handleApprove();
      }
    }
  };

  if (!currentPr || !currentDraft) return null;

  const currentEdited = isPrEdited(currentPr, currentDraft);
  const bodyEdited = currentDraft.body !== currentPr.body;
  const currentTitleBlank = currentDraft.title.trim().length === 0;
  const prUrl = currentPr.url ? safeExternalUrl(currentPr.url) : null;
  const compareUrl = githubCompareUrl(currentPr);
  const isDraftState = currentDraft.draft === true;
  const hasExistingBaseline =
    currentPr.action === "update" && currentPr.existing !== undefined;
  const showDiffOption = hasExistingBaseline || currentEdited;
  const showEvidenceStrip =
    hasCodeEvidence(currentPr) || currentPr.pushed === false;
  const showEvidenceTab = hasCodeEvidenceLists(currentPr);
  const evidenceLabel = codeEvidenceTabLabel(currentPr);
  const activeMode: PrBodyMode =
    currentDraft.mode === "diff" && !showDiffOption
      ? "preview"
      : currentDraft.mode === "evidence" && !showEvidenceTab
        ? "preview"
        : currentDraft.mode;
  const descriptionViewOptions: SegmentedOption<PrBodyMode>[] = [
    ...(hasExistingBaseline
      ? [{ value: "diff" as const, label: "Changes" }]
      : []),
    { value: "preview", label: "Preview" },
    { value: "edit", label: "Edit" },
    ...(!hasExistingBaseline && currentEdited
      ? [{ value: "diff" as const, label: "Your edits" }]
      : []),
    ...(showEvidenceTab
      ? [{ value: "evidence" as const, label: evidenceLabel }]
      : []),
  ];
  const commitCount =
    currentPr.stats?.totalCommits ?? currentPr.commits?.length ?? 0;
  const fileCount =
    currentPr.stats?.filesChanged ?? currentPr.files?.length ?? 0;
  const chainBroken = isStackChainBroken(pullRequests, safeIndex);
  const hasDraftFeedbackHidden =
    !formState.requestingChanges &&
    (formState.feedback.trim().length > 0 || formState.attachments.length > 0);
  const isStack = pullRequests.length > 1;

  const diffTarget = hasExistingBaseline
    ? {
        beforeTitle: currentPr.existing!.title,
        afterTitle: currentDraft.title,
        beforeBody: currentPr.existing!.body,
        afterBody: currentDraft.body,
        beforeDraft: currentPr.existing!.draft,
        afterDraft: currentDraft.draft,
        fileLabel:
          currentPr.number !== undefined
            ? `PR #${currentPr.number}`
            : "Pull request",
      }
    : {
        beforeTitle: currentPr.title,
        afterTitle: currentDraft.title,
        beforeBody: currentPr.body,
        afterBody: currentDraft.body,
        beforeDraft: currentPr.draft,
        afterDraft: currentDraft.draft,
        fileLabel: "Your edits",
      };

  const prIconNode = (sizeClass: string) => (
    /* slop-ok: 2 matches RowPullRequestBadge PR icon and tone */
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        isDraftState
          ? "text-muted-foreground"
          : currentPr.action === "update"
            ? "text-(--ws-complete-text)"
            : "text-(--ws-needs-input-text)",
      )}
    >
      <Icon
        name={isDraftState ? PULL_REQUEST_ICON.draft : PULL_REQUEST_ICON.open}
        className={sizeClass}
        aria-hidden
      />
    </span>
  );

  const readyDraftControl =
    currentPr.draft !== undefined ? (
      /* slop-ok: 1 user requested interactive Ready/Draft toggle */
      <SegmentedControl<"ready" | "draft">
        label="Pull request state"
        variant="subtle"
        value={isDraftState ? "draft" : "ready"}
        disabled={disabled}
        onChange={(next) =>
          updateCurrentDraft((draft) => ({
            ...draft,
            draft: next === "draft",
          }))
        }
        options={[
          { value: "ready", label: "Ready" },
          { value: "draft", label: "Draft" },
        ]}
      />
    ) : null;

  const resetEditsButton = currentEdited ? (
    <button
      type="button"
      disabled={disabled}
      onClick={() =>
        updateCurrentDraft((draft) => ({
          ...draft,
          title: currentPr.title,
          body: currentPr.body,
          draft: currentPr.draft,
          mode:
            draft.mode === "diff" && !hasExistingBaseline
              ? "preview"
              : draft.mode,
        }))
      }
      className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
    >
      Reset edits
    </button>
  ) : null;

  const evidenceSummaryNode = showEvidenceStrip ? (
    <>
      {hasCodeEvidence(currentPr) ? (
        showEvidenceTab ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              updateCurrentDraft((draft) => ({
                ...draft,
                mode: activeMode === "evidence" ? "preview" : "evidence",
              }))
            }
            className="inline-flex shrink-0 cursor-pointer items-baseline gap-1 rounded text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default"
          >
            {commitCount > 0 ? (
              <span className="tabular-nums">
                {commitCount} {commitCount === 1 ? "commit" : "commits"}
                {fileCount > 0 || currentPr.stats ? "," : ""}
              </span>
            ) : null}
            {fileCount > 0 ? (
              <span className="tabular-nums">
                {fileCount} {fileCount === 1 ? "file" : "files"}
                {currentPr.stats ? "," : ""}
              </span>
            ) : null}
            {currentPr.stats ? (
              <Diffstat
                additions={currentPr.stats.additions}
                deletions={currentPr.stats.deletions}
                showZero
              />
            ) : null}
          </button>
        ) : (
          <span className="inline-flex shrink-0 items-baseline gap-1 tabular-nums">
            {commitCount > 0
              ? `${commitCount} ${commitCount === 1 ? "commit" : "commits"},`
              : ""}
            {fileCount} {fileCount === 1 ? "file" : "files"}
            {currentPr.stats ? (
              <>
                ,
                <Diffstat
                  additions={currentPr.stats.additions}
                  deletions={currentPr.stats.deletions}
                  showZero
                />
              </>
            ) : null}
          </span>
        )
      ) : null}
      {currentPr.pushed === false ? (
        <span className="shrink-0 font-medium text-(--ws-needs-input-text)">
          Not pushed
        </span>
      ) : null}
    </>
  ) : null;

  const footerActions = formState.requestingChanges ? (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
        disabled={disabled}
        onClick={closeRequestChanges}
      >
        Back
      </Button>
      <Button
        type="button"
        size="sm"
        className={FOOTER_BUTTON_CLASS}
        disabled={disabled || !changesSubmittable}
        onClick={handleSendChanges}
      >
        {disabled && submittingKind === "changes_requested" ? (
          <Icon name="Spinner" className="size-3 animate-spin" />
        ) : null}
        {disabled && submittingKind === "changes_requested"
          ? "Sending…"
          : "Send changes"}
      </Button>
    </>
  ) : (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
        disabled={disabled}
        onClick={openRequestChanges}
      >
        Request changes
      </Button>
      {isStack && nextUnviewed >= 0 ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(
              "bg-background/60 max-sm:hidden",
              FOOTER_BUTTON_CLASS,
            )}
            disabled={disabled || !titlesValid}
            onClick={handleApprove}
          >
            {disabled && submittingKind === "approved" ? (
              <Icon name="Spinner" className="size-3 animate-spin" />
            ) : null}
            {disabled && submittingKind === "approved"
              ? "Approving…"
              : `Approve all ${pullRequests.length}`}
          </Button>
          <Button
            type="button"
            size="sm"
            className={FOOTER_BUTTON_CLASS}
            disabled={disabled}
            onClick={() => selectPr(nextUnviewed)}
          >
            Next: PR {nextUnviewed + 1} of {pullRequests.length}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          className={FOOTER_BUTTON_CLASS}
          disabled={disabled || !titlesValid}
          onClick={handleApprove}
        >
          {disabled && submittingKind === "approved" ? (
            <Icon name="Spinner" className="size-3 animate-spin" />
          ) : null}
          {disabled && submittingKind === "approved"
            ? "Approving…"
            : approveText}
        </Button>
      )}
    </>
  );

  const renderSurface = (inDialog: boolean) => (
    // Captures bubbled keyboard shortcuts from focusable controls inside the approval card.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      data-ws-pr-approval-form=""
      data-ws-pr-approval-layout={inDialog ? "dialog" : "docked"}
      onKeyDown={handleCardKeyDown}
      className={cn(
        "flex min-h-0 flex-col text-foreground",
        inDialog
          ? "h-full flex-1"
          : "max-h-[min(34rem,max(16rem,calc(100dvh-21rem)))]",
      )}
    >
      {inDialog ? (
        <>
          <ReviewModalHeader
            icon={prIconNode("size-4")}
            title={heading}
            meta={
              <>
                <span className="shrink-0 font-medium text-foreground/85 [overflow-wrap:anywhere]">
                  {currentPr.repository}
                  {currentPr.number !== undefined ? (
                    <>
                      {" "}
                      {prUrl ? (
                        <UrlLink
                          href={prUrl}
                          className="tabular-nums underline decoration-border underline-offset-2 hover:decoration-foreground"
                        >
                          #{currentPr.number}
                        </UrlLink>
                      ) : (
                        <span className="tabular-nums">
                          #{currentPr.number}
                        </span>
                      )}
                    </>
                  ) : null}
                </span>
                <span className="inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap">
                  {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                  <code className="inline min-w-0 truncate font-mono text-[11.5px] text-foreground/85">
                    {currentPr.head}
                  </code>
                  <span className="shrink-0">into</span>
                  {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                  <code className="inline shrink-0 font-mono text-[11.5px] text-foreground/85">
                    {currentPr.base}
                  </code>
                </span>
                {compareUrl ? (
                  <UrlLink
                    href={compareUrl}
                    className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                  >
                    Compare
                  </UrlLink>
                ) : null}
                {evidenceSummaryNode ? (
                  <span
                    data-ws-pr-evidence-summary=""
                    className="inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5"
                  >
                    {evidenceSummaryNode}
                  </span>
                ) : null}
              </>
            }
            trailing={readyDraftControl}
            onClose={() => setExpandedSynced(false)}
            closeLabel="Collapse"
          />

          {summary || isStack ? (
            <div className="shrink-0 border-b border-border/70 bg-background px-5 pt-2.5 pb-1">
              {summary ? (
                <div className="mb-2 text-[13px] leading-[1.45] text-muted-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]">
                  <ThreadMentionMarkdown
                    content={summary}
                    className={CARD_DETAILS_CLASS}
                    preserveSoftBreaks
                  />
                </div>
              ) : null}
              {isStack ? (
                <StackRail
                  currentIndex={safeIndex}
                  pullRequests={pullRequests}
                  state={formState}
                  onSelect={selectPr}
                />
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <>
          {/* Action header */}
          <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-(--ws-needs-input-text)">
              {heading}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpandedSynced(true)}
              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              Expand
            </Button>
          </div>

          {/* Stack-wide summary sits above the rail so it reads as stack context. */}
          {summary ? (
            <div className="mb-2 shrink-0 text-[13px] leading-[1.45] text-muted-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]">
              <ThreadMentionMarkdown
                content={summary}
                className={CARD_DETAILS_CLASS}
                preserveSoftBreaks
              />
            </div>
          ) : null}

          {isStack ? (
            <StackRail
              currentIndex={safeIndex}
              pullRequests={pullRequests}
              state={formState}
              onSelect={selectPr}
            />
          ) : null}
        </>
      )}

      <div
        role="presentation"
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain",
          inDialog ? "px-6 py-5" : "pb-1",
        )}
        onKeyDown={(event) => {
          if (
            event.target !== event.currentTarget &&
            (event.key === "Enter" || event.key === "Escape")
          ) {
            event.stopPropagation();
          }
        }}
      >
        <div
          className={cn(
            "shrink-0",
            inDialog ? "flex items-start justify-between gap-3" : "pt-0.5",
          )}
        >
          <div className="min-w-0 flex-1">
            <PrTitleField
              key={currentPr.id}
              value={currentDraft.title}
              disabled={disabled}
              onChange={handleTitleDraft}
            />
            {currentTitleBlank ? (
              <InlineError className="mt-1">
                Title is required before approving.
              </InlineError>
            ) : currentDraft.title.length >= TITLE_COUNT_THRESHOLD ? (
              <p className="mt-0.5 text-right text-xs tabular-nums text-muted-foreground">
                {currentDraft.title.length}/{MAX_PR_TITLE_LENGTH}
              </p>
            ) : null}
          </div>
          {inDialog && resetEditsButton ? (
            <div className="pt-1">{resetEditsButton}</div>
          ) : null}
        </div>

        {!inDialog ? (
          <>
            <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[12.5px] leading-[1.4]">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                {prIconNode("size-3.5")}
                <span className="font-medium text-foreground [overflow-wrap:anywhere]">
                  {currentPr.repository}
                  {currentPr.number !== undefined ? (
                    <>
                      {" "}
                      {prUrl ? (
                        <UrlLink
                          href={prUrl}
                          className="tabular-nums underline decoration-border underline-offset-2 hover:decoration-foreground"
                        >
                          #{currentPr.number}
                        </UrlLink>
                      ) : (
                        <span className="tabular-nums">
                          #{currentPr.number}
                        </span>
                      )}
                    </>
                  ) : null}
                </span>
                <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                  {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                  <code className="inline font-mono text-[12px] text-foreground">
                    {currentPr.head}
                  </code>{" "}
                  into{" "}
                  {/* slop-ok: 2 branch names are code identifiers, set in mono as GitHub does */}
                  <code className="inline font-mono text-[12px] text-foreground">
                    {currentPr.base}
                  </code>
                </span>
                {compareUrl ? (
                  <UrlLink
                    href={compareUrl}
                    className="shrink-0 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
                  >
                    Compare
                  </UrlLink>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {resetEditsButton}
                {readyDraftControl}
              </div>
            </div>

            {showEvidenceStrip ? (
              <div
                data-ws-pr-evidence-summary=""
                className="mt-1 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
              >
                {evidenceSummaryNode}
              </div>
            ) : null}
          </>
        ) : null}

        {chainBroken ? (
          <p
            role="status"
            className="mt-1.5 shrink-0 text-xs text-(--ws-failed-text)"
          >
            Base branch{" "}
            <code className="inline font-mono text-[11.5px]">
              {currentPr.base}
            </code>{" "}
            does not match PR {safeIndex} head{" "}
            <code className="inline font-mono text-[11.5px]">
              {pullRequests[safeIndex - 1]?.head}
            </code>
            .
          </p>
        ) : null}

        <section
          aria-label="Pull request description"
          data-ws-pr-description=""
          className={cn(
            "flex min-w-0 flex-col overflow-hidden border border-border bg-background",
            inDialog
              ? "mt-4 min-h-0 flex-1 rounded-lg"
              : cn("mt-3 rounded-md bg-background/60", DOCKED_BODY_PANEL_CLASS),
          )}
        >
          <div
            className={cn(
              "flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border/70 text-xs",
              inDialog
                ? "min-h-9 bg-surface-recessed py-1.5 pl-3 pr-2"
                : "py-1 pl-3 pr-1.5",
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-medium text-foreground">
                {activeMode === "evidence" ? evidenceLabel : "Description"}
              </span>
              {activeMode !== "evidence" && bodyEdited ? (
                <span className="text-muted-foreground">Edited</span>
              ) : null}
            </div>
            <SegmentedControl<PrBodyMode>
              label="Description view"
              variant="subtle"
              role="group"
              value={activeMode}
              disabled={disabled}
              onChange={(mode) => {
                if (mode === "edit") openBodyEdit();
                else updateCurrentDraft((draft) => ({ ...draft, mode }));
              }}
              options={descriptionViewOptions}
            />
          </div>

          <div
            key={`${currentPr.id}:${activeMode}`}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto"
          >
            {activeMode === "evidence" ? (
              <PrCodeEvidenceView pr={currentPr} />
            ) : activeMode === "diff" ? (
              <PrDiffView {...diffTarget} />
            ) : activeMode === "preview" ? (
              currentDraft.body.trim().length > 0 ? (
                <PrBodyPreview body={currentDraft.body} />
              ) : (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-muted-foreground">
                  <span>No description.</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={openBodyEdit}
                    className="h-7 text-xs"
                  >
                    Add description
                  </Button>
                </div>
              )
            ) : (
              <DraftTextarea
                key={currentPr.id}
                ref={bodyEditorRef}
                aria-label="Pull request description markdown"
                value={currentDraft.body}
                disabled={disabled}
                maxLength={MAX_PR_BODY_LENGTH}
                placeholder="Write the pull request description in Markdown…"
                onChange={(event) => handleBodyDraft(event.target.value)}
                className={cn(
                  "block w-full resize-none bg-transparent px-4 py-3 font-mono text-[12.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base",
                  inDialog ? "h-full min-h-64" : "min-h-40",
                )}
              />
            )}
          </div>
        </section>

        {formState.requestingChanges ? (
          <NoteComposer
            dataAttr="data-ws-pr-changes-box"
            className="mt-3 shrink-0"
            textareaRef={feedbackRef}
            ariaLabel="Requested changes"
            rows={2}
            value={formState.feedback}
            disabled={disabled}
            maxLength={MAX_PR_FEEDBACK_LENGTH}
            showCountFrom={FEEDBACK_COUNT_THRESHOLD}
            placeholder="Describe the changes you want, or paste an image…"
            onChange={handleFeedbackDraft}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.length > 0) {
                event.preventDefault();
                void attachFiles(files);
              }
            }}
            onKeyDown={handleFeedbackKeyDown}
            textareaClassName="max-h-28"
            header={
              isStack ? (
                <>
                  <span className="font-medium text-muted-foreground">
                    Feedback for
                  </span>
                  <SegmentedControl<PrFeedbackScope>
                    label="Feedback scope"
                    variant="subtle"
                    value={formState.feedbackScope}
                    onChange={(feedbackScope) => {
                      const base = syncPendingText();
                      const next = { ...base, feedbackScope };
                      latestState.current = next;
                      setFormState(next);
                    }}
                    options={[
                      { value: "current", label: `PR ${safeIndex + 1}` },
                      { value: "stack", label: "Whole stack" },
                    ]}
                  />
                </>
              ) : undefined
            }
            attachments={
              <>
                <input
                  ref={fileInputRef}
                  aria-label="Attach files or images"
                  className="hidden"
                  type="file"
                  multiple
                  onChange={(event) =>
                    void attachFiles(
                      Array.from(event.currentTarget.files ?? []),
                    )
                  }
                />
                <AttachmentChipList
                  attachments={formState.attachments}
                  onRemove={(attachment) => {
                    const base = syncPendingText();
                    const next = {
                      ...base,
                      attachments: base.attachments.filter(
                        (item) =>
                          item.path !== attachment.path ||
                          item.projectId !== attachment.projectId,
                      ),
                    };
                    latestState.current = next;
                    setFormState(next);
                  }}
                />
                {attachmentError ? (
                  <InlineError className="px-3 pb-2">
                    {attachmentError}
                  </InlineError>
                ) : null}
              </>
            }
            footer={
              canAttach ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Attach files or images"
                  disabled={disabled || uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="size-7"
                >
                  {uploading ? (
                    <Icon name="Spinner" className="size-4 animate-spin" />
                  ) : (
                    <Icon name="Plus" className="size-4" />
                  )}
                </Button>
              ) : null
            }
          />
        ) : hasDraftFeedbackHidden ? (
          <p
            role="status"
            className="mt-2 shrink-0 text-xs text-(--ws-needs-input-text)"
          >
            Draft change feedback will not be sent if you approve.
          </p>
        ) : null}
      </div>

      {inDialog ? (
        <CardActionFooter
          variant="modal"
          leftClassName={error ? "flex-1 gap-2" : undefined}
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
                disabled={cancelDisabled}
                onClick={() => {
                  setExpanded(false);
                  onCancel();
                }}
              >
                Dismiss
              </Button>
              {error ? (
                <Hint label={error}>
                  <InlineError className="line-clamp-2 min-w-0 flex-1 leading-snug">
                    {error}
                  </InlineError>
                </Hint>
              ) : null}
            </>
          }
          right={footerActions}
        />
      ) : (
        <div className="-mx-4 -mb-3 mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t border-(--ws-needs-input-rule) bg-(--ws-needs-input-footer) px-4 py-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={cn("-ml-2 px-2", FOOTER_BUTTON_CLASS)}
            disabled={cancelDisabled}
            onClick={() => {
              setExpanded(false);
              onCancel();
            }}
          >
            Dismiss
          </Button>
          {error ? (
            <Hint label={error}>
              <InlineError className="line-clamp-2 min-w-0 flex-1 leading-snug">
                {error}
              </InlineError>
            </Hint>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {footerActions}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {expanded ? (
        <div className="flex items-center justify-between gap-3 py-1 text-sm text-muted-foreground">
          <span>{heading}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpandedSynced(false)}
          >
            Return to card
          </Button>
        </div>
      ) : (
        renderSurface(false)
      )}

      <CardModalShell
        open={expanded}
        onOpenChange={setExpandedSynced}
        title={heading}
        size="medium"
        guardTypingEscape={false}
      >
        {expanded ? renderSurface(true) : null}
      </CardModalShell>
    </>
  );
}
