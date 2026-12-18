import {
  PROMPT_CLASS,
  LABEL_CLASS,
  MARKDOWN_CLASS,
  DETAILS_CLASS,
  OPTION_TEXT_INDENT,
  QuestionDetailsMarkdown,
  QuestionInlineMarkdown,
  QuestionOptionRow,
  QuestionOptionPreview,
} from "./question-presentation.tsx";
import {
  useQuestionFormHost,
  type QuestionShortcut,
} from "./question-form-host.tsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  FOOTER_BUTTON_CLASS,
  InlineError,
  UnderlineTabs,
} from "../primitives/index.ts";
import { AttachmentChipList } from "../kits/cards/index.ts";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Hint } from "../Hint.tsx";
import { MentionText } from "../sidebar/MentionText.tsx";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { plainText } from "../../domain/recap.ts";
import {
  ARTIFACT_COUNT_THRESHOLD,
  QuestionArtifacts,
} from "./QuestionArtifacts.tsx";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { cn } from "@/lib/utils";
import {
  answerStateFor,
  buildQuestionAnswers,
  createInitialFormState,
  isQuestionAnswered,
  resolveQuestionShortcutChoice,
  type Question,
  type QuestionAnswer,
  type QuestionAnswerState,
  type QuestionAttachment,
  type QuestionFormState,
  type QuestionOption,
} from "./question-form-state.ts";

const OTHER_OPTION_LABEL = "Other…";
const MAX_FREE_TEXT_LENGTH = 4096;

/**
 * Whether the browser sizes a textarea to its text from CSS alone. Older
 * Safari does not, and there the field measures itself after each edit.
 */
const FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

interface QuestionNotesFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}

/**
 * A one-line notes field under the chosen option. It grows with its text up to
 * the same cap as the answer field, then scrolls. The type matches the option
 * labels (and reaches 16px on a phone, below which iOS zooms on focus).
 */
function QuestionNotesField({
  label,
  value,
  onChange,
  onKeyDown,
}: QuestionNotesFieldProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (FIELD_SIZING || !node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);
  return (
    <div className={cn("mb-1.5 mt-1", OPTION_TEXT_INDENT)}>
      <DraftTextarea
        ref={ref}
        aria-label={label}
        rows={1}
        value={value}
        maxLength={MAX_FREE_TEXT_LENGTH}
        placeholder="Add notes (optional)…"
        onChange={(event) => {
          const node = event.currentTarget;
          if (!FIELD_SIZING) {
            node.style.height = "auto";
            node.style.height = `${node.scrollHeight}px`;
          }
          onChange(node.value);
        }}
        onKeyDown={onKeyDown}
        className={cn(
          // Content sizing ignores `rows`, so the minimum is one line.
          "block min-h-[calc(1lh+0.75rem+2px)] max-h-28 w-full resize-none rounded-md field-sizing-content border border-border bg-background/50 px-2.5 py-1.5 text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring/50 focus-visible:ring-1 focus-visible:ring-ring/30",
          LABEL_CLASS,
        )}
      />
    </div>
  );
}

/**
 * Below this width, `scrollRef` is collapsed or mid-layout (for example, its
 * `-mx-2` bleed reports `16px` inside a `0px` parent). Measuring there wraps
 * every character under `[overflow-wrap:anywhere]` into a multi-thousand-pixel
 * column, so height locking waits for a real card width.
 */
const MIN_MEASURE_WIDTH_PX = 160;
/** Upper bound on locked inline tab height so a tall spike never leaves multi-screen blank space. */
const MAX_LOCKED_BODY_HEIGHT_PX = 720;
const MAX_LOCKED_BODY_VIEWPORT_RATIO = 0.7;

function clampLockedBodyHeight(
  height: number,
  maxBodyHeight?: number | null,
): number {
  if (!Number.isFinite(height) || height <= 0) return 0;
  const viewportCap =
    typeof window !== "undefined" && window.innerHeight > 0
      ? Math.round(window.innerHeight * MAX_LOCKED_BODY_VIEWPORT_RATIO)
      : MAX_LOCKED_BODY_HEIGHT_PX;
  let cap = Math.min(MAX_LOCKED_BODY_HEIGHT_PX, viewportCap);
  if (maxBodyHeight != null && Number.isFinite(maxBodyHeight)) {
    cap = Math.min(cap, Math.max(0, maxBodyHeight));
  }
  return Math.min(Math.ceil(height), Math.max(0, cap));
}

/**
 * Computes the vertical room available for `bodyWrap` inside `form` when the
 * card is capped to `maxHeightPx`, subtracting sibling tabs and footer strips
 * (including their bleed margins).
 */
function measureAvailableBodyHeight(
  form: HTMLElement | null,
  bodyWrap: HTMLElement | null,
  maxHeightPx: number | null | undefined,
): number | null {
  if (
    maxHeightPx == null ||
    !Number.isFinite(maxHeightPx) ||
    maxHeightPx <= 0
  ) {
    return null;
  }
  if (!form || !bodyWrap) return Math.floor(maxHeightPx);
  let chrome = 0;
  for (const child of form.children) {
    if (!(child instanceof HTMLElement) || child === bodyWrap) continue;
    const rect = child.getBoundingClientRect().height || child.offsetHeight;
    const style = getComputedStyle(child);
    const mt = Number.parseFloat(style.marginTop) || 0;
    const mb = Number.parseFloat(style.marginBottom) || 0;
    chrome += rect + mt + mb;
  }
  return Math.max(0, Math.floor(maxHeightPx - chrome));
}

