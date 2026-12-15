// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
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
  ThreadPullRequests,
  ThreadPullRequestsCardSection,
} from "../../src/app/pullRequests/ThreadPullRequests.tsx";
import { PullRequestsRealtime } from "../../src/app/pullRequests/store.ts";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import type { PrWatchSummary } from "../../src/server/contract.ts";
import {
  NOW,
  check,
  link,
  trackedPullRequest,
} from "./pull-request-fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const pr = (overrides: Partial<TrackedPullRequest> = {}) =>
  trackedPullRequest({ links: [link("t1")], ...overrides });

function mount(
  items: TrackedPullRequest[],
  options: { threadId?: string; openUrl?: (url: string) => boolean } = {},
) {
  const openUrl = vi.fn(options.openUrl ?? (() => true));
  const slot = renderSlot(
    {
      component: () => (
        <>
          <ThreadPullRequests />
          <PullRequestsRealtime />
        </>
      ),
    },
    {},
    {
      openUrl,
      composer: {
        scope: {
          kind: "thread",
          projectId: "proj_1",
          environmentId: null,
          threadId: options.threadId ?? "t1",
        },
      },
      rpc: { pullRequests: () => ({ items }) } as never,
    },
  );
  return { slot, openUrl };
}

const strip = (slot: ReturnType<typeof mount>["slot"]) =>
  slot.findByRole("list", { name: "Linked pull requests" });

