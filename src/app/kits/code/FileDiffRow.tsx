import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Diffstat } from "./Diffstat.tsx";
import { FileChangeBadge, type FileChangeKind } from "./FileChangeBadge.tsx";

/**
 * Compact file-change summary row pairing `FileChangeBadge`, a truncated
 * monospace path, optional `Diffstat`, and optional leading/trailing chrome.
 */
export function FileDiffRow({
  as: Tag = "div",
  path,
  pathNode,
  status,
  badgeClassName,
  additions,
  deletions,
  showZero = false,
  diffstatClassName,
  statsFallback,
  leading,
  trailing,
  className,
}: {
  as?: "div" | "li";
  path: string;
  /** Optional custom path rendering (e.g. a shortened path wrapped in `Hint`). */
  pathNode?: ReactNode;
  status?: FileChangeKind;
  badgeClassName?: string;
  additions?: number;
  deletions?: number;
  showZero?: boolean;
  diffstatClassName?: string;
  /** Rendered in place of `Diffstat` when counts are absent (e.g. binary files). */
  statsFallback?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <Tag
      className={cn(
        "flex min-w-0 items-center justify-between gap-2 text-xs",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {leading}
        {status ? (
          <FileChangeBadge kind={status} className={badgeClassName} />
        ) : null}
        {pathNode ?? (
          <span className="truncate font-mono text-foreground">{path}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {statsFallback ??
          (additions !== undefined || deletions !== undefined ? (
            <Diffstat
              additions={additions ?? 0}
              deletions={deletions ?? 0}
              showZero={showZero}
              className={diffstatClassName}
            />
          ) : null)}
        {trailing}
      </div>
    </Tag>
  );
}
