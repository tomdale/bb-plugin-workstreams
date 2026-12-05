/**
 * Renders diffs inside pull request review cards and timeline history:
 * word-level inline diffs for minor title tweaks (falling back to stacked
 * before/after lines when a title is mostly rewritten), plain state changes
 * for Ready/Draft switches, and BB's experimental Diff viewer (with a
 * context-trimmed line-diff fallback when unavailable) for descriptions.
 */
import { memo } from "react";
import { experimental_Diff as Diff } from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import {
  buildUnifiedDiff,
  computeLineDiff,
  computeWordDiff,
  type DiffLine,
} from "../../domain/prDiff.ts";

function hostProvidesDiff(): boolean {
  const runtime = (
    globalThis as {
      __bbPluginRuntime?: { pluginSdkApp?: Record<string, unknown> };
    }
  ).__bbPluginRuntime;
  return runtime?.pluginSdkApp?.experimental_Diff !== undefined;
}

/** Keeps changed lines with up to `context` surrounding lines per hunk. */
function trimContextLines(
  lines: readonly DiffLine[],
  context = 2,
): Array<DiffLine | { kind: "gap" }> {
  const changed: number[] = [];
  lines.forEach((line, index) => {
    if (line.kind !== "context") changed.push(index);
  });
  if (changed.length === 0) return [];
  const hunks: Array<{ start: number; end: number }> = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(lines.length - 1, index + context);
    const prev = hunks.at(-1);
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      hunks.push({ start, end });
    }
  }
  const out: Array<DiffLine | { kind: "gap" }> = [];
  hunks.forEach((hunk, hunkIndex) => {
    if (hunkIndex > 0 || hunk.start > 0) out.push({ kind: "gap" });
    for (let i = hunk.start; i <= hunk.end; i += 1) {
      out.push(lines[i]!);
    }
  });
  return out;
}

export interface PrDiffViewProps {
  beforeTitle: string;
  afterTitle: string;
  beforeBody: string;
  afterBody: string;
  beforeDraft?: boolean;
  afterDraft?: boolean;
  /** Label shown in the unified diff header (for example, "PR #42"). */
  fileLabel?: string;
}

export const PrDiffView = memo(function PrDiffView({
  beforeTitle,
  afterTitle,
  beforeBody,
  afterBody,
  beforeDraft,
  afterDraft,
  fileLabel = "Description.md",
}: PrDiffViewProps) {
  const titleChanged = beforeTitle !== afterTitle;
  const draftChanged =
    beforeDraft !== undefined &&
    afterDraft !== undefined &&
    beforeDraft !== afterDraft;
  const bodyChanged = beforeBody !== afterBody;

  if (!titleChanged && !draftChanged && !bodyChanged) {
    return (
      <p className="m-0 px-3 py-3 text-[13px] text-muted-foreground">
        No differences.
      </p>
    );
  }

  const titleSpans = titleChanged
    ? computeWordDiff(beforeTitle, afterTitle)
    : [];
  const keptChars = titleSpans
    .filter((span) => span.kind === "context" && span.text.trim().length > 0)
    .reduce((sum, span) => sum + span.text.length, 0);
  const totalChars = Math.max(beforeTitle.length, afterTitle.length, 1);
  // Stacked before/after lines read far better than interleaved chips when most of a title changed.
  const stackTitleDiff = titleChanged && keptChars / totalChars < 0.45;

  const patch = bodyChanged
    ? buildUnifiedDiff(beforeBody, afterBody, fileLabel)
    : null;
  const fallbackLines =
    bodyChanged && !hostProvidesDiff()
      ? trimContextLines(computeLineDiff(beforeBody, afterBody))
      : null;

  return (
    <div data-ws-pr-diff="" className="divide-y divide-border/70">
      {titleChanged ? (
        <div className="px-3 py-2 text-[13px] leading-[1.45]">
          <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">
            Title
          </p>
          {stackTitleDiff ? (
            <div className="space-y-1 [overflow-wrap:anywhere]">
              <p className="m-0 rounded-xs bg-[color-mix(in_oklab,var(--ws-failed)_12%,transparent)] px-1.5 py-0.5 text-(--ws-failed-text) line-through">
                {beforeTitle}
              </p>
              <p className="m-0 rounded-xs bg-[color-mix(in_oklab,var(--ws-complete)_12%,transparent)] px-1.5 py-0.5 text-(--ws-complete-text)">
                {afterTitle}
              </p>
            </div>
          ) : (
            <p className="m-0 [overflow-wrap:anywhere]">
              {titleSpans.map((span, index) => {
                const next = titleSpans[index + 1];
                const needsGap = span.kind === "remove" && next?.kind === "add";
                return (
                  <span
                    key={index}
                    className={cn(
                      span.kind === "remove" &&
                        "rounded-xs bg-[color-mix(in_oklab,var(--ws-failed)_16%,transparent)] px-0.5 text-(--ws-failed-text) line-through",
                      span.kind === "add" &&
                        "rounded-xs bg-[color-mix(in_oklab,var(--ws-complete)_16%,transparent)] px-0.5 text-(--ws-complete-text)",
                      needsGap && "mr-1",
                    )}
                  >
                    {span.text}
                  </span>
                );
              })}
            </p>
          )}
        </div>
      ) : null}

      {draftChanged ? (
        <div className="px-3 py-2 text-[12.5px] leading-[1.45] text-muted-foreground">
          State changed from{" "}
          <span className="font-medium text-foreground">
            {beforeDraft ? "Draft" : "Ready"}
          </span>{" "}
          to{" "}
          <span className="font-medium text-foreground">
            {afterDraft ? "Draft" : "Ready"}
          </span>
        </div>
      ) : null}

      {bodyChanged ? (
        hostProvidesDiff() && patch ? (
          <div className="min-w-0">
            <Diff patch={patch} path={fileLabel} overflow="wrap" />
          </div>
        ) : (
          <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-words py-2 font-mono text-[12.5px] leading-relaxed">
            {(fallbackLines ?? []).map((line, index) =>
              line.kind === "gap" ? (
                <span
                  key={index}
                  className="block px-3 py-0.5 text-xs text-muted-foreground"
                >
                  …
                </span>
              ) : (
                <span
                  key={index}
                  className={cn(
                    "block px-3",
                    line.kind === "add" &&
                      "bg-[color-mix(in_oklab,var(--ws-complete)_12%,transparent)] text-(--ws-complete-text)",
                    line.kind === "remove" &&
                      "bg-[color-mix(in_oklab,var(--ws-failed)_12%,transparent)] text-(--ws-failed-text)",
                    line.kind === "context" && "text-muted-foreground",
                  )}
                >
                  {line.kind === "add"
                    ? "+ "
                    : line.kind === "remove"
                      ? "- "
                      : "  "}
                  {line.text}
                </span>
              ),
            )}
          </pre>
        )
      ) : (
        <p className="m-0 px-3 py-2 text-xs text-muted-foreground">
          Description unchanged.
        </p>
      )}
    </div>
  );
});
