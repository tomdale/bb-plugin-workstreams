import { describe, expect, it } from "vitest";
import type {
  StreamDeckSnapshot,
  StreamDeckSnoozedThread,
  StreamDeckThread,
} from "../../src/domain/streamDeck.ts";
import {
  autoAdvanceKey,
  dialStrip,
  nextKey,
  noticeKey,
  snoozedStrip,
  textWidth,
  threadKey,
  triageStrip,
  workstreamArea,
  workstreamStrip,
  wrap,
} from "../src/render.ts";

const thread = (
  overrides: Partial<StreamDeckThread> = {},
): StreamDeckThread => ({
  id: "thr_1",
  title: "Adding Stream Deck support",
  workstream: {
    id: "sec_ws",
    name: "bb: Workstreams Plugin",
    color: "#9ec5ff",
  },
  mark: "needs-input",
  unread: true,
  onYou: true,
  ...overrides,
});

const snapshot = (
  rows: StreamDeckThread[],
  more: StreamDeckThread[] = [],
  overrides: Partial<StreamDeckSnapshot> = {},
): StreamDeckSnapshot => ({
  protocol: 4,
  rows,
  more,
  viewing: null,
  snoozed: [],
  snoozePresets: [
    {
      id: "1h",
      label: "1 hour",
      hint: "3:30 PM",
      activity: false,
      events: true,
    },
  ],
  defaultSnoozePresetId: "1h",
  workstreams: [
    {
      id: "sec_ws",
      name: "bb: Workstreams Plugin",
      color: "#9ec5ff",
      focused: false,
      count: rows.length + more.length,
      unread: rows.length + more.length,
      onYou: true,
    },
  ],
  autoAdvance: false,
  ...overrides,
});

/** The text each `<text>` element draws, in order. */
const texts = (svg: string) =>
  [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);

describe("wrap", () => {
  it("breaks at spaces and keeps every line inside the width", () => {
    const lines = wrap("Adding Stream Deck support to Workstreams", 20, 124, 6);
    expect(lines.join(" ")).toBe("Adding Stream Deck support to Workstreams");
    for (const line of lines)
      expect(textWidth(line, 20)).toBeLessThanOrEqual(124);
  });

  it("ends the last line with an ellipsis when the text runs past it", () => {
    const lines = wrap("one two three four five six seven eight", 24, 80, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("…")).toBe(true);
    expect(textWidth(lines[1]!, 24)).toBeLessThanOrEqual(80);
  });

  it("splits a word too long for a line", () => {
    const lines = wrap("Supercalifragilisticexpialidocious", 20, 80, 4);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe("Supercalifragilisticexpialidocious");
  });
});

describe("key renderers", () => {
  it("draws the mark, the workstream's area, and the title in escaped text", () => {
    const svg = threadKey(thread({ title: "Fixing <script> & 'quotes'" }));
    expect(svg).toContain('fill="#f5a524"');
    expect(texts(svg)[0]).toMatch(/^Works.*…$/);
    expect(texts(svg).slice(1).join(" ")).toBe(
      "Fixing &lt;script&gt; &amp; &#39;quotes&#39;",
    );
  });

  it("draws a read thread's mark as a ring and its title in regular weight", () => {
    const svg = threadKey(thread({ unread: false, mark: "needs-input" }));
    expect(svg).toMatch(/<circle[^>]*fill="none"[^>]*stroke="#f5a524"/);
    expect(svg).toContain('font-weight="400"');
  });

  it("draws a blocked thread's mark in red", () => {
    const svg = threadKey(thread({ unread: true, mark: "blocked" }));
    expect(svg).toContain('fill="#f85149"');
  });

  it("starts the title at the same height without a mark or workstream", () => {
    const y = (svg: string) =>
      svg.match(/<text x="10" y="(\d+)"[^>]*>Adding/)?.[1];
    const bare = threadKey(thread({ mark: null, workstream: null }));
    expect(bare).not.toContain("<circle");
    expect(texts(bare).join(" ")).toBe("Adding Stream Deck support");
    expect(y(bare)).toBeDefined();
    expect(y(bare)).toBe(y(threadKey(thread())));
  });

  it("counts Up Next threads that are unread or wait on you", () => {
    const value = snapshot(
      [thread(), thread({ unread: false, onYou: false, mark: null })],
      [thread({ unread: true, onYou: false, mark: "complete" })],
    );
    expect(texts(nextKey(value))).toEqual(["2", "Up Next"]);
    expect(nextKey(value)).toContain('fill="#f5a524"');
    expect(
      nextKey(snapshot([thread({ mark: "blocked", onYou: true })])),
    ).toContain('fill="#f85149"');
    expect(texts(nextKey(snapshot([])))).toEqual(["0", "Up Next"]);
    expect(texts(nextKey(null))).toEqual(["–", "Up Next"]);
  });

  it("renders the Auto-advance toggle key for ON, OFF, and connecting states", () => {
    const on = autoAdvanceKey(true);
    expect(texts(on)).toEqual(["ON", "Auto"]);
    expect(on).toContain('fill="#f5a524"');

    const off = autoAdvanceKey(false);
    expect(texts(off)).toEqual(["OFF", "Auto"]);
    expect(off).toContain('fill="#2c333d"');

    expect(texts(autoAdvanceKey(null))).toEqual(["–", "Auto"]);
  });
});

