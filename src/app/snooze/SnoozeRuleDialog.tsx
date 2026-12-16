import type { FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { wakeSentence } from "../../domain/snooze.ts";
import {
  SnoozeRuleFields,
  resolveDraft,
  type SnoozeDraft,
  type SnoozeDraftKind,
} from "./RuleFields.tsx";

/**
 * The dialog both snooze editors share: a rule's fields, optional extra
 * fields beneath them, a live sentence saying when it wakes (or why it
 * can't yet), and Cancel and submit buttons. The caller owns the draft and
 * decides what a valid submission does.
 */
export function SnoozeRuleDialog({
  open,
  onClose,
  title,
  submitLabel,
  draft,
  onDraftChange,
  kinds,
  picker,
  autoFocus,
  now,
  hideEventsOnlyStatus = false,
  onSubmit,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  submitLabel: string;
  draft: SnoozeDraft;
  onDraftChange: (draft: SnoozeDraft) => void;
  /** The kinds the rule fields offer, in order. */
  kinds: readonly SnoozeDraftKind[];
  picker?: "segmented" | "radios";
  /** Focuses the rule's first field on open; see `SnoozeRuleFields`. */
  autoFocus?: boolean;
  /** The moment the wake sentence is judged against. */
  now: number;
  /**
   * Omits the wake sentence when the rule is valid but has no wake time of
   * its own, so only wake events would end it.
   */
  hideEventsOnlyStatus?: boolean;
  /** Runs when the form is submitted with a valid draft. */
  onSubmit: (event: FormEvent) => void;
  /** Extra fields rendered between the rule fields and the wake sentence. */
  children?: ReactNode;
}) {
  const result = resolveDraft(draft, now);
  const showStatus =
    !result.ok || !hideEventsOnlyStatus || result.until !== null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-sm">
        <form onSubmit={onSubmit} className="space-y-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <SnoozeRuleFields
            draft={draft}
            onChange={onDraftChange}
            kinds={kinds}
            picker={picker}
            autoFocus={autoFocus}
          />
          {children}
          {showStatus ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {result.ok
                ? wakeSentence(result.until, now, result.events)
                : result.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!result.ok}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
