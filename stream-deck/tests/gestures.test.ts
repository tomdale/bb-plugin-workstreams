import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DialPressTracker,
  FlashManager,
  LONG_PRESS_MS,
} from "../src/gestures.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("DialPressTracker", () => {
  it("fires short press on quick dialDown + dialUp", () => {
    vi.useFakeTimers();
    const tracker = new DialPressTracker();
    const onShort = vi.fn();
    const onLong = vi.fn();

    tracker.down("d1", onLong);
    vi.advanceTimersByTime(LONG_PRESS_MS - 50);
    tracker.up("d1", onShort);

    expect(onShort).toHaveBeenCalledTimes(1);
    expect(onLong).not.toHaveBeenCalled();

    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLong).not.toHaveBeenCalled();
  });

  it("fires long press immediately at threshold and suppresses short press on release", () => {
    vi.useFakeTimers();
    const tracker = new DialPressTracker();
    const onShort = vi.fn();
    const onLong = vi.fn();

    tracker.down("d1", onLong);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLong).toHaveBeenCalledTimes(1);

    tracker.up("d1", onShort);
    expect(onShort).not.toHaveBeenCalled();
  });

  it("suppresses both short press and long press when push-and-rotate occurs", () => {
    vi.useFakeTimers();
    const tracker = new DialPressTracker();
    const onShort = vi.fn();
    const onLong = vi.fn();

    tracker.down("d1", onLong);
    expect(tracker.rotate("d1", true)).toBe(true);
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    tracker.up("d1", onShort);

    expect(onLong).not.toHaveBeenCalled();
    expect(onShort).not.toHaveBeenCalled();
  });

  it("returns false for ordinary rotation without press", () => {
    const tracker = new DialPressTracker();
    expect(tracker.rotate("d1", false)).toBe(false);
  });
});

describe("FlashManager", () => {
  it("shows a flash and clears it after the timeout", () => {
    vi.useFakeTimers();
    const flashes = new FlashManager();
    const redraw = vi.fn();

    flashes.show("d1", "Snoozed · 1 hour", "ok", redraw, 1_000);
    expect(flashes.get("d1")).toEqual({ text: "Snoozed · 1 hour", tone: "ok" });
    expect(redraw).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_000);
    expect(flashes.get("d1")).toBeNull();
    expect(redraw).toHaveBeenCalledTimes(2);
  });
});
