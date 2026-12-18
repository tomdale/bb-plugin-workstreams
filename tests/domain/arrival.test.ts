import { describe, expect, it } from "vitest";
import {
  ARRIVAL_DWELL_MS,
  STALE_RESURFACE_MS,
  deriveUnseenOrigin,
  formatArrivalParts,
  formatArrivalSidebarCue,
  formatArrivalText,
  shouldReplaceArrival,
  type ThreadArrival,
} from "../../src/domain/arrival.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;

describe("deriveUnseenOrigin", () => {
  it("classifies forks, plugins, parent/sender threads, and generic background spawns", () => {
    expect(deriveUnseenOrigin({})).toEqual({ kind: "background" });
    expect(
      deriveUnseenOrigin({
        originPluginId: "automations",
        automationName: "Slack PR monitor",
      }),
    ).toEqual({ kind: "automation", name: "Slack PR monitor" });
    expect(deriveUnseenOrigin({ originPluginId: "automations" })).toEqual({
      kind: "automation",
    });
    expect(deriveUnseenOrigin({ originPluginId: "workflows" })).toEqual({
      kind: "workflow",
    });
    expect(deriveUnseenOrigin({ originPluginId: "subagents" })).toEqual({
      kind: "subagent",
    });
    expect(
      deriveUnseenOrigin({
        originKind: "fork",
        sourceThreadId: "thr_src",
        resolveThreadTitle: () => "Automations cleanup",
      }),
    ).toEqual({
      kind: "fork",
      threadId: "thr_src",
      title: "Automations cleanup",
    });
    expect(
      deriveUnseenOrigin({
        senderThreadId: "thr_parent",
        resolveThreadTitle: () => "Nightly health monitor",
      }),
    ).toEqual({
      kind: "thread",
      threadId: "thr_parent",
      title: "Nightly health monitor",
    });
  });
});

describe("shouldReplaceArrival", () => {
  const unseen: ThreadArrival = {
    kind: "unseen",
    at: NOW - 10 * MINUTE,
    origin: { kind: "background" },
  };
  const unsnoozed: ThreadArrival = {
    kind: "unsnoozed",
    at: NOW - 5 * MINUTE,
    snoozedAt: NOW - 2 * DAY,
    trigger: "timer",
  };
  const stale: ThreadArrival = {
    kind: "stale-active",
    at: NOW - 2 * MINUTE,
    lastViewedAt: NOW - 5 * DAY,
  };

  it("enforces priority unseen > unsnoozed > stale-active", () => {
    expect(shouldReplaceArrival(undefined, stale)).toBe(true);
    expect(shouldReplaceArrival(stale, unsnoozed)).toBe(true);
    expect(shouldReplaceArrival(unsnoozed, unseen)).toBe(true);
    expect(shouldReplaceArrival(unseen, unsnoozed)).toBe(false);
    expect(shouldReplaceArrival(unseen, stale)).toBe(false);
    expect(shouldReplaceArrival(unsnoozed, stale)).toBe(false);
    expect(shouldReplaceArrival(stale, stale)).toBe(true);
  });
});

