/**
 * What the Workstreams server and its Stream Deck plugin (`stream-deck/`) send
 * each other. The Stream Deck package bundles this file into its own build,
 * so it imports nothing.
 *
 * The Stream Deck plugin reads state from the `live` WebSocket, which sends
 * a snapshot when it opens and another whenever Up Next, snoozes, presets, or
 * active thread state changes, and acts through the POST routes. Every route
 * requires Workstreams' plugin token (`bb plugin token workstreams`) in the
 * `x-bb-plugin-token` header.
 */

/** Bumped when a snapshot changes shape in a way older readers would misread. */
export const STREAM_DECK_PROTOCOL = 3;

/** Route paths under `/api/v1/plugins/workstreams/http`. */
export const STREAM_DECK_ROUTES = {
  /** GET: the current snapshot. */
  upNext: "/stream-deck/up-next",
  /** WebSocket: the current snapshot, then each changed one. */
  live: "/stream-deck/live",
  /** POST `{ threadId }`: opens that thread in the connected BB apps. */
  open: "/stream-deck/open",
  /** POST: each connected BB app opens the next thread in its Up Next. */
  next: "/stream-deck/next",
  /** POST `{ threadId, presetId?, events? }`: snoozes a thread with a preset. */
  snooze: "/stream-deck/snooze",
  /** POST `{ threadId }`: wakes a snoozed thread immediately. */
  unsnooze: "/stream-deck/unsnooze",
  /** POST `{ threadId }`: archives an idle open thread. */
  archive: "/stream-deck/archive",
  /** POST `{ threadId }`: restores a recently archived thread. */
  unarchive: "/stream-deck/unarchive",
} as const;

/**
 * The realtime channel the server relays the Next key on. Each app opens the
 * thread after the one it has open, as the next Up Next command does, which
 * the server cannot do itself because it doesn't know what each app shows.
 */
export const STREAM_DECK_CHANNEL = "stream-deck";

export type StreamDeckCommand = { readonly command: "next-up-thread" };

export function isStreamDeckCommand(
  value: unknown,
): value is StreamDeckCommand {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { command?: unknown }).command === "next-up-thread"
  );
}

/** The sidebar marks a Stream Deck key draws, in the sidebar's precedence. */
export const STREAM_DECK_MARKS = [
  "failed",
  "blocked",
  "needs-input",
  "complete",
] as const;
export type StreamDeckMark = (typeof STREAM_DECK_MARKS)[number];

/** A thread's workstream label and dark-surface hex color. */
export type StreamDeckWorkstream = {
  readonly name: string;
  readonly color: string;
};

export type StreamDeckThread = {
  readonly id: string;
  readonly title: string;
  /**
   * The thread's workstream, or null when it is Other. `color` is the
   * workstream's identity color for a dark surface, as `#rrggbb`.
   */
  readonly workstream: StreamDeckWorkstream | null;
  /** The mark the sidebar row shows before the title, or null for none. */
  readonly mark: StreamDeckMark | null;
  readonly unread: boolean;
  /** Blocked or needing input: waits on the user (see `waitsOnUser`). */
  readonly onYou: boolean;
};

/** The thread currently open in the most recently focused BB app. */
export type StreamDeckViewingThread = StreamDeckThread & {
  readonly snoozed: boolean;
  readonly running: boolean;
};

/** One user-configured snooze preset, resolved for display on a dial. */
export type StreamDeckSnoozePreset = {
  readonly id: string;
  readonly label: string;
  /** Compact wake time like "3:30 PM" or "Thu 9 AM", empty for On update. */
  readonly hint: string;
  /** True for "On update" (event-only, no clock time). */
  readonly activity: boolean;
  /** Whether this preset wakes early on events by default. */
  readonly events: boolean;
};

/** One snoozed thread, ordered by soonest wake time (On update last). */
export type StreamDeckSnoozedThread = {
  readonly id: string;
  readonly title: string;
  readonly workstream: StreamDeckWorkstream | null;
  /** Compact wake label: "3:30 PM", "Tomorrow", "Mon", or "On update". */
  readonly wake: string;
  readonly reason: string | null;
};

/** Live workspace queue counts drawn by the Queue Pulse dial. */
export type StreamDeckCounts = {
  readonly blocked: number;
  readonly needsInput: number;
  readonly failed: number;
  readonly unread: number;
  readonly running: number;
  readonly snoozed: number;
  readonly total: number;
};

export type StreamDeckSnapshot = {
  readonly protocol: typeof STREAM_DECK_PROTOCOL;
  /** Up Next's rows, most urgent first, as the sidebar lists them. */
  readonly rows: readonly StreamDeckThread[];
  /** The threads Show more lists below the rows, most urgent first. */
  readonly more: readonly StreamDeckThread[];
  /** The thread currently open in BB, or null away from open threads. */
  readonly viewing: StreamDeckViewingThread | null;
  /** Snoozed visible threads, soonest wake first. */
  readonly snoozed: readonly StreamDeckSnoozedThread[];
  /** User-configured snooze presets, in menu order. */
  readonly snoozePresets: readonly StreamDeckSnoozePreset[];
  /** Default snooze preset id, or null if no presets exist. */
  readonly defaultSnoozePresetId: string | null;
  /** Live counts across active threads and Up Next. */
  readonly counts: StreamDeckCounts;
};

