/**
 * Thread snoozes: a thread the user put away until later leaves Up Next,
 * Recents, and its workstream group for the sidebar's Snoozed fold, and comes
 * back on its own.
 *
 * A snooze has a wake time, wakes on events (see domain/wake.ts), or both:
 * "On update" (`until: null`) waits only for an event, and a timed
 * snooze set to wake early on events ends at whichever comes first. A
 * time-only snooze ignores agent activity, so a long run finishing overnight
 * doesn't undo "tomorrow morning". Every snooze ends when the user sends the
 * thread a message (enforced by the server) or unsnoozes it.
 *
 * Snooze menus offer the user's presets: rules such as "2 hours" or "Monday
 * at 9 AM" that resolve to a wake time at the moment one is chosen. Stored
 * snoozes keep only the resolved time, so editing a preset never moves a
 * thread that is already snoozed.
 */
import { z } from "zod";
import {
  DEFAULT_WAKE_EVENTS,
  WAKE_EVENT_IDS,
  parseWakeEvents,
} from "./wake.ts";

export type ThreadSnooze = {
  /** When the thread wakes; null waits for a wake event instead. */
  readonly until: number | null;
  /**
   * A timed snooze also ends at the first enabled wake event. Implied for
   * `until: null`; absent means time only.
   */
  readonly events?: boolean;
  /** Optional short note explaining why the thread was snoozed. */
  readonly reason?: string;
  /** The thread's `latestAttentionAt` when it was snoozed. */
  readonly attentionAt: number;
  readonly at: number;
  /**
   * The thread's pull request state when the server last looked, so only a
   * change wakes it; null without a pull request, absent until first seen.
   */
  readonly pr?: string | null;
  /**
   * Set when a running thread snoozed itself with wake-on-events enabled, so
   * finishing that same turn does not immediately wake the thread.
   */
  readonly setDuringTurn?: boolean;
  /**
   * Earliest `latestAttentionAt` after which a thread turn outcome can wake
   * this snooze, set once `setDuringTurn` absorbs the snoozing turn.
   */
  readonly turnSince?: number;
};

/** When a snooze chosen from a menu or dialog ends. */
export type SnoozeWhen = {
  /** The wake time; null waits for a wake event. */
  readonly until: number | null;
  /** Also wake at the first enabled wake event (always, when `until` is null). */
  readonly events: boolean;
  /** Optional short note preserved when restoring an earlier snooze via Undo. */
  readonly reason?: string;
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The furthest out a snooze can wake; the server rejects anything later. */
export const MAX_SNOOZE_MS = 366 * DAY_MS;

/** Maximum length of an optional snooze reason note. */
export const MAX_SNOOZE_REASON = 200;

export const SNOOZE_UNITS = ["minutes", "hours", "days"] as const;
export type SnoozeUnit = (typeof SNOOZE_UNITS)[number];

/** The longest duration of each unit, which keeps it inside the window. */
export const MAX_SNOOZE_AMOUNT: Readonly<Record<SnoozeUnit, number>> = {
  minutes: 999,
  hours: 999,
  days: 365,
};

/** Named in `Date.getDay()` order. */
export const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/**
 * The day a time rule wakes on, judged when it's chosen:
 *
 * - `today`: today, or tomorrow once the time has passed.
 * - `tomorrow`: the next day.
 * - `workday`: the next Monday through Friday after today, so Friday,
 *   Saturday, and Sunday all wake on Monday.
 * - a weekday: the coming one, never today, so Monday on a Monday is a
 *   week out.
 */
const SNOOZE_DAYS = ["today", "tomorrow", "workday", ...WEEKDAYS] as const;
export type SnoozeDay = (typeof SNOOZE_DAYS)[number];

/**
 * How a preset picks a wake time: a span from now, a clock time on a chosen
 * day, or none, waiting for a wake event ("On update").
 */
export const snoozeRuleSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("duration"),
      amount: z.number().int().min(1),
      unit: z.enum(SNOOZE_UNITS),
    }),
    z.object({
      kind: z.literal("time"),
      day: z.enum(SNOOZE_DAYS),
      hour: z.number().int().min(0).max(23),
      minute: z.number().int().min(0).max(59),
    }),
    z.object({ kind: z.literal("activity") }),
  ])
  .refine(
    (rule) =>
      rule.kind !== "duration" || rule.amount <= MAX_SNOOZE_AMOUNT[rule.unit],
    { message: "Snoozes can last at most a year." },
  );