it("names a workstream's area without its owner", () => {
  expect(workstreamArea("Vercel Agent: Code Review")).toBe("Code Review");
  expect(workstreamArea("Inside Vercel")).toBe("Inside Vercel");
});

describe("Stream Deck + touch strip renderers", () => {
  it("renders the Workstream dial for All workstreams and focused workstreams", () => {
    const value = snapshot([thread(), thread({ id: "thr_2" })], [], {
      workstreams: [
        {
          id: "sec_ws",
          name: "bb: Workstreams Plugin",
          color: "#9ec5ff",
          focused: true,
          count: 2,
          unread: 2,
          onYou: true,
        },
        {
          id: "sec_agent",
          name: "Vercel Agent",
          color: "#f5a524",
          focused: false,
          count: 4,
          unread: 1,
          onYou: false,
        },
      ],
    });
    const allSvg = workstreamStrip(value, null, "all");
    expect(texts(allSvg)).toEqual(["ALL", "2", "All workstreams"]);
    expect(allSvg.match(/<circle cx="[\d.]+" cy="91"/g)).toHaveLength(3);

    const focusedSvg = workstreamStrip(value, "sec_ws", "all");
    expect(texts(focusedSvg)).toEqual([
      "FOCUSED",
      "2",
      "Workstreams",
      "Plugin",
    ]);
    expect(focusedSvg).toContain('fill="#9ec5ff"');
  });

  it("marks the dial's place among the Up Next threads and supports filter badges and flashes", () => {
    const threads = [thread({ id: "a" }), thread({ id: "b", title: "Second" })];
    const svg = dialStrip(threads, 1);
    expect(texts(svg)).toEqual(["Workstreams Plugin", "Second"]);
    expect(
      texts(
        dialStrip(
          [
            thread({
              workstream: { id: "sec_app", name: "bb: App", color: "#ffffff" },
            }),
          ],
          0,
        ),
      )[0],
    ).toBe("bb: App");
    expect(svg.match(/<circle cx="[\d.]+" cy="91"/g)).toHaveLength(2);
    expect(texts(dialStrip([], 0))).toEqual(["Nothing up next"]);

    const filteredEmpty = dialStrip([], 0, { filter: "on-you" });
    expect(texts(filteredEmpty)).toEqual([
      "ON YOU",
      "No threads on you",
      "Tap to show all",
    ]);

    const flashed = dialStrip(threads, 0, {
      filter: "unread",
      flash: { text: "Snoozed · 1 hour", tone: "ok" },
    });
    expect(texts(flashed)).toContain("UNREAD");
    expect(texts(flashed)).toContain("Snoozed · 1 hour");
  });

  it("renders Thread Triage with larger target pill, preset selector, events badge, and undo indicator", () => {
    const svg = triageStrip({
      target: {
        badge: "OPEN",
        title: "Fixing stream deck layout",
        color: "#9ec5ff",
        running: false,
      },
      choice: {
        kind: "snooze",
        label: "Tomorrow morning",
        detail: "9 AM",
        index: 1,
        count: 4,
        armedArchive: false,
        eventsToggle: true,
      },
      hasUndo: true,
      flash: null,
    });
    expect(texts(svg)).toContain("OPEN");
    expect(texts(svg)).toContain("Tomorrow morning");
    expect(texts(svg)).toContain("+Events");
    expect(texts(svg)).toContain("Undo");
    expect(svg.match(/<circle cx="[\d.]+" cy="91"/g)).toHaveLength(4);
  });

  it("renders Snoozed threads with wake badge, full-width workstream, title, and reason or counter", () => {
    const items: StreamDeckSnoozedThread[] = [
      {
        id: "thr_s1",
        title: "Check deploy logs",
        workstream: {
          id: "sec_ws",
          name: "bb: Workstreams",
          color: "#9ec5ff",
        },
        wake: "Tomorrow",
        reason: "Waiting for nightly build",
      },
      {
        id: "thr_s2",
        title: "Second snoozed",
        workstream: {
          id: "sec_agent",
          name: "Vercel Agent",
          color: "#f5a524",
        },
        wake: "On update",
        reason: null,
      },
    ];
    const withReason = snoozedStrip(items, 0);
    expect(texts(withReason)).toEqual([
      "Tomorrow",
      "Workstreams",
      "Check deploy logs",
      "Waiting for nightly build",
    ]);
    const withCounter = snoozedStrip(items, 1);
    expect(texts(withCounter)).toEqual([
      "On update",
      "Vercel Agent",
      "Second snoozed",
      "2/2",
    ]);
    expect(texts(snoozedStrip([], 0))).toEqual(["No snoozed threads"]);
  });
});

it("says why a key can't show Up Next", () => {
  expect(texts(noticeKey("offline")).join(" ")).toBe("Can&#39;t reach BB");
});
