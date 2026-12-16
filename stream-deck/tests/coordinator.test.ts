import { describe, expect, it, vi } from "vitest";
import type { StreamDeckSnapshot } from "../../src/domain/streamDeck.ts";
import { buildTriageChoices, resolveTriageTarget } from "../src/triage.ts";
import {
  DeckCoordinator,
  filteredSnapshotThreads,
  stepFilter,
  UNDO_WINDOW_MS,
} from "../src/coordinator.ts";

const makeSnapshot = (
  overrides: Partial<StreamDeckSnapshot> = {},
): StreamDeckSnapshot => ({
  protocol: 3,
  rows: [
    {
      id: "thr_blocked",
      title: "Fix broken deploy",
      workstream: { name: "Infra", color: "#9ec5ff" },
      mark: "blocked",
      unread: true,
      onYou: true,
    },
    {
      id: "thr_read",
      title: "Review docs",
      workstream: null,
      mark: null,
      unread: false,
      onYou: false,
    },
  ],
  more: [
    {
      id: "thr_unread",
      title: "Investigate test flake",
      workstream: null,
      mark: "complete",
      unread: true,
      onYou: false,
    },
  ],
  viewing: {
    id: "thr_open",
    title: "Open thread in BB",
    workstream: { name: "Workstreams", color: "#a5b4fc" },
    mark: null,
    unread: false,
    onYou: false,
    snoozed: false,
    running: false,
  },
  snoozed: [
    {
      id: "thr_snoozed",
      title: "Follow up tomorrow",
      workstream: null,
      wake: "Tomorrow",
      reason: "Waiting on CI",
    },
  ],
  snoozePresets: [
    {
      id: "1h",
      label: "1 hour",
      hint: "3:00 PM",
      activity: false,
      events: true,
    },
    {
      id: "tomorrow",
      label: "Tomorrow morning",
      hint: "Tomorrow 9 AM",
      activity: false,
      events: false,
    },
    {
      id: "activity",
      label: "On update",
      hint: "",
      activity: true,
      events: true,
    },
  ],
  defaultSnoozePresetId: "tomorrow",
  counts: {
    blocked: 1,
    needsInput: 0,
    failed: 0,
    unread: 2,
    running: 0,
    snoozed: 1,
    total: 3,
  },
  ...overrides,
});

describe("DeckCoordinator", () => {
  it("syncs filter and selection across dials on the same device", () => {
    const coordinator = new DeckCoordinator();
    const listener = vi.fn();
    const unsub = coordinator.subscribe("dev_1", listener);

    expect(stepFilter("all", 1)).toBe("on-you");
    expect(stepFilter("all", -1)).toBe("unread");

    expect(coordinator.cycleFilter("dev_1", 1)).toBe("on-you");
    expect(coordinator.state("dev_1").filter).toBe("on-you");
    expect(listener).toHaveBeenCalledTimes(1);

    coordinator.setSelection("dev_1", {
      id: "thr_blocked",
      source: "up-next",
      position: 1,
      total: 1,
    });
    expect(coordinator.state("dev_1").selection?.id).toBe("thr_blocked");
    expect(listener).toHaveBeenCalledTimes(2);

    // Other devices stay isolated.
    expect(coordinator.state("dev_2").filter).toBe("all");
    expect(coordinator.state("dev_2").selection).toBeNull();

    coordinator.resetHome("dev_1");
    expect(coordinator.state("dev_1")).toMatchObject({
      filter: "all",
      selection: null,
    });
    unsub();
  });

  it("tracks undoable mutations within the undo window", () => {
    let now = 1_000;
    const coordinator = new DeckCoordinator(() => now);
    coordinator.recordMutation("dev_1", {
      kind: "snooze",
      threadId: "thr_open",
      title: "Open thread",
      label: "1 hour",
    });
    expect(coordinator.pendingUndo("dev_1")?.threadId).toBe("thr_open");

    now += UNDO_WINDOW_MS + 1;
    expect(coordinator.pendingUndo("dev_1")).toBeNull();
  });

  it("filters snapshot threads for All, On You, and Unread", () => {
    const snap = makeSnapshot();
    expect(filteredSnapshotThreads(snap, "all").map((t) => t.id)).toEqual([
      "thr_blocked",
      "thr_read",
      "thr_unread",
    ]);
    expect(filteredSnapshotThreads(snap, "on-you").map((t) => t.id)).toEqual([
      "thr_blocked",
    ]);
    expect(filteredSnapshotThreads(snap, "unread").map((t) => t.id)).toEqual([
      "thr_blocked",
      "thr_unread",
    ]);
  });
});

describe("Thread Triage target and choices", () => {
  it("follows dial selection while browsing, respects preferViewing, and falls back to open or top Up Next", () => {
    const snap = makeSnapshot();
    const browsing = {
      id: "thr_blocked",
      source: "up-next" as const,
      position: 1,
      total: 3,
    };

    expect(resolveTriageTarget(snap, browsing, false)).toMatchObject({
      id: "thr_blocked",
      badge: "UP NEXT #1",
    });
    expect(resolveTriageTarget(snap, browsing, true)).toMatchObject({
      id: "thr_open",
      badge: "OPEN",
    });
    expect(resolveTriageTarget(snap, null, false)).toMatchObject({
      id: "thr_open",
      badge: "OPEN",
    });
    expect(
      resolveTriageTarget(makeSnapshot({ viewing: null }), null, false),
    ).toMatchObject({
      id: "thr_blocked",
      badge: "UP NEXT #1",
    });
  });

  it("includes Unsnooze for snoozed targets and honors wake-on-events overrides", () => {
    const snap = makeSnapshot();
    const openTarget = resolveTriageTarget(snap, null, false)!;
    const openChoices = buildTriageChoices(snap, openTarget, {
      tomorrow: true,
    });
    expect(openChoices.map((c) => c.id)).toEqual([
      "1h",
      "tomorrow",
      "activity",
      "archive",
    ]);
    expect(openChoices[1]).toMatchObject({ kind: "snooze", events: true });

    const snoozedTarget = resolveTriageTarget(
      snap,
      { id: "thr_snoozed", source: "snoozed", position: 1, total: 1 },
      false,
    )!;
    const snoozedChoices = buildTriageChoices(snap, snoozedTarget, {});
    expect(snoozedChoices[0]).toMatchObject({ kind: "unsnooze" });
    expect(snoozedChoices[snoozedChoices.length - 1]).toMatchObject({
      kind: "archive",
    });
  });
});