describe("the thread's pull request strip", () => {
  it("draws nothing for a thread that links no pull request", async () => {
    const { slot } = mount([pr({ number: 7, links: [link("someone_else")] })]);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "pullRequests" }),
      ),
    );
    await Promise.resolve();
    expect(slot.container.innerHTML).toBe("");
  });

  it("shows one chip with its glyph, number, and title without a literal status label", async () => {
    const target = pr({ number: 46, title: "Serve the dial", status: "ready" });
    const { slot } = mount([target]);
    const list = await strip(slot);
    const chip = within(list).getByRole("link");
    expect(chip.getAttribute("href")).toBe(target.url);
    expect(chip.getAttribute("aria-label")).toBe(
      "Pull request 46: Serve the dial, Ready",
    );
    expect(chip.textContent).toBe("#46Serve the dial");
    expect(chip.getAttribute("data-tone")).toBe("ready");
    expect(list.hasAttribute("data-multiple")).toBe(false);
  });

  it("orders several chips as the thread linked them, conveys tone via icon color, and omits literal status labels", async () => {
    const { slot } = mount([
      pr({
        number: 50,
        title: "Fix the gangway",
        status: "failing",
        checks: [check("test", "failed"), check("lint", "failed")],
        links: [link("t1", { position: 2 })],
      }),
      pr({
        number: 48,
        title: "Paint the buoys",
        links: [link("t1", { position: 0 })],
        viewerLogin: "reviewer",
        author: "octo",
        reviewRequests: ["reviewer"],
      }),
      pr({
        number: 49,
        title: "Dredge the channel",
        links: [link("t1", { position: 1 })],
        mergeable: "CONFLICTING",
        mergeStateStatus: "DIRTY",
      }),
      pr({
        number: 51,
        title: "Old harbor sign",
        status: "merged",
        links: [link("t1", { position: 3 })],
      }),
      pr({
        number: 52,
        title: "Draft lighthouse",
        status: "draft",
        links: [link("t1", { position: 4 })],
      }),
    ]);
    const list = await strip(slot);
    expect(list.hasAttribute("data-multiple")).toBe(true);
    const chips = within(list).getAllByRole("link");
    expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual([
      "Pull request 48: Paint the buoys, Re-review",
      "Pull request 49: Dredge the channel, Conflicts",
      "Pull request 50: Fix the gangway, 2 failing",
      "Pull request 51: Old harbor sign, Merged",
      "Pull request 52: Draft lighthouse",
    ]);
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "#48Paint the buoys",
      "#49Dredge the channel",
      "#50Fix the gangway",
      "#51Old harbor sign",
      "#52Draft lighthouse",
    ]);
    expect(chips.map((chip) => chip.getAttribute("data-tone"))).toEqual([
      "attention",
      "attention",
      "failing",
      "merged",
      "muted",
    ]);
  });

  it("keeps refresh error details in aria-label and popover without showing a status label on the chip", async () => {
    const { slot } = mount([
      pr({
        number: 60,
        title: "Check the beacon",
        status: "running",
        error: "gh isn’t signed in",
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("link");
    expect(chip.textContent).toBe("#60Check the beacon");
    expect(chip.getAttribute("aria-label")).toContain("Can’t refresh");
  });

  it("opens the GitHub URL in the browser on click without opening a side panel", async () => {
    const target = pr({ number: 46, title: "Serve the dial" });
    const { slot, openUrl } = mount([target]);
    fireEvent.click(within(await strip(slot)).getByRole("link"));
    expect(openUrl).toHaveBeenCalledWith(target.url);
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  it("refuses unsafe URLs instead of rendering a link", async () => {
    const target = pr({ number: 46, url: "javascript:alert(1)" });
    const { slot } = mount([target]);
    const list = await strip(slot);
    expect(within(list).queryByRole("link")).toBeNull();
    expect(list.textContent).toContain("#46");
  });

  it("shows the shared lightweight PR popover on focus, links aria-describedby, and closes on blur", async () => {
    const { slot } = mount([
      pr({
        number: 46,
        title: "Serve the dial",
        status: "waiting",
        reason: "Behind the base branch",
        reviewDecision: "CHANGES_REQUESTED",
        checks: [check("build", "passed"), check("test", "running")],
        unresolvedReviewThreads: 2,
        author: "octo",
        additions: 120,
        deletions: 14,
        changedFiles: 5,
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("link");
    expect(chip.getAttribute("aria-describedby")).toBeNull();
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(chip.getAttribute("aria-describedby")).toBe(popover.id);
    expect(popover.textContent).toContain("Serve the dial");
    expect(popover.textContent).toContain("tidewater/harbor");
    expect(popover.textContent).toContain("#46");
    expect(popover.textContent).toContain("octo");
    expect(popover.textContent).toContain("5 files");
    expect(popover.textContent).toContain("+120");
    expect(popover.textContent).toContain("−14");
    expect(popover.textContent).toContain("Changes requested");
    expect(popover.textContent).toContain("Behind the base branch");
    expect(popover.textContent).toContain("1 running, 1 passed");
    expect(popover.textContent).toContain("Review threads");
    expect(popover.textContent).toContain("2 unresolved");
    expect(popover.textContent).not.toContain("·");
    fireEvent.blur(chip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(chip.getAttribute("aria-describedby")).toBeNull();
  });

  it("lists failing check names, tightened conflicts, stale age without raw error, and auto-merge", async () => {
    const { slot } = mount([
      pr({
        number: 58,
        title: "Tighten webhook signature check",
        status: "failing",
        reason: "3 checks failing",
        checks: [
          check("build", "passed"),
          check("Run Evo evals", "failed"),
          check("Vercel CI", "failed"),
          check("Typecheck", "failed"),
          check("Deploy preview", "running"),
        ],
        reviewDecision: "REVIEW_REQUIRED",
        mergeable: "CONFLICTING",
        mergeStateStatus: "DIRTY",
        baseRefName: "main",
        error: "host plugin worker exited (0)",
        lastSuccessAt: NOW - 14 * 60_000,
        autoMerge: {
          enabledAt: new Date(NOW).toISOString(),
          mergeMethod: "SQUASH",
        },
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("link");
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Checks failing");
    expect(popover.textContent).toContain("3 failing, 1 running, 1 passed");
    expect(popover.textContent).toContain("Run Evo evals");
    expect(popover.textContent).toContain("Vercel CI");
    expect(popover.textContent).toContain("+1 more failing");
    expect(popover.textContent).not.toContain("3 checks failing");
    expect(popover.textContent).toContain("Required");
    expect(popover.textContent).not.toContain("Review required");
    expect(popover.textContent).toContain("With main");
    expect(popover.textContent).not.toContain("Conflicts with main");
    expect(popover.textContent).toContain("Squash when ready");
    expect(popover.textContent).toContain(
      "Couldn’t refresh; status from 14 minutes ago.",
    );
    expect(popover.textContent).not.toContain("host plugin worker exited");
  });

  it("omits historical Checks and Review rows on settled PRs and notes the target branch", async () => {
    const { slot } = mount([
      pr({
        number: 61,
        title: "Shipped ledger fix",
        status: "merged",
        mergedAt: new Date(NOW - 30 * 60_000).toISOString(),
        baseRefName: "main",
        checks: [check("build", "passed")],
        reviewDecision: "APPROVED",
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("link");
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Merged 30 minutes ago");
    expect(popover.textContent).toContain("Merged into main");
    expect(popover.textContent).not.toContain("Checks");
    expect(popover.textContent).not.toContain("Approved");
  });

  it("hides above the composer while this pane's inline thread context card is visible and returns when unpinned or removed", async () => {
    const target = pr({ number: 46, title: "Serve the dial", status: "ready" });
    const slot = renderSlot(
      {
        component: () => (
          <div data-thread-window="">
            <div data-scroll-footer="">
              <ThreadPullRequests />
            </div>
            <div data-scroll-overlay="">
              <div data-thread-context-card="" />
            </div>
            <PullRequestsRealtime />
          </div>
        ),
      },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "t1",
          },
        },
        rpc: { pullRequests: () => ({ items: [target] }) } as never,
      },
    );

    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "pullRequests" }),
      ),
    );
    await Promise.resolve();
    expect(
      slot.queryByRole("list", { name: "Linked pull requests" }),
    ).toBeNull();

    // Unpinning the thread context card hides it; composer chips appear.
    const card = slot.container.querySelector<HTMLElement>(
      "[data-thread-context-card]",
    )!;
    act(() => {
      card.hidden = true;
    });
    const list = await strip(slot);
    expect(within(list).getByRole("link").textContent).toBe(
      "#46Serve the dial",
    );

    // Pinning the card again hides the composer chips.
    act(() => {
      card.hidden = false;
    });
    await waitFor(() =>
      expect(
        slot.queryByRole("list", { name: "Linked pull requests" }),
      ).toBeNull(),
    );

    // Narrowing the pane unmounts the inline card; composer chips appear again.
    const overlay = slot.container.querySelector<HTMLElement>(
      "[data-scroll-overlay]",
    )!;
    act(() => {
      card.remove();
    });
    await strip(slot);

    // Widening the pane remounts the inline card; composer chips hide again.
    act(() => {
      const remounted = document.createElement("div");
      remounted.setAttribute("data-thread-context-card", "");
      overlay.appendChild(remounted);
    });
    await waitFor(() =>
      expect(
        slot.queryByRole("list", { name: "Linked pull requests" }),
      ).toBeNull(),
    );
  });

  it("ignores thread context cards outside this pane (header popover or sibling split pane)", async () => {
    const target = pr({ number: 46, title: "Serve the dial", status: "ready" });
    const popoverCard = document.createElement("div");
    popoverCard.setAttribute("data-thread-context-card", "");
    document.body.appendChild(popoverCard);
    try {
      const slot = renderSlot(
        {
          component: () => (
            <>
              <div data-thread-window="">
                <div data-scroll-footer="">
                  <ThreadPullRequests />
                </div>
                <div data-scroll-overlay="" />
              </div>
              <div data-thread-window="">
                <div data-scroll-overlay="">
                  <div data-thread-context-card="" />
                </div>
              </div>
              <PullRequestsRealtime />
            </>
          ),
        },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              projectId: "proj_1",
              environmentId: null,
              threadId: "t1",
            },
          },
          rpc: { pullRequests: () => ({ items: [target] }) } as never,
        },
      );
      const list = await strip(slot);
      expect(within(list).getByRole("link").textContent).toBe(
        "#46Serve the dial",
      );
    } finally {
      popoverCard.remove();
    }
  });
});

describe("the thread context card pull requests section", () => {
  function watchFor(
    target: TrackedPullRequest,
    overrides: Partial<PrWatchSummary> = {},
  ): PrWatchSummary {
    return {
      id: `watch_${target.number}`,
      threadId: "t1",
      prId: target.id,
      url: target.url,
      events: ["checks_settled", "merge_conflicts", "review_submitted"],
      note: null,
      status: "active",
      expiresAt: NOW + 7 * 86_400_000,
      archiveOnTimeout: false,
      archiveOnClose: false,
      createdAt: NOW - 60_000,
      triggeredAt: null,
      triggerSummary: null,
      waitingForSpendCap: false,
      readError: null,
      pausesStatusCheck: false,
      ...overrides,
    };
  }

  function mountCard(
    items: TrackedPullRequest[],
    options: {
      threadId?: string;
      openUrl?: (url: string) => boolean;
      watches?: PrWatchSummary[];
    } = {},
  ) {
    const openUrl = vi.fn(options.openUrl ?? (() => true));
    const watches = options.watches ?? [];
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ThreadPullRequestsCardSection
              threadId={options.threadId ?? "t1"}
              projectId="proj_1"
              environment={null}
            />
            <PullRequestsRealtime />
            <ServerStateRealtime />
          </>
        ),
      },
      {},
      {
        openUrl,
        rpc: {
          pullRequests: () => ({ items }),
          state: () => ({
            analysis: {},
            upNextSignals: {},
            recaps: {},
            pullRequestWatches: watches,
            dismissedRecaps: [],
            enhancedResponseRecaps: [],
            pendingQuestions: [],
            pendingQuestionKinds: {},
            pendingQuestionPrompts: {},
            order: { workstreams: [], threads: {}, focused: [] },
            snoozes: {},
            snoozePrefs: { presets: [], defaultPresetId: "" },
            tree: { workstreams: [], groups: {}, assignments: {}, revision: 1 },
            todos: [],
          }),
        } as never,
      },
    );
    return { slot, openUrl };
  }

  it("renders nothing when the thread links no pull requests", async () => {
    const { slot } = mountCard([
      pr({ number: 7, links: [link("someone_else")] }),
    ]);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "pullRequests" }),
      ),
    );
    await Promise.resolve();
    expect(slot.container.innerHTML).toBe("");
  });

  it("lists linked pull requests in link order inside a Pull requests section and opens GitHub on click", async () => {
    const first = pr({
      number: 46,
      title: "Serve the dial",
      status: "ready",
      links: [link("t1", { position: 0 })],
    });
    const second = pr({
      number: 47,
      title: "Fix the gangway",
      status: "failing",
      checks: [check("test", "failed")],
      links: [link("t1", { position: 1 })],
    });
    const { slot, openUrl } = mountCard([second, first]);
    const section = await slot.findByRole("region", {
      name: /Pull requests/,
    });
    expect(section.textContent).toContain("Pull requests");
    expect(section.textContent).toContain("2");

    const rows = within(section).getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Serve the dial#46, Ready",
      "Fix the gangway#47, 1 failing",
    ]);
    const tones = [...section.querySelectorAll("[data-tone]")].map((el) =>
      el.getAttribute("data-tone"),
    );
    expect(tones).toEqual(["ready", "failing"]);

    fireEvent.click(rows[0]!);
    expect(openUrl).toHaveBeenCalledWith(first.url);
    expect(slot.inspection.experimental_panelCalls).toEqual([]);
  });

  it("shows the shared PR popover on focus and closes on blur", async () => {
    const target = pr({
      number: 46,
      title: "Serve the dial",
      status: "waiting",
      reason: "Review required",
    });
    const { slot } = mountCard([target]);
    const row = await slot.findByRole("button", { name: /Serve the dial/ });
    fireEvent.focus(row);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Serve the dial");
    expect(popover.textContent).toContain("Review required");
    expect(popover.textContent).not.toContain("Waiting");
    fireEvent.blur(row);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("renders a non-interactive row for an unsafe URL", async () => {
    const { slot } = mountCard([
      pr({ number: 46, title: "Serve the dial", url: "javascript:alert(1)" }),
    ]);
    const section = await slot.findByRole("region", { name: /Pull requests/ });
    expect(within(section).queryByRole("button")).toBeNull();
    expect(section.textContent).toContain("Serve the dial");
    expect(section.textContent).toContain("#46");
  });

  it("shows a watch icon only on PRs with an active watch for this thread, without debug mode", async () => {
    const watched = pr({
      number: 46,
      title: "Serve the dial",
      status: "running",
      links: [link("t1", { position: 0 })],
    });
    const unwatched = pr({
      number: 47,
      title: "Fix the gangway",
      status: "waiting",
      links: [link("t1", { position: 1 })],
    });
    const { slot, openUrl } = mountCard([watched, unwatched], {
      watches: [
        watchFor(watched, {
          events: ["re_review_needed"],
          note: "Check author replies",
          archiveOnClose: true,
          archiveOnTimeout: true,
        }),
        watchFor(unwatched, { threadId: "other_thread" }),
        watchFor(unwatched, { id: "watch_ended", status: "triggered" }),
      ],
    });

    const section = await slot.findByRole("region", { name: /Pull requests/ });
    await waitFor(() => {
      expect(
        section.querySelectorAll("[data-ws-pr-watch-indicator]"),
      ).toHaveLength(1);
    });

    const rows = within(section).getAllByRole("button");
    expect(
      rows[0]!
        .querySelector("[data-ws-pr-watch-indicator]")
        ?.getAttribute("data-watch-tone"),
    ).toBe("active");
    expect(rows[0]!.textContent).toContain("Watching");
    expect(rows[1]!.querySelector("[data-ws-pr-watch-indicator]")).toBeNull();

    // Clicking the watch icon still opens the PR on GitHub.
    const indicator = rows[0]!.querySelector<HTMLElement>(
      "[data-ws-pr-watch-indicator]",
    )!;
    fireEvent.click(indicator);
    expect(openUrl).toHaveBeenCalledWith(watched.url);
  });

  it("explains what the watch icon means and its current status on hover without overlapping the PR popover", async () => {
    const target = pr({
      number: 46,
      title: "Serve the dial",
      status: "running",
    });
    const { slot } = mountCard([target], {
      watches: [
        watchFor(target, {
          events: ["checks_settled", "review_submitted"],
          note: "Merge once CI passes",
          archiveOnClose: true,
        }),
      ],
    });

    const section = await slot.findByRole("region", { name: /Pull requests/ });
    const indicator = await waitFor(() => {
      const el = section.querySelector<HTMLElement>(
        "[data-ws-pr-watch-indicator]",
      );
      expect(el).not.toBeNull();
      return el!;
    });

    // Hovering the indicator opens only the watch tooltip, not the PR popover.
    const rowWrapper = indicator.closest<HTMLElement>('[role="presentation"]')!;
    fireEvent.pointerEnter(rowWrapper, { pointerType: "mouse" });
    fireEvent.pointerEnter(indicator, { pointerType: "mouse" });
    fireEvent.pointerMove(indicator, { pointerType: "mouse" });

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("Watching pull request");
    expect(tooltip.textContent).toContain(
      "Wakes thread on completed checks, new reviews",
    );
    expect(tooltip.textContent).toContain("Merge once CI passes");
    expect(tooltip.textContent).toContain("Archives thread on close");
    expect(tooltip.textContent).toContain("Expires in 7d");
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);

    fireEvent.pointerLeave(indicator, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Moving from the watch icon back onto the PR title closes the watch tooltip
    // and hands off cleanly to the PR popover with only one tooltip visible.
    fireEvent.pointerEnter(rowWrapper, { pointerType: "mouse" });
    fireEvent.pointerEnter(indicator, { pointerType: "mouse" });
    fireEvent.pointerMove(indicator, { pointerType: "mouse" });
    await screen.findByRole("tooltip");
    fireEvent.pointerLeave(indicator, {
      pointerType: "mouse",
      relatedTarget: rowWrapper,
    });
    await waitFor(() => {
      const tooltips = screen.getAllByRole("tooltip");
      expect(tooltips).toHaveLength(1);
      expect(tooltips[0]!.textContent).toContain("tidewater/harbor");
      expect(tooltips[0]!.textContent).toContain("Watching pull request");
    });

    // Moving back onto the watch icon closes the PR popover and reopens the watch tooltip.
    fireEvent.pointerEnter(indicator, { pointerType: "mouse" });
    fireEvent.pointerMove(indicator, { pointerType: "mouse" });
    await waitFor(() => {
      const tooltips = screen.getAllByRole("tooltip");
      expect(tooltips).toHaveLength(1);
      expect(tooltips[0]!.textContent).toContain("Watching pull request");
      expect(tooltips[0]!.textContent).not.toContain("tidewater/harbor");
    });
  });

  it("shows spend-cap and read-error watch status on the indicator and in the focused PR popover", async () => {
    const pausedPr = pr({
      number: 51,
      title: "Hold for budget",
      status: "waiting",
      links: [link("t1", { position: 0 })],
    });
    const erroredPr = pr({
      number: 52,
      title: "Offline check",
      status: "waiting",
      links: [link("t1", { position: 1 })],
    });
    const { slot } = mountCard([pausedPr, erroredPr], {
      watches: [
        watchFor(pausedPr, { waitingForSpendCap: true }),
        watchFor(erroredPr, { readError: "host plugin worker exited (1)" }),
      ],
    });

    const section = await slot.findByRole("region", { name: /Pull requests/ });
    const indicators = await waitFor(() => {
      const found = [
        ...section.querySelectorAll<HTMLElement>(
          "[data-ws-pr-watch-indicator]",
        ),
      ];
      expect(found).toHaveLength(2);
      return found;
    });

    expect(indicators.map((el) => el.getAttribute("data-watch-tone"))).toEqual([
      "warning",
      "error",
    ]);

    const rows = within(section).getAllByRole("button");
    fireEvent.focus(rows[0]!);
    const pausedPopover = await screen.findByRole("tooltip");
    expect(pausedPopover.textContent).toContain("PR watch paused by spend cap");
    expect(pausedPopover.textContent).toContain(
      "this thread will wake when the spend cap lifts",
    );
    fireEvent.blur(rows[0]!);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    fireEvent.focus(rows[1]!);
    const erroredPopover = await screen.findByRole("tooltip");
    expect(erroredPopover.textContent).toContain("PR watch couldn’t refresh");
    expect(erroredPopover.textContent).toContain(
      "Couldn’t read this pull request from GitHub; retrying automatically.",
    );
    expect(erroredPopover.textContent).not.toContain(
      "host plugin worker exited",
    );
  });
});
