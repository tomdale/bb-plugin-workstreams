import { describe, expect, it } from "vitest";
import {
  DEFAULT_SNOOZE_PREFS,
  MAX_SNOOZE_MS,
  MAX_SNOOZE_PRESETS,
  MAX_SNOOZE_REASON,
  applySnoozePrefsPatch,
  describeWake,
  findSnoozePreset,
  isSnoozed,
  parseSnoozeDuration,
  parseSnoozePrefs,
  parseSnoozeUntil,
  presetWhen,
  presetLabel,
  resolveSnoozeTarget,
  ruleLabel,
  shortWake,
  snoozeChoices,
  snoozePrefsPatchSchema,
  snoozeRuleSchema,
  validateSnoozeReason,
  wakeTime,
  type SnoozeDay,
  type SnoozeRule,
} from "../../src/domain/snooze.ts";

// Local-time dates, so the tests hold in any time zone.
const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();
// Wednesday, Sept 30, 2026, 2:15 PM.
const wednesday = at(2026, 9, 30, 14, 15);
const time = (day: SnoozeDay, hour: number, minute = 0): SnoozeRule => ({
  kind: "time",
  day,
  hour,
  minute,
});

describe("wakeTime", () => {
  it("adds minutes and hours as elapsed time", () => {
    const minutes = { kind: "duration", amount: 30, unit: "minutes" } as const;
    const hours = { kind: "duration", amount: 3, unit: "hours" } as const;
    expect(wakeTime(minutes, wednesday)).toBe(at(2026, 9, 30, 14, 45));
    expect(wakeTime(hours, wednesday)).toBe(at(2026, 9, 30, 17, 15));
  });

  it("lands days on the same clock time, across a month end", () => {
    const days = { kind: "duration", amount: 2, unit: "days" } as const;
    expect(wakeTime(days, wednesday)).toBe(at(2026, 10, 2, 14, 15));
  });

  it("wakes today until the time passes, then tomorrow", () => {
    expect(wakeTime(time("today", 18), wednesday)).toBe(at(2026, 9, 30, 18));
    expect(wakeTime(time("today", 14, 15), wednesday)).toBe(
      at(2026, 10, 1, 14, 15),
    );
    expect(wakeTime(time("today", 9), wednesday)).toBe(at(2026, 10, 1, 9));
  });

  it("wakes tomorrow at its time, even across a month end", () => {
    expect(wakeTime(time("tomorrow", 9), wednesday)).toBe(at(2026, 10, 1, 9));
    expect(wakeTime(time("tomorrow", 7, 30), wednesday)).toBe(
      at(2026, 10, 1, 7, 30),
    );
  });

  it("wakes on the coming weekday, never today", () => {
    expect(wakeTime(time("monday", 9), wednesday)).toBe(at(2026, 10, 5, 9));
    const monday = at(2026, 10, 5, 8);
    expect(wakeTime(time("monday", 9), monday)).toBe(at(2026, 10, 12, 9));
    const sunday = at(2026, 10, 4, 20);
    expect(wakeTime(time("monday", 9), sunday)).toBe(at(2026, 10, 5, 9));
    expect(wakeTime(time("saturday", 9), wednesday)).toBe(at(2026, 10, 3, 9));
    expect(wakeTime(time("saturday", 9), at(2026, 10, 3, 8))).toBe(
      at(2026, 10, 10, 9),
    );
  });

  it("wakes the next workday, skipping the weekend", () => {
    const workday = time("workday", 9);
    expect(wakeTime(workday, wednesday)).toBe(at(2026, 10, 1, 9));
    expect(wakeTime(workday, at(2026, 10, 2, 8))).toBe(at(2026, 10, 5, 9));
    expect(wakeTime(workday, at(2026, 10, 3, 8))).toBe(at(2026, 10, 5, 9));
    expect(wakeTime(workday, at(2026, 10, 4, 8))).toBe(at(2026, 10, 5, 9));
  });

  it("has no time for an activity snooze", () => {
    expect(wakeTime({ kind: "activity" }, wednesday)).toBeNull();
  });
});

describe("isSnoozed", () => {
  it("holds a timed snooze until its time", () => {
    const snooze = { until: 5_000, attentionAt: 1_000, at: 1_000 };
    expect(isSnoozed(snooze, 4_999)).toBe(true);
    expect(isSnoozed(snooze, 5_000)).toBe(false);
  });

  it("holds an On update snooze until the server ends it", () => {
    const snooze = { until: null, attentionAt: 1_000, at: 1_000 };
    expect(isSnoozed(snooze, 9_999_999)).toBe(true);
  });

  it("is false with no snooze", () => {
    expect(isSnoozed(undefined, 0)).toBe(false);
  });
});

