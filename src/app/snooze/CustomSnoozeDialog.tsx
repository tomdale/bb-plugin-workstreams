import { useState, type FormEvent } from "react";
import type { SnoozeWhen } from "../../domain/snooze.ts";
import {
  draftOf,
  resolveDraft,
  type SnoozeDraft,
  type SnoozeDraftKind,
} from "./RuleFields.tsx";
import { SnoozeRuleDialog } from "./SnoozeRuleDialog.tsx";

/** What Custom… offers: every preset kind, and a one-off date and time. */
const CUSTOM_SNOOZE_KINDS: readonly SnoozeDraftKind[] = [
  "duration",
  "time",
  "date",
  "activity",
];

/**
 * A one-off snooze from a snooze menu's Custom… item, with the same
 * choices a preset has plus a date and time. Opens on a date, the one choice
 * no preset offers; `onSubmit` receives when it wakes, judged when the user
 * submits.
 */
export function CustomSnoozeDialog({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (when: SnoozeWhen) => void;
}) {
  const [draft, setDraft] = useState<SnoozeDraft>(() =>
    draftOf(undefined, Date.now(), "date"),
  );
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) setDraft(draftOf(undefined, Date.now(), "date"));
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const final = resolveDraft(draft, Date.now());
    if (!final.ok) return;
    onSubmit({ until: final.until, events: final.events });
    onClose();
  };

  return (
    <SnoozeRuleDialog
      open={open}
      onClose={onClose}
      title="Snooze"
      submitLabel="Snooze"
      draft={draft}
      onDraftChange={setDraft}
      kinds={CUSTOM_SNOOZE_KINDS}
      picker="radios"
      autoFocus
      now={Date.now()}
      onSubmit={submit}
    />
  );
}
