import { useId, useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import {
  MAX_PRESET_LABEL,
  defaultWakeOnEvents,
  presetWakesOnEvents,
  ruleLabel,
  type SnoozePreset,
  type SnoozeRule,
} from "../../domain/snooze.ts";
import { FormField } from "../primitives/index.ts";
import { draftOf, resolveDraft, type SnoozeDraft } from "./RuleFields.tsx";
import { SnoozeRuleDialog } from "./SnoozeRuleDialog.tsx";

/** What a preset can do: every rule kind, but no one-off date. */
const PRESET_KINDS = ["duration", "time", "activity"] as const;

/**
 * Adds a snooze preset (`preset` absent) or edits one. `onSave` receives the
 * label, empty to label the preset by its rule, the rule, and whether it
 * wakes early on events.
 */
export function PresetDialog({
  open,
  preset,
  onClose,
  onSave,
}: {
  open: boolean;
  preset?: SnoozePreset;
  onClose: () => void;
  onSave: (change: {
    label: string;
    rule: SnoozeRule;
    wakeOnEvents: boolean;
  }) => void;
}) {
  const initDraft = (target: SnoozePreset | null | undefined) =>
    draftOf(
      target?.rule ?? { kind: "duration", amount: 2, unit: "hours" },
      Date.now(),
      undefined,
      // A choice that matches its kind's default follows the kind, so
      // changing the kind brings that kind's default.
      target &&
        presetWakesOnEvents(target) !== defaultWakeOnEvents(target.rule.kind)
        ? presetWakesOnEvents(target)
        : null,
    );
  const labelId = useId();
  const [label, setLabel] = useState(() => (open ? (preset?.label ?? "") : ""));
  const [draft, setDraft] = useState<SnoozeDraft>(() =>
    open ? initDraft(preset) : draftOf(preset?.rule, Date.now()),
  );
  const [prevSync, setPrevSync] = useState({ open, preset });
  if (prevSync.open !== open || prevSync.preset !== preset) {
    setPrevSync({ open, preset });
    if (open) {
      setLabel(preset?.label ?? "");
      setDraft(initDraft(preset));
    }
  }
  const now = Date.now();
  const result = resolveDraft(draft, now);
  // Focus starts on the rule's first field, or on the label when the rule
  // has none; never on a kind it doesn't have.
  const opensOnField = (preset?.rule.kind ?? "duration") !== "activity";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!result.ok || !result.rule) return;
    onSave({
      label: label.trim(),
      rule: result.rule,
      wakeOnEvents: result.events,
    });
    onClose();
  };

  return (
    <SnoozeRuleDialog
      open={open}
      onClose={onClose}
      title={preset ? "Edit preset" : "Add preset"}
      submitLabel={preset ? "Save" : "Add"}
      draft={draft}
      onDraftChange={setDraft}
      kinds={PRESET_KINDS}
      autoFocus={opensOnField}
      now={now}
      hideEventsOnlyStatus
      onSubmit={submit}
    >
      <FormField label="Label" htmlFor={labelId}>
        <Input
          id={labelId}
          autoFocus={!opensOnField}
          value={label}
          maxLength={MAX_PRESET_LABEL}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={result.ok && result.rule ? ruleLabel(result.rule) : ""}
          className="h-8 text-sm font-normal"
        />
      </FormField>
    </SnoozeRuleDialog>
  );
}