export type SnoozeRule = z.infer<typeof snoozeRuleSchema>;
export type SnoozeRuleKind = SnoozeRule["kind"];

export const MAX_SNOOZE_PRESETS = 6;
export const MAX_PRESET_LABEL = 40;

const snoozePresetSchema = z.object({
  /** Stable across edits and reordering; the default names a preset by it. */
  id: z.string().min(1).max(64),
  /** The menu label; empty labels the preset by its rule (`ruleLabel`). */
  label: z.string().trim().max(MAX_PRESET_LABEL).default(""),
  rule: snoozeRuleSchema,
  /**
   * A timed preset also wakes at the first enabled wake event. Absent takes
   * the rule's default (see `presetWakesOnEvents`); an activity rule always
   * wakes on events.
   */
  wakeOnEvents: z.boolean().optional(),
});
export type SnoozePreset = z.infer<typeof snoozePresetSchema>;

/**
 * Whether a kind of snooze wakes early on events unless the user says
 * otherwise. A duration is usually a short break from something still
 * running, so an event is worth coming back for; a day-based time or a
 * one-off date ("date", Custom… only) puts work away until then.
 */
export const defaultWakeOnEvents = (kind: SnoozeRuleKind | "date") =>
  kind !== "time" && kind !== "date";

/** Whether snoozing with `preset` also wakes on events. */
export const presetWakesOnEvents = (preset: SnoozePreset) =>
  preset.rule.kind === "activity" ||
  (preset.wakeOnEvents ?? defaultWakeOnEvents(preset.rule.kind));

/** When snoozing with `preset` at `now` ends. */
export const presetWhen = (preset: SnoozePreset, now: number): SnoozeWhen => ({
  until: wakeTime(preset.rule, now),
  events: presetWakesOnEvents(preset),
});

const presetListSchema = z
  .array(snoozePresetSchema)
  .min(1)
  .max(MAX_SNOOZE_PRESETS)
  .refine(
    (presets) => new Set(presets.map((p) => p.id)).size === presets.length,
    {
      message: "Snooze presets need distinct ids.",
    },
  );

const wakeEventsSchema = z.object(
  Object.fromEntries(WAKE_EVENT_IDS.map((id) => [id, z.boolean()])) as Record<
    (typeof WAKE_EVENT_IDS)[number],
    z.ZodBoolean
  >,
);

/**
 * How snoozing behaves, chosen in the Snooze settings section: the presets
 * every snooze menu lists, in menu order, the one a click on a snooze
 * button uses, and which wake events end a snooze early. There is always at
 * least one preset, and `default` always names one of them. Stored in
 * plugin storage and shared by every client.
 */
export const snoozePrefsSchema = z.object({
  presets: presetListSchema,
  /** The id of the preset a click on a snooze button uses. */
  default: z.string(),
  /** Which wake events end a snooze that wakes on events. */
  events: wakeEventsSchema,
});
export type SnoozePrefs = z.infer<typeof snoozePrefsSchema>;

/**
 * A change from the settings section, which replaces the whole preset list
 * at once, or turns some wake events on or off. Unlike stored preferences,
 * which are repaired as they're read, a bad change is rejected so it can't
 * quietly replace a good value.
 */
export const snoozePrefsPatchSchema = z
  .object({
    presets: presetListSchema,
    default: z.string().min(1),
    events: wakeEventsSchema.partial().strict(),
  })
  .partial()
  .strict();
export type SnoozePrefsPatch = z.infer<typeof snoozePrefsPatchSchema>;

