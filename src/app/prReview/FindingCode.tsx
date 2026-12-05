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
  Markdown,
  UrlLink,
  experimental_Diff as Diff,
  experimental_SourceCode as SourceCode,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type {
  PrReviewCode,
  PrReviewSide,
  PrReviewThreadComment,
} from "../../server/prReview/contracts.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";
import { fileLines, lineRangeLabel } from "./pr-review-state.ts";
import { Keys, Segmented, TextButton, hostProvides } from "./ui.tsx";

export type CodeView = "diff" | "file";

export interface LineRange {
  start: number;
  end: number;
}

export const PLAIN_CODE_CLASS =
  "m-0 min-w-max py-1.5 font-mono text-[12px] leading-[1.55] text-foreground [font-variant-ligatures:none]";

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

/** Scrolls the highlighted line of a plain viewer into its box. */
function useRevealLine(range: LineRange | null) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !range) return;
    const line = box.querySelector<HTMLElement>("[data-ws-highlighted]");
    if (!line) return;
    const top = line.offsetTop - box.clientHeight / 3;
    box.scrollTop = Math.max(0, top);
  }, [range?.start, range?.end]);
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
  const ref = useRevealLine(highlight);
  return (
    <div ref={ref} className={cn("overflow-auto", className)}>
      <pre className={PLAIN_CODE_CLASS}>
        {lines.map((line, index) => {
          if (line.kind === "hunk") {
            return (
              <span
                key={index}
                className="block px-3 py-0.5 text-muted-foreground"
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
                "flex",
                line.kind === "add" &&
                  "bg-[color-mix(in_oklab,var(--ws-complete)_12%,transparent)]",
                line.kind === "remove" &&
                  "bg-[color-mix(in_oklab,var(--ws-failed)_12%,transparent)]",
                highlighted &&
                  "bg-[color-mix(in_oklab,var(--ws-needs-input)_22%,transparent)]",
              )}
            >
              <span
                aria-hidden="true"
                className="w-10 shrink-0 select-none pr-2 text-right tabular-nums text-muted-foreground"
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
  const ref = useRevealLine(highlight);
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
                "flex",
                highlighted &&
                  "bg-[color-mix(in_oklab,var(--ws-needs-input)_22%,transparent)]",
              )}
            >
              <span
                aria-hidden="true"
                className="w-10 shrink-0 select-none pr-3 text-right tabular-nums text-muted-foreground"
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
              <Icon
                name={expanded ? "ChevronDown" : "ChevronRight"}
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden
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
                <Markdown content={thread.body} />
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
      <div className={cn("min-w-0 overflow-auto", heightClass)}>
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
      <div className={cn("min-w-0 overflow-auto", heightClass)}>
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
      className="min-w-0 overflow-hidden rounded-md border border-border bg-background/60"
    >
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/70 py-1 pl-3 pr-1.5 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">
          {peek ? (
            <>
              {peek.path !== path ? (
                <code className="font-mono text-[11.5px] text-foreground">
                  {peek.path}
                </code>
              ) : null}
              {peek.path !== path ? " " : null}
              {lineRangeLabel(peek.line)}
            </>
          ) : range ? (
            lineRangeLabel(range.end, range.start)
          ) : (
            "Whole file"
          )}
        </span>
        <Segmented<CodeView>
          label="Code view"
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
                  Whole file at the reviewed head<Keys>O opens it</Keys>
                </>
              ),
            },
          ]}
        />
      </div>
      {body}
    </section>
  );
});
