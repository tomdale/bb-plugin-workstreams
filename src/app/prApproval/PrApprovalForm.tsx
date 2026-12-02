import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Markdown,
  UrlLink,
  useBbContext,
  useSdk,
} from "@get-bb/plugin-sdk/app";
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
import { safeExternalUrl } from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { DETAILS_CLASS } from "../question/question-presentation.tsx";
import { formatQuestionText } from "../question/question-markdown.ts";
import {
  allPrTitlesValid,
  approveButtonLabel,
  buildPrApprovalResponse,
  canSubmitChanges,
  draftStateFor,
  isPrEdited,
  restorePrApprovalState,
  type PrApprovalFormState,
  type PrDraftEditState,
} from "./pr-approval-state.ts";

const FOOTER_BUTTON_CLASS =
  "text-[13px] max-sm:px-2.5 max-md:pointer-coarse:h-11";
const FEEDBACK_COUNT_THRESHOLD = Math.floor(MAX_PR_FEEDBACK_LENGTH * 0.8);

const FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

/**
 * Bounded description panel matching `QuestionArtifacts`: caps at
 * `min(20rem, 38dvh)` and shrinks cleanly on short cards before controls
 * scroll out of view.
 */
const BODY_PANEL_CLASS = "max-h-[min(20rem,38dvh)] !shrink";
const BODY_PANEL_STYLE = {
  minHeight: "calc-size(max-content, min(size, 7.5rem))",
};

interface StackTabsProps {
  currentIndex: number;
  pullRequests: readonly PrApprovalDraft[];
  state: PrApprovalFormState;
  onSelect: (index: number) => void;
}

