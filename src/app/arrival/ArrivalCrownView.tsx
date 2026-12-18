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
import { ArrivalMark } from "../sidebar/StatusMark.tsx";

const ACTION_CLASS =
  "inline-flex h-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground";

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
      className="ws-arrival-crown ws-composer-crown relative flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-xl border border-b-0 px-3 py-1.5 text-xs leading-[1.45]"
    >
      <p className="m-0 flex min-w-0 flex-1 items-start gap-2 text-muted-foreground">
        <span className="inline-flex h-[1.45em] shrink-0 items-center">
          <ArrivalMark />
        </span>
        <span className="min-w-0">
          {parts.map((segment, index) =>
            segment.kind === "text" ? (
              <Fragment key={index}>{segment.text}</Fragment>
            ) : (
              <button
                key={`${segment.threadId}-${index}`}
                type="button"
                onClick={() => onNavigateThread(segment.threadId)}
                className="inline cursor-pointer border-0 bg-transparent p-0 font-medium text-foreground underline decoration-muted-foreground/40 underline-offset-2 transition-colors hover:decoration-foreground"
              >
                {segment.label}
              </button>
            ),
          )}
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-0.5">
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