const at = (hour: number, day: SnoozeDay): SnoozeRule => ({
  kind: "time",
  day,
  hour,
  minute: 0,
});

/**
 * The presets snooze menus offered before they were configurable, by the ids
 * those settings stored. Day choices woke at a shared "morning" hour.
 */
const legacyPresets = (morningHour: number) =>
  [
    {
      id: "30m",
      label: "",
      rule: { kind: "duration", amount: 30, unit: "minutes" },
    },
    {
      id: "1h",
      label: "",
      rule: { kind: "duration", amount: 1, unit: "hours" },
    },
    {
      id: "3h",
      label: "",
      rule: { kind: "duration", amount: 3, unit: "hours" },
    },
    {
      id: "tomorrow",
      label: "Tomorrow morning",
      rule: at(morningHour, "tomorrow"),
    },
    { id: "weekend", label: "This weekend", rule: at(morningHour, "saturday") },
    { id: "next-week", label: "Next week", rule: at(morningHour, "monday") },
    { id: "activity", label: "", rule: { kind: "activity" } },
  ] satisfies SnoozePreset[];

const LEGACY_QUICK = ["1h", "tomorrow", "next-week", "activity"];

/** Each preset's wake-on-events choice made explicit, as stored. */
const withWakeChoice = (preset: SnoozePreset): SnoozePreset => ({
  ...preset,
  wakeOnEvents: presetWakesOnEvents(preset),
});

