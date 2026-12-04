import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoredAnalysis } from "../../src/domain/analysis.ts";
import * as recapModule from "../../src/domain/recap.ts";
import { recapInputSchema, toRecap } from "../../src/domain/recap.ts";
import {
  isComplete,
  needsYou,
  needsAttention,
  upNextKind,
  workView,
} from "../../src/domain/status.ts";

const analysis = (
  state: StoredAnalysis["state"],
  revision = 100,
): StoredAnalysis => ({
  recap: "Analysis recap",
  state,
  ask: state === "needs-input" ? "Pick one" : null,
  title: "Analysis goal",
  revision,
  at: revision,
  model: "test",
});

const recap = (state: "complete" | "waiting" | "blocked", withReview = false) =>
  toRecap(
    recapInputSchema.parse({
      state,
      headline: "Reported goal",
      latest: state === "waiting" ? [] : ["Reported result"],
      ...(withReview ? { review: "Check it" } : {}),
      ...(state === "blocked" ? { unblock: ["Grant access"] } : {}),
      ...(state === "waiting" ? { timeout: 60 } : {}),
    }),
    { id: "r1", turnId: "turn-1", at: 100 },
  );

const idle = { status: "idle", latestAttentionAt: 100 };

afterEach(() => vi.restoreAllMocks());

describe("workView", () => {
  it("prefers the agent's recap over analysis for an idle thread", () => {
    const view = workView(idle, analysis("needs-input"), recap("complete"));
    expect(view).toMatchObject({ kind: "current", reported: true });
    expect(isComplete(view)).toBe(true);
    // Analysis still supplies the title.
    expect(view.kind === "current" && view.analysis.title).toBe(
      "Analysis goal",
    );
  });

  it("falls back to analysis when the agent didn't report", () => {
    const view = workView(idle, analysis("complete"));
    expect(view).toMatchObject({ kind: "current", reported: false });
    expect(isComplete(view)).toBe(true);
  });

  it("treats a waiting recap as not done", () => {
    expect(
      isComplete(workView(idle, analysis("complete"), recap("waiting"))),
    ).toBe(false);
  });

  it("ignores the recap while a turn runs, and stale analysis is pending", () => {
    const running = { status: "active", latestAttentionAt: 200 };
    const view = workView(running, analysis("complete"), recap("complete"));
    expect(view.kind).toBe("pending");
    expect(isComplete(view)).toBe(false);
  });

  it("shows nothing for a failed turn", () => {
    const failed = { status: "error", latestAttentionAt: 100 };
    expect(workView(failed, analysis("complete"), recap("complete"))).toEqual({
      kind: "none",
    });
  });

  it("reuses reported analysis for identical thread, analysis, and recap identities", () => {
    const reported = vi.spyOn(recapModule, "reportedAnalysis");
    const thread = { ...idle };
    const stored = analysis("needs-input");
    const agent = recap("complete");
    const first = workView(thread, stored, agent);

    expect(workView(thread, stored, agent)).toBe(first);
    workView({ ...idle }, analysis("complete"));
    expect(workView(thread, stored, agent)).toBe(first);
    expect(reported).toHaveBeenCalledTimes(1);

    expect(workView(thread, stored, recap("complete", true))).not.toBe(first);
    expect(workView(thread, analysis("needs-input"), agent)).not.toBe(first);
    expect(reported).toHaveBeenCalledTimes(3);
  });
});

describe("needsAttention", () => {
  it("surfaces unread complete turns without treating them as decisions", () => {
    const thread = { ...idle, hasPendingInteraction: false, isUnread: true };
    const work = workView(thread, analysis("complete"));
    expect(needsAttention(thread, work)).toBe(true);
    expect(needsYou(thread, work)).toBe(false);
    expect(needsAttention({ ...thread, isUnread: false }, work)).toBe(false);
    expect(
      needsAttention(
        thread,
        workView({ ...thread, status: "active" }, analysis("complete")),
      ),
    ).toBe(false);
  });
});

describe("needsYou", () => {
  it("is a pending interaction or a current blocked or needs-input result", () => {
    const quiet = { hasPendingInteraction: false };
    expect(needsYou(quiet, workView(idle, analysis("blocked")))).toBe(true);
    expect(needsYou(quiet, workView(idle, analysis("needs-input")))).toBe(true);
    expect(needsYou(quiet, workView(idle, analysis("complete")))).toBe(false);
    expect(
      needsYou(
        { hasPendingInteraction: true },
        workView(idle, analysis("needs-input")),
      ),
    ).toBe(true);
  });

  it("clears an inferred ask once the agent reports the turn complete", () => {
    const view = workView(
      idle,
      analysis("needs-input"),
      recap("complete", true),
    );
    expect(needsYou({ hasPendingInteraction: false }, view)).toBe(false);
  });
});

describe("upNextKind", () => {
  const quiet = { hasPendingInteraction: false };
  const asking = { hasPendingInteraction: true };

  it("ranks blocked above needs-input and pending interactions", () => {
    expect(upNextKind(quiet, workView(idle, analysis("blocked")))).toBe(
      "blocked",
    );
    expect(upNextKind(asking, workView(idle, analysis("blocked")))).toBe(
      "blocked",
    );
    expect(upNextKind(asking, workView(idle, analysis("complete")))).toBe(
      "needs-input",
    );
    expect(upNextKind(quiet, workView(idle, analysis("needs-input")))).toBe(
      "needs-input",
    );
  });

  it("is waiting for a reported Waiting turn", () => {
    expect(upNextKind(quiet, workView(idle, undefined, recap("waiting")))).toBe(
      "waiting",
    );
  });

  it("is other for complete (with or without review steps), stale, and failed turns", () => {
    expect(
      upNextKind(quiet, workView(idle, undefined, recap("complete"))),
    ).toBe("other");
    expect(
      upNextKind(quiet, workView(idle, undefined, recap("complete", true))),
    ).toBe("other");
    expect(
      upNextKind(
        quiet,
        workView(
          { status: "active", latestAttentionAt: 200 },
          analysis("complete"),
        ),
      ),
    ).toBe("other");
    expect(
      upNextKind(
        quiet,
        workView(
          { status: "error", latestAttentionAt: 100 },
          analysis("complete"),
        ),
      ),
    ).toBe("other");
  });
});

describe("a cancelled Waiting recap", () => {
  it("leaves the thread's status to analysis", () => {
    const cancelled = { ...recap("waiting"), cancelled: true as const };
    const view = workView(idle, analysis("needs-input"), cancelled);
    expect(view).toMatchObject({ kind: "current", reported: false });
    expect(upNextKind({ hasPendingInteraction: false }, view)).toBe(
      "needs-input",
    );
  });
});
