import { describe, expect, it } from "vitest";
import {
  ARRIVAL_STALE_HOURS,
  isArrivalEnabled,
  mergePrefs,
  parsePrefs,
  prefsPatchSchema,
} from "../../src/domain/prefs.ts";
import type { ThreadArrival } from "../../src/domain/arrival.ts";

const KINDS: ThreadArrival["kind"][] = ["unseen", "unsnoozed", "stale-active"];

describe("arrival preferences", () => {
  it("defaults every arrival notice on with a 24 hour stale threshold", () => {
    expect(ARRIVAL_STALE_HOURS).toEqual({ min: 1, max: 168, fallback: 24 });
    expect(parsePrefs({}).arrivals).toEqual({
      enabled: true,
      unseen: true,
      unsnoozed: true,
      staleActive: true,
      staleHours: 24,
    });
  });

  it("keeps valid stored values", () => {
    expect(
      parsePrefs({
        arrivals: {
          enabled: false,
          unseen: false,
          unsnoozed: false,
          staleActive: false,
          staleHours: 72,
        },
      }).arrivals,
    ).toEqual({
      enabled: false,
      unseen: false,
      unsnoozed: false,
      staleActive: false,
      staleHours: 72,
    });
  });

  it("falls back field by field without resetting valid neighbors", () => {
    expect(
      parsePrefs({
        arrivals: {
          enabled: "yes",
          unseen: false,
          unsnoozed: 1,
          staleActive: null,
          staleHours: "soon",
        },
      }).arrivals,
    ).toEqual({
      enabled: true,
      unseen: false,
      unsnoozed: true,
      staleActive: true,
      staleHours: 24,
    });
    expect(parsePrefs({ arrivals: "broken" }).arrivals.staleHours).toBe(24);
  });

  it("clamps stale hours and falls back for non-integers", () => {
    const hours = (staleHours: unknown) =>
      parsePrefs({ arrivals: { staleHours } }).arrivals.staleHours;
    expect(hours(0)).toBe(1);
    expect(hours(-5)).toBe(1);
    expect(hours(1000)).toBe(168);
    expect(hours(168)).toBe(168);
    expect(hours(1)).toBe(1);
    expect(hours(1.5)).toBe(24);
    expect(hours(Number.NaN)).toBe(24);
  });

  it("validates patches strictly and clamps merged values", () => {
    expect(
      prefsPatchSchema.safeParse({ arrivals: { staleHours: 12 } }).success,
    ).toBe(true);
    expect(
      prefsPatchSchema.safeParse({ arrivals: { staleHours: "12" } }).success,
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ arrivals: { unknown: true } }).success,
    ).toBe(false);
    const merged = mergePrefs(parsePrefs({}), {
      arrivals: { unseen: false, staleHours: 500 },
    });
    expect(merged.arrivals).toMatchObject({
      enabled: true,
      unseen: false,
      staleHours: 168,
    });
  });

  it("enables a kind only when the master switch and its own toggle are on", () => {
    const prefs = parsePrefs({});
    for (const kind of KINDS) expect(isArrivalEnabled(prefs, kind)).toBe(true);

    const off = mergePrefs(prefs, { arrivals: { enabled: false } });
    for (const kind of KINDS) expect(isArrivalEnabled(off, kind)).toBe(false);

    const perKind = {
      unseen: "unseen",
      unsnoozed: "unsnoozed",
      "stale-active": "staleActive",
    } as const;
    for (const kind of KINDS) {
      const without = mergePrefs(prefs, {
        arrivals: { [perKind[kind]]: false },
      });
      expect(isArrivalEnabled(without, kind)).toBe(false);
      for (const other of KINDS.filter((k) => k !== kind))
        expect(isArrivalEnabled(without, other)).toBe(true);
    }
  });
});
