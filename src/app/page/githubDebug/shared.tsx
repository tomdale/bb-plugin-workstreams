/**
 * Shared compact primitives for the GitHub & pull request debug view:
 * clickable thread and GitHub links, and raw JSON disclosures.
 */
import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { CopyButton, DisclosureChevron } from "../../primitives/index.ts";
import { safeExternalUrl } from "../../pullRequests/model.ts";
import { ThreadChip } from "../../thread/ThreadChip.tsx";

/** Interactive thread link pill with live/archived title and hover popover. */
export function ThreadLinkButton({
  threadId,
  className,
}: {
  threadId: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 max-w-full", className)}>
      <ThreadChip threadId={threadId} fallback={threadId} inline />
    </span>
  );
}

/** Opens a validated http/https GitHub URL in a new browser tab. */
export function ExternalPrLink({
  url,
  label,
  className,
}: {
  url: string | null | undefined;
  label: string;
  className?: string;
}) {
  const safe = safeExternalUrl(url);
  if (!safe) return null;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
    >
      <Icon name="ExternalLink" aria-hidden className="size-3.5" />
    </a>
  );
}

/** Collapsible raw JSON block with a copy button for deep inspection. */
export function JsonDisclosure({
  label,
  value,
}: {
  label: string;
  value: unknown;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/50 pt-2">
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
      {open ? (
        <pre
          aria-label={label}
          className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/70 p-2.5 font-mono text-[11px] leading-4 text-foreground"
        >
          {JSON.stringify(value, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}