export const DEFAULT_SNOOZE_PREFS: SnoozePrefs = {
  presets: legacyPresets(9)
    .filter((p) => LEGACY_QUICK.includes(p.id))
    .map(withWakeChoice),
  default: "tomorrow",
  events: DEFAULT_WAKE_EVENTS as SnoozePrefs["events"],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Preferences saved before presets were configurable
 * (`{ default, quick, morningHour }`): the hover menu's quick choices plus
 * the click default, in their old menu order, at the morning hour they used.
 */
function fromLegacy(value: Record<string, unknown>) {
  const hour =
    typeof value.morningHour === "number" && Number.isInteger(value.morningHour)
      ? Math.min(12, Math.max(5, value.morningHour))
      : 9;
  const all = legacyPresets(hour);
  const chosen = all.some((preset) => preset.id === value.default)
    ? value.default
    : DEFAULT_SNOOZE_PREFS.default;
  const quick = Array.isArray(value.quick) ? value.quick : LEGACY_QUICK;
  return {
    presets: all.filter(
      (preset) => quick.includes(preset.id) || preset.id === chosen,
    ),
    default: chosen,
    events: value.events,
  };
}

/** A stored preset's label, cut to fit rather than costing the preset. */
const repairLabel = (candidate: unknown) =>
  isRecord(candidate) && typeof candidate.label === "string"
    ? { ...candidate, label: candidate.label.trim().slice(0, MAX_PRESET_LABEL) }
    : candidate;

/**
 * Reads stored or received preferences, repairing what doesn't fit: labels
 * too long are cut, invalid or duplicate presets are dropped, extras past
 * the limit are cut, an empty list falls back to the defaults, a default
 * naming no preset falls back to the first, a preset without a
 * wake-on-events choice takes its rule's default, and a missing wake event
 * is on. Settings from before presets were configurable become the presets
 * their menus showed.
 */
export function parseSnoozePrefs(raw: unknown): SnoozePrefs {
  const stored = isRecord(raw) ? raw : {};
  const value = Array.isArray(stored.presets) ? stored : fromLegacy(stored);
  const events = parseWakeEvents(value.events) as SnoozePrefs["events"];
  const presets: SnoozePreset[] = [];
  for (const candidate of value.presets as unknown[]) {
    const parsed = snoozePresetSchema.safeParse(repairLabel(candidate));
    if (parsed.success && !presets.some((p) => p.id === parsed.data.id))
      presets.push(withWakeChoice(parsed.data));
  }
  if (!presets.length) return { ...DEFAULT_SNOOZE_PREFS, events };
  const kept = presets.slice(0, MAX_SNOOZE_PRESETS);
  const chosen = kept.find((p) => p.id === value.default) ?? kept[0]!;
  return { presets: kept, default: chosen.id, events };
}

/**
 * `prefs` with a settings change applied and repaired. Wake events the
 * change doesn't name keep their setting.
 */
export function applySnoozePrefsPatch(
  prefs: SnoozePrefs,
  patch: Partial<SnoozePrefsPatch>,
): SnoozePrefs {
  return parseSnoozePrefs({
    ...prefs,
    ...patch,
    events: { ...prefs.events, ...patch.events },
  });
}

/** The preset a click on a snooze button uses. */
export function defaultPreset(prefs: SnoozePrefs): SnoozePreset {
  return prefs.presets.find((p) => p.id === prefs.default) ?? prefs.presets[0]!;
}

/** An id no preset in `presets` uses. */
export function newPresetId(presets: readonly SnoozePreset[]): string {
  for (;;) {
    const id = `p-${Math.random().toString(36).slice(2, 10)}`;
    if (!presets.some((p) => p.id === id)) return id;
  }
}

/** How many days after today a time rule's day falls (see `SNOOZE_DAYS`). */
function daysAhead(day: SnoozeDay, now: Date, laterToday: boolean): number {
  const weekday = now.getDay();
  if (day === "today") return laterToday ? 0 : 1;
  if (day === "tomorrow") return 1;
  if (day === "workday") return weekday === 5 ? 3 : weekday === 6 ? 2 : 1;
  const target = WEEKDAYS.indexOf(day);
  return (target - weekday + 7) % 7 || 7;
}

/**
 * When a rule chosen at `now` wakes the thread, on the user's local clock;
 * null waits for a wake event. Minutes and hours are elapsed time; days land on
 * the same clock time that many days later.
 */
export function wakeTime(rule: SnoozeRule, now: number): number | null {
  if (rule.kind === "activity") return null;
  if (rule.kind === "duration" && rule.unit !== "days")
    return now + rule.amount * (rule.unit === "minutes" ? MINUTE_MS : HOUR_MS);
  const date = new Date(now);
  if (rule.kind === "duration") {
    date.setDate(date.getDate() + rule.amount);
    return date.getTime();
  }
  date.setHours(rule.hour, rule.minute, 0, 0);
  const days = daysAhead(rule.day, new Date(now), date.getTime() > now);
  date.setDate(date.getDate() + days);
  date.setHours(rule.hour, rule.minute, 0, 0);
  return date.getTime();
}

/**
 * Whether a stored snooze still holds: it waits for a wake event, or its
 * time hasn't come. A wake event ends a snooze by removing it on the
 * server, so clients only judge time.
 */
export function isSnoozed(
  snooze: ThreadSnooze | undefined,
  now: number,
): boolean {
  if (!snooze) return false;
  return snooze.until === null || now < snooze.until;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

function dayOffset(from: Date, to: Date): number {
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  const end = new Date(to);
  end.setHours(0, 0, 0, 0);
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

const timeOf = (date: Date) =>
  date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: date.getMinutes() === 0 ? undefined : "2-digit",
  });

/** A clock time for labels: "9 AM", "6:30 PM". */
const clockLabel = (hour: number, minute: number) =>
  timeOf(new Date(2000, 0, 1, hour, minute));

/** A weekday's full local name; 2023 began on a Sunday. */
const weekdayName = (index: number) =>
  new Date(2023, 0, 1 + index).toLocaleDateString(undefined, {
    weekday: "long",
  });

/** How settings and labels name each day choice. */
export function dayLabel(day: SnoozeDay): string {
  if (day === "today") return "Today";
  if (day === "tomorrow") return "Tomorrow";
  if (day === "workday") return "Next workday";
  return weekdayName(WEEKDAYS.indexOf(day));
}

const UNIT_NAMES: Readonly<Record<SnoozeUnit, [string, string]>> = {
  minutes: ["minute", "minutes"],
  hours: ["hour", "hours"],
  days: ["day", "days"],
};

/**
 * What a rule does, in words: "30 minutes", "Tomorrow at 9 AM", "Monday at
 * 1 PM", "On update". A preset without its own label shows this.
 */
export function ruleLabel(rule: SnoozeRule): string {
  if (rule.kind === "activity") return "On update";
  if (rule.kind === "duration")
    return `${rule.amount} ${UNIT_NAMES[rule.unit][rule.amount === 1 ? 0 : 1]}`;
  return `${dayLabel(rule.day)} at ${clockLabel(rule.hour, rule.minute)}`;
}

export const presetLabel = (preset: SnoozePreset) =>
  preset.label || ruleLabel(preset.rule);

/**
 * When a snooze ends, for menus and tooltips: "until 3:30 PM", "until
 * tomorrow, 9 AM", "until Mon, 9 AM", "until Oct 7, 9 AM", or "until
 * there's an update". With `events`, a timed snooze adds "or an update".
 */
export function describeWake(
  until: number | null,
  now: number,
  events = false,
): string {
  if (until === null) return "until there's an update";
  const suffix = events ? " or an update" : "";
  const date = new Date(until);
  const today = new Date(now);
  const days = dayOffset(today, date);
  if (sameDay(date, today)) return `until ${timeOf(date)}${suffix}`;
  if (days === 1) return `until tomorrow, ${timeOf(date)}${suffix}`;
  if (days > 1 && days < 7)
    return `until ${date.toLocaleDateString(undefined, { weekday: "short" })}, ${timeOf(date)}${suffix}`;
  return `until ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${timeOf(date)}${suffix}`;
}

/** `describeWake` as a sentence start: "Until tomorrow, 9 AM". */
export const wakeSentence = (
  until: number | null,
  now: number,
  events = false,
) => {
  const text = describeWake(until, now, events);
  return text[0]!.toUpperCase() + text.slice(1);
};

type SnoozeChoice = {
  readonly id: string;
  readonly label: string;
  readonly rule: SnoozeRule;
  /** When it wakes if chosen at the `now` it was resolved for. */
  readonly until: number | null;
  /** It also wakes on events. */
  readonly events: boolean;
  /** When it wakes, beside the label: "2:15 PM", "Thu 9 AM"; empty for activity. */
  readonly hint: string;
};

/** The presets resolved at `now`, in menu order. */
export function snoozeChoices(
  presets: readonly SnoozePreset[],
  now: number,
): SnoozeChoice[] {
  return presets.map((preset) => {
    const until = wakeTime(preset.rule, now);
    return {
      id: preset.id,
      label: presetLabel(preset),
      rule: preset.rule,
      until,
      events: presetWakesOnEvents(preset),
      hint: wakeHint(until, now),
    };
  });
}

/** A compact wake time beside a choice: "2:15 PM", "Thu 9 AM", "Oct 7". */
function wakeHint(until: number | null, now: number): string {
  if (until === null) return "";
  const date = new Date(until);
  const today = new Date(now);
  if (sameDay(date, today)) return timeOf(date);
  if (dayOffset(today, date) < 7)
    return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${timeOf(date)}`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * A compact wake label for a sidebar row: "3:30 PM" today, a weekday within
 * the week, else a date; "On update" for an "On update" snooze.
 */
export function shortWake(until: number | null, now: number): string {
  if (until === null) return "On update";
  const date = new Date(until);
  const today = new Date(now);
  if (sameDay(date, today)) return timeOf(date);
  const days = dayOffset(today, date);
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7)
    return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

const DURATION_UNITS = new Map<string, "minutes" | "hours" | "days" | "weeks">([
  ["m", "minutes"],
  ["min", "minutes"],
  ["mins", "minutes"],
  ["minute", "minutes"],
  ["minutes", "minutes"],
  ["h", "hours"],
  ["hr", "hours"],
  ["hrs", "hours"],
  ["hour", "hours"],
  ["hours", "hours"],
  ["d", "days"],
  ["day", "days"],
  ["days", "days"],
  ["w", "weeks"],
  ["wk", "weeks"],
  ["wks", "weeks"],
  ["week", "weeks"],
  ["weeks", "weeks"],
]);

/**
 * Parses a relative snooze duration such as `"30m"`, `"2h"`, `"3d"`, `"1w"`,
 * `"1h30m"`, or `"2 hours"` into a local wake timestamp. Day and week
 * components advance calendar days (matching `wakeTime` across DST); hour and
 * minute components add elapsed time. Returns null on invalid input.
 */
export function parseSnoozeDuration(raw: string, now: number): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const partRe = /(\d+)\s*([a-z]+)/g;
  let cursor = 0;
  let days = 0;
  let elapsedMs = 0;
  const seen = new Set<string>();
  for (const match of trimmed.matchAll(partRe)) {
    const gap = trimmed.slice(cursor, match.index);
    if (gap && !/^[\s,]+$/.test(gap)) return null;
    const amount = Number(match[1]);
    const unit = DURATION_UNITS.get(match[2]!);
    if (!unit || !Number.isSafeInteger(amount) || amount <= 0) return null;
    if (seen.has(unit)) return null;
    seen.add(unit);
    if (unit === "weeks") days += amount * 7;
    else if (unit === "days") days += amount;
    else if (unit === "hours") elapsedMs += amount * HOUR_MS;
    else elapsedMs += amount * MINUTE_MS;
    cursor = match.index + match[0].length;
  }
  if (seen.size === 0 || cursor !== trimmed.length) return null;
  const date = new Date(now);
  if (days > 0) date.setDate(date.getDate() + days);
  const target = date.getTime() + elapsedMs;
  return Number.isFinite(target) && target > now ? target : null;
}

function validCalendarDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date | null {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  )
    return null;
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute ||
    date.getSeconds() !== second
  )
    return null;
  return date;
}

function validUtcCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Parses an ISO 8601 date (`YYYY-MM-DD`, waking at 9:00 AM local time) or
 * ISO datetime (local without offset, or with `Z` / `±HH:MM` offset) into
 * epoch ms. Returns null when the input is malformed or not a real date.
 */
export function parseSnoozeUntil(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const date = validCalendarDate(
      Number(dateOnly[1]),
      Number(dateOnly[2]),
      Number(dateOnly[3]),
      9,
      0,
      0,
    );
    return date ? date.getTime() : null;
  }
  const localDateTime =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (localDateTime) {
    const date = validCalendarDate(
      Number(localDateTime[1]),
      Number(localDateTime[2]),
      Number(localDateTime[3]),
      Number(localDateTime[4]),
      Number(localDateTime[5]),
      localDateTime[6] ? Number(localDateTime[6]) : 0,
    );
    return date ? date.getTime() : null;
  }
  const zonedIso =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})$/i.exec(
      trimmed,
    );
  if (!zonedIso) return null;
  if (
    !validUtcCalendarDate(
      Number(zonedIso[1]),
      Number(zonedIso[2]),
      Number(zonedIso[3]),
    )
  )
    return null;
  const hour = Number(zonedIso[4]);
  const minute = Number(zonedIso[5]);
  const second = zonedIso[6] ? Number(zonedIso[6]) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const normalized = trimmed.includes(" ")
    ? trimmed.replace(" ", "T")
    : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

const presetSlug = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

/**
 * Finds a configured snooze preset by `"default"`, ID, or display label
 * (case-insensitive, allowing spaces or hyphens interchangeably).
 */
export function findSnoozePreset(
  prefs: SnoozePrefs,
  query: string,
): SnoozePreset | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  if (needle === "default") return defaultPreset(prefs);
  const slug = presetSlug(needle);
  return (
    prefs.presets.find((preset) => preset.id.toLowerCase() === needle) ??
    prefs.presets.find(
      (preset) => presetLabel(preset).toLowerCase() === needle,
    ) ??
    prefs.presets.find(
      (preset) =>
        presetSlug(preset.id) === slug ||
        presetSlug(presetLabel(preset)) === slug,
    ) ??
    null
  );
}

export type SnoozeTargetInput = {
  readonly until?: string;
  readonly duration?: string;
  readonly preset?: string;
  readonly onUpdate?: boolean;
  readonly wakeOnEvents?: boolean;
};

export type ResolvedSnoozeTarget =
  | {
      readonly ok: true;
      readonly until: number | null;
      readonly events: boolean;
      readonly preset?: SnoozePreset;
    }
  | { readonly ok: false; readonly message: string };

/**
 * Resolves a CLI snooze request into a validated wake time and
 * wake-on-events choice. When no timing field is supplied, uses the user's
 * default snooze preset.
 */
export function resolveSnoozeTarget(
  input: SnoozeTargetInput,
  prefs: SnoozePrefs,
  now: number,
): ResolvedSnoozeTarget {
  const chosen = [
    input.until !== undefined ? "until" : null,
    input.duration !== undefined ? "duration" : null,
    input.preset !== undefined ? "preset" : null,
    input.onUpdate === true ? "onUpdate" : null,
  ].filter((kind): kind is string => kind !== null);

  if (chosen.length > 1) {
    return {
      ok: false,
      message: "Choose at most one of until, duration, preset, or onUpdate.",
    };
  }

  let until: number | null;
  let defaultEvents: boolean;
  let matchedPreset: SnoozePreset | undefined;

  if (input.onUpdate === true) {
    until = null;
    defaultEvents = true;
  } else if (input.duration !== undefined) {
    const parsed = parseSnoozeDuration(input.duration, now);
    if (parsed === null) {
      return {
        ok: false,
        message: `Could not parse duration "${input.duration}". Use values like 30m, 2h, 3d, 1w, or 1h30m.`,
      };
    }
    until = parsed;
    defaultEvents = defaultWakeOnEvents("duration");
  } else if (input.until !== undefined) {
    const parsed = parseSnoozeUntil(input.until);
    if (parsed === null) {
      return {
        ok: false,
        message: `Could not parse until "${input.until}". Use an ISO date (YYYY-MM-DD) or ISO datetime (YYYY-MM-DDTHH:MM:SSZ).`,
      };
    }
    until = parsed;
    defaultEvents = defaultWakeOnEvents("date");
  } else {
    const preset =
      input.preset !== undefined
        ? findSnoozePreset(prefs, input.preset)
        : defaultPreset(prefs);
    if (!preset) {
      const available = prefs.presets
        .map((p) => `${p.id} (${presetLabel(p)})`)
        .join(", ");
      return {
        ok: false,
        message: `Unknown snooze preset "${input.preset}". Available presets: ${available}.`,
      };
    }
    const when = presetWhen(preset, now);
    until = when.until;
    defaultEvents = when.events;
    matchedPreset = preset;
  }

  if (until === null && input.wakeOnEvents === false) {
    return {
      ok: false,
      message: "An On update snooze has no wake time and must wake on events.",
    };
  }

  if (until !== null && until <= now) {
    return { ok: false, message: "Pick a time in the future." };
  }
  if (until !== null && until > now + MAX_SNOOZE_MS) {
    return { ok: false, message: "Pick a time in the next year." };
  }

  const events = until === null ? true : (input.wakeOnEvents ?? defaultEvents);
  return {
    ok: true,
    until,
    events,
    ...(matchedPreset ? { preset: matchedPreset } : {}),
  };
}

/** Validates and normalizes an optional snooze reason note. */
export function validateSnoozeReason(
  raw: string | undefined,
):
  | { readonly ok: true; readonly reason: string | undefined }
  | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, reason: undefined };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, reason: undefined };
  if (trimmed.length > MAX_SNOOZE_REASON) {
    return {
      ok: false,
      message: `Snooze reason must be at most ${MAX_SNOOZE_REASON} characters.`,
    };
  }
  return { ok: true, reason: trimmed };
}
