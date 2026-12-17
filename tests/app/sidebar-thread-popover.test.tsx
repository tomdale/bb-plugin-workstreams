// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ROW_POPOVER_CHILD_CLOSE_MS,
  ROW_POPOVER_CLOSE_MS,
  ROW_POPOVER_SETTLE_MS,
} from "../../src/app/sidebar/SidebarThreadPopover.tsx";
import { parsePrefs } from "../../src/domain/prefs.ts";
import { UP_NEXT_SIGNAL_MODEL } from "../../src/domain/upNextSignals.ts";
import { section, sidebarThread } from "./fixtures.ts";
import {
  NOW,
  link,
  trackedPullRequest,
  workstream,
} from "./pull-request-fixtures.ts";
import { mount } from "./sidebar-fixture.tsx";

const MIN = 60_000;

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rowOf = (region: HTMLElement, threadId: string) =>
  region
    .querySelector(`[data-sidebar-thread-id="${threadId}"]`)!
    .closest(".ws-row") as HTMLElement;

const threadPopover = () =>
  document.querySelector<HTMLElement>("[data-ws-sidebar-thread-popover]");

describe("sidebar thread row hover detail popover", () => {
  it("waits for pointer movement to settle, ignores jitter, and opens without moving focus", async () => {
    const slot = await mount(
      [
        sidebarThread("t1", {
          sectionId: "sec_a",
          title: "Fix webhook retry backoff",
          latestAttentionAt: NOW - 12 * MIN,
          isUnread: true,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false, showUpNext: false },
        sections: [section("sec_a", "Billing Reliability")],
        analysis: {
          t1: {
            state: "complete",
            goal: "Prevent duplicate webhook deliveries during failover",
            recap: "Added idempotency keys and jitter to webhook retries",
            digest: null,
            ask: null,
            subject: null,
            drift: null,
            driftSectionId: null,
            revision: NOW - 12 * MIN,
            at: NOW - 12 * MIN,
            model: "test",
          },
        },
        rpc: {
          pullRequests: () => ({
            items: [
              trackedPullRequest({
                id: "pr_482",
                number: 482,
                repository: "acme/billing",
                status: "ready",
                links: [link("t1")],
              }),
            ],
          }),
        },
      },
    );

    const region = await slot.findByRole("region", {
      name: "Billing Reliability",
    });
    const row = rowOf(region, "t1");
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();

    try {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(NOW);

      // Touch pointers never open hover popovers.
      fireEvent.pointerEnter(row, {
        pointerType: "touch",
        clientX: 40,
        clientY: 20,
      });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS + 100),
      );
      expect(threadPopover()).toBeNull();

      // A passing sweep across the row cancels before opening.
      fireEvent.pointerEnter(row, {
        pointerType: "mouse",
        clientX: 40,
        clientY: 20,
      });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS - 100),
      );
      fireEvent.pointerLeave(row, { pointerType: "mouse" });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS + 100),
      );
      expect(threadPopover()).toBeNull();

      // Meaningful movement resets the settle timer; micro-jitter (< 4px) does not.
      fireEvent.pointerEnter(row, {
        pointerType: "mouse",
        clientX: 40,
        clientY: 20,
      });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS - 100),
      );
      fireEvent.pointerMove(row, {
        pointerType: "mouse",
        clientX: 70,
        clientY: 20,
      });
      await act(async () => vi.advanceTimersByTimeAsync(200));
      expect(threadPopover()).toBeNull();

      // 2px jitter should not reset the timer.
      fireEvent.pointerMove(row, {
        pointerType: "mouse",
        clientX: 72,
        clientY: 20,
      });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS - 201),
      );
      expect(threadPopover()).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(1));

      const card = threadPopover()!;
      expect(card).not.toBeNull();
      expect(document.activeElement).toBe(composer);
      expect(card.textContent).toContain("Billing Reliability");
      expect(card.textContent).toContain("Complete");
      expect(card.textContent).toContain("Fix webhook retry backoff");
      expect(card.textContent).toContain("12 minutes ago");
      expect(card.textContent).toContain(
        "Added idempotency keys and jitter to webhook retries",
      );
      expect(card.textContent).toContain(
        "Prevent duplicate webhook deliveries during failover",
      );
      expect(card.textContent).toContain("#482");
      expect(card.textContent).toContain("Ready");
      // Outside Up Next, no Up Next ranking explanation is shown.
      expect(card.querySelector("[data-ws-up-next-reason]")).toBeNull();

      // Moving from the row into the card keeps it open; leaving closes it.
      fireEvent.pointerLeave(row, { pointerType: "mouse" });
      fireEvent.pointerEnter(card, { pointerType: "mouse" });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_CLOSE_MS + 50),
      );
      expect(threadPopover()).not.toBeNull();

      fireEvent.pointerLeave(card, { pointerType: "mouse" });
      await act(async () =>
        vi.advanceTimersByTimeAsync(ROW_POPOVER_CLOSE_MS - 1),
      );
      expect(threadPopover()).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(threadPopover()).toBeNull();
    } finally {
      composer.remove();
      slot.lifecycle.unmount();
    }
  });

  it("defers to PR badges and row action buttons and closes on click, scroll, and switching rows", async () => {
    const slot = await mount(
      [
        sidebarThread("t1", {
          sectionId: "sec_a",
          title: "First task",
          latestAttentionAt: NOW - 5 * MIN,
        }),
        sidebarThread("t2", {
          sectionId: "sec_a",
          title: "Second task",
          latestAttentionAt: NOW - 10 * MIN,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false, showUpNext: false },
        sections: [section("sec_a", "Alpha")],
        rpc: {
          pullRequests: () => ({
            items: [
              trackedPullRequest({
                id: "pr_46",
                number: 46,
                status: "ready",
                links: [link("t1")],
              }),
            ],
          }),
        },
      },
    );

    const region = await slot.findByRole("region", { name: "Alpha" });
    const row1 = rowOf(region, "t1");
    const row2 = rowOf(region, "t2");
    await waitFor(() =>
      expect(row1.querySelector("[data-pr-badge]")).not.toBeNull(),
    );
    const prBadge = row1.querySelector<HTMLElement>("[data-pr-badge]")!;
    const archiveBtn = within(row1).getByRole("button", { name: "Archive" });

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);

    // Hovering directly on the PR badge or Archive button never opens the row card.
    fireEvent.pointerEnter(prBadge, {
      pointerType: "mouse",
      clientX: 200,
      clientY: 12,
    });
    await act(async () =>
      vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS + 100),
    );
    expect(threadPopover()).toBeNull();
    fireEvent.pointerLeave(prBadge, { pointerType: "mouse" });

    fireEvent.pointerEnter(archiveBtn, {
      pointerType: "mouse",
      clientX: 180,
      clientY: 12,
    });
    await act(async () =>
      vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS + 100),
    );
    expect(threadPopover()).toBeNull();
    fireEvent.pointerLeave(archiveBtn, { pointerType: "mouse" });

    // Open row 1's card, then move onto its PR badge -> closes before PR popover opens.
    fireEvent.pointerEnter(row1, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 12,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    expect(threadPopover()?.textContent).toContain("First task");

    fireEvent.pointerMove(prBadge, {
      pointerType: "mouse",
      clientX: 200,
      clientY: 12,
    });
    await act(async () =>
      vi.advanceTimersByTimeAsync(ROW_POPOVER_CHILD_CLOSE_MS),
    );
    expect(threadPopover()).toBeNull();
    fireEvent.pointerLeave(row1, { pointerType: "mouse" });

    // Clicking the row closes the card and suppresses re-opening on 1px jitter.
    fireEvent.pointerEnter(row1, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 12,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    expect(threadPopover()).not.toBeNull();
    fireEvent.pointerDown(row1, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 12,
    });
    expect(threadPopover()).toBeNull();
    fireEvent.pointerMove(row1, {
      pointerType: "mouse",
      clientX: 41,
      clientY: 12,
    });
    await act(async () =>
      vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS + 50),
    );
    expect(threadPopover()).toBeNull();

    // Opening row 2's card while row 1's is open keeps only row 2's card open.
    fireEvent.pointerLeave(row1, { pointerType: "mouse" });
    fireEvent.pointerEnter(row1, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 12,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    expect(threadPopover()?.textContent).toContain("First task");

    fireEvent.pointerEnter(row2, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 42,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    expect(
      document.querySelectorAll("[data-ws-sidebar-thread-popover]"),
    ).toHaveLength(1);
    expect(threadPopover()?.textContent).toContain("Second task");

    // Scrolling the sidebar closes the open card immediately.
    fireEvent.wheel(row2);
    expect(threadPopover()).toBeNull();

    slot.lifecycle.unmount();
  });

  it("includes a concise Up Next score breakdown when hovering a top-level Up Next thread, and omits it for child threads", async () => {
    const turnEndedAt = NOW - 35 * MIN;
    const slot = await mount(
      [
        sidebarThread("parent", {
          sectionId: "sec_a",
          title: "Respond to Sam's migration question",
          latestAttentionAt: turnEndedAt,
          isUnread: true,
          hasPendingInteraction: true,
        }),
        sidebarThread("child", {
          parentThreadId: "parent",
          sectionId: "sec_a",
          title: "Benchmark migration SQL",
          latestAttentionAt: turnEndedAt,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false, showUpNext: true },
        sections: [section("sec_a", "Platform")],
        tree: {
          workstreams: [workstream("ws_plat", "Platform", null)],
          groups: { sec_a: "ws_plat" },
        },
        rpc: {
          state: () => ({
            analysis: {
              parent: {
                state: "needs-input",
                goal: "Unblock Sam's database migration PR",
                recap: "Drafted reply for Sam",
                ask: "Send the reply now?",
                digest: null,
                subject: null,
                drift: null,
                driftSectionId: null,
                revision: turnEndedAt,
                at: turnEndedAt,
                model: "test",
              },
            },
            upNextSignals: {
              parent: {
                probs: {
                  reviewingOthersWork: 0,
                  replyOwedToPerson: 0.95,
                  undeliveredHandoff: 0.85,
                  activelyBroken: 0,
                  quickActionRemaining: 0.92,
                  midTaskUnblock: 0,
                  alreadyCompleted: 0,
                  exploratoryOrIterative: 0,
                },
                revision: turnEndedAt,
                at: turnEndedAt + 1_000,
                model: UP_NEXT_SIGNAL_MODEL,
                traceId: null,
              },
            },
            recaps: {},
            order: { workstreams: [], threads: {}, focused: [] },
            snoozes: {},
            snoozePrefs: { presets: [], wakeOnEvents: true, wakeEvents: [] },
            tree: {
              workstreams: [workstream("ws_plat", "Platform", null)],
              groups: { sec_a: "ws_plat" },
            },
          }),
        },
      },
    );

    const upNext = await slot.findByRole("region", { name: "Up Next" });
    const parentRow = rowOf(upNext, "parent");

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    fireEvent.pointerEnter(parentRow, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 20,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));

    const card = threadPopover()!;
    expect(card).not.toBeNull();
    const reasonSection = card.querySelector("[data-ws-up-next-reason]")!;
    expect(reasonSection).not.toBeNull();
    expect(reasonSection.textContent).toContain("Up Next");
    expect(reasonSection.textContent).toContain(
      "Waiting on your open question card.",
    );
    // Resting view stays compact with placement note and factors behind the Why disclosure.
    expect(reasonSection.querySelector("[data-ws-up-next-details]")).toBeNull();
    expect(reasonSection.textContent).not.toContain("+18.0");
    expect(reasonSection.textContent).not.toContain("Base");
    expect(reasonSection.textContent).not.toContain("0.95");
    expect(reasonSection.textContent?.toLowerCase()).not.toContain("protected");
    expect(reasonSection.textContent?.toLowerCase()).not.toContain("grace");

    // Expanding Why reveals the placement rule and grouped qualitative strength bars.
    const whyButton = within(reasonSection as HTMLElement).getByRole("button", {
      name: "Why",
    });
    expect(whyButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(whyButton);
    expect(whyButton.getAttribute("aria-expanded")).toBe("true");
    const details = reasonSection.querySelector("[data-ws-up-next-details]")!;
    expect(details).not.toBeNull();
    expect(details.textContent).toContain(
      "Open decision cards get priority in Up Next until you respond.",
    );
    expect(details.textContent).toContain("Ranked higher by");
    const factorsList = reasonSection.querySelector(
      "[data-ws-up-next-factors]",
    )!;
    expect(factorsList).not.toBeNull();
    expect(factorsList.textContent).toContain("Open question card");
    expect(factorsList.textContent).toContain("Reply owed to colleague");
    expect(factorsList.textContent).toContain("Quick action closes it");
    expect(factorsList.textContent).toContain("Recent activity");
    expect(
      within(factorsList as HTMLElement).getAllByRole("img", {
        name: /boost$/,
      }).length,
    ).toBeGreaterThan(0);
    expect(reasonSection.textContent).not.toContain("+18.0");
    expect(reasonSection.textContent).not.toContain("Base");
    expect(reasonSection.textContent).not.toContain("0.95");
    expect(reasonSection.querySelector("[data-ws-up-next-debug]")).toBeNull();

    // Close parent card, expand its child thread in Up Next, and verify the child omits Up Next reasons.
    fireEvent.pointerDown(parentRow, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 20,
    });
    expect(threadPopover()).toBeNull();

    fireEvent.click(
      within(parentRow).getByRole("button", { name: "Show child threads" }),
    );
    const childRow = rowOf(upNext, "child");
    fireEvent.pointerEnter(childRow, {
      pointerType: "mouse",
      clientX: 50,
      clientY: 50,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    const childCard = threadPopover()!;
    expect(childCard).not.toBeNull();
    expect(childCard.textContent).toContain("Benchmark migration SQL");
    expect(childCard.querySelector("[data-ws-up-next-reason]")).toBeNull();

    slot.lifecycle.unmount();
  });

  it("reveals internal tier and score inside the expanded Why panel only when Debug UI is enabled", async () => {
    const turnEndedAt = NOW - 5 * MIN;
    const slot = await mount(
      [
        sidebarThread("t1", {
          sectionId: "sec_a",
          title: "Draft Slack reply for Ally",
          latestAttentionAt: turnEndedAt,
          isUnread: false,
        }),
      ],
      {
        activeThreadId: null,
        settings: {
          showRecent: false,
          showUpNext: true,
        },
        sections: [section("sec_a", "Vercel")],
        tree: {
          workstreams: [workstream("ws_vercel", "Vercel", null)],
          groups: { sec_a: "ws_vercel" },
        },
        rpc: {
          prefs: () => ({
            prefs: parsePrefs({
              sidebar: { showRecent: false, showUpNext: true },
              advanced: { debugUi: true },
            }),
          }),
          state: () => ({
            analysis: {},
            upNextSignals: {
              t1: {
                probs: {
                  reviewingOthersWork: 0,
                  replyOwedToPerson: 0.92,
                  undeliveredHandoff: 0.85,
                  activelyBroken: 0,
                  quickActionRemaining: 0.9,
                  midTaskUnblock: 0,
                  alreadyCompleted: 0.05,
                  exploratoryOrIterative: 0,
                },
                revision: turnEndedAt,
                at: turnEndedAt + 1_000,
                model: UP_NEXT_SIGNAL_MODEL,
                traceId: null,
              },
            },
            recaps: {},
            order: { workstreams: [], threads: {}, focused: [] },
            snoozes: {},
            snoozePrefs: { presets: [], wakeOnEvents: true, wakeEvents: [] },
            tree: {
              workstreams: [workstream("ws_vercel", "Vercel", null)],
              groups: { sec_a: "ws_vercel" },
            },
          }),
        },
      },
    );

    const upNext = await slot.findByRole("region", { name: "Up Next" });
    const row = rowOf(upNext, "t1");

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    fireEvent.pointerEnter(row, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 20,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));

    const card = threadPopover()!;
    const reasonSection = card.querySelector("[data-ws-up-next-reason]")!;
    expect(reasonSection.textContent).toContain(
      "Colleague waiting on a quick reply. Moves higher in 10m.",
    );
    // Even with debug UI on, resting headline stays plain English.
    expect(reasonSection.querySelector("[data-ws-up-next-debug]")).toBeNull();

    fireEvent.click(
      within(reasonSection as HTMLElement).getByRole("button", { name: "Why" }),
    );
    const debugRow = reasonSection.querySelector("[data-ws-up-next-debug]")!;
    expect(debugRow).not.toBeNull();
    expect(debugRow.textContent).toContain("Protected (colleague-waiting)");
    expect(debugRow.textContent).toMatch(/Score \d+/);

    slot.lifecycle.unmount();
  });

  it("shows snooze wake time and reason when hovering a snoozed thread row", async () => {
    const wakeAt = NOW + 2 * 60 * MIN;
    const slot = await mount(
      [
        sidebarThread("s1", {
          sectionId: "sec_a",
          title: "Wait for staging deploy",
          latestAttentionAt: NOW - 20 * MIN,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false, showUpNext: false, showSnoozed: true },
        sections: [section("sec_a", "Ops")],
        snoozes: {
          s1: {
            until: wakeAt,
            events: true,
            reason: "Waiting for nightly build to finish",
            attentionAt: NOW - 20 * MIN,
            at: NOW - 5 * MIN,
          },
        },
      },
    );

    const snoozed = await slot.findByRole("region", { name: "Snoozed" });
    const toggleSnoozed = within(
      within(snoozed).getByRole("heading"),
    ).getByRole("button");
    if (toggleSnoozed.getAttribute("aria-expanded") === "false") {
      fireEvent.click(toggleSnoozed);
    }
    const row = rowOf(snoozed, "s1");

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    fireEvent.pointerEnter(row, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 20,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));

    const card = threadPopover()!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Snoozed");
    expect(card.textContent).toContain("or an update");
    expect(card.textContent).toContain("Waiting for nightly build to finish");
    expect(card.querySelector("[data-ws-up-next-reason]")).toBeNull();

    // Ensure Escape closes the popover cleanly.
    fireEvent.keyDown(document, { key: "Escape" });
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByRole("tooltip")).toBeNull();

    slot.lifecycle.unmount();
  });

  it("renders numbered unblock steps on Blocked rows, one-PR-per-row titles with Draft cues and overflow count, workstream in the header, and status in the footer", async () => {
    const slot = await mount(
      [
        sidebarThread("b1", {
          sectionId: "sec_a",
          title: "Shipping docs preview deploys",
          latestAttentionAt: NOW - 2 * 60 * MIN,
          isUnread: true,
        }),
        sidebarThread("sparse", {
          sectionId: "sec_a",
          title: "Planning the next release",
          latestAttentionAt: NOW - 24 * 60 * MIN,
        }),
      ],
      {
        activeThreadId: null,
        settings: { showRecent: false, showUpNext: false },
        sections: [section("sec_a", "bb Plugins")],
        tree: {
          workstreams: [workstream("ws_plugins", "bb Plugins", null)],
          groups: { sec_a: "ws_plugins" },
          categories: {
            ws_plugins: {
              id: "gen_plugins",
              categories: [
                {
                  id: "cat_deploy",
                  name: "Deployments",
                  threadIds: ["b1"],
                },
              ],
            },
          },
        },
        recaps: {
          b1: {
            id: "rec_b1",
            turnId: "turn_1",
            at: NOW - 2 * 60 * MIN,
            state: "blocked",
            headline: "Preview deploys fail because the Vercel token expired",
            latest: [],
            unblock: [
              "Create a new token in Vercel team settings",
              "Save it as VERCEL_TOKEN in repository secrets",
            ],
            review: ["Check preview deployment URL", "Verify token scope"],
            links: [],
          },
        },
        rpc: {
          pullRequests: () => ({
            items: [
              trackedPullRequest({
                id: "pr_1",
                number: 101,
                title: "Deploy docs previews from CI",
                status: "ready",
                links: [link("b1", { position: 0 })],
              }),
              trackedPullRequest({
                id: "pr_2",
                number: 102,
                title: "Emit attribution events for agent PRs",
                status: "draft",
                links: [link("b1", { position: 1 })],
              }),
              trackedPullRequest({
                id: "pr_3",
                number: 103,
                title: "Retry expired preview tokens",
                status: "running",
                links: [link("b1", { position: 2 })],
              }),
              trackedPullRequest({
                id: "pr_4",
                number: 104,
                title: "Fourth linked PR past cap",
                status: "merged",
                links: [link("b1", { position: 3 })],
              }),
            ],
          }),
        },
      },
    );

    const region = await slot.findByRole("region", { name: "bb Plugins" });
    const blockedRow = rowOf(region, "b1");
    const sparseRow = rowOf(region, "sparse");

    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);

    // Blocked thread: numbered "Needs you to" unblock steps, PR titles + Draft cue + overflow, workstream in footer.
    fireEvent.pointerEnter(blockedRow, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 20,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));

    const blockedCard = threadPopover()!;
    expect(blockedCard).not.toBeNull();
    expect(blockedCard.textContent).toContain("Blocked");
    expect(blockedCard.textContent).toContain("Needs you to");
    const steps = blockedCard.querySelector("[data-ws-unblock-steps]")!;
    expect(steps.querySelectorAll("li")).toHaveLength(2);
    expect(steps.textContent).toContain(
      "Create a new token in Vercel team settings",
    );
    expect(steps.textContent).toContain(
      "Save it as VERCEL_TOKEN in repository secrets",
    );

    const prs = blockedCard.querySelector("[data-ws-linked-prs]")!;
    expect(prs.textContent).toContain("#101");
    expect(prs.textContent).toContain("Deploy docs previews from CI");
    expect(prs.textContent).toContain("Ready");
    expect(prs.textContent).toContain("#102");
    expect(prs.textContent).toContain("Emit attribution events for agent PRs");
    expect(prs.textContent).toContain("Draft");
    expect(prs.textContent).toContain("#103");
    expect(prs.textContent).toContain("Running");
    expect(prs.textContent).not.toContain("#104");
    expect(prs.textContent).toContain("+1 more pull request");

    const header = blockedCard.querySelector(
      "[data-ws-thread-popover-header]",
    )!;
    expect(header).not.toBeNull();
    expect(header.textContent).toContain("bb Plugins");
    expect(header.textContent).toContain("Deployments");
    expect(blockedCard.textContent).not.toContain("2 steps");

    const footer = blockedCard.querySelector(
      "[data-ws-thread-popover-footer]",
    )!;
    expect(footer).not.toBeNull();
    expect(footer.textContent).toContain("Blocked");

    // Sparse thread with no status or project keeps workstream on line 1 and omits the footer.
    fireEvent.pointerEnter(sparseRow, {
      pointerType: "mouse",
      clientX: 40,
      clientY: 50,
    });
    await act(async () => vi.advanceTimersByTimeAsync(ROW_POPOVER_SETTLE_MS));
    const sparseCard = threadPopover()!;
    expect(sparseCard).not.toBeNull();
    expect(sparseCard.textContent).toContain("bb Plugins");
    expect(sparseCard.textContent).toContain("Planning the next release");
    expect(
      sparseCard.querySelector("[data-ws-thread-popover-footer]"),
    ).toBeNull();

    slot.lifecycle.unmount();
  });
});
