/**
 * A finding's code: the file's diff hunk or the whole file at the reviewed
 * head, in BB's own diff and source viewers (with plain fallbacks when the
 * host lacks them), plus the pull request's existing review threads on that
 * file so the reviewer does not post a duplicate.
 *
 * The viewer stays mounted across findings in the same file: the caller
 * keeps passing the last loaded code while the next finding's loads, and only
 * the highlighted lines change.
 */
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  UrlLink,
  experimental_Diff as Diff,
  experimental_SourceCode as SourceCode,
} from "@get-bb/plugin-sdk/app";
import { ThreadMentionMarkdown } from "../thread/ThreadMentionMarkdown.tsx";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import type {
  PrReviewCode,
  PrReviewSide,
  PrReviewThreadComment,
} from "../../server/prReview/contracts.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { fileLines, lineRangeLabel } from "./pr-review-state.ts";
import { KeyChip, SegmentedControl, TextButton } from "../primitives/index.ts";
import { hostProvides } from "../hostRuntime.ts";

export type CodeView = "diff" | "file";

export interface LineRange {
  start: number;
  end: number;
}

export const PLAIN_CODE_CLASS =
  "m-0 w-full py-1.5 font-mono text-[12px] leading-[1.55] text-foreground [font-variant-ligatures:none]";

type PatchLine =
  | { kind: "hunk"; text: string }
  | {
      kind: "add" | "remove" | "context";
      text: string;
      oldLine: number | null;
      newLine: number | null;
    };

/**
 * Parses a unified patch into display lines. Inside a hunk every line is
 * content, so a removed SQL comment (`--- note`) or an added `+++` line is
 * not mistaken for a file header; header lines are skipped only between
 * hunks, once the hunk header's line counts are used up.
 */
export function parsePatch(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    const inHunk = oldLeft > 0 || newLeft > 0;
    if (raw.startsWith("diff --git")) {
      oldLeft = 0;
      newLeft = 0;
      continue;
    }
    if (
      !inHunk &&
      (raw.startsWith("--- ") ||
        raw.startsWith("+++ ") ||
        raw.startsWith("index "))
    )
      continue;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      newLine = Number(hunk[3]);
      newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);
      out.push({ kind: "hunk", text: raw });
      continue;
    }
    if (raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      out.push({ kind: "add", text: raw.slice(1), oldLine: null, newLine });
      newLine += 1;
      newLeft = Math.max(0, newLeft - 1);
    } else if (raw.startsWith("-")) {
      out.push({ kind: "remove", text: raw.slice(1), oldLine, newLine: null });
      oldLine += 1;
      oldLeft = Math.max(0, oldLeft - 1);
    } else if (out.length > 0) {
      out.push({
        kind: "context",
        text: raw.startsWith(" ") ? raw.slice(1) : raw,
        oldLine,
        newLine,
      });
      oldLine += 1;
      newLine += 1;
      oldLeft = Math.max(0, oldLeft - 1);
      newLeft = Math.max(0, newLeft - 1);
    }
  }
  while (out.at(-1)?.kind === "context" && out.at(-1)?.text === "") out.pop();
  return out;
}

/** Whether the patch shows every line of the range on the given side. */
export function patchShowsRange(
  patch: string,
  side: PrReviewSide,
  range: LineRange,
): boolean {
  const shown = new Set<number>();
  for (const line of parsePatch(patch)) {
    if (line.kind === "hunk") continue;
    const number = side === "LEFT" ? line.oldLine : line.newLine;
    if (number !== null) shown.add(number);
  }
  for (let line = range.start; line <= range.end; line += 1)
    if (!shown.has(line)) return false;
  return true;
}

function inRange(line: number | null, range: LineRange | null): boolean {
  return (
    line !== null && range !== null && line >= range.start && line <= range.end
  );
}

const MAX_REVEAL_FRAMES = 40;
const ESTIMATED_LINE_HEIGHT = 18;
const ESTIMATED_TOP_PADDING = 16;