function StackTabs({
  currentIndex,
  pullRequests,
  state,
  onSelect,
}: StackTabsProps) {
  const compact = useIsCompactViewport();
  const steps = pullRequests.map((pr, index) => {
    const draft = draftStateFor(state, pr);
    const edited = isPrEdited(pr, draft);
    const invalid = draft.title.trim().length === 0;
    const label = draft.title.trim() || pr.head;
    return {
      pr,
      index,
      active: index === currentIndex,
      edited,
      invalid,
      label,
    };
  });
  const current = steps[currentIndex];
  if (compact) {
    return (
      <div className="mb-1.5 flex shrink-0 items-center gap-2.5">
        <div className="flex items-center">
          {steps.map(({ pr, index, active, edited, invalid, label }) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => onSelect(index)}
              aria-current={active ? "step" : undefined}
              aria-label={`Pull request ${index + 1}: ${label}${edited ? ", edited" : ""}${invalid ? ", title required" : ""}`}
              className="group flex cursor-pointer items-center px-[3px] py-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-[18px]"
            >
              <span
                className={cn(
                  "block h-[7px] rounded-full transition-all duration-150 motion-reduce:transition-none",
                  active
                    ? "w-[18px] bg-(--ws-needs-input-strong)"
                    : invalid
                      ? "w-[7px] bg-(--ws-failed-text)"
                      : edited
                        ? "w-[7px] bg-[color-mix(in_oklab,var(--ws-needs-input-strong)_70%,transparent)]"
                        : "w-[7px] bg-foreground/20 group-hover:bg-foreground/40",
                )}
              />
            </button>
          ))}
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
    <div
      role="tablist"
      aria-label="Pull requests in stack"
      className="mb-2 flex shrink-0 gap-4 overflow-x-auto overflow-y-hidden border-b border-border"
    >
      {steps.map(({ pr, index, active, edited, invalid, label }) => (
        <button
          key={pr.id}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onSelect(index)}
          className={cn(
            "flex min-w-0 max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 border-b-2 pb-1.5 pt-0.5 text-[12.5px] font-medium leading-[1.5] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
            active
              ? "border-(--ws-needs-input-strong) text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {index + 1}.
          </span>
          <span className="truncate">{label}</span>
          {invalid ? (
            <span
              aria-label="Title required"
              className="size-1.5 shrink-0 rounded-full bg-(--ws-failed-text)"
            />
          ) : edited ? (
            <span
              aria-label="Edited"
              className="size-1.5 shrink-0 rounded-full bg-(--ws-needs-input-strong)"
            />
          ) : null}
        </button>
      ))}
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
 * (newlines are stripped). Renders like a heading until hovered or focused,
 * so small typos fix in one click.
 */
function PrTitleField({ value, disabled, onChange }: TitleFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (FIELD_SIZING || !node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      aria-label="Pull request title"
      rows={1}
      value={value}
      disabled={disabled}
      maxLength={MAX_PR_TITLE_LENGTH}
      placeholder="Pull request title"
      onChange={(event) =>
        onChange(event.target.value.replace(/[\r\n]+/g, " "))
      }
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      className={cn(
        "-mx-1.5 block min-h-[calc(1lh+0.25rem+2px)] w-[calc(100%+0.75rem)] resize-none rounded-md field-sizing-content border border-transparent bg-transparent px-1.5 py-0.5 text-[18px] font-semibold leading-[1.35] tracking-[-0.01em] text-foreground outline-none transition-colors duration-100 placeholder:text-muted-foreground max-md:pointer-coarse:text-[20px]",
        "hover:border-border/70 hover:bg-background/40",
        "focus-visible:border-ring/50 focus-visible:bg-background/70 focus-visible:ring-1 focus-visible:ring-ring/30",
        "disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent",
      )}
    />
  );
}

interface PrApprovalFormProps {
  persistenceKey?: string;
  projectId?: string | null;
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
  const sdk = useSdk();

  const latestState = useRef(formState);
  latestState.current = formState;
  const persist = useCallback(
    (state: PrApprovalFormState) => {
      if (!storageKey) return;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(state));
      } catch {
        /* Storage may be unavailable in embedded composers. */
      }
    },
    [storageKey],
  );
  useEffect(() => {
    if (!storageKey) return;
    const timeout = window.setTimeout(() => persist(formState), 250);
    return () => window.clearTimeout(timeout);
  }, [storageKey, formState, persist]);
  useEffect(() => () => persist(latestState.current), [persist]);
  useEffect(() => {
    if (!disabled) setSubmittingKind(null);
  }, [disabled]);

  const safeIndex = Math.min(
    currentIndex,
    Math.max(0, pullRequests.length - 1),
  );
  const currentPr = pullRequests[safeIndex] ?? null;
  const currentDraft = currentPr ? draftStateFor(formState, currentPr) : null;

  const updateCurrentDraft = useCallback(
    (update: (draft: PrDraftEditState) => PrDraftEditState) => {
      if (!currentPr) return;
      setFormState((prev) => ({
        ...prev,
        drafts: {
          ...prev.drafts,
          [currentPr.id]: update(draftStateFor(prev, currentPr)),
        },
      }));
    },
    [currentPr],
  );

  const titlesValid = useMemo(
    () => allPrTitlesValid(pullRequests, formState),
    [pullRequests, formState],
  );
  const changesSubmittable = canSubmitChanges(formState);
  const approveText = useMemo(
    () => approveButtonLabel(pullRequests, formState),
    [pullRequests, formState],
  );

  const attachFiles = async (files: File[]) => {
    if (!projectId || files.length === 0) return;
    setUploading(true);
    setAttachmentError(null);
    try {
      const uploaded = await Promise.all(
        files.map((file) =>
          sdk.projects.attachments.upload({ projectId, clientFile: file }),
        ),
      );
      setFormState((prev) => ({
        ...prev,
        attachments: [
          ...prev.attachments,
          ...uploaded.map((attachment) => ({ ...attachment, projectId })),
        ],
      }));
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
    if (disabled || !titlesValid) return;
    setSubmittingKind("approved");
    onSubmit(buildPrApprovalResponse(pullRequests, formState, "approved"));
  };

  const handleSendChanges = () => {
    if (disabled || !changesSubmittable) return;
    setSubmittingKind("changes_requested");
    onSubmit(
      buildPrApprovalResponse(pullRequests, formState, "changes_requested"),
    );
  };

  const openRequestChanges = () => {
    setFormState((prev) => ({ ...prev, requestingChanges: true }));
    requestAnimationFrame(() => feedbackRef.current?.focus());
  };

  const openBodyEdit = () => {
    updateCurrentDraft((draft) => ({ ...draft, mode: "edit" }));
    requestAnimationFrame(() => bodyEditorRef.current?.focus());
  };

  const handleFeedbackKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setFormState((prev) => ({ ...prev, requestingChanges: false }));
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

  if (!currentPr || !currentDraft) return null;

  const currentEdited = isPrEdited(currentPr, currentDraft);
  const bodyEdited = currentDraft.body !== currentPr.body;
  const currentTitleBlank = currentDraft.title.trim().length === 0;
  const prUrl = currentPr.url ? safeExternalUrl(currentPr.url) : null;
  const isDraftState = currentDraft.draft === true;

  return (
    <div
      data-ws-pr-approval-form=""
      className="flex max-h-[min(34rem,max(16rem,calc(100dvh-21rem)))] min-h-0 flex-col text-foreground"
    >
      {pullRequests.length > 1 ? (
        <StackTabs
          currentIndex={safeIndex}
          pullRequests={pullRequests}
          state={formState}
          onSelect={setCurrentIndex}
        />
      ) : null}

      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-1"
        onKeyDown={(event) => {
          if (
            event.target !== event.currentTarget &&
            (event.key === "Enter" || event.key === "Escape")
          ) {
            event.stopPropagation();
          }
        }}
      >
        {summary ? (
          <div className="mb-2 shrink-0 text-[13px] leading-[1.45] text-muted-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]">
            <Markdown
              content={formatQuestionText(summary)}
              className={DETAILS_CLASS}
            />
          </div>
        ) : null}

        <div className="shrink-0 pt-0.5">
          <PrTitleField
            key={currentPr.id}
            value={currentDraft.title}
            disabled={disabled}
            onChange={(title) =>
              updateCurrentDraft((draft) => ({ ...draft, title }))
            }
          />
          {currentTitleBlank ? (
            <p role="alert" className="mt-1 text-xs text-(--ws-failed-text)">
              Title is required before approving.
            </p>
          ) : null}
        </div>

        <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[12.5px] leading-[1.4]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {/* slop-ok: 2 matches PullRequestView and PullRequestList PR icon and tone */}
            <span
              aria-hidden="true"
              className={cn(
                "flex size-4 shrink-0 items-center justify-center",
                isDraftState
                  ? "text-muted-foreground"
                  : "text-(--ws-complete-text)",
              )}
            >
              <Icon
                name={
                  isDraftState
                    ? PULL_REQUEST_ICON.draft
                    : PULL_REQUEST_ICON.open
                }
                className="size-3.5"
                aria-hidden
              />
            </span>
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
                    <span className="tabular-nums">#{currentPr.number}</span>
                  )}
                </>
              ) : null}
            </span>
            <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
              <code className="font-mono text-[12px] text-foreground">
                {currentPr.head}
              </code>{" "}
              into{" "}
              <code className="font-mono text-[12px] text-foreground">
                {currentPr.base}
              </code>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {currentEdited ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  updateCurrentDraft((draft) => ({
                    ...draft,
                    title: currentPr.title,
                    body: currentPr.body,
                    draft: currentPr.draft,
                  }))
                }
                className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
              >
                Reset edits
              </button>
            ) : null}
            {currentPr.draft !== undefined ? (
              /* slop-ok: 1 user requested interactive Ready/Draft toggle */
              <div
                role="radiogroup"
                aria-label="Pull request state"
                className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isDraftState}
                  disabled={disabled}
                  onClick={() =>
                    updateCurrentDraft((draft) => ({ ...draft, draft: false }))
                  }
                  className={cn(
                    "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1.5",
                    !isDraftState
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Ready
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={isDraftState}
                  disabled={disabled}
                  onClick={() =>
                    updateCurrentDraft((draft) => ({ ...draft, draft: true }))
                  }
                  className={cn(
                    "cursor-pointer rounded-[4px] px-2 py-0.5 font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1.5",
                    isDraftState
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Draft
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <section
          aria-label="Pull request description"
          data-ws-pr-description=""
          className={cn(
            "mt-3 flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-background/60",
            BODY_PANEL_CLASS,
          )}
          style={BODY_PANEL_STYLE}
        >
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border/70 py-1 pl-3 pr-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-medium text-foreground">Description</span>
              {bodyEdited ? (
                <span className="text-muted-foreground">Edited</span>
              ) : null}
            </div>
            <div
              role="group"
              aria-label="Description view"
              className="inline-flex shrink-0 items-center rounded-md border border-border/80 bg-background/60 p-0.5"
            >
              <button
                type="button"
                aria-pressed={currentDraft.mode === "preview"}
                disabled={disabled}
                onClick={() =>
                  updateCurrentDraft((draft) => ({ ...draft, mode: "preview" }))
                }
                className={cn(
                  "cursor-pointer rounded-[4px] px-2 py-0.5 text-xs font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1",
                  currentDraft.mode === "preview"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Preview
              </button>
              <button
                type="button"
                aria-pressed={currentDraft.mode === "edit"}
                disabled={disabled}
                onClick={openBodyEdit}
                className={cn(
                  "cursor-pointer rounded-[4px] px-2 py-0.5 text-xs font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1",
                  currentDraft.mode === "edit"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Edit
              </button>
            </div>
          </div>

          <div
            key={`${currentPr.id}:${currentDraft.mode}`}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto"
          >
            {currentDraft.mode === "preview" ? (
              currentDraft.body.trim().length > 0 ? (
                <div className="px-3 py-2.5">
                  <Markdown content={currentDraft.body} />
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 px-3 py-3 text-[13px] text-muted-foreground">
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
              <textarea
                ref={bodyEditorRef}
                aria-label="Pull request description markdown"
                value={currentDraft.body}
                disabled={disabled}
                maxLength={MAX_PR_BODY_LENGTH}
                placeholder="Write the pull request description in Markdown…"
                onChange={(event) =>
                  updateCurrentDraft((draft) => ({
                    ...draft,
                    body: event.target.value,
                  }))
                }
                className="block min-h-40 w-full resize-y bg-transparent px-3 py-2.5 font-mono text-[12.5px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
              />
            )}
          </div>
        </section>

        {formState.requestingChanges ? (
          <div
            data-ws-pr-changes-box=""
            className="mt-2.5 shrink-0 overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30"
          >
            <input
              ref={fileInputRef}
              aria-label="Attach files or images"
              className="hidden"
              type="file"
              multiple
              onChange={(event) =>
                void attachFiles(Array.from(event.currentTarget.files ?? []))
              }
            />
            <textarea
              ref={feedbackRef}
              aria-label="Requested changes"
              rows={2}
              value={formState.feedback}
              disabled={disabled}
              maxLength={MAX_PR_FEEDBACK_LENGTH}
              placeholder="Describe the changes you want, or paste an image…"
              onChange={(event) =>
                setFormState((prev) => ({
                  ...prev,
                  feedback: event.target.value,
                }))
              }
              onPaste={(event) => {
                const files = Array.from(event.clipboardData.files);
                if (files.length > 0) {
                  event.preventDefault();
                  void attachFiles(files);
                }
              }}
              onKeyDown={handleFeedbackKeyDown}
              className="block max-h-28 min-h-14 w-full resize-y bg-transparent px-3 py-2.5 text-[14px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
            />
            {formState.attachments.length > 0 ? (
              <ul
                aria-label="Attached files"
                className="flex flex-wrap gap-1.5 px-2.5 pb-2"
              >
                {formState.attachments.map((attachment) => (
                  <li
                    key={`${attachment.projectId}:${attachment.path}`}
                    className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs"
                  >
                    <Icon
                      name={
                        attachment.type === "localImage" ? "Image" : "Paperclip"
                      }
                      className="size-3.5"
                      aria-hidden
                    />
                    <span className="max-w-40 truncate">
                      {attachment.name ?? attachment.path.split("/").at(-1)}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${attachment.name ?? "attachment"}`}
                      onClick={() =>
                        setFormState((prev) => ({
                          ...prev,
                          attachments: prev.attachments.filter(
                            (item) =>
                              item.path !== attachment.path ||
                              item.projectId !== attachment.projectId,
                          ),
                        }))
                      }
                      className="rounded-sm text-muted-foreground hover:text-foreground"
                    >
                      <Icon name="Close" className="size-3" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {attachmentError ? (
              <p role="alert" className="px-3 pb-2 text-xs text-destructive">
                {attachmentError}
              </p>
            ) : null}
            {projectId ||
            formState.feedback.length >= FEEDBACK_COUNT_THRESHOLD ? (
              <div className="flex items-center justify-between gap-3 border-t border-border/70 px-2 py-1">
                <div className="flex min-w-0 items-center gap-2">
                  {projectId ? (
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
                  ) : null}
                </div>
                {formState.feedback.length >= FEEDBACK_COUNT_THRESHOLD ? (
                  <div className="text-right text-xs tabular-nums text-muted-foreground">
                    {formState.feedback.length}/{MAX_PR_FEEDBACK_LENGTH}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="-mx-4 -mb-3 mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t border-(--ws-needs-input-rule) bg-(--ws-needs-input-footer) px-4 py-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={cn("-ml-2 px-2", FOOTER_BUTTON_CLASS)}
          disabled={cancelDisabled}
          onClick={onCancel}
        >
          Dismiss
        </Button>
        {error ? (
          <p
            role="alert"
            title={error}
            className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-(--ws-failed-text)"
          >
            {error}
          </p>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {formState.requestingChanges ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
                disabled={disabled}
                onClick={() =>
                  setFormState((prev) => ({
                    ...prev,
                    requestingChanges: false,
                  }))
                }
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
                {disabled ? (
                  <Icon name="Spinner" className="size-3 animate-spin" />
                ) : null}
                {disabled ? "Sending…" : "Send changes"}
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
