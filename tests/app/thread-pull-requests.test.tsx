// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThreadPullRequests } from "../../src/app/pullRequests/ThreadPullRequests.tsx";
import { PullRequestsRealtime } from "../../src/app/pullRequests/store.ts";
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
      "muted",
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

  it("shows the shared lightweight PR popover on focus and closes on blur", async () => {
    const { slot } = mount([
      pr({
        number: 46,
        title: "Serve the dial",
        status: "waiting",
        reason: "Review required",
        reviewDecision: "CHANGES_REQUESTED",
        checks: [check("build", "passed"), check("test", "running")],
        unresolvedReviewThreads: 2,
      }),
    ]);
    const chip = within(await strip(slot)).getByRole("link");
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Serve the dial");
    expect(popover.textContent).toContain("harbor");
    expect(popover.textContent).toContain("#46");
    expect(popover.textContent).toContain("Waiting");
    expect(popover.textContent).toContain("Review required");
    expect(popover.textContent).toContain("1 of 2 checks passed");
    expect(popover.textContent).toContain("Changes requested");
    expect(popover.textContent).toContain("2 unresolved review threads");
    expect(popover.textContent).not.toContain("·");
    fireEvent.blur(chip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});
