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
import { buildUnifiedDiff, computeWordDiff } from "../../domain/prDiff.ts";
import { hostProvides } from "../hostRuntime.ts";
import { PatchFallbackView } from "../kits/code/index.ts";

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

      {bodyChanged && patch ? (
        hostProvides("experimental_Diff") ? (
          <div className="min-w-0">
            <Diff patch={patch} path={fileLabel} overflow="wrap" />
          </div>
        ) : (
          <PatchFallbackView
            patch={patch}
            className="whitespace-pre-wrap break-words"
          />
        )
      ) : (
        <p className="m-0 px-3 py-2 text-xs text-muted-foreground">
          Description unchanged.
        </p>
      )}
    </div>
  );
});