describe("rules", () => {
  it("keeps durations inside the snooze window", () => {
    const days = (amount: number) =>
      snoozeRuleSchema.safeParse({ kind: "duration", amount, unit: "days" })
        .success;
    expect(days(365)).toBe(true);
    expect(days(366)).toBe(false);
    expect(days(0)).toBe(false);
    expect(snoozeRuleSchema.safeParse({ ...time("today", 24) }).success).toBe(
      false,
    );
  });

  it("labels a rule by what it does", () => {
    expect(ruleLabel({ kind: "duration", amount: 1, unit: "hours" })).toBe(
      "1 hour",
    );
    expect(ruleLabel({ kind: "duration", amount: 30, unit: "minutes" })).toBe(
      "30 minutes",
    );
    expect(ruleLabel(time("tomorrow", 9))).toMatch(/^Tomorrow at 9/);
    expect(ruleLabel(time("workday", 9))).toMatch(/^Next workday at 9/);
    expect(ruleLabel(time("monday", 13, 30))).toMatch(/^Monday at 1:30/);
    expect(ruleLabel({ kind: "activity" })).toBe("On update");
  });

  it("prefers a preset's own label", () => {
    const rule = time("tomorrow", 9);
    expect(presetLabel({ id: "a", label: "Tomorrow morning", rule })).toBe(
      "Tomorrow morning",
    );
    expect(presetLabel({ id: "a", label: "", rule })).toBe(ruleLabel(rule));
  });
});

