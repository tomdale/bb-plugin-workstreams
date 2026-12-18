import { describe, expect, it } from "vitest";
import {
  debugFeedbackMessage,
  debugFeedbackTitle,
  omitThreadClientContext,
  type FeedbackDiagnosticSnapshot,
} from "../../src/domain/debug-feedback.ts";

function snapshot(
  overrides: Partial<FeedbackDiagnosticSnapshot> = {},
): FeedbackDiagnosticSnapshot {
  return {
    capturedAt: Date.parse("2026-04-10T18:30:00.000Z"),
    pluginVersion: "2.0.0",
    thread: {
      id: "thr_abc123",
      title: "Fix sidebar spacing",
      projectId: "proj_app",
      projectName: "acme-web",
      parentThreadId: null,
      status: "idle",
      pinned: true,
      archived: false,
      branchName: "tomdale/sidebar-spacing",
      environmentPath: "/Users/tom/Code/acme-web",
    },
    assignment: {
      threadId: "thr_abc123",
      status: "assigned",
      workstreamId: "ws_ui",
      ancestorIds: ["ws_frontend"],
      label: "UI Polish",
      provenance: "automatic",
      evidence: null,
      inheritedFrom: null,
    },
    workstreamPath: "Frontend › UI Polish",
    sectionId: "sec_ui",
    analysis: {
      title: "Fix sidebar spacing",
      goal: "Tighten vertical spacing in the sidebar rows",
      digest: "User reported uneven row heights in compact mode.",
      recap: "Tightened sidebar row padding",
      revision: 1,
      state: "complete",
      ask: "Check the screenshot in dark mode",
      reported: true,
      at: Date.parse("2026-04-10T18:25:00.000Z"),
      model: "openai/gpt-6.2-sol",
      traceId: "tr_analysis_1",
    },
    recap: {
      recap: {
        id: "rec_1",
        turnId: "turn_1",
        at: Date.parse("2026-04-10T18:25:00.000Z"),
        state: "complete",
        headline: "Tightened sidebar row padding",
        latest: ["Reduced vertical padding by 2px"],
        review: ["Inspect compact sidebar in dark mode"],
        links: [],
        next: [{ title: "Ship PR", message: "Open a PR for the spacing fix" }],
      },
      source: "reported",
      at: Date.parse("2026-04-10T18:25:00.000Z"),
      dismissed: false,
    },
    snooze: null,
    pendingInteractions: [],
    pullRequests: [
      {
        label: "acme/web#42",
        title: "Tighten sidebar spacing",
        status: "ready",
        url: "https://github.com/acme/web/pull/42",
      },
    ],
    watches: [
      {
        prLabel: "https://github.com/acme/web/pull/42",
        events: ["checks_settled"],
        note: "Report CI result",
      },
    ],
    recentEntries: [
      {
        id: "ent_1",
        at: Date.parse("2026-04-10T18:20:00.000Z"),
        action: "move-thread",
        source: "automatic",
        status: "applied",
        rationale: "Matched Frontend › UI Polish",
        detail: null,
      },
    ],
    recentTraces: [
      {
        id: "tr_analysis_1",
        at: Date.parse("2026-04-10T18:25:00.000Z"),
        kind: "turn-end",
        status: "ok",
        label: "Fix sidebar spacing",
        model: "openai/gpt-6.2-sol",
        durationMs: 1420,
        replayOf: null,
        usage: null,
        error: null,
        summary: "review · Frontend › UI Polish",
        threads: ["thr_abc123"],
      },
    ],
    prefsSummary: [{ label: "Auto-title / suggestions", value: "on / on" }],
    client: {
      pathname: "/threads/thr_abc123",
      viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
      theme: "dark",
      compactViewport: false,
      pointerCoarse: false,
      visibleSurfaces: ["sticky-goal-header", "recap-card"],
    },
    screenshots: [
      {
        path: ".bb/attachments/proj_ws/clip-1.png",
        name: "workstreams-clip.png",
        width: 640,
        height: 420,
        kind: "clip",
      },
    ],
    ...overrides,
  };
}

describe("debugFeedbackTitle", () => {
  it("uses the first non-empty line of the user's message", () => {
    expect(
      debugFeedbackTitle(
        "\n  Why did this recap stay stuck in waiting?\nMore detail here",
        "Some thread",
      ),
    ).toBe("Feedback: Why did this recap stay stuck in waiting?");
  });

  it("clips long messages cleanly to a title bar length", () => {
    const title = debugFeedbackTitle("A".repeat(140), "Ignored");
    expect(title.length).toBeLessThanOrEqual(88);
    expect(title.endsWith("…")).toBe(true);
  });

  it("falls back to the thread title and then a default when the message is blank", () => {
    expect(debugFeedbackTitle("   ", "Fix sidebar spacing")).toBe(
      "Feedback: Fix sidebar spacing",
    );
    expect(debugFeedbackTitle("   ", null)).toBe("Feedback: Workstreams issue");
  });
});

