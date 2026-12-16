/**
 * Pure target resolution and choice building for the Thread Triage dial.
 * Kept separate from `@action`-decorated SDK classes so logic stays testable
 * without the Stream Deck runtime.
 */
import type {
  StreamDeckSnapshot,
  StreamDeckSnoozePreset,
} from "../../src/domain/streamDeck.ts";
import type { SelectedThread } from "./coordinator.ts";
import { upNextThreads } from "./render.ts";

export type TriageTarget = {
  readonly id: string;
  readonly title: string;
  readonly badge: string;
  readonly color: string | null;
  readonly snoozed: boolean;
  readonly running: boolean;
  readonly source: "viewing" | "up-next" | "snoozed";
};

export type TriageChoice =
  | {
      readonly kind: "unsnooze";
      readonly id: "unsnooze";
      readonly label: string;
      readonly detail: string;
    }
  | {
      readonly kind: "snooze";
      readonly id: string;
      readonly preset: StreamDeckSnoozePreset;
      readonly label: string;
      readonly detail: string;
      readonly events: boolean;
    }
  | {
      readonly kind: "archive";
      readonly id: "archive";
      readonly label: string;
      readonly detail: string;
    };

/**
 * Picks which thread the Thread Triage dial acts on:
 * - While the user is browsing on Up Next or Snoozed (unless they tapped the
 *   header to pin Open), targets that browsed thread.
 * - Otherwise targets the thread currently open in BB (`snapshot.viewing`).
 * - Falls back to the top Up Next thread, then the first snoozed thread.
 */
export function resolveTriageTarget(
  snapshot: StreamDeckSnapshot,
  selection: SelectedThread | null,
  preferViewing: boolean,
): TriageTarget | null {
  const fromSelection = (): TriageTarget | null => {
    if (!selection) return null;
    if (selection.source === "up-next") {
      const threads = upNextThreads(snapshot);
      const found = threads.find((t) => t.id === selection.id);
      if (found) {
        return {
          id: found.id,
          title: found.title,
          badge: `UP NEXT #${selection.position}`,
          color: found.workstream?.color ?? null,
          snoozed: false,
          running: false,
          source: "up-next",
        };
      }
    }
    if (selection.source === "snoozed") {
      const found = snapshot.snoozed.find((t) => t.id === selection.id);
      if (found) {
        return {
          id: found.id,
          title: found.title,
          badge: `SNOOZED #${selection.position}`,
          color: found.workstream?.color ?? null,
          snoozed: true,
          running: false,
          source: "snoozed",
        };
      }
    }
    return null;
  };

  const fromViewing = (): TriageTarget | null => {
    const viewing = snapshot.viewing;
    if (!viewing) return null;
    return {
      id: viewing.id,
      title: viewing.title,
      badge: "OPEN",
      color: viewing.workstream?.color ?? null,
      snoozed: viewing.snoozed,
      running: viewing.running,
      source: "viewing",
    };
  };

  if (!preferViewing) {
    const picked = fromSelection();
    if (picked) return picked;
  }
  const viewing = fromViewing();
  if (viewing) return viewing;
  const fallbackSelected = fromSelection();
  if (fallbackSelected) return fallbackSelected;
  const topUpNext = upNextThreads(snapshot)[0];
  if (topUpNext) {
    return {
      id: topUpNext.id,
      title: topUpNext.title,
      badge: "UP NEXT #1",
      color: topUpNext.workstream?.color ?? null,
      snoozed: false,
      running: false,
      source: "up-next",
    };
  }
  const topSnoozed = snapshot.snoozed[0];
  if (topSnoozed) {
    return {
      id: topSnoozed.id,
      title: topSnoozed.title,
      badge: "SNOOZED #1",
      color: topSnoozed.workstream?.color ?? null,
      snoozed: true,
      running: false,
      source: "snoozed",
    };
  }
  return null;
}

/** Builds the dialable action list for `target`: optional Unsnooze, snooze presets, and Archive. */
export function buildTriageChoices(
  snapshot: StreamDeckSnapshot,
  target: TriageTarget,
  eventsOverrides: Readonly<Record<string, boolean>>,
): readonly TriageChoice[] {
  const choices: TriageChoice[] = [];
  if (target.snoozed) {
    choices.push({
      kind: "unsnooze",
      id: "unsnooze",
      label: "Unsnooze",
      detail: "Return to Up Next",
    });
  }
  for (const preset of snapshot.snoozePresets) {
    const events = preset.activity
      ? true
      : (eventsOverrides[preset.id] ?? preset.events);
    choices.push({
      kind: "snooze",
      id: preset.id,
      preset,
      label: preset.label,
      detail: preset.activity ? "Wakes on activity" : preset.hint,
      events,
    });
  }
  choices.push({
    kind: "archive",
    id: "archive",
    label: "Archive",
    detail: target.running
      ? "Agent running — wait"
      : "Push twice or hold to archive",
  });
  return choices;
}
