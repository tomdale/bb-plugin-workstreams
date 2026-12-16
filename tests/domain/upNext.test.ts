import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  projectWorkstreams,
  withPendingQuestions,
} from "../../src/domain/project.ts";
import type { UpNextKind } from "../../src/domain/status.ts";
import {
  UP_NEXT_FRESH_WINDOWS,
  UP_NEXT_LIMIT,
  UP_NEXT_MAX,
  UP_NEXT_STALE_AFTER_MS,
  agedKind,
  holdInPlace,
  nextUpNextDeadline,
  selectRecent,
  selectRecentWindow,
  selectUpNext,
} from "../../src/domain/upNext.ts";
import {
  UP_NEXT_ESCALATION_MS,
  type UpNextProtectionTier,
} from "../../src/domain/upNextSignals.ts";
import { thread, type TestThread } from "./fixtures.ts";

const now = 100 * DAY_MS;
/**
 * Up Next's clock for threads made with `t`: moments after their turns, so
 * none has aged out.
 */
const clock = 10_000;
const sections = [
  { id: "sec_a", name: "Alpha" },
  { id: "sec_b", name: "Beta" },
];
const ids = (rows: readonly { thread: { id: string } }[]) =>
  rows.map((row) => row.thread.id);

/**
 * A thread named for its tier: `b`locked, `q`uestion (needs-input),
 * `w`aiting, or `o`ther (complete), then `u`nread or `r`ead, then a suffix,
 * e.g. `bu1`, `qu1`. `at` is its latest attention.
 */
function t(id: string, at: number, overrides: Partial<TestThread> = {}) {
  return thread(id, {
    sectionId: "sec_a",
    isUnread: id[1] === "u",
    latestAttentionAt: at,
    ...overrides,
  });
}
const KINDS: Record<string, UpNextKind> = {
  b: "blocked",
  q: "needs-input",
  w: "waiting",
};
const kindOf = (thread: { id: string }): UpNextKind =>
  KINDS[thread.id[0]!] ?? "other";

function upNext(
  threads: readonly TestThread[],
  options: {
    snoozedUntil?: (thread: TestThread) => number | null | undefined;
    exclude?: (thread: TestThread) => boolean;
    shown?: number;
    unreadFirst?: boolean;
    freshWithinMs?: number;
    fill?: boolean;
    includeWaiting?: boolean;
  } = {},
) {
  const projection = projectWorkstreams(threads, sections, {
    now,
    snoozedUntil: options.snoozedUntil,
  });
  return ids(
    selectUpNext(projection, {
      kindOf,
      now: clock,
      exclude: options.exclude,
      shown: options.shown,
      unreadFirst: options.unreadFirst,
      freshWithinMs: options.freshWithinMs,
      fill: options.fill,
      includeWaiting: options.includeWaiting,
    }).rows,
  );
}

describe("Up Next rotation", () => {
  const tick = 5 * 60_000;
  const hour = 12 * tick;
  const review = (id: string) => ({
    ...t(id, now, { hasPendingInteraction: true }),
    lastReadAt: now,
  });
  const neglected = (id: string) => ({
    ...t(id, now - DAY_MS),
    lastReadAt: now - DAY_MS,
  });

  it("cycles through every overlooked thread under a full queue of review cards", () => {
    const reviews = Array.from({ length: 5 }, (_, i) => review(`qu${i}`));
    const backlog = Array.from({ length: 48 }, (_, i) => neglected(`or${i}`));

    const visited = new Set<string>();
    for (let i = 0; i < backlog.length; i++) {
      const projection = projectWorkstreams(
        [
          ...reviews.map((thread) => ({
            ...thread,
            lastReadAt: now + i * tick,
          })),
          ...backlog,
        ],
        sections,
        { now },
      );
      const options = {
        kindOf,
        now: now + i * tick,
        priorityOf: (thread: TestThread) =>
          thread.hasPendingInteraction ? 100 : -100,
      };
      const selection = selectUpNext(projection, options);
      const rows = ids(selection.rows);
      expect(rows.slice(0, 4)).toEqual(["qu0", "qu1", "qu2", "qu3"]);
      expect(selection.rotatedThreadId).toBe(rows[4]);
      expect(ids(selection.more)).toContain("qu4");
      expect(ids(selection.trimmed)).not.toContain(rows[4]);
      expect(
        ids(
          selectUpNext(projection, { ...options, now: options.now + tick - 1 })
            .rows,
        ),
      ).toEqual(rows);
      visited.add(rows[4]!);
    }
    expect(visited).toEqual(new Set(backlog.map((thread) => thread.id)));
  });

  it("uses BB's read time or creation for never-read threads and wakes on the first eligible tick", () => {
    const threads = [
      review("qu1"),
      review("qu2"),
      { ...neglected("or1"), lastReadAt: now - hour + 1 },
      { ...neglected("ou2"), lastReadAt: null, createdAt: now },
    ];
    const projection = projectWorkstreams(threads, sections, { now });
    const rows = (at: number) =>
      ids(selectUpNext(projection, { kindOf, now: at, shown: 2 }).rows);
    expect(nextUpNextDeadline(threads, { kindOf, now })).toBe(now + tick);
    expect(rows(now + tick - 1)).toEqual(["qu1", "qu2"]);
    expect(rows(now + tick)).toEqual(["qu1", "or1"]);
    expect(nextUpNextDeadline(threads, { kindOf, now: now + tick })).toBe(
      now + 2 * tick,
    );
    expect([0, 1, 2].map((i) => rows(now + hour + i * tick)[1])).toContain(
      "ou2",
    );
  });

  it("respects focus, exclusions, waiting, read visibility, and a one-row list", () => {
    const projection = projectWorkstreams(
      [
        review("qu1"),
        review("qu2"),
        neglected("or1"),
        neglected("wu1"),
        neglected("ou2"),
        { ...neglected("ou3"), sectionId: "sec_b" },
      ],
      sections,
      { now },
    );
    for (let i = 0; i < 10; i++) {
      const options = {
        kindOf,
        now: now + i * tick,
        focused: new Set(["sec_a"]),
        includeWaiting: true,
        exclude: (thread: TestThread) => thread.id === "ou2",
      };
      expect(
        ids(
          selectUpNext(projection, { ...options, shown: 2, fill: false }).rows,
        ),
      ).toEqual(["qu1", "qu2"]);
      expect(
        ids(selectUpNext(projection, { ...options, shown: 1 }).rows),
      ).toEqual(["qu1"]);
      expect(
        ids(selectUpNext(projection, { ...options, shown: 2 }).rows),
      ).toEqual(["qu1", "or1"]);
    }
  });
});

