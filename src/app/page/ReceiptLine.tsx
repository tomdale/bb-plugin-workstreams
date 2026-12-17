import { cn } from "@/lib/utils";
import { KeyChip } from "../primitives/index.ts";
import type { Receipt } from "./queue/useQueueActions.ts";

/**
 * Undoable status receipt line shown after an action in Queue (floating above
 * the active card with a `U` shortcut chip) or Overview (inline beneath the
 * workstream header).
 */
export function ReceiptLine({
  receipt,
  onUndo,
  variant = "inline",
  className,
}: {
  receipt: Receipt | null;
  onUndo: () => void;
  variant?: "inline" | "floating";
  className?: string;
}) {
  if (!receipt) return null;

  const floating = variant === "floating";
  const title = (
    <span className={floating ? "text-foreground/80" : "text-foreground"}>
      {receipt.title}
    </span>
  );

  const text =
    receipt.kind === "sent" ? (
      floating ? (
        <>Sent to {title}</>
      ) : (
        <>Sending to {title}</>
      )
    ) : receipt.kind === "archived" ? (
      <>Archived {title}</>
    ) : receipt.kind === "snoozed" ? (
      <>
        Snoozed {title} {receipt.detail}
      </>
    ) : receipt.kind === "answered" ? (
      <>Answered {title}</>
    ) : receipt.kind === "question-dismissed" ? (
      <>Dismissed question for {title}</>
    ) : receipt.kind === "dismissed" ? (
      <>Dismissed recap for {title}</>
    ) : receipt.kind === "accepted" ? (
      <>Accepted {title}</>
    ) : (
      <>Declined {title}</>
    );

  return (
    <div
      role="status"
      data-queue-part={floating ? "receipt" : undefined}
      data-receipt-key={
        floating ? `${receipt.itemId}:${receipt.kind}` : undefined
      }
      className={cn(
        "flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground",
        floating
          ? "absolute inset-x-0 -top-[30px] h-5"
          : "mt-0.5 leading-[1.45]",
        className,
      )}
    >
      <span className="min-w-0 truncate">{text}</span>
      {floating ? (
        receipt.undoable ? (
          <button
            type="button"
            onClick={onUndo}
            className="flex shrink-0 cursor-pointer items-center gap-1.5 text-foreground/80 hover:text-foreground"
          >
            Undo <KeyChip>U</KeyChip>
          </button>
        ) : null
      ) : (
        <button
          type="button"
          onClick={onUndo}
          className="shrink-0 cursor-pointer text-foreground hover:underline"
        >
          Undo
        </button>
      )}
    </div>
  );
}
