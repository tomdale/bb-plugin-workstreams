/**
 * Shared compact primitives for the GitHub & pull request debug view:
 * clickable thread and GitHub links.
 */
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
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
}: {
  url: string | null | undefined;
  label: string;
}) {
  const safe = safeExternalUrl(url);
  if (!safe) return null;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Icon name="ExternalLink" aria-hidden className="size-3.5" />
    </a>
  );
}