const isString = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const HEX = /^#[0-9a-f]{6}$/i;

function parseWorkstream(
  value: unknown,
): { readonly ok: true; readonly value: StreamDeckWorkstream | null } | null {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "object") return null;
  const workstream = value as Record<string, unknown>;
  if (
    !isString(workstream.name) ||
    !isString(workstream.color) ||
    !HEX.test(workstream.color)
  )
    return null;
  return {
    ok: true,
    value: { name: workstream.name, color: workstream.color },
  };
}

function parseThread(value: unknown): StreamDeckThread | null {
  if (typeof value !== "object" || value === null) return null;
  const thread = value as Record<string, unknown>;
  const workstream = parseWorkstream(thread.workstream);
  if (
    !workstream ||
    !isString(thread.id) ||
    !isString(thread.title) ||
    typeof thread.unread !== "boolean" ||
    typeof thread.onYou !== "boolean" ||
    !(
      thread.mark === null ||
      STREAM_DECK_MARKS.includes(thread.mark as StreamDeckMark)
    )
  )
    return null;
  return {
    id: thread.id,
    title: thread.title,
    workstream: workstream.value,
    mark: thread.mark as StreamDeckMark | null,
    unread: thread.unread,
    onYou: thread.onYou,
  };
}

function parseViewing(value: unknown): StreamDeckViewingThread | null {
  const base = parseThread(value);
  if (!base) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.snoozed !== "boolean" ||
    typeof record.running !== "boolean"
  )
    return null;
  return {
    ...base,
    snoozed: record.snoozed,
    running: record.running,
  };
}

function parseSnoozePreset(value: unknown): StreamDeckSnoozePreset | null {
  if (typeof value !== "object" || value === null) return null;
  const preset = value as Record<string, unknown>;
  if (
    !isString(preset.id) ||
    !preset.id ||
    !isString(preset.label) ||
    !isString(preset.hint) ||
    typeof preset.activity !== "boolean" ||
    typeof preset.events !== "boolean"
  )
    return null;
  return {
    id: preset.id,
    label: preset.label,
    hint: preset.hint,
    activity: preset.activity,
    events: preset.events,
  };
}

function parseSnoozedThread(value: unknown): StreamDeckSnoozedThread | null {
  if (typeof value !== "object" || value === null) return null;
  const thread = value as Record<string, unknown>;
  const workstream = parseWorkstream(thread.workstream);
  if (
    !workstream ||
    !isString(thread.id) ||
    !isString(thread.title) ||
    !isString(thread.wake) ||
    !(thread.reason === null || isString(thread.reason))
  )
    return null;
  return {
    id: thread.id,
    title: thread.title,
    workstream: workstream.value,
    wake: thread.wake,
    reason: thread.reason,
  };
}

function parseCounts(value: unknown): StreamDeckCounts | null {
  if (typeof value !== "object" || value === null) return null;
  const counts = value as Record<string, unknown>;
  if (
    !isCount(counts.blocked) ||
    !isCount(counts.needsInput) ||
    !isCount(counts.failed) ||
    !isCount(counts.unread) ||
    !isCount(counts.running) ||
    !isCount(counts.snoozed) ||
    !isCount(counts.total)
  )
    return null;
  return {
    blocked: counts.blocked,
    needsInput: counts.needsInput,
    failed: counts.failed,
    unread: counts.unread,
    running: counts.running,
    snoozed: counts.snoozed,
    total: counts.total,
  };
}

/**
 * A snapshot read off the wire, or null when it isn't one this protocol
 * version describes. A malformed entry fails the whole snapshot rather than
 * dropping out, which would shift every later thread to another key.
 */
export function parseStreamDeckSnapshot(
  value: unknown,
): StreamDeckSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const snapshot = value as Record<string, unknown>;
  if (
    snapshot.protocol !== STREAM_DECK_PROTOCOL ||
    !Array.isArray(snapshot.rows) ||
    !Array.isArray(snapshot.more) ||
    !Array.isArray(snapshot.snoozed) ||
    !Array.isArray(snapshot.snoozePresets) ||
    !(
      snapshot.defaultSnoozePresetId === null ||
      isString(snapshot.defaultSnoozePresetId)
    )
  )
    return null;
  const rows = snapshot.rows.map(parseThread);
  const more = snapshot.more.map(parseThread);
  const snoozed = snapshot.snoozed.map(parseSnoozedThread);
  const snoozePresets = snapshot.snoozePresets.map(parseSnoozePreset);
  const viewing =
    snapshot.viewing === null ? null : parseViewing(snapshot.viewing);
  const counts = parseCounts(snapshot.counts);
  if (
    rows.includes(null) ||
    more.includes(null) ||
    snoozed.includes(null) ||
    snoozePresets.includes(null) ||
    (snapshot.viewing !== null && viewing === null) ||
    counts === null
  )
    return null;
  return {
    protocol: STREAM_DECK_PROTOCOL,
    rows: rows as StreamDeckThread[],
    more: more as StreamDeckThread[],
    viewing,
    snoozed: snoozed as StreamDeckSnoozedThread[],
    snoozePresets: snoozePresets as StreamDeckSnoozePreset[],
    defaultSnoozePresetId: snapshot.defaultSnoozePresetId,
    counts,
  };
}
