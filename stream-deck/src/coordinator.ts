/**
 * Per-device coordination across modular Stream Deck + dials placed on the
 * same deck. Each dial works standalone, and when placed together they share:
 *
 * - The active Up Next filter (`all` | `on-you` | `unread`) between Queue
 *   Pulse and Up Next dials.
 * - The currently browsed thread from Up Next or Snoozed dials, so Thread
 *   Triage automatically targets what you just dialed to during the browse
 *   window and falls back to the open BB thread once browsing ends.
 * - The most recent snooze or archive mutation, powering instant Touch-Hold
 *   Undo from the Thread Triage dial.
 */
import type {
  StreamDeckSnapshot,
  StreamDeckThread,
} from "../../src/domain/streamDeck.ts";

export const UP_NEXT_FILTERS = ["all", "on-you", "unread"] as const;
export type UpNextFilter = (typeof UP_NEXT_FILTERS)[number];

export const FILTER_LABELS: Record<UpNextFilter, string> = {
  all: "All",
  "on-you": "On You",
  unread: "Unread",
};

/** How long a recent snooze or archive stays undoable via Touch-Hold. */
export const UNDO_WINDOW_MS = 15_000;

export type SelectedThread = {
  readonly id: string;
  readonly source: "up-next" | "snoozed";
  readonly position: number;
  readonly total: number;
};

export type UndoRecord = {
  readonly kind: "snooze" | "archive";
  readonly threadId: string;
  readonly title: string;
  readonly label?: string;
  readonly at: number;
};

export type DeviceState = {
  readonly filter: UpNextFilter;
  readonly selection: SelectedThread | null;
  readonly lastMutation: UndoRecord | null;
};

const EMPTY_STATE: DeviceState = {
  filter: "all",
  selection: null,
  lastMutation: null,
};

/** Moves through `UP_NEXT_FILTERS` with wrap-around by `delta` ticks. */
export function stepFilter(current: UpNextFilter, delta: number): UpNextFilter {
  if (delta === 0) return current;
  const step = delta > 0 ? 1 : -1;
  const index = UP_NEXT_FILTERS.indexOf(current);
  const next = (index + step + UP_NEXT_FILTERS.length) % UP_NEXT_FILTERS.length;
  return UP_NEXT_FILTERS[next]!;
}

/** Filters Up Next threads according to the shared filter mode. */
export function filterUpNextThreads(
  threads: readonly StreamDeckThread[],
  filter: UpNextFilter,
): readonly StreamDeckThread[] {
  if (filter === "on-you") return threads.filter((thread) => thread.onYou);
  if (filter === "unread") return threads.filter((thread) => thread.unread);
  return threads;
}

/** All threads in Up Next (`rows` then `more`), filtered by `filter`. */
export function filteredSnapshotThreads(
  snapshot: StreamDeckSnapshot,
  filter: UpNextFilter,
): readonly StreamDeckThread[] {
  return filterUpNextThreads([...snapshot.rows, ...snapshot.more], filter);
}

/** Shared per-device state bus for coordinated modular Stream Deck + dials. */
export class DeckCoordinator {
  private readonly states = new Map<string, DeviceState>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly now: () => number = Date.now) {}

  state(deviceId: string): DeviceState {
    return this.states.get(deviceId) ?? EMPTY_STATE;
  }

  subscribe(deviceId: string, listener: () => void): () => void {
    let set = this.listeners.get(deviceId);
    if (!set) {
      set = new Set();
      this.listeners.set(deviceId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(deviceId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(deviceId);
        this.states.delete(deviceId);
      }
    };
  }

  setFilter(deviceId: string, filter: UpNextFilter): void {
    const prev = this.state(deviceId);
    if (prev.filter === filter) return;
    this.update(deviceId, { ...prev, filter });
  }

  cycleFilter(deviceId: string, delta: number): UpNextFilter {
    const next = stepFilter(this.state(deviceId).filter, delta);
    this.setFilter(deviceId, next);
    return next;
  }

  setSelection(deviceId: string, selection: SelectedThread | null): void {
    const prev = this.state(deviceId);
    if (
      prev.selection?.id === selection?.id &&
      prev.selection?.source === selection?.source &&
      prev.selection?.position === selection?.position &&
      prev.selection?.total === selection?.total
    )
      return;
    this.update(deviceId, { ...prev, selection });
  }

  clearSelection(deviceId: string, source?: SelectedThread["source"]): void {
    const prev = this.state(deviceId);
    if (!prev.selection) return;
    if (source && prev.selection.source !== source) return;
    this.update(deviceId, { ...prev, selection: null });
  }

  recordMutation(
    deviceId: string,
    mutation: Omit<UndoRecord, "at">,
  ): UndoRecord {
    const record: UndoRecord = { ...mutation, at: this.now() };
    const prev = this.state(deviceId);
    this.update(deviceId, { ...prev, lastMutation: record });
    return record;
  }

  /** Returns the latest undoable mutation if it is still within `UNDO_WINDOW_MS`. */
  pendingUndo(deviceId: string): UndoRecord | null {
    const record = this.state(deviceId).lastMutation;
    if (!record) return null;
    if (this.now() - record.at > UNDO_WINDOW_MS) return null;
    return record;
  }

  clearUndo(deviceId: string): void {
    const prev = this.state(deviceId);
    if (!prev.lastMutation) return;
    this.update(deviceId, { ...prev, lastMutation: null });
  }

  /** Resets filter to All and clears active browsing selection on `deviceId`. */
  resetHome(deviceId: string): void {
    const prev = this.state(deviceId);
    if (prev.filter === "all" && prev.selection === null) return;
    this.update(deviceId, { ...prev, filter: "all", selection: null });
  }

  private update(deviceId: string, next: DeviceState): void {
    this.states.set(deviceId, next);
    const set = this.listeners.get(deviceId);
    if (!set) return;
    for (const listener of [...set]) listener();
  }
}