/**
 * Reads `container`'s natural content height without any prior inline
 * `minHeight` lock inflating the measurement, returning `0` while collapsed.
 */
function measureLiveBodyHeight(container: HTMLElement): number {
  const width = container.getBoundingClientRect().width;
  if (width < MIN_MEASURE_WIDTH_PX) return 0;
  const previousMinHeight = container.style.minHeight;
  if (previousMinHeight) container.style.minHeight = "";
  try {
    return Math.ceil(
      container.getBoundingClientRect().height || container.offsetHeight,
    );
  } finally {
    if (previousMinHeight) container.style.minHeight = previousMinHeight;
  }
}

/**
 * Measures the tallest question's base layout height at `container`'s current
 * width using a temporary off-screen probe (immediately removed before paint),
 * so multi-question inline cards lock their body height across tabs without
 * leaving extra nodes in the DOM or jumping under the cursor.
 */
function measureMaxQuestionHeight(
  container: HTMLElement,
  questions: readonly Question[],
  maxBodyHeight?: number | null,
): number {
  const width = container.getBoundingClientRect().width;
  if (width < MIN_MEASURE_WIDTH_PX || questions.length <= 1) return 0;
  const host = container.parentElement ?? document.body;
  const probe = document.createElement("div");
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.left = "-9999px";
  probe.style.top = "0";
  probe.style.width = `${width}px`;
  probe.className = "box-border flex flex-col px-2 pb-1";
  host.appendChild(probe);

  let maxH = 0;
  try {
    for (const q of questions) {
      probe.textContent = "";
      const prompt = document.createElement("div");
      prompt.className = cn("pt-0.5", PROMPT_CLASS);
      prompt.textContent = plainText(q.prompt);
      probe.appendChild(prompt);

      if (q.details) {
        const details = document.createElement("div");
        details.className = cn(
          "mt-1 text-[13px] leading-[1.45]",
          DETAILS_CLASS,
        );
        details.textContent = plainText(q.details);
        probe.appendChild(details);
      }

      if (q.options.length > 0) {
        const list = document.createElement("div");
        list.className = "mt-1.5 space-y-px";
        const optionCount = q.options.length + (q.allowFreeText ? 1 : 0);
        for (let i = 0; i < optionCount; i++) {
          const opt = q.options[i];
          const row = document.createElement("div");
          row.className = "flex items-start gap-2.5 py-1";
          const mark = document.createElement("span");
          mark.className = "mt-0.5 size-3.5 shrink-0";
          const textWrap = document.createElement("span");
          textWrap.className = "min-w-0 flex-1";
          const label = document.createElement("span");
          label.className = cn("block font-medium", LABEL_CLASS);
          label.textContent = opt ? opt.label : OTHER_OPTION_LABEL;
          textWrap.appendChild(label);
          if (opt?.description) {
            const desc = document.createElement("span");
            desc.className = "mt-px block text-[12px] leading-[1.4]";
            desc.textContent = opt.description;
            textWrap.appendChild(desc);
          }
          row.append(mark, textWrap);
          list.appendChild(row);
        }
        probe.appendChild(list);
      } else if (q.allowFreeText) {
        const box = document.createElement("div");
        box.className = "mt-2 h-24";
        probe.appendChild(box);
      }

      maxH = Math.max(maxH, Math.ceil(probe.getBoundingClientRect().height));
    }
  } finally {
    probe.remove();
  }
  return clampLockedBodyHeight(maxH, maxBodyHeight);
}

interface QuestionTabsProps {
  currentIndex: number;
  formState: QuestionFormState;
  onSelect: (index: number) => void;
  questions: readonly Question[];
  inline?: boolean;
}

/**
 * Navigation between questions. A wide card renders flat tabs inside a flush
 * full-bleed header band mirroring the footer strip; a narrow viewport
 * (compact layout) shows one dot per question beside the current label.
 */
function QuestionTabs({
  currentIndex,
  formState,
  onSelect,
  questions,
}: QuestionTabsProps) {
  const compact = useIsCompactViewport();
  const steps = questions.map((question, index) => ({
    question,
    index,
    active: index === currentIndex,
    answered: isQuestionAnswered(question, answerStateFor(formState, question)),
  }));
  const current = steps[currentIndex];
  if (compact)
    return (
      <div className="-mx-4 -mt-3 mb-3 flex shrink-0 items-center gap-2.5 rounded-t-[calc(var(--radius-lg,0.5rem)-1px)] border-b border-border/70 bg-surface-recessed px-4 py-1">
        <div className="flex items-center">
          {steps.map(({ question, index, active, answered }) => (
            <Hint
              key={question.id}
              label={<MentionText text={plainText(question.prompt)} />}
            >
              <button
                type="button"
                onClick={() => onSelect(index)}
                aria-current={active ? "step" : undefined}
                aria-label={`${question.shortLabel}${answered ? ", answered" : ""}`}
                className="group flex cursor-pointer items-center px-1 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-3.5"
              >
                <span
                  className={cn(
                    "block h-[7px] rounded-full transition-[width,background-color] duration-150 motion-reduce:transition-none",
                    active
                      ? "w-[18px] bg-(--ws-needs-input-strong)"
                      : answered
                        ? "w-[7px] bg-[color-mix(in_oklab,var(--ws-needs-input-strong)_70%,transparent)]"
                        : "w-[7px] bg-foreground/20 group-hover:bg-foreground/40",
                  )}
                />
              </button>
            </Hint>
          ))}
        </div>
        <span className="flex min-w-0 items-center gap-1 text-[13px] font-medium text-foreground">
          {current?.answered ? (
            <Icon
              name="Check"
              aria-hidden
              className="size-3 shrink-0 text-(--ws-needs-input-text)"
            />
          ) : null}
          <span className="truncate">{current?.question.shortLabel}</span>
        </span>
        <span className="ml-auto shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
          {currentIndex + 1} of {questions.length}
        </span>
      </div>
    );
  return (
    <UnderlineTabs
      label="Questions"
      surface="recessed"
      indicatorTone="needs-input"
      value={String(currentIndex)}
      onChange={(value) => onSelect(Number(value))}
      className="-mx-4 -mt-3 mb-3 rounded-t-[calc(var(--radius-lg,0.5rem)-1px)]"
      items={steps.map(({ question, index, active, answered }) => ({
        id: String(index),
        label: question.shortLabel,
        hint: <MentionText text={plainText(question.prompt)} />,
        ariaCurrent: active ? ("step" as const) : undefined,
        srSuffix: answered ? ", answered" : undefined,
        icon: answered ? (
          <Icon
            name="Check"
            aria-hidden
            className="size-3 shrink-0 text-(--ws-needs-input-text)"
          />
        ) : undefined,
      }))}
    />
  );
}

