import { useState } from "react";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import { CopyButton } from "./CopyButton.tsx";

/**
 * Collapsible formatted JSON block with a built-in Copy button for diagnostic
 * and inspector panels. Serializes `value` lazily only when opened or copied.
 */
export function JsonDisclosure({
  label,
  value,
  defaultOpen = false,
  className,
}: {
  label: string;
  value: unknown;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const formatted = open ? JSON.stringify(value, null, 2) : null;

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 border-t border-border/50 pt-2",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={open} className="text-current" />
          <span>{label}</span>
        </button>
        {open ? (
          <CopyButton
            variant="outline"
            getText={() => JSON.stringify(value, null, 2)}
          />
        ) : null}
      </div>
      {formatted !== null ? (
        <pre
          aria-label={label}
          className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/70 p-2.5 font-mono text-[11px] leading-4 text-foreground"
        >
          {formatted}
        </pre>
      ) : null}
    </div>
  );
}