describe("formatArrivalText and formatArrivalParts", () => {
  it("formats unseen threads across all origins without preamble", () => {
    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 14 * MINUTE,
          origin: { kind: "background" },
        },
        { now: NOW },
      ),
    ).toBe("Started in the background 14 minutes ago.");

    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 14 * MINUTE,
          origin: { kind: "automation", name: "PR review monitor" },
        },
        { now: NOW, threadTitle: "Reviewing preview config" },
      ),
    ).toBe("Started by the PR review monitor automation 14 minutes ago.");

    // Deduplicates automation name when it matches the thread title.
    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 6 * HOUR,
          origin: { kind: "automation", name: "Weekly summary" },
        },
        { now: NOW, threadTitle: "Weekly summary" },
      ),
    ).toBe("Started by a scheduled automation 6 hours ago.");

    const spawnedParts = formatArrivalParts(
      {
        kind: "unseen",
        at: NOW - 2 * HOUR,
        origin: {
          kind: "thread",
          threadId: "thr_mon",
          title: "Nightly health monitor",
        },
      },
      { now: NOW },
    );
    expect(spawnedParts).toEqual([
      { kind: "text", text: "Started from " },
      { kind: "thread", threadId: "thr_mon", label: "Nightly health monitor" },
      { kind: "text", text: " 2 hours ago" },
      { kind: "text", text: "." },
    ]);

    const forkParts = formatArrivalParts(
      {
        kind: "unseen",
        at: NOW - 35 * MINUTE,
        origin: {
          kind: "fork",
          threadId: "thr_auto",
          title: "Automations cleanup",
        },
      },
      { now: NOW },
    );
    expect(forkParts).toEqual([
      { kind: "text", text: "Split off from " },
      { kind: "thread", threadId: "thr_auto", label: "Automations cleanup" },
      { kind: "text", text: " 35 minutes ago" },
      { kind: "text", text: "." },
    ]);

    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 20 * MINUTE,
          origin: { kind: "workflow" },
        },
        { now: NOW },
      ),
    ).toBe("Started by a workflow 20 minutes ago.");

    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 20 * MINUTE,
          origin: { kind: "subagent" },
        },
        { now: NOW },
      ),
    ).toBe("Detached from a background agent 20 minutes ago.");
  });

  it("adds running and old-start recent-update modifiers only when warranted", () => {
    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 2 * MINUTE,
          origin: { kind: "background" },
        },
        { now: NOW, isRunning: true },
      ),
    ).toBe("Started in the background 2 minutes ago and still running.");

    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 3 * DAY,
          updatedAt: NOW - 12 * MINUTE,
          origin: { kind: "background" },
        },
        { now: NOW },
      ),
    ).toBe("Started in the background 3 days ago, updated 12 minutes ago.");

    // Short start-to-update gap does not add redundant double timestamps.
    expect(
      formatArrivalText(
        {
          kind: "unseen",
          at: NOW - 14 * MINUTE,
          updatedAt: NOW - 10 * MINUTE,
          origin: { kind: "background" },
        },
        { now: NOW },
      ),
    ).toBe("Started in the background 14 minutes ago.");
  });

  it("formats unsnoozed threads for timer and event wakes, with and without reason", () => {
    expect(
      formatArrivalText(
        {
          kind: "unsnoozed",
          at: NOW - 10 * MINUTE,
          snoozedAt: NOW - 2 * DAY,
          reason: "Wait until after release",
          trigger: "timer",
        },
        { now: NOW },
      ),
    ).toBe("Snoozed 2 days ago: Wait until after release.");

    expect(
      formatArrivalText(
        {
          kind: "unsnoozed",
          at: NOW - 2 * MINUTE,
          snoozedAt: NOW - 2 * DAY - 2 * MINUTE,
          trigger: "timer",
        },
        { now: NOW },
      ),
    ).toBe("Woke from a 2-day snooze.");

    expect(
      formatArrivalText(
        {
          kind: "unsnoozed",
          at: NOW - 12 * MINUTE,
          snoozedAt: NOW - 2 * DAY - 12 * MINUTE,
          trigger: "timer",
        },
        { now: NOW },
      ),
    ).toBe("Woke from a 2-day snooze 12 minutes ago.");

    expect(
      formatArrivalText(
        {
          kind: "unsnoozed",
          at: NOW - 5 * MINUTE,
          snoozedAt: NOW - DAY - 5 * MINUTE,
          trigger: "event",
        },
        { now: NOW },
      ),
    ).toBe("Woke early from a 1-day snooze on new activity.");

    expect(
      formatArrivalText(
        {
          kind: "unsnoozed",
          at: NOW - 5 * MINUTE,
          snoozedAt: NOW - DAY - 5 * MINUTE,
          reason: "Wait for CI",
          trigger: "event",
        },
        { now: NOW },
      ),
    ).toBe("Woke early from snooze on new activity: Wait for CI.");
  });

  it("formats stale resurfaced threads with summary, actor thread, or generic activity", () => {
    expect(
      formatArrivalText(
        {
          kind: "stale-active",
          at: NOW - 8 * MINUTE,
          lastViewedAt: NOW - 5 * DAY,
          summary: "new review submitted",
        },
        { now: NOW },
      ),
    ).toBe("Last viewed 5 days ago. Woke 8 minutes ago: new review submitted.");

    expect(
      formatArrivalParts(
        {
          kind: "stale-active",
          at: NOW - 12 * MINUTE,
          lastViewedAt: NOW - 4 * DAY,
          actorThreadId: "thr_weekly",
          actorTitle: "Weekly review",
        },
        { now: NOW },
      ),
    ).toEqual([
      { kind: "text", text: "Last viewed 4 days ago. Updated by " },
      { kind: "thread", threadId: "thr_weekly", label: "Weekly review" },
      { kind: "text", text: " 12 minutes ago." },
    ]);

    expect(
      formatArrivalText(
        {
          kind: "stale-active",
          at: NOW - 10 * MINUTE,
          lastViewedAt: NOW - 6 * DAY,
        },
        { now: NOW },
      ),
    ).toBe("Last viewed 6 days ago. New activity 10 minutes ago.");
  });
});

describe("formatArrivalSidebarCue and constants", () => {
  it("formats compact Up Next cues and exports expected thresholds", () => {
    expect(ARRIVAL_DWELL_MS).toBe(5_000);
    expect(STALE_RESURFACE_MS).toBe(DAY);
    expect(
      formatArrivalSidebarCue(
        {
          kind: "unseen",
          at: NOW - 14 * MINUTE,
          origin: { kind: "background" },
        },
        { now: NOW },
      ),
    ).toBe("Started in background");
    expect(
      formatArrivalSidebarCue(
        { kind: "unsnoozed", at: NOW, snoozedAt: NOW - DAY, trigger: "timer" },
        { now: NOW },
      ),
    ).toBe("Unsnoozed");
    expect(
      formatArrivalSidebarCue(
        { kind: "stale-active", at: NOW, lastViewedAt: NOW - 5 * DAY },
        { now: NOW },
      ),
    ).toBe("Active after 5d");
  });
});