function searchRoots(container: HTMLElement): ParentNode[] {
  const roots: ParentNode[] = [container];
  for (const host of container.querySelectorAll("diffs-container")) {
    if (host.shadowRoot) roots.push(host.shadowRoot);
  }
  return roots;
}

function findCodeScroller(container: HTMLElement): HTMLElement {
  const viewport = container.querySelector<HTMLElement>(
    "[data-bb-source-code-viewport]",
  );
  if (viewport && viewport.scrollHeight > viewport.clientHeight + 1) {
    return viewport;
  }
  return container;
}

function findFileLine(roots: ParentNode[], line: number): HTMLElement | null {
  for (const root of roots) {
    for (const el of root.querySelectorAll(`[data-line="${line}"]`)) {
      if (el instanceof HTMLElement && el.dataset.lineIndex !== undefined) {
        return el;
      }
    }
  }
  for (const root of roots) {
    for (const el of root.querySelectorAll(`[data-line="${line}"]`)) {
      if (el instanceof HTMLElement) return el;
    }
  }
  return null;
}

function diffLineMatchesSide(el: HTMLElement, side: PrReviewSide): boolean {
  const lineType = el.dataset.lineType;
  if (side === "LEFT") {
    if (lineType === "change-addition") return false;
    if (el.closest("[data-additions]") && !el.closest("[data-deletions]"))
      return false;
    return true;
  }
  if (lineType === "change-deletion") return false;
  if (el.closest("[data-deletions]") && !el.closest("[data-additions]"))
    return false;
  return true;
}

function findDiffLine(
  roots: ParentNode[],
  line: number,
  side: PrReviewSide,
): HTMLElement | null {
  let fallback: HTMLElement | null = null;
  for (const root of roots) {
    for (const el of root.querySelectorAll(`[data-line="${line}"]`)) {
      if (!(el instanceof HTMLElement)) continue;
      if (!diffLineMatchesSide(el, side)) continue;
      if (el.dataset.lineIndex !== undefined) return el;
      fallback ??= el;
    }
  }
  return fallback;
}

function renderedLineBounds(roots: ParentNode[]): {
  firstLine: number;
  firstTop: number;
  lastLine: number;
  lastBottom: number;
  lineHeight: number;
} | null {
  let firstLine = Infinity;
  let firstTop = 0;
  let lastLine = -Infinity;
  let lastBottom = 0;
  let sampleHeight = 0;
  for (const root of roots) {
    for (const el of root.querySelectorAll("[data-line][data-line-index]")) {
      if (!(el instanceof HTMLElement)) continue;
      const line = Number(el.dataset.line);
      if (!Number.isFinite(line)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) continue;
      if (sampleHeight === 0) sampleHeight = rect.height;
      if (line < firstLine) {
        firstLine = line;
        firstTop = rect.top;
      }
      if (line > lastLine) {
        lastLine = line;
        lastBottom = rect.bottom;
      }
    }
  }
  if (!Number.isFinite(firstLine)) return null;
  const lineHeight =
    lastLine > firstLine
      ? (lastBottom - firstTop) / (lastLine - firstLine + 1)
      : sampleHeight || ESTIMATED_LINE_HEIGHT;
  return {
    firstLine,
    firstTop,
    lastLine,
    lastBottom,
    lineHeight: lineHeight > 0 ? lineHeight : ESTIMATED_LINE_HEIGHT,
  };
}

function estimateScrollToFileLine(
  scroller: HTMLElement,
  roots: ParentNode[],
  targetLine: number,
) {
  const scrollerRect = scroller.getBoundingClientRect();
  if (scrollerRect.height <= 0) return;
  const halfViewport = scrollerRect.height / 2;
  const bounds = renderedLineBounds(roots);
  if (!bounds) {
    const estimatedY =
      ESTIMATED_TOP_PADDING + (targetLine - 1) * ESTIMATED_LINE_HEIGHT;
    scroller.scrollTop = Math.max(0, estimatedY - halfViewport);
    return;
  }
  if (targetLine > bounds.lastLine) {
    const delta =
      bounds.lastBottom -
      scrollerRect.top +
      (targetLine - bounds.lastLine - 1) * bounds.lineHeight -
      halfViewport;
    scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
  } else if (targetLine < bounds.firstLine) {
    const delta =
      scrollerRect.top -
      bounds.firstTop +
      (bounds.firstLine - targetLine) * bounds.lineHeight +
      halfViewport;
    scroller.scrollTop = Math.max(0, scroller.scrollTop - delta);
  }
}

