// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import { UP_NEXT_SIGNAL_MODEL } from "../../src/domain/upNextSignals.ts";
import { section, sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

it("lists active threads with computed priority scores, supports filtering/sorting, and expands factor details", async () => {
  const now = Date.now();
  const reviewAt = now - 25 * 60_000;
  const lookupAt = now - 1 * 60_000;

  const threads = [
    sidebarThread("t_rev", {
      sectionId: "sec_gh",
      title: "Reviewing secret scrubbing PR",
      isUnread: false,
      latestAttentionAt: reviewAt,
    }),
    sidebarThread("t_look", {
      sectionId: "sec_gh",
      title: "Explaining cache key layout",
      isUnread: true,
      latestAttentionAt: lookupAt,
    }),
    sidebarThread("t_run", {
      sectionId: "sec_gh",
      title: "Building benchmark runner",
      status: "active",
      indicator: "runtime",
      isUnread: false,
      latestAttentionAt: now - 2 * 60_000,
    }),
  ];

  const slot = renderSlot(
    { component: WorkstreamsPage },
    { subPath: "priority" },
    {
      sidebarThreads: {
        status: "ready",
        threads,
        sections: [section("sec_gh", "GitHub")],
      },
      rpc: {
        prefs: () => ({
          prefs: {
            sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
            upNext: {
              shown: 5,
              unreadFirst: true,
              fill: true,
              freshWindow: "off",
              protectWaiting: true,
            },
            advanced: { hostId: "", debugUi: true, debugInspect: true },
          },
        }),
        state: () => ({
          analysis: {},
          upNextSignals: {
            t_rev: {
              probs: {
                reviewingOthersWork: 1,
                replyOwedToPerson: 0.9,
                undeliveredHandoff: 0.96,
                activelyBroken: 0,
                quickActionRemaining: 0.95,
                midTaskUnblock: 0,
                alreadyCompleted: 0,
                exploratoryOrIterative: 0,
              },
              revision: reviewAt,
              at: reviewAt + 5_000,
              model: UP_NEXT_SIGNAL_MODEL,
              traceId: "tr_rev",
            },
            t_look: {
              probs: {
                reviewingOthersWork: 0,
                replyOwedToPerson: 0,
                undeliveredHandoff: 0,
                activelyBroken: 0,
                quickActionRemaining: 0,
                midTaskUnblock: 0,
                alreadyCompleted: 1,
                exploratoryOrIterative: 0.95,
              },
              revision: lookupAt,
              at: lookupAt + 5_000,
              model: UP_NEXT_SIGNAL_MODEL,
              traceId: "tr_look",
            },
          },
          recaps: {},
          order: { workstreams: [], threads: {}, focused: [] },
          snoozes: {},
          tree: {
            workstreams: [
              {
                id: "ws_gh",
                name: "GitHub",
                description: "",
                parentId: null,
                aliases: [],
              },
            ],
            groups: { sec_gh: "ws_gh" },
            assignments: {},
            revision: 1,
          },
        }),
        usageStatus: () => ({ level: "ok", flags: 0 }),
      },
    },
  );

  await waitFor(() => {
    expect(
      slot.baseElement.querySelector("[data-ws-priority-row='t_rev']"),
    ).not.toBeNull();
  });

  const rowIds = () =>
    [...slot.baseElement.querySelectorAll("[data-ws-priority-row]")].map((el) =>
      el.getAttribute("data-ws-priority-row"),
    );

  // Default "Up Next order": escalated colleague review #1, unread lookup #2, running excluded last.
  expect(rowIds()).toEqual(["t_rev", "t_look", "t_run"]);

  const revRow = slot.baseElement.querySelector(
    "[data-ws-priority-row='t_rev']",
  ) as HTMLElement;
  expect(revRow.textContent).toContain("#1");
  expect(revRow.textContent).toContain("Escalated · colleague-waiting");
  // Counterfactual delta shows what protection changed (read review would have been #2 without protection).
  expect(revRow.textContent).toContain("↑ from #2");

  // Collapsible "How escalation works" guide explains origin and ranking impact.
  const guideBtn = slot.getByRole("button", { name: /How escalation works/ });
  expect(guideBtn.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(guideBtn);
  expect(guideBtn.getAttribute("aria-expanded")).toBe("true");
  expect(
    slot.getByRole("region", {
      name: "How escalation and Up Next ranking work",
    }).textContent,
  ).toContain("What “Escalated” means:");

  // Switch to "Score" sort: running (fresh recency, no dampers) ranks above the damped completed lookup.
  fireEvent.click(slot.getByRole("button", { name: "Score" }));
  expect(rowIds()).toEqual(["t_rev", "t_run", "t_look"]);

  // Filter to "Escalated" shows only the escalated colleague review thread.
  fireEvent.click(slot.getByRole("button", { name: "Escalated" }));
  expect(rowIds()).toEqual(["t_rev"]);

  // Filter to "Protected" also shows the colleague review thread.
  fireEvent.click(slot.getByRole("button", { name: "Protected" }));
  expect(rowIds()).toEqual(["t_rev"]);

  // Expand row details to reveal escalation origin/impact, full factor ledger, and all 8 System One signals.
  const expandBtn = within(revRow).getByRole("button", {
    name: /Show score details for Reviewing secret scrubbing PR/,
  });
  fireEvent.click(expandBtn);
  expect(expandBtn.getAttribute("aria-expanded")).toBe("true");
  const escBox = revRow.querySelector(
    "[data-ws-priority-escalation='t_rev']",
  ) as HTMLElement;
  expect(escBox).not.toBeNull();
  expect(escBox.textContent).toContain("Escalated (colleague-waiting)");
  expect(escBox.textContent).toContain("Origin:");
  expect(escBox.textContent).toContain("Timing:");
  expect(escBox.textContent).toContain("Without protection: #2");
  expect(revRow.textContent).toContain("Score factors");
  expect(revRow.textContent).toContain("Baseline");
  expect(revRow.textContent).toContain("reviewingOthersWork");
  expect(revRow.textContent).toContain("1.00");
  expect(
    within(revRow).getByRole("button", { name: "Signals trace" }),
  ).toBeTruthy();

  slot.lifecycle.unmount();
});
