/**
 * Toasts that explain why the thread in view changed under the user:
 * - `announceMove`: moving on after the open thread leaves (see
 *   `AdvanceAfterLeaving`), with Undo to unarchive or wake and reopen it.
 * - `announceSendAdvance`: moving on after sending a message or submitting a
 *   card (see `AdvanceOnSend`), with Go back to reopen the thread sent from.
 */
import { toast } from "sonner";

/** Longest title a move toast quotes before cutting it short. */
const TITLE_MAX = 60;

/** Stable toast id so rapid advance-on-send moves replace one toast in place. */
export const ADVANCE_ON_SEND_TOAST_ID = "workstreams:advance-on-send";

const quote = (title: string) =>
  `“${title.length <= TITLE_MAX ? title : `${title.slice(0, TITLE_MAX - 1)}…`}”`;

export type Move = {
  /** Why the thread left: it was archived, or it was snoozed. */
  readonly reason: "archived" | "snoozed";
  readonly leftTitle: string;
  readonly openedTitle: string;
  /** Unarchives or wakes the thread that left, then reopens it. */
  readonly undo: () => Promise<void>;
};

export function announceMove(move: Move): void {
  toast(`${quote(move.leftTitle)} was ${move.reason}`, {
    description: `Opened ${quote(move.openedTitle)}`,
    action: {
      label: "Undo",
      onClick: () => {
        move
          .undo()
          .catch((cause: unknown) =>
            toast.error(cause instanceof Error ? cause.message : String(cause)),
          );
      },
    },
  });
}

export type SendAdvance = {
  /** Title of the thread sent from, or null when advancing from a new thread without a title yet. */
  readonly fromTitle: string | null;
  readonly openedTitle: string;
  /** Reopens the thread the user started or sent from (or the New thread screen). */
  readonly goBack: () => void;
  /** Arrival context sentence when the target thread has an active arrival crown. */
  readonly arrivalText?: string | null;
  /** Skips past the target arrival thread without clearing its arrival crown. */
  readonly onSkip?: () => void;
};

export function announceSendAdvance(advance: SendAdvance): void {
  if (advance.arrivalText) {
    toast(quote(advance.openedTitle), {
      id: ADVANCE_ON_SEND_TOAST_ID,
      description: advance.arrivalText,
      action: advance.onSkip
        ? {
            label: "Skip",
            onClick: () => {
              advance.onSkip?.();
            },
          }
        : {
            label: "Go back",
            onClick: () => {
              advance.goBack();
            },
          },
    });
    return;
  }
  toast(`Opened ${quote(advance.openedTitle)}`, {
    id: ADVANCE_ON_SEND_TOAST_ID,
    description:
      advance.fromTitle !== null
        ? `From ${quote(advance.fromTitle)}`
        : "From new thread",
    action: {
      label: "Go back",
      onClick: () => {
        advance.goBack();
      },
    },
  });
}