/**
 * Scrolls `scroller` so the target line range is comfortably visible. Leaves
 * the scroll position alone when the range already has breathing room inside
 * the viewport so hovering nearby trace steps does not jump the code around.
 * Returns `false` when the element is not laid out yet.
 */
export function scrollElementsIntoView(
  scroller: HTMLElement,
  startEl: HTMLElement,
  endEl: HTMLElement | null,
): boolean {
  const scrollerRect = scroller.getBoundingClientRect();
  const startRect = startEl.getBoundingClientRect();
  if (scrollerRect.height <= 0 || startRect.height <= 0) return false;
  const endRect = endEl ? endEl.getBoundingClientRect() : startRect;
  const top = Math.min(startRect.top, endRect.top);
  const bottom = Math.max(startRect.bottom, endRect.bottom);
  const comfortMargin = Math.min(scrollerRect.height * 0.15, 48);

  if (
    top >= scrollerRect.top + comfortMargin &&
    bottom <= scrollerRect.bottom - comfortMargin
  ) {
    return true;
  }

  const rangeHeight = bottom - top;
  let delta: number;
  if (rangeHeight <= scrollerRect.height - comfortMargin * 2) {
    const rangeCenter = (top + bottom) / 2;
    const viewportCenter = scrollerRect.top + scrollerRect.height / 2;
    delta = rangeCenter - viewportCenter;
  } else {
    const targetTop = scrollerRect.top + Math.min(scrollerRect.height / 4, 72);
    delta = top - targetTop;
  }

  const rawNext = Math.max(0, scroller.scrollTop + delta);
  const maxScrollTop = scroller.scrollHeight - scroller.clientHeight;
  scroller.scrollTop =
    maxScrollTop > 0 ? Math.min(maxScrollTop, rawNext) : rawNext;
  return true;
}

/**
 * Reveals the active line range inside BB's host `SourceCode` and `Diff`
 * viewers. BB's `PluginSourceCode` wrapper omits `scrollToHighlightedLines`,
 * and both viewers render lines asynchronously inside a `diffs-container`
 * shadow root (with virtualization for long files), so this polls animation
 * frames until the target line mounts and centers it in the scrollport.
 */
function useRevealHostLine({
  enabled,
  mode,
  side,
  range,
  shownPath,
  contentKey,
}: {
  enabled: boolean;
  mode: CodeView;
  side: PrReviewSide;
  range: LineRange | null;
  shownPath: string;
  contentKey: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!enabled || !range || range.start < 1) return;
    let frame: number | null = null;
    let attempts = 0;

    const reveal = () => {
      frame = null;
      const container = ref.current;
      if (!container) return;
      const scroller = findCodeScroller(container);
      const roots = searchRoots(container);
      const startEl =
        mode === "diff"
          ? findDiffLine(roots, range.start, side)
          : findFileLine(roots, range.start);
      if (startEl) {
        const endEl =
          range.end !== range.start
            ? mode === "diff"
              ? findDiffLine(roots, range.end, side)
              : findFileLine(roots, range.end)
            : null;
        if (scrollElementsIntoView(scroller, startEl, endEl)) return;
      } else if (mode === "file") {
        estimateScrollToFileLine(scroller, roots, range.start);
      }
      attempts += 1;
      if (attempts < MAX_REVEAL_FRAMES) {
        frame = window.requestAnimationFrame(reveal);
      }
    };

    reveal();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [enabled, mode, side, range, shownPath, contentKey]);
  return ref;
}

