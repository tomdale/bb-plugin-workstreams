/**
 * A question's artifacts: the exact content it asks the user to approve or
 * review, always visible on the card and in its answered record. Markdown uses
 * BB's chat renderer, diffs and code use BB's diff and source viewers, and
 * text stays as written. The viewers are experimental SDK components, so a BB
 * without one gets preformatted text instead of a broken card.
 */
import {
  experimental_Diff as Diff,
  experimental_SourceCode as SourceCode,
} from "@get-bb/plugin-sdk/app";
import {
  MAX_ARTIFACT_LENGTH,
  isArtifactEditable,
  type InteractionArtifact,
} from "../../server/questions/contracts.ts";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { Hint } from "../Hint.tsx";
import { hostProvides } from "../hostRuntime.ts";
import { PrDiffView } from "../prApproval/PrDiffView.tsx";
import { SegmentedControl, type SegmentedOption } from "../primitives/index.ts";
import { ThreadMentionMarkdown } from "../thread/ThreadMentionMarkdown.tsx";
import { splitFilePatches } from "./artifact-patch.ts";

export type ArtifactViewMode = "preview" | "edit" | "diff";

/** The character count appears only as an edited artifact nears its limit. */
export const ARTIFACT_COUNT_THRESHOLD = Math.floor(MAX_ARTIFACT_LENGTH * 0.8);

const FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

const PLAIN_CLASS =
  "m-0 whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] leading-relaxed text-foreground max-md:pointer-coarse:text-xs";

function PlainText({ content }: { content: string }) {
  return <pre className={PLAIN_CLASS}>{content}</pre>;
}

function DiffArtifact({ artifact }: { artifact: InteractionArtifact }) {
  if (!hostProvides("experimental_Diff"))
    return <PlainText content={artifact.content} />;
  const { preamble, files } = splitFilePatches(
    artifact.content,
    artifact.path ?? artifact.title,
  );
  return (
    <div className="divide-y divide-border/70">
      {preamble ? <PlainText content={preamble} /> : null}
      {files.map((file, index) => (
        <div key={`${file.path}:${index}`} className="min-w-0">
          {files.length > 1 ? (
            <p className="px-3 pt-2 text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">
              {file.path}
            </p>
          ) : null}
          <Diff patch={file.patch} path={file.path} overflow="wrap" />
        </div>
      ))}
    </div>
  );
}

const ArtifactBody = memo(function ArtifactBody({
  artifact,
}: {
  artifact: InteractionArtifact;
}) {
  switch (artifact.format) {
    case "markdown":
      return (
        <div className="px-3 py-2">
          <ThreadMentionMarkdown content={artifact.content} />
        </div>
      );
    case "diff":
      return <DiffArtifact artifact={artifact} />;
    case "code":
      return hostProvides("experimental_SourceCode") ? (
        <SourceCode
          content={artifact.content}
          path={artifact.path ?? artifact.title}
          overflow="wrap"
        />
      ) : (
        <PlainText content={artifact.content} />
      );
    case "text":
      return <PlainText content={artifact.content} />;
  }
});

const NAV_BUTTON_CLASS =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:size-9";

export interface QuestionArtifactsProps {
  artifacts: readonly InteractionArtifact[];
  /** Edited artifact content keyed by artifact index. */
  edits?: Readonly<Record<number, string>>;
  /** When supplied (and not read-only), non-diff artifacts can be edited inline. */
  onEdit?: (index: number, content: string) => void;
  /** Flushes ref-buffered edits before mode or slide transitions. */
  onFlushEdits?: () => void;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
}

/**
 * One artifact at a time, with previous and next controls when there are
 * several. Non-diff artifacts support inline editing with Preview, Edit, and
 * Your edits diff views when `onEdit` is provided; read-only history cards
 * show Final and Your edits when an artifact was modified. The panel never
 * grows past its maximum height and scrolls in place, so the question's
 * options stay below it. In the card it also shrinks into the space the
 * options leave (see `ARTIFACT_PANEL_CLASS`). Its scroller does not contain
 * overscroll: a wheel at either end, or over content that fits, scrolls the
 * card.
 */
