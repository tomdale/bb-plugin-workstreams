/**
 * The arrival crown's single line, drawn from an arrival and its formatting
 * context. Both the live `ArrivalCrown` slot and the Gallery render this view,
 * so the copy, thread links, and `Skip` / `Dismiss` actions stay identical.
 *
 * The view renders the crown band only; the caller supplies the composer slot
 * wrapper (`flow-root`, slot order, and any `data-ws-*` hooks) that fuses the
 * band onto RecapCard or BB's follow-up composer through `composer-crown.css`.
 */
import { Fragment } from "react";
import {
  formatArrivalParts,
  formatArrivalText,
  type ThreadArrival,
} from "../../domain/arrival.ts";

const ACTION_CLASS =
  "ws-arrival-action inline-flex h-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2 text-xs font-medium text-[color:var(--ws-arrival-text)] transition-colors";

export function ArrivalCrownView({
  arrival,
  now,
  threadTitle = null,
  isRunning = false,
  resolveThreadTitle,
  onNavigateThread,
  onSkip,
  onDismiss,
}: {
  arrival: ThreadArrival;
  /** Clock reading the relative ages ("14 minutes ago") are measured from. */
  now: number;
  /**
   * The crowned thread's own title, so an automation named the same as the
   * thread reads as "a scheduled automation" rather than repeating the title.
   */
  threadTitle?: string | null;
  /** Ends an unseen crown with "and still running." */
  isRunning?: boolean;
  /** Current titles for linked threads; falls back to the stored title. */
  resolveThreadTitle?: (threadId: string) => string | null | undefined;
  /** Opens a thread named in the crown (spawner, fork source, or actor). */
  onNavigateThread: (threadId: string) => void;
  onSkip: () => void;
  onDismiss: () => void;
}) {
  const formatOpts = { now, threadTitle, isRunning, resolveThreadTitle };
  const parts = formatArrivalParts(arrival, formatOpts);
  const ariaLabel = formatArrivalText(arrival, formatOpts);

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      data-ws-arrival-crown={arrival.kind}
      className="ws-arrival-crown ws-composer-crown relative flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-xl border border-b-0 px-3 py-2 text-[13px] leading-[1.4]"
    >
      <p className="m-0 min-w-0 flex-1 text-[color:var(--ws-arrival-text)]">
        {parts.map((segment, index) =>
          segment.kind === "text" ? (
            <Fragment key={index}>{segment.text}</Fragment>
          ) : (
            <button
              key={`${segment.threadId}-${index}`}
              type="button"
              onClick={() => onNavigateThread(segment.threadId)}
              className="inline cursor-pointer border-0 bg-transparent p-0 font-semibold text-[color:var(--ws-arrival-text)] underline underline-offset-2 hover:opacity-85"
            >
              {segment.label}
            </button>
          ),
        )}
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" onClick={onSkip} className={ACTION_CLASS}>
          Skip
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss arrival notice"
          className={ACTION_CLASS}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