interface QuestionInputBlockProps {
  disabled: boolean;
  question: Question;
  state: QuestionAnswerState;
  onToggleOption: (optionValue: string) => void;
  onSelectOther: () => void;
  onFreeTextChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onArtifactEdit: (index: number, content: string) => void;
  onFlushEdits: () => void;
  onAttachmentsChange: (
    next:
      | QuestionAttachment[]
      | ((current: QuestionAttachment[]) => QuestionAttachment[]),
  ) => void;
  onShortcutSubmit: () => void;
  /** What Enter does in the answer field: go to the next question or submit. */
  advance: "next" | "submit";
  shortcuts: ReadonlyMap<string, QuestionShortcut>;
  projectId?: string | null;
  onUploadAttachment?: (file: File) => Promise<QuestionAttachment>;
  onUploadStateChange?: (delta: 1 | -1) => void;
}

/** The character count appears only as the answer nears its limit. */
const FREE_TEXT_COUNT_THRESHOLD = Math.floor(MAX_FREE_TEXT_LENGTH * 0.8);

function QuestionInputBlock({
  disabled,
  question,
  state,
  onToggleOption,
  onSelectOther,
  onFreeTextChange,
  onNotesChange,
  onArtifactEdit,
  onFlushEdits,
  onAttachmentsChange,
  onShortcutSubmit,
  advance,
  shortcuts,
  projectId: targetProjectId,
  onUploadAttachment,
  onUploadStateChange,
}: QuestionInputBlockProps) {
  const options = question.options;
  const isCompactViewport = useIsCompactViewport();
  const pointerCoarse = usePointerCoarse();
  const softKeyboard = isCompactViewport && pointerCoarse;
  const context = useBbContext();
  const projectId = targetProjectId ?? context.projectId;
  const canAttach = Boolean(onUploadAttachment || projectId);
  const sdk = useSdk();
  const [uploading, setUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const freeformLabel = `${question.shortLabel} answer`;
  const attachFiles = async (files: File[]) => {
    if (!canAttach || files.length === 0) return;
    setUploading(true);
    onUploadStateChange?.(1);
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
      onAttachmentsChange((current) => [...current, ...uploaded]);
    } catch (error) {
      if (mountedRef.current) {
        setAttachmentError(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      onUploadStateChange?.(-1);
      if (mountedRef.current) {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    }
  };

  // Enter in an answer or notes field moves on; Shift+Enter keeps a newline,
  // and a phone's soft keyboard keeps Enter for the newline.
  const advanceOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      softKeyboard ||
      event.nativeEvent.isComposing ||
      event.key !== "Enter" ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    onShortcutSubmit();
  };
  const showNotes =
    !question.multiSelect &&
    !state.otherSelected &&
    options.some((option) => state.selected.includes(option.value));

  // A radio group has one tab stop, on the chosen row (the first when none is
  // chosen); arrow keys move the choice, as they do for native radios.
  const rowCount =
    options.length + (question.allowFreeText && options.length > 0 ? 1 : 0);
  const chosenRow = state.otherSelected
    ? options.length
    : options.findIndex((option) => state.selected.includes(option.value));
  const tabStopIndex = chosenRow >= 0 && chosenRow < rowCount ? chosenRow : 0;
  const moveRadioSelection = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? -1
          : 0;
    if (step === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'),
    );
    const current = rows.indexOf(event.target as HTMLElement);
    if (current < 0) return;
    event.preventDefault();
    const next = rows[(current + step + rows.length) % rows.length]!;
    next.focus();
    next.click();
  };

  return (
    // The fieldset's children lay out directly in the scroll area's column
    // (a fieldset's own flex box ignores the height it is given), where the
    // artifact panel is the only child that shrinks: when the card runs short
    // of height, the panel gives up room before the options scroll away.
    <fieldset
      disabled={disabled}
      className="contents [&>*]:min-w-0 [&>*]:shrink-0"
      aria-describedby={question.details ? `${question.id}-details` : undefined}
    >
      <legend className="sr-only">
        <MentionText text={plainText(question.prompt)} />
      </legend>
      {question.prompt ? (
        <div
          id={`${question.id}-prompt`}
          role="heading"
          aria-level={2}
          className={cn("pt-0.5", PROMPT_CLASS)}
        >
          <QuestionInlineMarkdown
            content={question.prompt}
            className={MARKDOWN_CLASS}
          />
        </div>
      ) : null}
      {question.details ? (
        <div
          id={`${question.id}-details`}
          className="mt-1 text-[12.5px] leading-[1.45] text-muted-foreground max-md:pointer-coarse:text-sm [text-wrap:pretty]"
        >
          <QuestionDetailsMarkdown content={question.details} />
        </div>
      ) : null}
      {question.artifacts?.length ? (
        <QuestionArtifacts
          key={question.id}
          artifacts={question.artifacts}
          edits={state.artifactEdits}
          onEdit={onArtifactEdit}
          onFlushEdits={onFlushEdits}
          disabled={disabled}
          className="mt-2"
        />
      ) : null}
      {/* Roving-tabindex arrow navigation for single-select radiogroups; multi-select uses checkboxes. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        role={question.multiSelect ? "group" : "radiogroup"}
        aria-labelledby={`${question.id}-prompt`}
        tabIndex={question.multiSelect ? undefined : -1}
        onKeyDown={question.multiSelect ? undefined : moveRadioSelection}
        className={cn(
          "space-y-px",
          question.details || question.artifacts?.length ? "mt-2" : "mt-1.5",
        )}
      >
        {options.map((option: QuestionOption, index) => {
          const checked = state.selected.includes(option.value);
          return (
            <div key={option.value}>
              <QuestionOptionRow
                checked={checked}
                disabled={disabled}
                label={option.label}
                description={option.description}
                multiSelect={question.multiSelect}
                onSelect={() => onToggleOption(option.value)}
                shortcut={shortcuts.get(String(index))}
                tabStop={question.multiSelect || tabStopIndex === index}
              />
              {checked && option.preview ? (
                <QuestionOptionPreview preview={option.preview} />
              ) : null}
              {checked && showNotes ? (
                <QuestionNotesField
                  key={question.id}
                  label={`${question.shortLabel} notes`}
                  value={state.notes}
                  onChange={onNotesChange}
                  onKeyDown={advanceOnEnter}
                />
              ) : null}
            </div>
          );
        })}
        {question.allowFreeText && options.length > 0 ? (
          <QuestionOptionRow
            checked={state.otherSelected}
            disabled={disabled}
            label={OTHER_OPTION_LABEL}
            multiSelect={question.multiSelect}
            onSelect={onSelectOther}
            shortcut={shortcuts.get(String(options.length))}
            tabStop={question.multiSelect || tabStopIndex === options.length}
          />
        ) : null}
      </div>
      {state.otherSelected ? (
        <div
          className={cn(
            "mt-2 overflow-hidden rounded-lg border border-border bg-background/50 focus-within:border-ring/50 focus-within:ring-1 focus-within:ring-ring/30",
            options.length > 0 && OPTION_TEXT_INDENT,
          )}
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
          <DraftTextarea
            key={question.id}
            aria-label={freeformLabel}
            rows={2}
            value={state.otherText}
            maxLength={MAX_FREE_TEXT_LENGTH}
            placeholder="Type an answer or paste an image…"
            onChange={(event) => onFreeTextChange(event.target.value)}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.length > 0) {
                event.preventDefault();
                void attachFiles(files);
              }
            }}
            onKeyDown={advanceOnEnter}
            className="block max-h-28 min-h-14 w-full resize-y bg-transparent px-3 py-2.5 text-[14px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
          />
          <AttachmentChipList
            attachments={state.otherAttachments}
            disabled={disabled}
            onRemove={(attachment) =>
              onAttachmentsChange(
                state.otherAttachments.filter(
                  (item) =>
                    item.path !== attachment.path ||
                    item.projectId !== attachment.projectId,
                ),
              )
            }
          />
          {attachmentError ? (
            <InlineError className="px-3 pb-2 text-destructive">
              {attachmentError}
            </InlineError>
          ) : null}
          <div className="flex items-center justify-between gap-3 border-t border-border/70 px-2 py-1">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Attach files or images"
                disabled={disabled || uploading || !canAttach}
                onClick={() => fileInputRef.current?.click()}
                className="size-7"
              >
                {uploading ? (
                  <Icon name="Spinner" className="size-4 animate-spin" />
                ) : (
                  <Icon name="Plus" className="size-4" />
                )}
              </Button>
              {!canAttach ? (
                <span className="text-xs text-muted-foreground">
                  Attachments need a project.
                </span>
              ) : null}
            </div>
            <div className="text-right text-xs text-muted-foreground">
              {state.otherText.length >= FREE_TEXT_COUNT_THRESHOLD ? (
                <div>
                  {state.otherText.length}/{MAX_FREE_TEXT_LENGTH}
                </div>
              ) : null}
              {softKeyboard ? null : (
                <div>
                  {advance === "submit" ? "Enter to submit" : "Enter for next"}{" "}
                  · Shift+Enter for a new line
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}

/** Digit-key shortcuts for 1–9, for a form BB's question host does not serve. */
const LOCAL_SHORTCUTS: ReadonlyMap<string, QuestionShortcut> = new Map(
  Array.from({ length: 9 }, (_, index) => [
    String(index),
    { label: String(index + 1), ariaKeyshortcuts: String(index + 1) },
  ]),
);

function isEditableTarget(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
      target.isContentEditable)
  );
}

/**
 * Fades the edges of a scroll area that has content beyond them, since the
 * scrollbar alone is too faint a cue that an option is cut off. Small gradient
 * overlays preserve the card tint without masking the whole scroll area: a
 * full-content mask makes every answer edit repaint through an offscreen pass.
 */
function useScrollFade(
  ref: RefObject<HTMLElement | null>,
  resetKey: number,
  maxHeightPx?: number | null,
) {
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const update = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    const top = node.scrollTop > 1;
    const bottom = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
    setEdges((current) =>
      current.top === top && current.bottom === bottom
        ? current
        : { top, bottom },
    );
  }, [ref]);
  // Content height changes with the active tab, viewport cap, and controls.
  // Measure on mount, tab change, and viewport cap change; the observer below
  // handles later size changes without reading geometry on every keystroke.
  useEffect(update, [ref, update, resetKey, maxHeightPx]);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    const observeBoxChildren = (parent: Element) => {
      for (const child of Array.from(parent.children)) {
        // Unwrap `display: contents` wrappers (e.g. `<fieldset className="contents">`)
        // because they do not generate a box for ResizeObserver.
        if (
          child instanceof HTMLElement &&
          child.classList.contains("contents")
        ) {
          observeBoxChildren(child);
        } else {
          observer.observe(child);
        }
      }
    };
    observeBoxChildren(node);
    return () => observer.disconnect();
  }, [ref, update, resetKey]);
  return { ...edges, onScroll: update };
}