describe("preferences", () => {
  const preset = (id: string, rule: SnoozeRule = { kind: "activity" }) => ({
    id,
    label: "",
    rule,
  });

  it("starts with the presets the menus always offered", () => {
    expect(parseSnoozePrefs(null)).toEqual(DEFAULT_SNOOZE_PREFS);
    expect(DEFAULT_SNOOZE_PREFS.presets.map((p) => p.id)).toEqual([
      "1h",
      "tomorrow",
      "next-week",
      "activity",
    ]);
    expect(DEFAULT_SNOOZE_PREFS.default).toBe("tomorrow");
  });

  it("repairs stored presets that don't fit", () => {
    const prefs = parseSnoozePrefs({
      presets: [
        preset("a"),
        { id: "bad", label: "", rule: { kind: "someday" } },
        preset("a"),
        ...["b", "c", "d", "e", "f", "g"].map((id) => preset(id)),
      ],
      default: "gone",
    });
    // Invalid and duplicate presets dropped, cut to the limit, and the
    // default moved to the first.
    expect(prefs.presets.map((p) => p.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
    expect(prefs.default).toBe("a");
    expect(parseSnoozePrefs({ presets: [], default: "a" })).toEqual(
      DEFAULT_SNOOZE_PREFS,
    );
    // A missing or overlong label is fixed rather than costing the preset.
    expect(
      parseSnoozePrefs({
        presets: [
          { id: "a", rule: { kind: "activity" } },
          { id: "b", label: ` ${"x".repeat(50)}`, rule: { kind: "activity" } },
        ],
        default: "b",
      }),
    ).toEqual({
      presets: [
        { id: "a", label: "", rule: { kind: "activity" }, wakeOnEvents: true },
        {
          id: "b",
          label: "x".repeat(40),
          rule: { kind: "activity" },
          wakeOnEvents: true,
        },
      ],
      default: "b",
      events: DEFAULT_SNOOZE_PREFS.events,
    });
  });

  it("gives each preset a wake-on-events choice, by its rule unless set", () => {
    const prefs = parseSnoozePrefs({
      presets: [
        { id: "a", rule: { kind: "duration", amount: 1, unit: "hours" } },
        { id: "b", rule: time("tomorrow", 9) },
        { id: "c", rule: time("tomorrow", 9), wakeOnEvents: true },
        {
          id: "d",
          rule: { kind: "duration", amount: 1, unit: "hours" },
          wakeOnEvents: false,
        },
        { id: "e", rule: { kind: "activity" }, wakeOnEvents: false },
      ],
      default: "a",
    });
    expect(prefs.presets.map((p) => [p.id, p.wakeOnEvents])).toEqual([
      ["a", true],
      ["b", false],
      ["c", true],
      ["d", false],
      ["e", true],
    ]);
    expect(presetWhen(prefs.presets[0]!, wednesday)).toEqual({
      until: at(2026, 9, 30, 15, 15),
      events: true,
    });
    expect(presetWhen(prefs.presets[4]!, wednesday)).toEqual({
      until: null,
      events: true,
    });
  });

  it("turns every wake event on unless stored off", () => {
    const prefs = parseSnoozePrefs({
      presets: [preset("a")],
      default: "a",
      events: { complete: false, blocked: "yes" },
    });
    expect(prefs.events.complete).toBe(false);
    expect(prefs.events.blocked).toBe(true);
    expect(prefs.events["checks-failed"]).toBe(true);
    // A change names only the events it turns on or off.
    const changed = applySnoozePrefsPatch(prefs, { events: { failed: false } });
    expect(changed.events.complete).toBe(false);
    expect(changed.events.failed).toBe(false);
    expect(
      snoozePrefsPatchSchema.safeParse({ events: { someday: true } }).success,
    ).toBe(false);
  });

  it("turns settings from before presets into the presets they showed", () => {
    const prefs = parseSnoozePrefs({
      default: "3h",
      quick: ["activity", "weekend"],
      morningHour: 7,
    });
    // The hover menu's choices plus the click default, in the old menu order.
    expect(prefs.presets.map((p) => [p.id, presetLabel(p)])).toEqual([
      ["3h", "3 hours"],
      ["weekend", "This weekend"],
      ["activity", "On update"],
    ]);
    expect(prefs.presets[1]!.rule).toEqual(time("saturday", 7));
    expect(prefs.default).toBe("3h");
    expect(parseSnoozePrefs({ default: "next-week" }).presets).toHaveLength(4);
  });

  it("rejects a change that would leave no presets or too many", () => {
    const list = (n: number) =>
      Array.from({ length: n }, (_, i) => preset(`p${i}`));
    expect(snoozePrefsPatchSchema.safeParse({ presets: [] }).success).toBe(
      false,
    );
    expect(
      snoozePrefsPatchSchema.safeParse({ presets: list(MAX_SNOOZE_PRESETS) })
        .success,
    ).toBe(true);
    expect(
      snoozePrefsPatchSchema.safeParse({
        presets: list(MAX_SNOOZE_PRESETS + 1),
      }).success,
    ).toBe(false);
    expect(
      snoozePrefsPatchSchema.safeParse({ presets: [preset("x"), preset("x")] })
        .success,
    ).toBe(false);
  });

  it("resolves every preset at the moment of choosing, in order", () => {
    const choices = snoozeChoices(DEFAULT_SNOOZE_PREFS.presets, wednesday);
    expect(choices.map((c) => [c.label, c.until, c.events])).toEqual([
      ["1 hour", at(2026, 9, 30, 15, 15), true],
      ["Tomorrow morning", at(2026, 10, 1, 9), false],
      ["Next week", at(2026, 10, 5, 9), false],
      ["On update", null, true],
    ]);
    expect(choices.at(-1)!.hint).toBe("");
  });

  it("says a timed snooze that wakes on events may end sooner", () => {
    expect(describeWake(null, wednesday)).toBe("until there's an update");
    expect(describeWake(at(2026, 9, 30, 17), wednesday, true)).toMatch(
      /^until 5 PM or an update$/,
    );
  });

  it("labels rows compactly", () => {
    expect(shortWake(null, wednesday)).toBe("On update");
    expect(shortWake(at(2026, 10, 1, 9), wednesday)).toBe("Tomorrow");
  });
});

describe("CLI and tool snooze parsing", () => {
  it("parses relative durations including compound units and weeks", () => {
    expect(parseSnoozeDuration("30m", wednesday)).toBe(at(2026, 9, 30, 14, 45));
    expect(parseSnoozeDuration("2h", wednesday)).toBe(at(2026, 9, 30, 16, 15));
    expect(parseSnoozeDuration("1h30m", wednesday)).toBe(
      at(2026, 9, 30, 15, 45),
    );
    expect(parseSnoozeDuration("2 days", wednesday)).toBe(
      at(2026, 10, 2, 14, 15),
    );
    expect(parseSnoozeDuration("1w", wednesday)).toBe(at(2026, 10, 7, 14, 15));
    expect(parseSnoozeDuration("1 week, 2 hours", wednesday)).toBe(
      at(2026, 10, 7, 16, 15),
    );
    expect(parseSnoozeDuration("", wednesday)).toBeNull();
    expect(parseSnoozeDuration("0m", wednesday)).toBeNull();
    expect(parseSnoozeDuration("-2h", wednesday)).toBeNull();
    expect(parseSnoozeDuration("1h 2h", wednesday)).toBeNull();
    expect(parseSnoozeDuration("soon", wednesday)).toBeNull();
    expect(parseSnoozeDuration("2constructor", wednesday)).toBeNull();
    expect(parseSnoozeDuration("1toString", wednesday)).toBeNull();
    expect(parseSnoozeDuration("1valueOf", wednesday)).toBeNull();
  });

  it("parses ISO dates at 9 AM local time and rejects invalid calendar dates and DST gaps", () => {
    expect(parseSnoozeUntil("2026-10-05")).toBe(at(2026, 10, 5, 9, 0));
    expect(parseSnoozeUntil("2026-10-05T13:30")).toBe(at(2026, 10, 5, 13, 30));
    expect(parseSnoozeUntil("2026-10-05 13:30:15")).toBe(
      new Date(2026, 9, 5, 13, 30, 15).getTime(),
    );
    expect(parseSnoozeUntil("2026-10-05T16:00:00Z")).toBe(
      Date.parse("2026-10-05T16:00:00Z"),
    );
    expect(parseSnoozeUntil("2026-02-30")).toBeNull();
    expect(parseSnoozeUntil("2026-02-30T09:00:00Z")).toBeNull();
    expect(parseSnoozeUntil("2026-10-05T25:00")).toBeNull();
    expect(parseSnoozeUntil("next monday")).toBeNull();
    // If the host timezone observes DST, a nonexistent spring-forward wall time is rejected.
    const springGap = new Date(2027, 2, 14, 2, 30, 0, 0);
    if (springGap.getHours() !== 2) {
      expect(parseSnoozeUntil("2027-03-14T02:30")).toBeNull();
    }
  });

  it("matches presets by default, id, or display label", () => {
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "default")?.id).toBe(
      "tomorrow",
    );
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "next-week")?.id).toBe(
      "next-week",
    );
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "Next week")?.id).toBe(
      "next-week",
    );
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "1 hour")?.id).toBe("1h");
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "On update")?.id).toBe(
      "activity",
    );
    expect(findSnoozePreset(DEFAULT_SNOOZE_PREFS, "someday")).toBeNull();
  });

  it("resolves snooze targets with correct wake-on-events defaults and bounds", () => {
    expect(resolveSnoozeTarget({}, DEFAULT_SNOOZE_PREFS, wednesday)).toEqual({
      ok: true,
      until: at(2026, 10, 1, 9, 0),
      events: false,
      preset: DEFAULT_SNOOZE_PREFS.presets[1],
    });
    expect(
      resolveSnoozeTarget({ duration: "2h" }, DEFAULT_SNOOZE_PREFS, wednesday),
    ).toEqual({
      ok: true,
      until: at(2026, 9, 30, 16, 15),
      events: true,
    });
    expect(
      resolveSnoozeTarget(
        { duration: "2h", wakeOnEvents: false },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toEqual({
      ok: true,
      until: at(2026, 9, 30, 16, 15),
      events: false,
    });
    expect(
      resolveSnoozeTarget(
        { until: "2026-10-05" },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toEqual({
      ok: true,
      until: at(2026, 10, 5, 9, 0),
      events: false,
    });
    expect(
      resolveSnoozeTarget(
        { until: "2026-10-05", wakeOnEvents: true },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toEqual({
      ok: true,
      until: at(2026, 10, 5, 9, 0),
      events: true,
    });
    expect(
      resolveSnoozeTarget({ onUpdate: true }, DEFAULT_SNOOZE_PREFS, wednesday),
    ).toEqual({
      ok: true,
      until: null,
      events: true,
    });
    expect(
      resolveSnoozeTarget(
        { onUpdate: true, wakeOnEvents: false },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toMatchObject({ ok: false });
    expect(
      resolveSnoozeTarget(
        { preset: "activity", wakeOnEvents: false },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toMatchObject({ ok: false });
    expect(
      resolveSnoozeTarget(
        { duration: "2h", until: "2026-10-05" },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toMatchObject({ ok: false });
    expect(
      resolveSnoozeTarget(
        { until: "2026-09-29" },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toEqual({ ok: false, message: "Pick a time in the future." });
    expect(
      resolveSnoozeTarget(
        { duration: `${Math.ceil(MAX_SNOOZE_MS / 86_400_000) + 1}d` },
        DEFAULT_SNOOZE_PREFS,
        wednesday,
      ),
    ).toEqual({ ok: false, message: "Pick a time in the next year." });
  });

  it("validates and trims optional snooze reasons", () => {
    expect(validateSnoozeReason(undefined)).toEqual({
      ok: true,
      reason: undefined,
    });
    expect(validateSnoozeReason("   ")).toEqual({
      ok: true,
      reason: undefined,
    });
    expect(validateSnoozeReason("  Reviewer OOO  ")).toEqual({
      ok: true,
      reason: "Reviewer OOO",
    });
    expect(
      validateSnoozeReason("x".repeat(MAX_SNOOZE_REASON + 1)),
    ).toMatchObject({ ok: false });
  });
});