describe("debugFeedbackMessage", () => {
  it("leads with the user message and includes structured diagnostic context", () => {
    const body = debugFeedbackMessage(
      "Why did this land in UI Polish instead of Sidebar?",
      snapshot(),
    );

    expect(
      body.startsWith("Why did this land in UI Polish instead of Sidebar?\n"),
    ).toBe(true);
    expect(body).toContain(
      "Attached screenshots (1): workstreams-clip.png (window clip, 640×420)",
    );
    expect(body).toContain("## Workstreams debug context");
    expect(body).toContain("- Thread: @thread:thr_abc123 (`thr_abc123`)");
    expect(body).toContain("- Project: acme-web (`proj_app`)");
    expect(body).toContain("- Branch: `tomdale/sidebar-spacing`");
    expect(body).toContain(
      "- Client UI: route `/threads/thr_abc123` · viewport 1440×900 @2x · dark theme",
    );
    expect(body).toContain(
      "- Visible Workstreams surfaces: sticky-goal-header, recap-card",
    );
    expect(body).toContain(
      "- Workstream: Frontend › UI Polish (chosen automatically) · ws `ws_ui`, section `sec_ui`",
    );
    expect(body).toContain("- Settled title: Fix sidebar spacing");
    expect(body).toContain(
      "- Latest recap: complete: Tightened sidebar row padding",
    );
    expect(body).toContain(
      "[acme/web#42](https://github.com/acme/web/pull/42)",
    );
    expect(body).toContain("`tr_analysis_1`");
    expect(body).toContain("`bb workstreams trace tr_analysis_1`");
    expect(body).toContain("`bb workstreams thread show thr_abc123`");
  });

  it("handles screenshot-only submissions with no typed message", () => {
    const body = debugFeedbackMessage(
      "   ",
      snapshot({
        analysis: null,
        recap: null,
        pullRequests: [],
        watches: [],
        recentEntries: [],
        recentTraces: [],
      }),
    );

    expect(body).toContain("see attached screenshots and diagnostic context");
    expect(body).toContain("- Analysis: none recorded");
    expect(body).toContain(
      "- Latest recap: none (WorkstreamsRecap not called)",
    );
    expect(body).not.toContain("### Recent Workstreams activity");
    expect(body).not.toContain("### Recent model traces");
  });

  it("includes fallback next actions and dismissal status when WorkstreamsRecap was not called", () => {
    const base = snapshot();
    const withFallback = debugFeedbackMessage(
      "Why are these buttons shown?",
      snapshot({
        recap: null,
        analysis: {
          ...base.analysis!,
          state: "needs-input",
          reported: false,
          next: [
            { title: "Approve Batch 1", message: "Approve Batch 1" },
            { title: "Review Batch 1", message: "Review Batch 1" },
          ],
          nextDismissed: true,
        },
      }),
    );
    expect(withFallback).toContain(
      "- Latest recap: none (WorkstreamsRecap not called)",
    );
    expect(withFallback).toContain(
      "- Fallback next actions: Approve Batch 1, Review Batch 1 (from turn-end analysis, dismissed)",
    );

    const withoutFallback = debugFeedbackMessage(
      "Missing actions",
      snapshot({
        recap: null,
        analysis: {
          ...base.analysis!,
          state: "needs-input",
          reported: false,
        },
      }),
    );
    expect(withoutFallback).toContain("- Fallback next actions: none");
  });

  it("formats feedback submitted away from a thread without thread-only sections", () => {
    const body = debugFeedbackMessage(
      "PR review modal alignment issue",
      snapshot({
        thread: null,
        assignment: null,
        workstreamPath: null,
        sectionId: null,
        analysis: null,
        recap: null,
        pullRequests: [],
        watches: [],
        client: {
          pathname: "/plugins/workstreams/home",
          viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
          theme: "dark",
          visibleSurfaces: ["pr-review-modal", "workstreams-sidebar"],
        },
      }),
    );

    expect(body).toContain("### Source view");
    expect(body).toContain("- Thread: none (invoked away from a thread)");
    expect(body).toContain("route `/plugins/workstreams/home`");
    expect(body).toContain(
      "- Visible Workstreams surfaces: pr-review-modal, workstreams-sidebar",
    );
    expect(body).not.toContain("### Source thread");
    expect(body).not.toContain("### Workstreams state");
    expect(body).not.toContain("bb workstreams thread show");
    expect(body).toContain("`bb workstreams log --limit 20`");
  });

  it("formats feedback when thread context is omitted by the user", () => {
    const strippedClient = omitThreadClientContext({
      pathname: "/threads/thr_abc123",
      viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
      theme: "dark",
      compactViewport: false,
      pointerCoarse: false,
      visibleSurfaces: ["sticky-goal-header", "recap-card"],
    });
    expect(strippedClient).toEqual({
      viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
      theme: "dark",
      compactViewport: false,
      pointerCoarse: false,
    });
    expect(
      omitThreadClientContext({
        pathname: "/threads/thr_abc123",
        visibleSurfaces: ["recap-card"],
      }),
    ).toBeNull();
    expect(omitThreadClientContext(null)).toBeNull();

    const body = debugFeedbackMessage(
      "Add a toggle to omit thread context",
      snapshot({
        thread: null,
        threadContextOmitted: true,
        assignment: null,
        workstreamPath: null,
        sectionId: null,
        analysis: null,
        recap: null,
        pullRequests: [],
        watches: [],
        recentEntries: [],
        recentTraces: [],
        client: strippedClient,
      }),
    );

    expect(body).toContain("### Source view");
    expect(body).toContain("- Thread context: omitted");
    expect(body).toContain("- Client UI: viewport 1440×900 @2x · dark theme");
    expect(body).not.toContain("invoked away from a thread");
    expect(body).not.toContain("### Source thread");
    expect(body).not.toContain("### Workstreams state");
    expect(body).not.toContain("### Recent Workstreams activity");
    expect(body).not.toContain("### Recent model traces");
    expect(body).not.toContain("thr_abc123");
    expect(body).not.toContain("Visible Workstreams surfaces");
    expect(body).not.toContain("bb workstreams thread show");
    expect(body).toContain("### Relevant settings");
  });
});