describe("selectUpNext", () => {
  it("ranks unread threads before read threads, with blocked > needs-input > complete", () => {
    expect(
      upNext([
        t("qr1", 700),
        t("br1", 900),
        t("qu1", 500),
        t("bu1", 100),
        t("bu2", 200),
      ]),
    ).toEqual(["bu2", "bu1", "qu1", "br1", "qr1"]);
  });

  it("ranks an unread thread above a read question blocked on you", () => {
    expect(upNext([t("or1", 900), t("ou1", 800), t("qr1", 1)])).toEqual([
      "ou1",
      "qr1",
      "or1",
    ]);
  });

  it("leaves Waiting and working threads out", () => {
    expect(
      upNext([
        t("wu1", 900),
        t("wr1", 800),
        t("or1", 1),
        t("ou1", 2),
        t("or2", 3, { status: "active" }),
      ]),
    ).toEqual(["ou1", "or1"]);
    // A pending question keeps a running thread in: it is on the user now.
    expect(
      upNext([
        t("or1", 1),
        t("qu1", 2, { status: "active", hasPendingInteraction: true }),
      ]),
    ).toEqual(["qu1", "or1"]);
  });

  it("takes Waiting threads last when the caller asks for them", () => {
    // The queue page lists them for their status check; the sidebar never
    // does. Unread or read, they follow every other thread.
    expect(
      upNext([t("wu1", 900), t("wr1", 800), t("or1", 1), t("ou1", 2)], {
        includeWaiting: true,
      }),
    ).toEqual(["ou1", "or1", "wu1", "wr1"]);
  });

  it("puts the unread threads blocked on you first, whatever failed", () => {
    // A failed turn gets no boost: it ranks with the other unread threads, by
    // recency, and behind the unread thread that asks for something.
    expect(
      upNext([
        t("ou1", 900),
        t("ou2", 800, { status: "error" }),
        t("qu1", 700),
        t("qr1", 950),
      ]),
    ).toEqual(["qu1", "ou1", "ou2", "qr1"]);
  });

  it("shows the most urgent threads and no more", () => {
    expect(
      upNext([
        t("qu1", 1),
        t("wu1", 900),
        t("wr1", 800),
        t("ou1", 3),
        t("or1", 5),
        t("or2", 4),
        t("or3", 2),
      ]),
    ).toEqual(["qu1", "ou1", "or1", "or2", "or3"]);
    expect(
      upNext([
        ...[1, 2, 3, 4, 5].map((n) => t(`ou${n}`, 10 - n)),
        t("or1", 99),
      ]),
    ).toEqual(["ou1", "ou2", "ou3", "ou4", "ou5"]);
  });

  it("keeps a trimmed unread thread behind Show more", () => {
    const projection = projectWorkstreams(
      [...[1, 2, 3, 4, 5, 6].map((n) => t(`ou${n}`, 100 - n)), t("or1", 999)],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, { kindOf, now: clock });
    expect(ids(selection.rows)).toEqual(["ou1", "ou2", "ou3", "ou4", "ou5"]);
    expect(ids(selection.more)).toEqual(["ou6"]);
  });

  it("names every thread the limit trims, read filler included", () => {
    const projection = projectWorkstreams(
      [...[1, 2, 3, 4, 5, 6].map((n) => t(`ou${n}`, 100 - n)), t("or1", 1)],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, { kindOf, now: clock });
    expect(ids(selection.more)).toEqual(["ou6"]);
    expect(ids(selection.trimmed)).toEqual(["ou6", "or1"]);
  });

  it("lists every thread while there are few", () => {
    expect(upNext([t("or1", 1), t("or2", 2), t("ou1", 3)])).toEqual([
      "ou1",
      "or2",
      "or1",
    ]);
  });

  it("fills only with threads that are unread or blocked on you", () => {
    const threads = [
      t("ou1", 9),
      t("qr1", 8),
      t("or1", 7),
      t("or2", 6),
      t("wr1", 5),
    ];
    expect(upNext(threads, { fill: false })).toEqual(["ou1", "qr1"]);
    // The read threads the fill would have shown stay out of Show more too.
    const projection = projectWorkstreams(threads, sections, { now });
    expect(
      ids(selectUpNext(projection, { kindOf, now: clock, fill: false }).more),
    ).toEqual([]);
  });

  it("keeps recent read threads out when older threads need attention", () => {
    const projection = projectWorkstreams(
      [
        t("or1", clock - 1),
        t("ou1", clock - UP_NEXT_FRESH_WINDOWS["1h"] - 1),
        t("qr1", clock - UP_NEXT_FRESH_WINDOWS["1h"] - 2),
      ],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, {
      kindOf,
      now: clock,
      fill: false,
      shown: 1,
      freshWithinMs: UP_NEXT_FRESH_WINDOWS["1h"],
    });
    expect(ids(selection.rows)).toEqual(["ou1"]);
    expect(ids(selection.more)).toEqual(["qr1"]);
    expect(ids(selection.trimmed)).toEqual(["or1", "qr1"]);
  });

  it("shows nothing rather than a read thread when nothing needs you", () => {
    const projection = projectWorkstreams(
      [t("or1", 1), t("wr1", 2)],
      sections,
      {
        now,
      },
    );
    const selection = selectUpNext(projection, {
      kindOf,
      now: clock,
      fill: false,
    });
    expect(ids(selection.rows)).toEqual([]);
    expect(ids(selection.more)).toEqual([]);
  });

  it("drops read threads not blocked on you first, least urgent first", () => {
    expect(
      upNext([
        t("qu1", 10),
        t("ou1", 9),
        t("ou2", 8),
        t("or1", 7),
        t("or2", 6),
        t("or3", 5),
      ]),
    ).toEqual(["qu1", "ou1", "ou2", "or1", "or2"]);
  });

  it("fills the last rows from the read threads once the unread ones run out", () => {
    expect(
      upNext([
        t("br1", 10),
        t("qr1", 9),
        t("qu1", 8),
        t("or1", 99),
        t("ou1", 7),
        t("ou2", 6),
        t("ou3", 5),
      ]),
    ).toEqual(["qu1", "ou1", "ou2", "ou3", "br1"]);
  });

  it("never lists more than Threads shown, however many are blocked on you", () => {
    const threads = [
      t("bu1", 10),
      t("qu1", 9),
      t("br1", 8),
      t("br2", 7),
      t("qr1", 6),
      t("qr2", 5),
      t("ou1", 99),
      t("or1", 98),
    ];
    const projection = projectWorkstreams(threads, sections, { now });
    const selection = selectUpNext(projection, { kindOf, now: clock });
    expect(ids(selection.rows)).toEqual(["bu1", "qu1", "ou1", "br1", "br2"]);
    // The read threads it cut still wait behind Show more, most urgent first.
    expect(ids(selection.more)).toEqual(["qr1", "qr2"]);
  });

  it("lands read blocked threads past the count behind Show more", () => {
    const unread = Array.from({ length: 6 }, (_, i) => t(`bu${i}`, 100 - i));
    const read = [
      t("br1", 50),
      t("br2", 49),
      t("qr1", 200),
      t("qr2", 48),
      t("qr3", 47),
    ];
    const projection = projectWorkstreams(
      [...unread, ...read, t("ou1", 300)],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, { kindOf, now: clock });
    expect(ids(selection.rows)).toEqual(["bu0", "bu1", "bu2", "bu3", "bu4"]);
    expect(ids(selection.more)).toEqual([
      "bu5",
      "ou1",
      "br1",
      "br2",
      "qr1",
      "qr2",
      "qr3",
    ]);
  });

  it("shows at most the ten the setting allows", () => {
    // Unread blocked threads rank above unread needs-input threads.
    const questions = Array.from({ length: 8 }, (_, i) => t(`qu${i}`, 100 + i));
    const blocked = Array.from({ length: 4 }, (_, i) => t(`bu${i}`, 200 + i));
    const shown = upNext([...questions, ...blocked, t("br1", 999)], {
      shown: UP_NEXT_MAX,
    });
    expect(shown).toEqual([
      "bu3",
      "bu2",
      "bu1",
      "bu0",
      "qu7",
      "qu6",
      "qu5",
      "qu4",
      "qu3",
      "qu2",
    ]);
  });

  it("leaves out snoozed, archived, hidden, and excluded threads", () => {
    expect(
      upNext(
        [
          t("qu1", 1),
          t("qu2", 2, { isArchived: true }),
          t("qu3", 3, { isHidden: true }),
          t("qu4", 4),
          t("qu5", 5),
        ],
        {
          snoozedUntil: (thread) =>
            thread.id === "qu4" ? now + DAY_MS : undefined,
          exclude: (thread) => thread.id === "qu5",
        },
      ),
    ).toEqual(["qu1"]);
  });

  it.each(["pending", "starting", "active", "stopping"])(
    "leaves out a %s thread that asks nothing of you",
    (status) => {
      expect(
        upNext([t("or1", 1), t("or2", 9, { status }), t("ou1", 2, { status })]),
      ).toEqual(["or1"]);
    },
  );

  it("keeps a running thread with a pending question card or approval", () => {
    expect(
      upNext([
        t("or1", 9),
        t("qr1", 1, { status: "active", hasPendingInteraction: true }),
      ]),
    ).toEqual(["qr1", "or1"]);
  });

  it("keeps idle and failed threads, and treats an unknown status as idle", () => {
    expect(
      upNext([
        t("or1", 3, { status: "error" }),
        t("or2", 2, { status: "idle" }),
        t("or3", 1, { status: "someday" }),
      ]),
    ).toEqual(["or1", "or2", "or3"]);
  });

  it("lists only top-level threads, even when a parent is missing", () => {
    expect(
      upNext([
        t("or1", 1),
        t("qu1", 5, { parentThreadId: "or1" }),
        t("qu2", 6, { parentThreadId: "missing" }),
        t("qu3", 7, { parentThreadId: "archived" }),
        t("or2", 2, { id: "archived", isArchived: true }),
      ]),
    ).toEqual(["or1"]);
  });

  it("lists Other and dormant threads too", () => {
    const old = now - 60 * DAY_MS;
    const projection = projectWorkstreams(
      [
        t("qu1", now - 1, { sectionId: null }),
        t("ru1", old, { sectionId: "sec_b" }),
      ],
      sections,
      { now },
    );
    expect(projection.dormant.map((group) => group.id)).toEqual(["sec_b"]);
    expect(ids(selectUpNext(projection, { kindOf, now: clock }).rows)).toEqual([
      "qu1",
      "ru1",
    ]);
  });

  it("narrows to focused workstreams whenever any focused workstream has visible threads", () => {
    const projection = projectWorkstreams(
      [
        t("br1", 1, { sectionId: "sec_b" }),
        t("or1", 2, { sectionId: "sec_b" }),
        t("qu1", 9, { sectionId: "sec_a" }),
        t("bu1", 8, { sectionId: "sec_a" }),
        t("ou1", 7, { sectionId: null }),
      ],
      sections,
      { now },
    );
    const focused = selectUpNext(projection, {
      kindOf,
      now: clock,
      focused: new Set(["sec_b"]),
    });
    expect(focused.focused).toBe(true);
    // The rules then apply to focused threads alone.
    expect(ids(focused.rows)).toEqual(["br1", "or1"]);
  });

  it("narrows to focused workstreams even when none of their threads are blocked on you", () => {
    const projection = projectWorkstreams(
      [
        t("ou1", 9, { sectionId: "sec_b" }),
        t("or1", 5, { sectionId: "sec_b" }),
        t("qr1", 1, { sectionId: "sec_a" }),
        t("bu1", 8, { sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, {
      kindOf,
      now: clock,
      focused: new Set(["sec_b"]),
    });
    expect(selection.focused).toBe(true);
    expect(ids(selection.rows)).toEqual(["ou1", "or1"]);
  });

  it("stays empty rather than falling back when focused threads are all running, waiting, or excluded by fill: false", () => {
    const runningProjection = projectWorkstreams(
      [
        t("ou1", 9, { sectionId: "sec_b", status: "active" }),
        t("wu1", 8, { sectionId: "sec_b" }),
        t("qu1", 7, { sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    const runningSelection = selectUpNext(runningProjection, {
      kindOf,
      now: clock,
      focused: new Set(["sec_b"]),
    });
    expect(runningSelection.focused).toBe(true);
    expect(ids(runningSelection.rows)).toEqual([]);
    expect(ids(runningSelection.more)).toEqual([]);

    const readOnlyProjection = projectWorkstreams(
      [
        t("or1", 9, { sectionId: "sec_b" }),
        t("qu1", 7, { sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    const readOnlySelection = selectUpNext(readOnlyProjection, {
      kindOf,
      now: clock,
      focused: new Set(["sec_b"]),
      fill: false,
    });
    expect(readOnlySelection.focused).toBe(true);
    expect(ids(readOnlySelection.rows)).toEqual([]);
    expect(ids(readOnlySelection.more)).toEqual([]);
  });

  it("stops narrowing when focused workstreams have no visible threads", () => {
    const projection = projectWorkstreams(
      [
        t("qu1", 9, { sectionId: "sec_b", isArchived: true }),
        t("ou1", 7, { sectionId: "sec_a" }),
        t("qr1", 1, { sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, {
      kindOf,
      now: clock,
      focused: new Set(["sec_b"]),
    });
    expect(selection.focused).toBe(false);
    expect(ids(selection.rows)).toEqual(["ou1", "qr1"]);
  });

  it("does not let an unfocused escalated thread distort ranking inside focused workstreams", () => {
    const projection = projectWorkstreams(
      [
        t("bu1", now - 2 * 60_000, { sectionId: "sec_b" }),
        t("qr1", now - 60_000, {
          sectionId: "sec_b",
          hasPendingInteraction: true,
        }),
        t("or1", now - 60 * 60_000, { sectionId: "sec_a" }),
      ],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, {
      kindOf,
      protectionOf: (thread) =>
        thread.id === "or1" ? "colleague-waiting" : "normal",
      now,
      focused: new Set(["sec_b"]),
    });
    expect(selection.focused).toBe(true);
    // Without an escalated thread in the focused pool, unread blocked beats
    // read pending needs-input under unreadFirst.
    expect(ids(selection.rows)).toEqual(["bu1", "qr1"]);
  });

  describe("Show more", () => {
    const more = (threads: readonly TestThread[], focused?: string[]) =>
      ids(
        selectUpNext(projectWorkstreams(threads, sections, { now }), {
          kindOf,
          now: clock,
          focused: focused && new Set(focused),
        }).more,
      );

    it("holds the trimmed unread threads, but not the read ones not blocked on you", () => {
      expect(
        more([
          t("qu1", 99),
          ...[1, 2, 3, 4, 5].map((n) => t(`ou${n}`, 90 - n)),
          t("or1", 98),
          t("or2", 97),
        ]),
      ).toEqual(["ou5"]);
    });

    it("holds trimmed blocked threads, read or past the recency cut, most urgent first", () => {
      expect(
        more([
          ...Array.from({ length: 12 }, (_, i) => t(`qu${i}`, 100 + i)),
          t("qr1", 999),
          t("or1", 998),
        ]),
      ).toEqual(["qu6", "qu5", "qu4", "qu3", "qu2", "qu1", "qu0", "qr1"]);
    });

    it("stays within the focused workstreams", () => {
      expect(
        more(
          [
            ...Array.from({ length: 6 }, (_, i) =>
              t(`ou${i}`, 50 - i, { sectionId: "sec_b" }),
            ),
            t("qu1", 99, { sectionId: "sec_b" }),
            t("qu2", 98),
          ],
          ["sec_b"],
        ),
      ).toEqual(["ou4", "ou5"]);
    });
  });

  describe("aging out", () => {
    const stale = now - 8 * DAY_MS;
    const select = (
      threads: readonly TestThread[],
      focused?: ReadonlySet<string>,
    ) =>
      selectUpNext(projectWorkstreams(threads, sections, { now }), {
        kindOf,
        now,
        focused,
      });

    it("ranks a stale blocked or needs-input thread with other threads, keeping its read state", () => {
      expect(
        ids(
          select([
            t("qu1", stale),
            t("qr1", stale),
            // Analysis's blocked state, not a live question card.
            t("br1", stale - DAY_MS),
            t("ou1", now - 1),
            t("qr2", now - 2),
          ]).rows,
        ),
      ).toEqual(["ou1", "qu1", "qr2", "qr1", "br1"]);
    });

    it("holds a stale unread thread behind Show more, but not a stale read one", () => {
      const selection = select([
        ...[1, 2, 3, 4, 5].map((n) => t(`ou${n}`, now - n)),
        t("qu1", stale),
        t("qr1", stale),
      ]);
      expect(ids(selection.rows)).toEqual(["ou1", "ou2", "ou3", "ou4", "ou5"]);
      expect(ids(selection.more)).toEqual(["qu1"]);
    });

    it("never ages a pending question card or approval", () => {
      // A stale question with a live card still ranks as needs-input: it leads
      // a fresh read complete thread, which an aged-out decision would not.
      expect(
        ids(
          select([
            t("qr1", now - 30 * DAY_MS, { hasPendingInteraction: true }),
            t("or1", now - 1),
          ]).rows,
        ),
      ).toEqual(["qr1", "or1"]);
    });

    it("lets go of more than ten stale threads without a recency cut", () => {
      const threads = [
        ...Array.from({ length: 12 }, (_, i) => t(`qu${i}`, stale - i)),
        t("bu1", now - 1),
      ];
      // Once stale, they're trimmed as threads not blocked on you.
      expect(ids(select(threads).rows)).toEqual([
        "bu1",
        "qu0",
        "qu1",
        "qu2",
        "qu3",
      ]);
    });

    it("keeps narrowing to a focused workstream even when its only blocked thread is stale", () => {
      const selection = select(
        [t("br1", stale, { sectionId: "sec_b" }), t("qu1", now - 1)],
        new Set(["sec_b"]),
      );
      expect(selection.focused).toBe(true);
      expect(ids(selection.rows)).toEqual(["br1"]);
    });

    it("ages a thread once more than the window has passed since its turn", () => {
      const quiet = { hasPendingInteraction: false, latestAttentionAt: 0 };
      expect(agedKind(quiet, "blocked", UP_NEXT_STALE_AFTER_MS)).toBe(
        "blocked",
      );
      expect(agedKind(quiet, "needs-input", UP_NEXT_STALE_AFTER_MS + 1)).toBe(
        "other",
      );
      expect(UP_NEXT_STALE_AFTER_MS).toBe(7 * DAY_MS);
    });
  });

  it("trims to five and caps at ten", () => {
    expect([UP_NEXT_LIMIT, UP_NEXT_MAX]).toEqual([5, 10]);
  });

  describe("settings", () => {
    const HOUR = 60 * 60 * 1000;
    const ago = (hours: number) => clock - hours * HOUR;

    it("shows the chosen number of rows before Show more", () => {
      const quiet = [
        t("qu1", 10),
        t("or1", 9),
        t("or2", 8),
        t("or3", 7),
        t("or4", 6),
      ];
      expect(upNext(quiet)).toHaveLength(5);
      // The rows are the most urgent threads, cut at the chosen count.
      expect(upNext(quiet, { shown: 2 })).toEqual(["qu1", "or1"]);
      // Threads blocked on you don't grow the list past that count.
      const blocked = [
        t("bu1", 10),
        t("br1", 9),
        t("br2", 8),
        t("qr1", 7),
        t("or1", 6),
      ];
      expect(upNext(blocked, { shown: 2 })).toEqual(["bu1", "br1"]);
    });

    it("leaves the trimmed unread threads behind Show more", () => {
      const projection = projectWorkstreams(
        [t("qu1", 10), t("ou1", 9), t("ou2", 8), t("or1", 7)],
        sections,
        { now },
      );
      const selection = selectUpNext(projection, {
        kindOf,
        now: clock,
        shown: 1,
      });
      expect(ids(selection.rows)).toEqual(["qu1"]);
      expect(ids(selection.more)).toEqual(["ou1", "ou2"]);
    });

    it("never shows more than the count, whatever the count allows", () => {
      const threads = Array.from({ length: 12 }, (_, i) =>
        t(`qu${i}`, 100 + i),
      );
      expect(upNext(threads, { shown: 99 })).toHaveLength(UP_NEXT_MAX);
      expect(upNext(threads)).toHaveLength(UP_NEXT_LIMIT);
    });

    it("ranks by kind alone when unread threads don't lead", () => {
      const threads = [t("ou1", 200), t("qu1", 100), t("br1", 90)];
      // Unread leads every read thread by default, and blocked/needs-input
      // lead complete within unread.
      expect(upNext(threads)).toEqual(["qu1", "ou1", "br1"]);
      // Turned off, kind alone decides, so a read blocked thread comes before
      // an unread needs-input thread. A Waiting thread stays out either way.
      expect(
        upNext([...threads, t("wu1", 300)], { unreadFirst: false }),
      ).toEqual(["br1", "qu1", "ou1"]);
    });

    it("holds trimmed unread threads behind Show more even when they don't lead", () => {
      const projection = projectWorkstreams(
        [...[1, 2, 3, 4, 5].map((n) => t(`or${n}`, 10 - n)), t("ou1", 1)],
        sections,
        { now },
      );
      const selection = selectUpNext(projection, {
        kindOf,
        now: clock,
        unreadFirst: false,
        shown: 2,
      });
      expect(ids(selection.rows)).toEqual(["or1", "or2"]);
      expect(ids(selection.more)).toEqual(["ou1"]);
    });

    it("moves threads whose turn ended within the window above older ones", () => {
      const threads = [t("br1", ago(30)), t("qr1", ago(2)), t("or1", ago(1))];
      // Without a window the read blocked thread leads on kind alone.
      expect(upNext(threads)).toEqual(["br1", "qr1", "or1"]);
      // A day and a quarter old, it falls behind both fresh threads, which
      // keep the usual order between them.
      expect(
        upNext(threads, { freshWithinMs: UP_NEXT_FRESH_WINDOWS["1d"] }),
      ).toEqual(["qr1", "or1", "br1"]);
    });

    it("counts a thread still inside its window as fresh", () => {
      const window = UP_NEXT_FRESH_WINDOWS["1h"];
      // The boundary itself is inside the window, so a question exactly an
      // hour old leads only because it is a question, not because it's fresh.
      const fresh = t("qr1", clock - window);
      const older = t("or1", clock - window - 1);
      expect(upNext([older, fresh], { freshWithinMs: window })).toEqual([
        "qr1",
        "or1",
      ]);
      // One millisecond past it, the fresh thread wins on freshness instead.
      expect(
        upNext([t("qr1", clock - window - 1), t("or1", clock - window)], {
          freshWithinMs: window,
        }),
      ).toEqual(["or1", "qr1"]);
    });
  });
});

describe("selectRecent", () => {
  it("lists the newest top-level threads, the ones Up Next shows included", () => {
    const threads = [
      ...Array.from({ length: 8 }, (_, i) => t(`or${i}`, 100 - i)),
      t("qu1", 1),
      t("child", 999, { parentThreadId: "or0" }),
      t("snoozed", 998),
    ];
    const projection = projectWorkstreams(threads, sections, {
      now,
      snoozedUntil: (thread) => (thread.id === "snoozed" ? null : undefined),
    });
    const shown = selectUpNext(projection, { kindOf, now: clock }).rows;
    expect(ids(shown)).toEqual(["qu1", "or0", "or1", "or2", "or3"]);
    // Recents orders by activity alone: Up Next's rows keep their place here,
    // while a child stays under its parent and a snoozed thread stays out.
    expect(ids(selectRecent(projection, 3))).toEqual(["or0", "or1", "or2"]);
    expect(ids(selectRecent(projection, 20))).toEqual([
      "or0",
      "or1",
      "or2",
      "or3",
      "or4",
      "or5",
      "or6",
      "or7",
      "qu1",
    ]);
  });
});

describe("selectRecentWindow", () => {
  const projection = projectWorkstreams(
    Array.from({ length: 8 }, (_, i) => t(`t${i}`, 100 - i)),
    sections,
    { now },
  );

  it("reveals one batch at a time and caps nextCount to what remains", () => {
    const first = selectRecentWindow(projection, 3, 1);
    expect(ids(first.rows)).toEqual(["t0", "t1", "t2"]);
    expect(first).toMatchObject({
      pages: 1,
      remaining: 5,
      nextCount: 3,
      expanded: false,
    });

    const second = selectRecentWindow(projection, 3, 2);
    expect(ids(second.rows)).toEqual(["t0", "t1", "t2", "t3", "t4", "t5"]);
    expect(second).toMatchObject({
      pages: 2,
      remaining: 2,
      nextCount: 2,
      expanded: true,
    });

    const third = selectRecentWindow(projection, 3, 3);
    expect(ids(third.rows)).toEqual([
      "t0",
      "t1",
      "t2",
      "t3",
      "t4",
      "t5",
      "t6",
      "t7",
    ]);
    expect(third).toMatchObject({
      pages: 3,
      remaining: 0,
      nextCount: 0,
      expanded: true,
    });
  });

  it("clamps pages down when candidates shrink into fewer batches", () => {
    const small = projectWorkstreams([t("a", 2), t("b", 1)], sections, { now });
    const window = selectRecentWindow(small, 3, 4);
    expect(ids(window.rows)).toEqual(["a", "b"]);
    expect(window).toMatchObject({
      pages: 1,
      remaining: 0,
      nextCount: 0,
      expanded: false,
    });
  });
});

describe("holdInPlace", () => {
  const projection = projectWorkstreams(
    [t("or1", 3), t("or2", 2), t("or3", 1)],
    sections,
    { now },
  );
  const row = (id: string) => projection.rowOf.get(id)!;
  const rows = [row("or1"), row("or2")];

  it("moves a listed row back to where it was", () => {
    expect(ids(holdInPlace(rows, row("or2"), 0))).toEqual(["or2", "or1"]);
  });

  it("keeps a row the list dropped, at its old place or last", () => {
    expect(ids(holdInPlace(rows, row("or3"), 1))).toEqual([
      "or1",
      "or3",
      "or2",
    ]);
    expect(ids(holdInPlace(rows, row("or3"), 7))).toEqual([
      "or1",
      "or2",
      "or3",
    ]);
  });

  it("holds nothing without a row or a place", () => {
    expect(ids(holdInPlace(rows, undefined, 0))).toEqual(["or1", "or2"]);
    expect(ids(holdInPlace(rows, row("or3"), -1))).toEqual(["or1", "or2"]);
  });
});

describe("withPendingQuestions", () => {
  it("treats open durable questions as pending interactions so they never age out", () => {
    const stale = t("qr1", now - UP_NEXT_STALE_AFTER_MS - DAY_MS, {
      hasPendingInteraction: false,
    });
    const plain = t("or1", now - 1_000, { hasPendingInteraction: false });
    const raw = [stale, plain];

    // Without durable pending questions, the 8-day-old read thread ages out.
    expect(agedKind(stale, "needs-input", now)).toBe("other");

    // With its id in pendingQuestions, it stays pending and never ages out.
    const enriched = withPendingQuestions(raw, ["qr1"]);
    expect(enriched[0]!.hasPendingInteraction).toBe(true);
    expect(enriched[1]).toBe(plain);
    expect(agedKind(enriched[0]!, "needs-input", now)).toBe("needs-input");

    // Structural sharing: repeated enrichment reuses the same wrapper object.
    const again = withPendingQuestions(raw, ["qr1"]);
    expect(again[0]).toBe(enriched[0]);

    // When no thread needs upgrading, the input array itself is returned.
    expect(withPendingQuestions(raw, [])).toBe(raw);
    expect(withPendingQuestions(raw, ["other"])).toBe(raw);

    const projection = projectWorkstreams(enriched, sections, { now });
    const selection = selectUpNext(projection, {
      kindOf: (item) => (item.hasPendingInteraction ? "needs-input" : "other"),
      now,
      fill: false,
    });
    expect(ids(selection.rows)).toEqual(["qr1"]);
  });
});

describe("selectUpNext handoff protection", () => {
  const MIN = 60_000;
  const base = 100 * DAY_MS;

  function runProtected(
    threads: readonly TestThread[],
    tiers: Readonly<Record<string, UpNextProtectionTier>>,
    at: number,
    extra: {
      shown?: number;
      unreadFirst?: boolean;
      freshWithinMs?: number;
      fill?: boolean;
      focused?: ReadonlySet<string>;
    } = {},
  ) {
    const projection = projectWorkstreams(threads, sections, { now: at });
    return selectUpNext(projection, {
      kindOf,
      protectionOf: (item) => tiers[item.id] ?? "normal",
      now: at,
      ...extra,
    });
  }

  it("holds a glanced-and-read colleague PR review in the protected floor before escalating and promotes it to #1 at 15m", () => {
    // Glanced & marked read at t=1m (state Complete -> kind "other") while 6 unread threads churn in.
    const review = t("or_rev", base);
    const churn = [
      t("ou1", base + 2 * MIN),
      t("ou2", base + 4 * MIN),
      t("ou3", base + 6 * MIN),
      t("ou4", base + 8 * MIN),
      t("ou5", base + 10 * MIN),
      t("ou6", base + 12 * MIN),
    ];
    const tiers = { or_rev: "colleague-waiting" as const };

    // At t=13m (before 15m escalation): fresh churn leads #1..#4, review stays rescued at #5 (not hidden in Show more).
    const beforeEscalation = runProtected(
      [review, ...churn],
      tiers,
      base + 13 * MIN,
    );
    expect(ids(beforeEscalation.rows)).toEqual([
      "ou6",
      "ou5",
      "ou4",
      "ou3",
      "or_rev",
    ]);

    // At t=15m (escalation delay elapsed): colleague review escalates straight to #1.
    const escalated = runProtected([review, ...churn], tiers, base + 15 * MIN);
    expect(ids(escalated.rows)).toEqual(["or_rev", "ou6", "ou5", "ou4", "ou3"]);
  });

  it("keeps a glanced-and-read Complete protected thread when Show read threads (fill) is off", () => {
    const review = t("or_rev", base);
    const normalRead = t("or_done", base + 2 * MIN);
    const selection = runProtected(
      [review, normalRead],
      { or_rev: "colleague-waiting" },
      base + 5 * MIN,
      { fill: false },
    );
    expect(ids(selection.rows)).toEqual(["or_rev"]);
  });

  it("keeps live pending interactions above escalated protected threads", () => {
    const review = t("or_rev", base);
    const pending = t("qr_ask", base + 20 * MIN, {
      status: "active",
      hasPendingInteraction: true,
    });
    const unread = t("ou1", base + 22 * MIN);
    const selection = runProtected(
      [review, pending, unread],
      { or_rev: "colleague-waiting" },
      base + 25 * MIN,
    );
    expect(ids(selection.rows)).toEqual(["qr_ask", "or_rev", "ou1"]);
  });

  it("ranks multiple escalated protected threads by tier then oldest-first (FIFO) and caps escalated slots at 3 of 5", () => {
    const r1 = t("or_r1", base);
    const r2 = t("or_r2", base + 1 * MIN);
    const r3 = t("or_r3", base + 2 * MIN);
    const r4 = t("or_r4", base + 3 * MIN);
    const fresh1 = t("ou1", base + 40 * MIN);
    const fresh2 = t("ou2", base + 42 * MIN);
    const tiers = {
      or_r1: "colleague-waiting" as const,
      or_r2: "colleague-waiting" as const,
      or_r3: "colleague-waiting" as const,
      or_r4: "colleague-waiting" as const,
    };
    const selection = runProtected(
      [r4, r2, r1, r3, fresh1, fresh2],
      tiers,
      base + 45 * MIN,
    );
    // Top 3 escalated (oldest first), 2 slots left for live incoming work, 4th review first in Show more.
    expect(ids(selection.rows)).toEqual([
      "or_r1",
      "or_r2",
      "or_r3",
      "ou2",
      "ou1",
    ]);
    expect(ids(selection.more)).toEqual(["or_r4"]);
  });

  it("lets freshWithinMs take strict precedence over older escalated and floor-rescued protected threads", () => {
    const oldReview = t("or_old", base); // 2h old -> outside 1h window
    const fresh = [
      t("ou1", base + 90 * MIN),
      t("ou2", base + 95 * MIN),
      t("ou3", base + 100 * MIN),
      t("ou4", base + 105 * MIN),
      t("ou5", base + 110 * MIN),
    ];
    const selection = runProtected(
      [oldReview, ...fresh],
      { or_old: "colleague-waiting" },
      base + 120 * MIN,
      { freshWithinMs: UP_NEXT_FRESH_WINDOWS["1h"] },
    );
    // All 5 fresh threads stay ahead of the 2h-old review; review waits at top of Show more.
    expect(ids(selection.rows)).toEqual(["ou5", "ou4", "ou3", "ou2", "ou1"]);
    expect(ids(selection.more)).toEqual(["or_old"]);

    // Meanwhile a fresh colleague review (20m old, inside 1h window) DOES escalate inside the fresh group.
    const freshReview = t("or_fresh_rev", base + 100 * MIN);
    const withFreshReview = runProtected(
      [oldReview, freshReview, ...fresh],
      { or_old: "colleague-waiting", or_fresh_rev: "colleague-waiting" },
      base + 120 * MIN,
      { freshWithinMs: UP_NEXT_FRESH_WINDOWS["1h"] },
    );
    expect(ids(withFreshReview.rows)[0]).toBe("or_fresh_rev");
  });

  it("schedules nextUpNextDeadline at the exact escalation time", () => {
    const review = t("or_rev", base);
    const deadline = nextUpNextDeadline([review], {
      kindOf,
      protectionOf: () => "colleague-waiting",
      now: base + 5 * MIN,
    });
    expect(deadline).toBe(base + UP_NEXT_ESCALATION_MS["colleague-waiting"]);
  });

  it("sorts threads within an Up Next category by priorityOf rather than recency alone", () => {
    // Three unread complete threads inside the same category (Unread Complete):
    // newest is a low-priority lookup (score 2), oldest is an un-escalated review (score 65).
    const review = t("ou_rev", base);
    const feature = t("ou_feat", base + 5 * MIN);
    const lookup = t("ou_look", base + 9 * MIN);
    const scores: Record<string, number> = {
      ou_rev: 65,
      ou_feat: 12,
      ou_look: 2,
    };
    const projection = projectWorkstreams([review, feature, lookup], sections, {
      now: base + 10 * MIN,
    });
    const selection = selectUpNext(projection, {
      kindOf,
      priorityOf: (item) => scores[item.id] ?? 0,
      now: base + 10 * MIN,
    });
    expect(ids(selection.rows)).toEqual(["ou_rev", "ou_feat", "ou_look"]);
  });

  it("lets urgent cards and escalated personal asks outrank deferred general PR review cards", () => {
    const now = base + 30 * MIN;
    const generalPr = t("gen_pr", base, {
      hasPendingInteraction: true,
      isUnread: true,
    });
    const directDm = t("direct_dm", base + 5 * MIN, { isUnread: true });
    const quickCard = t("quick_card", now - 2 * MIN, {
      hasPendingInteraction: true,
      isUnread: true,
    });
    const routineDone = t("routine", now - 1 * MIN, { isUnread: true });
    const projection = projectWorkstreams(
      [generalPr, directDm, quickCard, routineDone],
      sections,
      { now },
    );
    const selection = selectUpNext(projection, {
      kindOf: (item) => (item.hasPendingInteraction ? "needs-input" : "other"),
      protectionOf: (item) =>
        item.id === "direct_dm" ? "colleague-waiting" : "normal",
      deferredPendingOf: (item) => item.id === "gen_pr",
      priorityOf: (item) =>
        ({
          quick_card: 72,
          direct_dm: 60,
          gen_pr: 44,
          routine: 24,
        })[item.id] ?? 0,
      now,
      shown: 2,
    });
    expect(ids(selection.rows)).toEqual(["quick_card", "direct_dm"]);
    expect(ids(selection.more)).toEqual(["gen_pr", "routine"]);

    // Even without an open review card, a deferred general PR review whose
    // turn-end analysis is needs-input ranks in the normal tier by score
    // rather than jumping ahead of higher-scoring unread turns.
    const genNoCard = t("gen_no_card", now - 5 * MIN, { isUnread: true });
    const quickHit = t("quick_hit", now - 4 * MIN, { isUnread: true });
    const p2 = projectWorkstreams([genNoCard, quickHit], sections, { now });
    const s2 = selectUpNext(p2, {
      kindOf: (item) => (item.id === "gen_no_card" ? "needs-input" : "other"),
      deferredPendingOf: (item) => item.id === "gen_no_card",
      priorityOf: (item) => (item.id === "quick_hit" ? 60 : 40),
      now,
      shown: 2,
    });
    expect(ids(s2.rows)).toEqual(["quick_hit", "gen_no_card"]);
  });
});
