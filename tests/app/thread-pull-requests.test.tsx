// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThreadPullRequests } from "../../src/app/pullRequests/ThreadPullRequests.tsx";
import { PullRequestsRealtime } from "../../src/app/pullRequests/store.ts";
import { pullRequestSubPath } from "../../src/app/pullRequests/model.ts";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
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
  options: { openTab?: () => boolean; threadId?: string } = {},
) {
  return renderSlot(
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
      composer: {
        scope: {
          kind: "thread",
          projectId: "proj_1",
          environmentId: null,
          threadId: options.threadId ?? "t1",
        },
      },
      experimental_panel: { openTab: options.openTab ?? (() => true) },
      rpc: { pullRequests: () => ({ items }) } as never,
    },
  );
}

const strip = (slot: ReturnType<typeof mount>) =>
  slot.findByRole("list", { name: "Linked pull requests" });

describe("the thread's pull request strip", () => {
  it("draws nothing for a thread that links no pull request", async () => {
    const slot = mount([pr({ number: 7, links: [link("someone_else")] })]);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "pullRequests" }),
      ),
    );
    // The read settles with nothing for this thread.
    await Promise.resolve();
    expect(slot.container.innerHTML).toBe("");
  });

  it("shows one chip with its glyph, number, and title without a literal status label", async () => {
    const slot = mount([
      pr({ number: 46, title: "Serve the dial", status: "ready" }),
    ]);
    const list = await strip(slot);
    const chip = within(list).getByRole("button");
    expect(chip.getAttribute("aria-label")).toBe(
      "Pull request 46: Serve the dial, Ready",
    );
    expect(chip.textContent).toBe("#46Serve the dial");
    expect(chip.getAttribute("data-tone")).toBe("ready");
    expect(list.hasAttribute("data-multiple")).toBe(false);
  });

  it("orders several chips as the thread linked them, conveys tone via icon color, and omits literal status labels", async () => {
    const slot = mount([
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
    const chips = within(list).getAllByRole("button");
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
      "muted",
      "failing",
      "merged",
      "muted",
    ]);
  });

  it("keeps refresh error details in aria-label and tooltip without showing a status label on the chip", async () => {
    const slot = mount([
      pr({
        number: 60,
        title: "Check the beacon",
        status: "running",
        error: "gh isn’t signed in",
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("button");
    expect(chip.textContent).toBe("#60Check the beacon");
    expect(chip.getAttribute("aria-label")).toContain("Can’t refresh");
  });

  it("opens a chip's pull request in the thread's side panel", async () => {
    const target = pr({ number: 46, title: "Serve the dial" });
    const slot = mount([target]);
    fireEvent.click(within(await strip(slot)).getByRole("button"));
    expect(slot.inspection.experimental_panelCalls).toEqual([
      {
        method: "openTab",
        options: {
          tab: {
            id: "pull-request",
            context: { kind: "thread" },
            availability: "action",
          },
          params: { id: target.id },
          title: "#46",
        },
      },
    ]);
    expect(slot.inspection.navigateCalls).toEqual([]);
  });

  it("opens the Workstreams page's view when there is no side panel", async () => {
    const target = pr({ number: 46 });
    const slot = mount([target], { openTab: () => false });
    fireEvent.click(within(await strip(slot)).getByRole("button"));
    expect(slot.inspection.navigateCalls).toContainEqual(
      expect.objectContaining({
        method: "toPluginPanel",
        path: "home",
        options: { subPath: pullRequestSubPath(target.id) },
      }),
    );
  });

  it("describes a chip on hover, one fact to a line", async () => {
    const slot = mount([
      pr({
        number: 46,
        title: "Serve the dial",
        reason: "Review required",
        reviewDecision: "CHANGES_REQUESTED",
        checks: [check("build", "passed"), check("test", "running")],
        unresolvedReviewThreads: 2,
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("button");
    fireEvent.pointerMove(chip);
    fireEvent.pointerEnter(chip);
    const tooltip = await waitFor(() => {
      const el = document.querySelector('[role="tooltip"]');
      expect(el).not.toBeNull();
      return el!;
    });
    const lines = [
      ...tooltip.parentElement!.querySelectorAll(".flex-col > span"),
    ].map((line) => line.textContent);
    expect(lines).toEqual([
      "tidewater/harbor #46",
      "Serve the dial",
      "Review required",
      "1 of 2 checks passed",
      "Changes requested",
      "2 unresolved review threads",
    ]);
    expect(tooltip.parentElement!.textContent).not.toContain("·");
  });
});