export const QuestionArtifacts = memo(function QuestionArtifacts({
  artifacts,
  edits,
  onEdit,
  onFlushEdits,
  disabled = false,
  readOnly = false,
  className,
}: QuestionArtifactsProps) {
  const [chosen, setChosen] = useState(0);
  const [mode, setMode] = useState<ArtifactViewMode>("preview");
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const index = Math.min(chosen, artifacts.length - 1);
  const artifact = artifacts[index];
  const currentContent = artifact ? (edits?.[index] ?? artifact.content) : "";
  const editable = Boolean(
    artifact && onEdit && !readOnly && isArtifactEditable(artifact),
  );
  const edited = Boolean(artifact && currentContent !== artifact.content);
  const isBlank = edited && currentContent.trim().length === 0;
  const activeMode: ArtifactViewMode =
    mode === "edit" && !editable
      ? "preview"
      : mode === "diff" && !edited
        ? "preview"
        : mode;

  useLayoutEffect(() => {
    const node = editorRef.current;
    if (FIELD_SIZING || !node || activeMode !== "edit") return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [currentContent, activeMode]);

  const displayedArtifact = useMemo(
    () =>
      artifact
        ? edited
          ? { ...artifact, content: currentContent }
          : artifact
        : null,
    [artifact, edited, currentContent],
  );

  if (!artifact || !displayedArtifact) return null;
  const several = artifacts.length > 1;
  const show = (next: number) => {
    onFlushEdits?.();
    setMode("preview");
    setChosen((next + artifacts.length) % artifacts.length);
  };
  const openEdit = () => {
    if (!editable || disabled) return;
    onFlushEdits?.();
    setMode("edit");
    requestAnimationFrame(() => editorRef.current?.focus());
  };
  const path =
    artifact.path && artifact.path !== artifact.title ? artifact.path : null;

  const interactiveOptions: SegmentedOption<ArtifactViewMode>[] = [
    { value: "preview", label: "Preview" },
    { value: "edit", label: "Edit" },
    ...(edited ? [{ value: "diff" as const, label: "Your edits" }] : []),
  ];
  const historyOptions: SegmentedOption<"preview" | "diff">[] = [
    { value: "preview", label: "Final" },
    { value: "diff", label: "Your edits" },
  ];
  const showCount =
    activeMode === "edit" && currentContent.length >= ARTIFACT_COUNT_THRESHOLD;

  return (
    <section
      aria-roledescription={several ? "carousel" : undefined}
      aria-label={several ? "Artifacts" : artifact.title}
      data-ws-question-artifacts=""
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-background/60 focus-within:border-ring/50",
        ARTIFACT_PANEL_CLASS,
        className,
      )}
      style={ARTIFACT_PANEL_STYLE}
    >
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border/70 py-1 pl-3 pr-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground">
            {artifact.title}
          </span>
          {path ? (
            <span className="min-w-0 truncate text-muted-foreground">
              {path}
            </span>
          ) : null}
          {edited ? (
            <span className="shrink-0 text-muted-foreground">Edited</span>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {editable && edited ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onEdit?.(index, artifact.content);
                if (activeMode === "diff") setMode("preview");
              }}
              className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
            >
              Reset
            </button>
          ) : null}
          {editable ? (
            <SegmentedControl<ArtifactViewMode>
              label="Artifact view"
              variant="subtle"
              role="group"
              value={activeMode}
              disabled={disabled}
              onChange={(next) => {
                if (next === "edit") {
                  openEdit();
                  return;
                }
                onFlushEdits?.();
                setMode(next);
              }}
              options={interactiveOptions}
            />
          ) : readOnly && edited ? (
            <SegmentedControl<"preview" | "diff">
              label="Artifact view"
              variant="subtle"
              role="group"
              value={activeMode === "diff" ? "diff" : "preview"}
              onChange={(next) => setMode(next)}
              options={historyOptions}
            />
          ) : null}
          {several ? (
            <div
              role="toolbar"
              aria-label="Artifacts"
              tabIndex={-1}
              className="flex shrink-0 items-center gap-0.5"
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") show(index - 1);
                else if (event.key === "ArrowRight") show(index + 1);
                else return;
                event.preventDefault();
              }}
            >
              <Hint label="Previous artifact">
                <button
                  type="button"
                  aria-label="Previous artifact"
                  className={NAV_BUTTON_CLASS}
                  onClick={() => show(index - 1)}
                >
                  <Icon name="ChevronLeft" className="size-3.5" aria-hidden />
                </button>
              </Hint>
              <span
                aria-live="polite"
                className="min-w-[3.25rem] text-center font-medium tabular-nums text-muted-foreground"
              >
                {index + 1} of {artifacts.length}
              </span>
              <Hint label="Next artifact">
                <button
                  type="button"
                  aria-label="Next artifact"
                  className={NAV_BUTTON_CLASS}
                  onClick={() => show(index + 1)}
                >
                  <Icon name="ChevronRight" className="size-3.5" aria-hidden />
                </button>
              </Hint>
            </div>
          ) : !editable && !(readOnly && edited) ? (
            <span className="min-h-6" aria-hidden />
          ) : null}
        </div>
      </div>
      {/* Keyed by position and view mode, so each artifact opens scrolled to its top. */}
      <div
        key={`${index}:${activeMode}`}
        role={several ? "group" : undefined}
        aria-roledescription={several ? "slide" : undefined}
        aria-label={
          several
            ? `${index + 1} of ${artifacts.length}: ${artifact.title}`
            : undefined
        }
        data-ws-question-artifact={artifact.format}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto"
      >
        {activeMode === "edit" ? (
          <DraftTextarea
            key={index}
            ref={editorRef}
            aria-label={`Edit ${artifact.title}`}
            value={currentContent}
            disabled={disabled}
            maxLength={MAX_ARTIFACT_LENGTH}
            onChange={(event) => {
              const node = event.currentTarget;
              if (!FIELD_SIZING) {
                node.style.height = "auto";
                node.style.height = `${node.scrollHeight}px`;
              }
              onEdit?.(index, node.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onFlushEdits?.();
                event.currentTarget.blur();
                setMode("preview");
              }
            }}
            className="block min-h-24 w-full resize-none bg-transparent px-3 py-2 font-mono text-[12.5px] leading-relaxed text-foreground outline-none field-sizing-content placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
          />
        ) : activeMode === "diff" ? (
          <PrDiffView
            beforeTitle=""
            afterTitle=""
            beforeBody={artifact.content}
            afterBody={currentContent}
            fileLabel={artifact.path ?? artifact.title}
          />
        ) : editable && !disabled ? (
          // Clicking the preview surface switches directly to Edit mode unless clicking a link or selecting text.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div
            onClick={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("a, button")
              ) {
                return;
              }
              if (window.getSelection()?.toString()) return;
              openEdit();
            }}
            className="cursor-text"
          >
            <ArtifactBody artifact={displayedArtifact} />
          </div>
        ) : (
          <ArtifactBody artifact={displayedArtifact} />
        )}
      </div>
      {isBlank || showCount ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 px-3 py-1 text-xs">
          {isBlank ? (
            <span role="alert" className="text-(--ws-failed-text)">
              Artifact cannot be blank — add text or reset.
            </span>
          ) : (
            <span />
          )}
          {showCount ? (
            <span className="tabular-nums text-muted-foreground">
              {currentContent.length}/{MAX_ARTIFACT_LENGTH}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
});

/**
 * The panel's height bounds. At most `24rem` (less on a short viewport) so a
 * long artifact scrolls in place. When the card is short of room it shrinks,
 * but not below `7.5rem` or its own content height, whichever is less; past
 * that the card itself scrolls. `calc-size()` expresses "the lesser of the two";
 * a BB whose Chromium lacks it lets the panel shrink to its header.
 */
const ARTIFACT_PANEL_CLASS = "max-h-[min(24rem,45dvh)] !shrink";
const ARTIFACT_PANEL_STYLE = {
  minHeight: "calc-size(max-content, min(size, 7.5rem))",
};