export type QuestionFormLayout = "docked" | "inline";

interface QuestionFormProps {
  persistenceKey?: string;
  projectId?: string | null;
  onUploadAttachment?: (file: File) => Promise<QuestionAttachment>;
  questions: readonly Question[];
  disabled: boolean;
  cancelDisabled: boolean;
  onSubmit: (answers: Record<string, QuestionAnswer>) => void;
  onCancel: () => void;
  /** A failed submit or cancel, shown in the footer beside the buttons. */
  error?: string | null;
  /** Inline caps height to the content viewport; docked caps tighter for card shells. */
  layout?: QuestionFormLayout;
  /** Measured maximum inner height (in px) from the enclosing content viewport. */
  maxHeightPx?: number | null;
}

export function QuestionForm({
  persistenceKey,
  projectId,
  onUploadAttachment,
  questions,
  disabled,
  cancelDisabled,
  onSubmit,
  onCancel,
  error,
  layout = "docked",
  maxHeightPx,
}: QuestionFormProps) {
  const isInline = layout === "inline";
  const storageKey = persistenceKey
    ? `ws-question-draft:${persistenceKey}`
    : null;
  const [formState, setFormState] = useState<QuestionFormState>(() => {
    try {
      const saved = storageKey ? sessionStorage.getItem(storageKey) : null;
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (
          parsed &&
          typeof parsed === "object" &&
          Object.values(parsed).every(
            (value) =>
              value &&
              typeof value === "object" &&
              Array.isArray(value.selected) &&
              value.selected.every(
                (item: unknown) => typeof item === "string",
              ) &&
              typeof value.otherSelected === "boolean" &&
              typeof value.otherText === "string" &&
              (value.otherAttachments === undefined ||
                Array.isArray(value.otherAttachments)) &&
              (value.artifactEdits === undefined ||
                (typeof value.artifactEdits === "object" &&
                  value.artifactEdits !== null &&
                  !Array.isArray(value.artifactEdits) &&
                  Object.entries(value.artifactEdits).every(
                    ([k, v]) => /^\d+$/.test(k) && typeof v === "string",
                  ))),
          )
        )
          return parsed as QuestionFormState;
      }
    } catch {
      /* Storage may be unavailable in embedded composers. */
    }
    return createInitialFormState(questions);
  });
  const [currentIndex, setCurrentIndex] = useState(0);
  const latestFormState = useRef(formState);
  useLayoutEffect(() => {
    latestFormState.current = formState;
  });
  // Keeps in-progress textarea edits off React state until a visible boundary
  // (answered state, edited/blank flip, character counter, tab/mode switch, or
  // submit) needs them.
  const textDraftsRef = useRef<
    Record<
      string,
      {
        otherText?: string;
        notes?: string;
        artifactEdits?: Record<number, string>;
      }
    >
  >({});
  const persistTimerRef = useRef<number | null>(null);
  const mergeTextDrafts = useCallback(
    (base: QuestionFormState): QuestionFormState => {
      const entries = Object.entries(textDraftsRef.current);
      if (entries.length === 0) return base;
      let merged = base;
      let changed = false;
      for (const [id, patch] of entries) {
        const question = questions.find((q) => q.id === id);
        if (!question) continue;
        const prev = answerStateFor(merged, question);
        const nextOther = patch.otherText ?? prev.otherText;
        const nextNotes = patch.notes ?? prev.notes;
        let nextArtifactEdits = prev.artifactEdits;
        let artifactsChanged = false;
        if (patch.artifactEdits) {
          const updated: Record<number, string> = {
            ...prev.artifactEdits,
          };
          for (const [rawIndex, content] of Object.entries(
            patch.artifactEdits,
          )) {
            const index = Number(rawIndex);
            const original = question.artifacts?.[index];
            if (!original || content === original.content) {
              if (index in updated) {
                delete updated[index];
                artifactsChanged = true;
              }
            } else if (updated[index] !== content) {
              updated[index] = content;
              artifactsChanged = true;
            }
          }
          if (artifactsChanged) {
            nextArtifactEdits =
              Object.keys(updated).length > 0 ? updated : undefined;
          }
        }
        if (
          nextOther === prev.otherText &&
          nextNotes === prev.notes &&
          !artifactsChanged
        )
          continue;
        if (!changed) merged = Object.assign({}, merged);
        merged[id] = {
          ...prev,
          otherText: nextOther,
          notes: nextNotes,
          artifactEdits: nextArtifactEdits,
        };
        changed = true;
      }
      return merged;
    },
    [questions],
  );
  const syncTextDrafts = useCallback(() => {
    const merged = mergeTextDrafts(latestFormState.current);
    textDraftsRef.current = {};
    if (merged !== latestFormState.current) {
      latestFormState.current = merged;
      setFormState(merged);
    }
    return merged;
  }, [mergeTextDrafts]);
  const persistDraft = useCallback(
    (state: QuestionFormState) => {
      if (!storageKey) return;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(state));
      } catch {
        /* Keep the form usable without storage. */
      }
    },
    [storageKey],
  );
  const schedulePersist = useCallback(() => {
    if (!storageKey) return;
    if (persistTimerRef.current !== null)
      window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      persistDraft(mergeTextDrafts(latestFormState.current));
    }, 250);
  }, [storageKey, persistDraft, mergeTextDrafts]);
  useEffect(() => {
    schedulePersist();
  }, [formState, schedulePersist]);
  useEffect(
    () => () => {
      if (persistTimerRef.current !== null)
        window.clearTimeout(persistTimerRef.current);
      persistDraft(mergeTextDrafts(latestFormState.current));
    },
    [persistDraft, mergeTextDrafts],
  );
  const formRef = useRef<HTMLDivElement>(null);
  const bodyWrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFade = useScrollFade(scrollRef, currentIndex, maxHeightPx);
  const [lockedBodyHeight, setLockedBodyHeight] = useState(0);
  const host = useQuestionFormHost();
  const { registerChoiceHandler } = host;
  // A restored question renders outside BB's question host, which then binds
  // no shortcuts; the form binds the digit keys itself, while focus is inside.
  const ownsShortcuts = host.shortcuts.size === 0;
  const shortcuts = ownsShortcuts ? LOCAL_SHORTCUTS : host.shortcuts;
  const totalQuestions = questions.length;
  const currentQuestion = questions[currentIndex] ?? null;
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === totalQuestions - 1;
  const currentState = answerStateFor(
    formState,
    currentQuestion ?? questions[0]!,
  );
  const stateForAnswers = formState;
  const allAnswered = useMemo(
    () =>
      totalQuestions > 0 &&
      questions.every((question) =>
        isQuestionAnswered(question, answerStateFor(stateForAnswers, question)),
      ),
    [questions, stateForAnswers, totalQuestions],
  );

  const updateQuestionState = useCallback(
    (
      question: Question,
      update: (state: QuestionAnswerState) => QuestionAnswerState,
    ): void => {
      const base = mergeTextDrafts(latestFormState.current);
      textDraftsRef.current = {};
      const next = {
        ...base,
        [question.id]: update(answerStateFor(base, question)),
      };
      latestFormState.current = next;
      setFormState(next);
    },
    [mergeTextDrafts],
  );

  const handleTextDraft = useCallback(
    (question: Question, field: "otherText" | "notes", value: string) => {
      const prevCommitted = answerStateFor(latestFormState.current, question);
      const pending = textDraftsRef.current[question.id] ?? {};
      const nextPending = { ...pending, [field]: value };
      textDraftsRef.current[question.id] = nextPending;
      schedulePersist();

      const nextState: QuestionAnswerState = {
        ...prevCommitted,
        otherText: nextPending.otherText ?? prevCommitted.otherText,
        notes: nextPending.notes ?? prevCommitted.notes,
      };
      const answeredChanged =
        isQuestionAnswered(question, prevCommitted) !==
        isQuestionAnswered(question, nextState);
      const countVisibleChanged =
        field === "otherText" &&
        (prevCommitted.otherText.length >= FREE_TEXT_COUNT_THRESHOLD ||
          value.length >= FREE_TEXT_COUNT_THRESHOLD);
      if (answeredChanged || countVisibleChanged) {
        syncTextDrafts();
      }
    },
    [schedulePersist, syncTextDrafts],
  );

  const handleArtifactDraft = useCallback(
    (question: Question, index: number, value: string) => {
      const original = question.artifacts?.[index];
      if (!original) return;
      const prevCommitted = answerStateFor(latestFormState.current, question);
      const prevContent =
        prevCommitted.artifactEdits?.[index] ?? original.content;
      const pending = textDraftsRef.current[question.id] ?? {};
      textDraftsRef.current[question.id] = {
        ...pending,
        artifactEdits: { ...pending.artifactEdits, [index]: value },
      };
      schedulePersist();

      const prevEdited = prevContent !== original.content;
      const nextEdited = value !== original.content;
      const prevBlank = prevEdited && prevContent.trim().length === 0;
      const nextBlank = nextEdited && value.trim().length === 0;
      const nextArtifacts: Record<number, string> = {
        ...prevCommitted.artifactEdits,
      };
      if (nextEdited) nextArtifacts[index] = value;
      else delete nextArtifacts[index];
      const nextState: QuestionAnswerState = {
        ...prevCommitted,
        artifactEdits:
          Object.keys(nextArtifacts).length > 0 ? nextArtifacts : undefined,
      };
      const answeredChanged =
        isQuestionAnswered(question, prevCommitted) !==
        isQuestionAnswered(question, nextState);
      const countVisibleChanged =
        prevContent.length >= ARTIFACT_COUNT_THRESHOLD ||
        value.length >= ARTIFACT_COUNT_THRESHOLD;
      if (
        prevEdited !== nextEdited ||
        prevBlank !== nextBlank ||
        answeredChanged ||
        countVisibleChanged
      ) {
        syncTextDrafts();
      }
    },
    [schedulePersist, syncTextDrafts],
  );

  const handleToggleOption = useCallback(
    (question: Question, optionValue: string): void => {
      updateQuestionState(question, (state) => {
        if (question.multiSelect) {
          const selected = state.selected.includes(optionValue)
            ? state.selected.filter((value) => value !== optionValue)
            : [...state.selected, optionValue];
          return { ...state, selected };
        }
        return { ...state, selected: [optionValue], otherSelected: false };
      });
    },
    [updateQuestionState],
  );

  const handleSelectOther = useCallback(
    (question: Question): void => {
      updateQuestionState(question, (state) =>
        question.multiSelect
          ? { ...state, otherSelected: !state.otherSelected }
          : { ...state, selected: [], otherSelected: true },
      );
    },
    [updateQuestionState],
  );

  const selectIndex = useCallback(
    (next: number | ((index: number) => number)) => {
      syncTextDrafts();
      if (isInline && totalQuestions > 1 && scrollRef.current) {
        const availableBodyHeight = measureAvailableBodyHeight(
          formRef.current,
          bodyWrapRef.current,
          maxHeightPx,
        );
        const currentHeight = clampLockedBodyHeight(
          measureLiveBodyHeight(scrollRef.current),
          availableBodyHeight,
        );
        if (currentHeight > 0) {
          setLockedBodyHeight((prev) =>
            Math.max(
              clampLockedBodyHeight(prev, availableBodyHeight),
              currentHeight,
            ),
          );
        }
      }
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      setCurrentIndex(next);
    },
    [isInline, maxHeightPx, syncTextDrafts, totalQuestions],
  );

  // Lock body min-height to the tallest tab for inline multi-question cards so
  // switching tabs never shifts the card vertically under the pointer.
  if ((!isInline || totalQuestions <= 1) && lockedBodyHeight !== 0) {
    setLockedBodyHeight(0);
  }
  useLayoutEffect(() => {
    if (!isInline || totalQuestions <= 1) return;
    const el = scrollRef.current;
    if (!el) return;
    const initialWidth = Math.round(el.getBoundingClientRect().width);
    let lastWidth = initialWidth >= MIN_MEASURE_WIDTH_PX ? initialWidth : 0;
    const measure = () => {
      const availableBodyHeight = measureAvailableBodyHeight(
        formRef.current,
        bodyWrapRef.current,
        maxHeightPx,
      );
      const next = clampLockedBodyHeight(
        Math.max(
          measureMaxQuestionHeight(el, questions, availableBodyHeight),
          measureLiveBodyHeight(el),
        ),
        availableBodyHeight,
      );
      setLockedBodyHeight((prev) => (next !== prev ? next : prev));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const nextWidth = Math.round(el.getBoundingClientRect().width);
      if (nextWidth < MIN_MEASURE_WIDTH_PX) {
        if (lastWidth !== 0) {
          lastWidth = 0;
          setLockedBodyHeight(0);
        }
        return;
      }
      if (Math.abs(nextWidth - lastWidth) <= 2) return;
      lastWidth = nextWidth;
      measure();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isInline, maxHeightPx, questions, totalQuestions]);

  const [pendingUploads, setPendingUploads] = useState(0);
  const handleUploadStateChange = useCallback((delta: 1 | -1) => {
    setPendingUploads((count) => Math.max(0, count + delta));
  }, []);

  const submitAnswer = (): void => {
    if (pendingUploads > 0) return;
    const latest = syncTextDrafts();
    const ready =
      totalQuestions > 0 &&
      questions.every((question) =>
        isQuestionAnswered(question, answerStateFor(latest, question)),
      );
    if (disabled || !ready) return;
    onSubmit(buildQuestionAnswers(questions, latest));
  };

  const handleAdvance = (): void => {
    if (isLast) {
      submitAnswer();
      return;
    }
    selectIndex((index) => Math.min(index + 1, totalQuestions - 1));
  };

  const applyChoice = useCallback(
    (index: number): boolean => {
      if (currentQuestion === null) return false;
      const choice = resolveQuestionShortcutChoice(currentQuestion, index);
      if (!choice) return false;
      if (choice.kind === "option") {
        handleToggleOption(currentQuestion, choice.value);
        formRef.current?.focus();
      } else handleSelectOther(currentQuestion);
      return true;
    },
    [currentQuestion, handleToggleOption, handleSelectOther],
  );

  useEffect(() => {
    if (disabled) return;
    return registerChoiceHandler(applyChoice);
  }, [disabled, registerChoiceHandler, applyChoice]);

  if (!currentQuestion) return null;

  return (
    // Captures bubbled keyboard shortcuts from focusable controls inside the question form.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={formRef}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          ownsShortcuts &&
          !disabled &&
          /^[1-9]$/.test(event.key) &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.nativeEvent.isComposing &&
          !isEditableTarget(event.target)
        ) {
          if (applyChoice(Number(event.key) - 1)) event.preventDefault();
          return;
        }
        if (
          event.target !== event.currentTarget ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.key !== "Enter" ||
          event.shiftKey ||
          event.metaKey ||
          event.ctrlKey ||
          (event.altKey && !isLast) ||
          disabled
        )
          return;
        event.preventDefault();
        handleAdvance();
      }}
      className={cn(
        "flex min-h-0 flex-col text-foreground focus-visible:outline-none",
        isInline
          ? "max-h-[var(--ws-inline-card-max-h,max(12rem,calc(100dvh-16rem)))]"
          : currentQuestion.artifacts?.length
            ? "max-h-[min(30rem,56dvh)]"
            : "max-h-[min(24rem,46dvh)]",
      )}
    >
      {totalQuestions > 1 ? (
        <QuestionTabs
          currentIndex={currentIndex}
          formState={formState}
          onSelect={selectIndex}
          questions={questions}
          inline={isInline}
        />
      ) : null}
      <div ref={bodyWrapRef} className="relative flex min-h-0 flex-col">
        <div
          role="presentation"
          ref={scrollRef}
          // Extends 8px outward so an option row's hover fill and focus
          // outline are not clipped; the bottom padding does the same for the
          // last row's outline.
          style={
            isInline && totalQuestions > 1 && lockedBodyHeight > 0
              ? { minHeight: `${lockedBodyHeight}px` }
              : undefined
          }
          className={cn(
            "-mx-2 flex min-h-0 flex-col touch-pan-y overflow-y-auto px-2 pb-1",
            !isInline && "overscroll-contain",
          )}
          onScroll={scrollFade.onScroll}
          onKeyDown={(event) => {
            if (
              event.target !== event.currentTarget &&
              (event.key === "Enter" || event.key === "Escape")
            ) {
              event.stopPropagation();
            }
          }}
        >
          <QuestionInputBlock
            key={currentIndex}
            disabled={disabled}
            question={currentQuestion}
            state={currentState}
            onToggleOption={(optionValue) =>
              handleToggleOption(currentQuestion, optionValue)
            }
            onSelectOther={() => handleSelectOther(currentQuestion)}
            onFreeTextChange={(value) =>
              handleTextDraft(currentQuestion, "otherText", value)
            }
            onNotesChange={(value) =>
              handleTextDraft(currentQuestion, "notes", value)
            }
            onArtifactEdit={(index, content) =>
              handleArtifactDraft(currentQuestion, index, content)
            }
            onFlushEdits={syncTextDrafts}
            onAttachmentsChange={(next) =>
              updateQuestionState(currentQuestion, (state) => ({
                ...state,
                otherAttachments:
                  typeof next === "function"
                    ? next(state.otherAttachments)
                    : next,
              }))
            }
            onShortcutSubmit={handleAdvance}
            advance={isLast ? "submit" : "next"}
            shortcuts={shortcuts}
            projectId={projectId}
            onUploadAttachment={onUploadAttachment}
            onUploadStateChange={handleUploadStateChange}
          />
        </div>
        {scrollFade.top ? (
          <div
            aria-hidden
            data-ws-question-fade="top"
            className="pointer-events-none absolute -inset-x-2 top-0 h-3"
            style={{
              // slop-ok: 2 Existing scroll-edge fade cue tested by QuestionCard.test.tsx
              background:
                "linear-gradient(to bottom, color-mix(in oklab, var(--foreground) 2.5%, var(--background)), transparent)",
            }}
          />
        ) : null}
        {scrollFade.bottom ? (
          <div
            aria-hidden
            data-ws-question-fade="bottom"
            className="pointer-events-none absolute -inset-x-2 bottom-0 h-7"
            style={{
              // slop-ok: 2 Existing scroll-edge fade cue tested by QuestionCard.test.tsx
              background:
                "linear-gradient(to top, color-mix(in oklab, var(--foreground) 2.5%, var(--background)), transparent)",
            }}
          />
        ) : null}
      </div>
      {/* An edge-to-edge footer strip matching the header tab band, offset by
          the card's px-4 py-3 padding; its controls sit on the content's 16px
          insets (the ghost Dismiss's padding is pulled back to match). */}
      <div className="-mx-4 -mb-3 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-b-[calc(var(--radius-lg,0.5rem)-1px)] border-t border-border/70 bg-surface-recessed px-4 py-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={cn(
            "-ml-2 px-2 text-muted-foreground hover:text-foreground",
            FOOTER_BUTTON_CLASS,
            // Keeps the label flush with the card heading on narrow cards.
            "max-sm:px-2",
          )}
          disabled={cancelDisabled}
          onClick={onCancel}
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
        <div className="flex items-center gap-2">
          {!isFirst ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={cn("bg-background/60", FOOTER_BUTTON_CLASS)}
              disabled={disabled}
              onClick={() => selectIndex((index) => Math.max(index - 1, 0))}
            >
              Back
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            className={FOOTER_BUTTON_CLASS}
            disabled={
              disabled || (isLast && (!allAnswered || pendingUploads > 0))
            }
            onClick={handleAdvance}
          >
            {disabled || (isLast && pendingUploads > 0) ? (
              <Icon name="Spinner" className="size-3 animate-spin" />
            ) : null}
            {disabled
              ? "Submitting…"
              : isLast && pendingUploads > 0
                ? "Uploading…"
                : isLast
                  ? "Submit"
                  : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
