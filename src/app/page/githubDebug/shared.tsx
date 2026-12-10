/**
 * Shared compact primitives for the GitHub & pull request debug view:
 * semantic tone badges, clickable thread and GitHub links, and raw JSON
 * disclosures.
 */
import { useState } from "react";
import { ThreadTitle, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { DebugBadgeTone } from "../../../domain/pullRequestDebug.ts";
import { DisclosureChevron } from "../../Disclosure.tsx";
import { Hint } from "../../Hint.tsx";
import { safeExternalUrl } from "../../pullRequests/model.ts";

const TONE_CLASS: Record<DebugBadgeTone, string> = {
  complete:
    "bg-(--ws-complete-surface) text-(--ws-complete-text) border-(--ws-complete-border)",
  waiting:
    "bg-(--ws-waiting-surface) text-(--ws-waiting-text) border-(--ws-waiting-border)",
  needsInput:
    "bg-(--ws-needs-input-surface) text-(--ws-needs-input-text) border-(--ws-needs-input-border)",
  failed:
    "bg-(--ws-failed-surface) text-(--ws-failed-text) border-(--ws-failed-border)",
  muted: "bg-muted/50 text-muted-foreground border-border/70",
};

/** Single compact state badge styled from Workstreams semantic state tokens. */
export function DebugToneBadge({
  tone,
  children,
}: {
  tone: DebugBadgeTone;
  children: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded border px-1.5 text-[11px] font-medium leading-none whitespace-nowrap",
        TONE_CLASS[tone],
      )}
    >
      {children}
    </span>
  );
}

/** Navigates to a BB thread by ID, rendering its live title. */
export function ThreadLinkButton({
  threadId,
  className,
}: {
  threadId: string;
  className?: string;
}) {
  const navigate = useBbNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate.toThread(threadId)}
      className={cn(
        "min-w-0 cursor-pointer truncate text-left text-foreground hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
    >
      <ThreadTitle threadId={threadId} />
    </button>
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

/** Exact local date-time string for tooltip hints on relative timestamps. */
export function formatExactTime(ms: number): string {
  return new Date(ms).toLocaleString();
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
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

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
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border/70 px-2 text-[11px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon
              name={copied ? "Check" : "Copy"}
              aria-hidden
              className="size-3"
            />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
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

/** Relative time wrapped in a tooltip with the exact local timestamp. */
export function TimeHint({
  at,
  text,
  className,
}: {
  at: number;
  text: string;
  className?: string;
}) {
  return (
    <Hint label={formatExactTime(at)}>
      <time
        dateTime={new Date(at).toISOString()}
        className={cn("tabular-nums", className)}
      >
        {text}
      </time>
    </Hint>
  );
}