/** Scrolls the highlighted line range of a plain viewer into its box. */
function useRevealLine(range: LineRange | null, contentKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !range) return;
    const highlighted = box.querySelectorAll<HTMLElement>(
      "[data-ws-highlighted]",
    );
    const startEl = highlighted[0];
    if (!startEl) return;
    const endEl =
      highlighted.length > 1 ? highlighted[highlighted.length - 1]! : null;
    if (scrollElementsIntoView(box, startEl, endEl)) return;
    const top = startEl.offsetTop - box.offsetTop - box.clientHeight / 3;
    box.scrollTop = Math.max(0, top);
  }, [range, contentKey]);
  return ref;
}

function PlainDiff({
  patch,
  highlight,
  side,
  className,
}: {
  patch: string;
  highlight: LineRange | null;
  side: PrReviewSide;
  className: string;
}) {
  const lines = useMemo(() => parsePatch(patch), [patch]);
  const ref = useRevealLine(highlight, patch);
  return (
    <div ref={ref} className={cn("overflow-auto", className)}>
      <pre className={PLAIN_CODE_CLASS}>
        {lines.map((line, index) => {
          if (line.kind === "hunk") {
            return (
              <span
                key={index}
                className="block max-w-full truncate px-3 py-0.5 text-muted-foreground"
              >
                {line.text}
              </span>
            );
          }
          const anchorLine = side === "LEFT" ? line.oldLine : line.newLine;
          const highlighted = inRange(anchorLine, highlight);
          return (
            <span
              key={index}
              data-ws-highlighted={highlighted ? "" : undefined}
              className={cn(
                "flex min-w-max",
                line.kind === "add" &&
                  "bg-[color-mix(in_oklab,var(--ws-complete)_14%,transparent)]",
                line.kind === "remove" &&
                  "bg-[color-mix(in_oklab,var(--ws-failed)_14%,transparent)]",
                highlighted &&
                  line.kind === "context" &&
                  "bg-[color-mix(in_oklab,var(--foreground)_5%,transparent)]",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "w-0.5 shrink-0",
                  highlighted ? "bg-ring" : "bg-transparent",
                )}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "w-10 shrink-0 select-none pr-2 text-right tabular-nums",
                  highlighted
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {line.kind === "remove" ? line.oldLine : line.newLine}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "w-4 shrink-0 select-none",
                  line.kind === "add" && "text-(--ws-complete-text)",
                  line.kind === "remove" && "text-(--ws-failed-text)",
                )}
              >
                {line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}
              </span>
              <span className="pr-3">{line.text || " "}</span>
            </span>
          );
        })}
      </pre>
    </div>
  );
}

function PlainFile({
  content,
  highlight,
  className,
}: {
  content: string;
  highlight: LineRange | null;
  className: string;
}) {
  const lines = useMemo(() => fileLines(content), [content]);
  const ref = useRevealLine(highlight, content);
  return (
    <div ref={ref} className={cn("overflow-auto", className)}>
      <pre className={PLAIN_CODE_CLASS}>
        {lines.map((text, index) => {
          const line = index + 1;
          const highlighted = inRange(line, highlight);
          return (
            <span
              key={index}
              data-ws-highlighted={highlighted ? "" : undefined}
              data-line={line}
              className={cn(
                "flex min-w-max",
                highlighted &&
                  "bg-[color-mix(in_oklab,var(--foreground)_5%,transparent)]",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "w-0.5 shrink-0",
                  highlighted ? "bg-ring" : "bg-transparent",
                )}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "w-10 shrink-0 select-none pr-3 text-right tabular-nums",
                  highlighted
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {line}
              </span>
              <span className="pr-3">{text || " "}</span>
            </span>
          );
        })}
      </pre>
    </div>
  );
}

function fileContent(code: PrReviewCode, side: PrReviewSide): string | null {
  return side === "LEFT"
    ? (code.files.old ?? code.files.new)
    : (code.files.new ?? code.files.old);
}

