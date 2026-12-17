import { expect, it } from "vitest";
import {
  isStreamDeckCommand,
  parseStreamDeckSnapshot,
  STREAM_DECK_PROTOCOL,
} from "../../src/domain/streamDeck.ts";
import { workstreamColorHex } from "../../src/domain/workstreamColor.ts";

const thread = {
  id: "thr_1",
  title: "Choosing key layout",
  workstream: {
    id: "sec_1",
    name: "Workstreams › Stream Deck",
    color: "#7fb4ff",
  },
  mark: "blocked",
  unread: false,
  onYou: true,
};

const baseSnapshot = {
  protocol: STREAM_DECK_PROTOCOL,
  rows: [thread],
  more: [],
  viewing: { ...thread, snoozed: false, running: false },
  snoozed: [
    {
      id: "thr_s",
      title: "Follow up next week",
      workstream: null,
      wake: "Tomorrow",
      reason: "Waiting on review",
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
      id: "activity",
      label: "On update",
      hint: "",
      activity: true,
      events: true,
    },
  ],
  defaultSnoozePresetId: "1h",
  workstreams: [
    {
      id: "sec_1",
      name: "Workstreams › Stream Deck",
      color: "#7fb4ff",
      focused: false,
      count: 1,
      unread: 1,
      onYou: true,
    },
  ],
  autoAdvance: false,
};

it("reads a snapshot and refuses one this protocol doesn't describe", () => {
  expect(parseStreamDeckSnapshot(baseSnapshot)).toEqual(baseSnapshot);
  expect(
    parseStreamDeckSnapshot({
      ...baseSnapshot,
      viewing: null,
      defaultSnoozePresetId: null,
      rows: [{ ...thread, workstream: null, mark: null }],
    }),
  ).not.toBeNull();
  for (const bad of [
    null,
    "rows",
    { ...baseSnapshot, protocol: 3 },
    { ...baseSnapshot, more: undefined },
    { ...baseSnapshot, rows: [{ ...thread, mark: "working" }] },
    { ...baseSnapshot, rows: [{ ...thread, title: 4 }] },
    {
      ...baseSnapshot,
      rows: [
        { ...thread, workstream: { id: "sec_1", name: "x", color: "blue" } },
      ],
    },
    {
      ...baseSnapshot,
      rows: [{ ...thread, workstream: { name: "x", color: "#7fb4ff" } }],
    },
    // One bad thread would move every thread after it to another key.
    { ...baseSnapshot, rows: [thread, { id: "thr_2" }, thread] },
    { ...baseSnapshot, viewing: { ...thread, snoozed: false } },
    { ...baseSnapshot, snoozed: [{ id: "thr_s", title: "x" }] },
    {
      ...baseSnapshot,
      snoozePresets: [
        { id: "", label: "x", hint: "", activity: false, events: true },
      ],
    },
    {
      ...baseSnapshot,
      workstreams: [{ ...baseSnapshot.workstreams[0], count: -1 }],
    },
    { ...baseSnapshot, autoAdvance: "yes" },
  ])
    expect(parseStreamDeckSnapshot(bad)).toBeNull();
});

it("recognizes only the Next key's relay", () => {
  expect(isStreamDeckCommand({ command: "next-up-thread" })).toBe(true);
  expect(isStreamDeckCommand({ command: "open" })).toBe(false);
  expect(isStreamDeckCommand(null)).toBe(false);
});

it("gives a workstream color as dark-surface hex", () => {
  const hex = workstreamColorHex({ hue: 47, level: 0 });
  expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  // A light text color: every channel well above black.
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  expect(Math.max(...channels)).toBeGreaterThan(180);
  expect(workstreamColorHex({ hue: 47, level: 1 })).not.toBe(hex);
});
