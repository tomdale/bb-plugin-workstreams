import { cn } from "@/lib/utils";

export type FileChangeKind =
  "added" | "modified" | "deleted" | "renamed" | "copied" | "type_changed";

export interface FileChangeMeta {
  code: string;
  label: string;
  toneClass: string;
}

export const FILE_CHANGE_META: Record<FileChangeKind, FileChangeMeta> = {
  added: {
    code: "A",
    label: "Added",
    toneClass: "text-(--ws-complete-text)",
  },
  modified: {
    code: "M",
    label: "Modified",
    toneClass: "text-muted-foreground",
  },
  deleted: {
    code: "D",
    label: "Deleted",
    toneClass: "text-(--ws-failed-text)",
  },
  renamed: {
    code: "R",
    label: "Renamed",
    toneClass: "text-muted-foreground",
  },
  copied: {
    code: "C",
    label: "Copied",
    toneClass: "text-muted-foreground",
  },
  type_changed: {
    code: "T",
    label: "Type changed",
    toneClass: "text-muted-foreground",
  },
};

/**
 * Single-letter git file status indicator (`A`/`M`/`D`/`R`/`C`/`T`) with
 * accessible label and semantic tone.
 */
export function FileChangeBadge({
  kind,
  className,
}: {
  kind: FileChangeKind;
  className?: string;
}) {
  const meta = FILE_CHANGE_META[kind];
  return (
    <span
      role="img"
      aria-label={meta.label}
      className={cn(
        "inline-flex w-3.5 shrink-0 justify-center font-mono text-[11px] font-semibold",
        meta.toneClass,
        className,
      )}
    >
      {meta.code}
    </span>
  );
}