export const ExistingThreads = memo(function ExistingThreads({
  threads,
}: {
  threads: readonly PrReviewThreadComment[];
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (threads.length === 0) return null;
  return (
    <ul
      aria-label="Existing comments on this file"
      className="m-0 mt-2 list-none space-y-1 p-0"
    >
      {threads.map((thread) => {
        const expanded = open[thread.id] === true;
        const url = thread.url ? safeExternalUrl(thread.url) : null;
        return (
          <li key={thread.id} className="min-w-0 text-[12.5px] leading-[1.45]">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() =>
                setOpen((prev) => ({ ...prev, [thread.id]: !expanded }))
              }
              className="flex w-full cursor-pointer items-start gap-1 rounded text-left text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <DisclosureChevron
                open={expanded}
                className="mt-0.5 text-current"
              />
              <span className="min-w-0">
                <span className="font-medium text-foreground">
                  {thread.author}
                </span>{" "}
                commented
                {thread.line !== null ? ` on line ${thread.line}` : ""}
                {thread.resolved ? ". Resolved" : ""}
              </span>
            </button>
            {expanded ? (
              <div className="ml-4.5 mt-1 min-w-0 text-[13px] text-foreground">
                <ThreadMentionMarkdown content={thread.body} />
                {url ? (
                  <UrlLink
                    href={url}
                    className="text-xs text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                  >
                    View on GitHub
                  </UrlLink>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
});

export interface FindingCodeProps {
  path: string;
  side: PrReviewSide;
  code: PrReviewCode | null;
  loading: boolean;
  view: CodeView;
  onViewChange: (view: CodeView) => void;
  /** The comment's anchored lines. */
  highlight: LineRange | null;
  /** A trace step being hovered or focused: the File view shows its line. */
  peek: { path: string; line: number; code: PrReviewCode | null } | null;
  tall: boolean;
  /** Rendered inline in the timeline with natural card height. */
  inline?: boolean;
  /** Loads the code again after a failed load. */
  onRetry?: () => void;
  /** Optional file link or identifier rendered at the start of the top bar. */
  headerLeading?: ReactNode;
  /** Optional trailing links (such as View on GitHub) beside Diff | File. */
  headerActions?: ReactNode;
}

export const FindingCode = memo(function FindingCode({
  path,
  side,
  code,
  loading,
  view,
  onViewChange,
  highlight,
  peek,
  tall,
  inline = false,
  onRetry,
  headerLeading,
  headerActions,
}: FindingCodeProps) {
  const peeking = peek !== null;
  const peekCode = peek ? (peek.path === path ? code : peek.code) : null;
  const shownPath = peek?.path ?? path;
  const shownCode = peeking ? peekCode : code;
  const activeView: CodeView = peeking ? "file" : view;
  const peekLine = peek?.line ?? null;
  const highlightStart = highlight?.start ?? null;
  const highlightEnd = highlight?.end ?? null;
  const range = useMemo<LineRange | null>(
    () =>
      peekLine !== null
        ? { start: peekLine, end: peekLine }
        : highlightStart !== null && highlightEnd !== null
          ? { start: highlightStart, end: highlightEnd }
          : null,
    [peekLine, highlightStart, highlightEnd],
  );
  const heightClass = tall
    ? "max-h-[min(60dvh,40rem)]"
    : inline
      ? "max-h-[min(32rem,55dvh)]"
      : "max-h-[min(18rem,32dvh)]";
  const hasPatch = Boolean(code?.patch);
  const content = shownCode ? fileContent(shownCode, side) : null;
  const oldContent = shownCode?.files.old ?? null;
  const newContent = shownCode?.files.new ?? null;
  const fullFileContents = useMemo(
    () =>
      oldContent !== null && newContent !== null
        ? {
            old: { path: shownPath, content: oldContent },
            new: { path: shownPath, content: newContent },
          }
        : undefined,
    [shownPath, oldContent, newContent],
  );
  const showingHostDiff = Boolean(
    shownCode &&
    activeView === "diff" &&
    shownCode.patch &&
    hostProvides("experimental_Diff"),
  );
  const showingHostFile = Boolean(
    shownCode &&
    !(activeView === "diff" && shownCode.patch) &&
    content !== null &&
    hostProvides("experimental_SourceCode"),
  );
  const hostViewerRef = useRevealHostLine({
    enabled: showingHostDiff || showingHostFile,
    mode: showingHostDiff ? "diff" : "file",
    side,
    range,
    shownPath,
    contentKey: showingHostDiff ? (shownCode?.patch ?? null) : content,
  });

  let body: ReactNode;
  if (!shownCode) {
    body = (
      <p className="m-0 flex items-center gap-2 px-3 py-3 text-[12.5px] text-muted-foreground">
        {loading ? (
          <>
            <Icon
              name="Spinner"
              className="size-3.5 animate-spin"
              aria-hidden
            />
            Loading code
          </>
        ) : onRetry && !peeking ? (
          <>
            Couldn't load the code for this file.
            <TextButton onClick={onRetry}>Retry</TextButton>
          </>
        ) : (
          "Code isn't available for this file."
        )}
      </p>
    );
  } else if (activeView === "diff" && shownCode.patch) {
    body = hostProvides("experimental_Diff") ? (
      <div
        key="diff"
        ref={hostViewerRef}
        className={cn("min-w-0 overflow-auto", heightClass)}
      >
        <Diff
          patch={shownCode.patch}
          path={shownPath}
          overflow="wrap"
          {...(fullFileContents
            ? { experimental_fullFileContents: fullFileContents }
            : {})}
        />
      </div>
    ) : (
      <PlainDiff
        patch={shownCode.patch}
        highlight={range}
        side={side}
        className={heightClass}
      />
    );
  } else if (content !== null) {
    body = hostProvides("experimental_SourceCode") ? (
      <div
        key="file"
        ref={hostViewerRef}
        className={cn("min-w-0 overflow-auto", heightClass)}
      >
        <SourceCode
          content={content}
          path={shownPath}
          overflow="scroll"
          highlightedLines={range}
        />
      </div>
    ) : (
      <PlainFile content={content} highlight={range} className={heightClass} />
    );
  } else {
    body = (
      <p className="m-0 flex flex-wrap items-center gap-2 px-3 py-3 text-[12.5px] text-muted-foreground">
        <span>
          {shownCode.error ?? "This file has no contents at the reviewed head."}
        </span>
        {shownCode.error && onRetry && !peeking ? (
          <TextButton onClick={onRetry}>Retry</TextButton>
        ) : null}
      </p>
    );
  }

  return (
    <section
      aria-label={`Code in ${shownPath}`}
      data-ws-pr-review-code=""
      className="min-w-0 overflow-hidden rounded-md border border-border bg-background"
    >
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/70 bg-surface-recessed py-1.5 pl-3 pr-1.5 text-xs">
        <span className="flex min-w-0 flex-1 items-baseline gap-x-2 truncate text-muted-foreground">
          {peek ? (
            <>
              {peek.path !== path ? (
                <code className="font-mono text-[0.923em] text-foreground">
                  {peek.path}
                </code>
              ) : (
                headerLeading
              )}
              <span className="shrink-0">{lineRangeLabel(peek.line)}</span>
            </>
          ) : (
            <>
              {headerLeading ? (
                <span className="min-w-0 truncate">{headerLeading}</span>
              ) : null}
              <span className="shrink-0">
                {range ? lineRangeLabel(range.end, range.start) : "Whole file"}
              </span>
            </>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2.5">
          {headerActions}
          <SegmentedControl<CodeView>
            label="Code view"
            variant="subtle"
            value={activeView}
            onChange={onViewChange}
            options={[
              {
                value: "diff",
                label: "Diff",
                disabled: !hasPatch,
              },
              {
                value: "file",
                label: "File",
                hint: (
                  <>
                    Whole file at the reviewed head
                    <KeyChip variant="quiet">O opens it</KeyChip>
                  </>
                ),
              },
            ]}
          />
        </span>
      </div>
      {body}
    </section>
  );
});
