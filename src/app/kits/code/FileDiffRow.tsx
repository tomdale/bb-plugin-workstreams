import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Diffstat } from "./Diffstat.tsx";
import { FileChangeBadge, type FileChangeKind } from "./FileChangeBadge.tsx";

/**
 * Compact file-change summary row pairing `FileChangeBadge`, a truncated
 * monospace path, optional `Diffstat`, and optional leading/trailing chrome.
 */
export function FileDiffRow({
  path,
  status,
  additions,
  deletions,
  leading,
  trailing,
  className,
}: {
  path: string;
  status?: FileChangeKind;
  additions?: number;
  deletions?: number;
  leading?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-between gap-2 text-xs",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {leading}
        {status ? <FileChangeBadge kind={status} /> : null}
        <span className="truncate font-mono text-foreground">{path}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {additions !== undefined || deletions !== undefined ? (
          <Diffstat additions={additions ?? 0} deletions={deletions ?? 0} />
        ) : null}
        {trailing}
      </div>
    </div>
  );
}
