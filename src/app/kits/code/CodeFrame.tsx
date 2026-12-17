import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CopyButton } from "../../primitives/index.ts";
import { Diffstat } from "./Diffstat.tsx";

/**
 * Bordered code or diff frame with an optional recessed header bar (title or
 * file path, optional `Diffstat`, optional `CopyButton`, and custom actions).
 */
export function CodeFrame({
  title,
  additions,
  deletions,
  copyText,
  headerActions,
  className,
  bodyClassName,
  children,
}: {
  title?: ReactNode;
  additions?: number;
  deletions?: number;
  copyText?: string;
  headerActions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const hasHeader =
    title !== undefined ||
    additions !== undefined ||
    deletions !== undefined ||
    copyText !== undefined ||
    headerActions !== undefined;

  return (
    <div
      className={cn(
        "min-w-0 overflow-hidden rounded-lg border border-border bg-background",
        className,
      )}
    >
      {hasHeader ? (
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/70 bg-surface-recessed px-3 py-1.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            {title !== undefined ? (
              <span className="truncate font-mono text-[12px] text-foreground">
                {title}
              </span>
            ) : null}
            {additions !== undefined || deletions !== undefined ? (
              <Diffstat additions={additions ?? 0} deletions={deletions ?? 0} />
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            {copyText !== undefined ? (
              <CopyButton text={copyText} variant="ghost" size="xs" />
            ) : null}
          </div>
        </div>
      ) : null}
      <div className={cn("min-w-0 overflow-x-auto", bodyClassName)}>
        {children}
      </div>
    </div>
  );
}
