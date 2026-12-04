// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveThreadChipInfo,
  ThreadChip,
} from "../../src/app/thread/ThreadChip.tsx";
import { emptyState, section, sidebarThread } from "./fixtures.ts";
import { trackedPullRequest } from "./pull-request-fixtures.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("deriveThreadChipInfo", () => {
  it("maps sidebar thread states to matching chip tones and labels", () => {
    const working = deriveThreadChipInfo({
      threadId: "thr_1",
      thread: sidebarThread("thr_1", {
        title: "Build pipeline",
        status: "active",
        indicator: "runtime",
      }),
      unlisted: undefined,
      analysis: undefined,
      recap: undefined,
    });
    expect(working).toMatchObject({
      href: "/projects/proj_1/threads/thr_1",
      title: "Build pipeline",
      status: "working",
      tone: "working",
      statusLabel: "Working",
    });

    const needsInput = deriveThreadChipInfo({
      threadId: "thr_2",
      thread: sidebarThread("thr_2", {
        title: "Approve rollout",
        hasPendingInteraction: true,
      }),
      unlisted: undefined,
      analysis: undefined,
      recap: undefined,
    });
    expect(needsInput).toMatchObject({
      status: "needs-input",
      tone: "needs-input",
      statusLabel: "Needs input",
    });

    const failed = deriveThreadChipInfo({
      threadId: "thr_3",
      thread: sidebarThread("thr_3", {
        title: "Migration run",
        status: "error",
      }),
      unlisted: undefined,
      analysis: undefined,
      recap: undefined,
    });
    expect(failed).toMatchObject({
      status: "failed",
      tone: "failed",
      statusLabel: "Failed",
    });
  });

  it("maps unlisted and archived threads cleanly", () => {
    const archived = deriveThreadChipInfo({
      threadId: "thr_arch",
      thread: undefined,
      unlisted: {
        threadId: "thr_arch",
        projectId: "proj_2",
        title: "Old investigation",
        status: "idle",
        runtimeStatus: "idle",
        hasPendingInteraction: false,
        isArchived: true,
      },
      analysis: undefined,
      recap: undefined,
    });
    expect(archived).toMatchObject({
      href: "/projects/proj_2/threads/thr_arch",
      title: "Old investigation",
      status: null,
      tone: "muted",
      statusLabel: "Archived",
    });

    const fallback = deriveThreadChipInfo({
      threadId: "thr_missing",
      thread: undefined,
      unlisted: null,
      analysis: undefined,
      recap: undefined,
      fallback: "thr_missing",
    });
    expect(fallback).toMatchObject({
      href: "/threads/thr_missing",
      title: "thr_missing",
      status: null,
      tone: "muted",
      statusLabel: null,
    });
  });
});

describe("ThreadChip", () => {
  it("renders a status-tinted chip and shows a two-band hover popover on focus", async () => {
    const now = Date.now() - 5 * 60_000;
    const thread = sidebarThread("thr_demo", {
      title: "Fix webhook retry backoff",
      sectionId: "sec_ws1",
      latestAttentionAt: now,
    });
    const pr = trackedPullRequest({
      id: "pr_1",
      number: 482,
      repository: "acme/billing",
      status: "ready",
      links: [
        {
          threadId: "thr_demo",
          source: "explicit",
          role: "author",
          position: 0,
          createdAt: now,
        },
      ],
    });
    const slot = renderSlot(
      { component: () => <ThreadChip threadId="thr_demo" inline /> },
      {},
      {
        sidebarThreads: {
          status: "ready",
          threads: [thread],
          sections: [section("sec_ws1", "Billing Reliability")],
          projects: [
            {
              id: "proj_1",
              name: "billing-service",
              isPersonal: false,
              href: "/projects/proj_1",
              settingsHref: "/projects/proj_1/settings",
            },
          ],
        },
        rpc: {
          state: () => ({
            ...emptyState(),
            analysis: {
              thr_demo: {
                state: "complete",
                goal: "Prevent duplicate webhook retries during failover",
                recap: "Added idempotency keys and backoff jitter to retries",
                digest: null,
                ask: null,
                revision: now,
                analyzedAt: now,
              },
            },
            tree: {
              workstreams: [
                {
                  id: "sec_ws1",
                  name: "Billing Reliability",
                  description: "",
                  parentId: null,
                  aliases: [],
                  color: { hue: 210, level: "normal" },
                },
              ],
              groups: {},
              assignments: {
                thr_demo: {
                  threadId: "thr_demo",
                  workstreamId: "sec_ws1",
                  status: "assigned",
                  provenance: "automatic",
                  label: "Billing Reliability",
                  ancestorIds: [],
                  evidence: null,
                  inheritedFrom: null,
                },
              },
              revision: 1,
            },
          }),
          pullRequests: () => ({ items: [pr] }),
        } as never,
      },
    );

    const chip = await slot.findByRole("link", {
      name: "Fix webhook retry backoff",
    });
    await waitFor(() => {
      expect(chip.dataset.tone).toBe("complete");
      expect(chip.dataset.status).toBe("complete");
    });
    expect(chip.classList.contains("ws-thread-chip")).toBe(true);
    expect(chip.hasAttribute("data-inline")).toBe(true);
    expect(chip.getAttribute("href")).toBe("/projects/proj_1/threads/thr_demo");

    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Billing Reliability");
    expect(popover.textContent).toContain("Complete");
    expect(popover.textContent).toContain("Fix webhook retry backoff");
    expect(popover.textContent).toContain("billing-service");
    expect(popover.textContent).toContain(
      "Added idempotency keys and backoff jitter to retries",
    );
    expect(popover.textContent).toContain("#482");

    fireEvent.blur(chip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("batches unlisted thread lookups via recap_agents and shows archived details", async () => {
    const recapAgents = vi.fn(
      async ({ threadIds }: { threadIds: string[] }) => ({
        agents: threadIds
          .filter((id) => id === "thr_arch")
          .map((threadId) => ({
            threadId,
            projectId: "proj_2",
            title: "Investigate flaky webhook test",
            status: "idle",
            runtimeStatus: "idle",
            hasPendingInteraction: false,
            isArchived: true,
          })),
      }),
    );
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ThreadChip threadId="thr_arch" fallback="thr_arch" inline />
            <ThreadChip threadId="thr_gone" fallback="thr_gone" inline />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          status: "ready",
          threads: [],
          sections: [],
          projects: [
            {
              id: "proj_2",
              name: "web-app",
              isPersonal: false,
              href: "/projects/proj_2",
              settingsHref: "/projects/proj_2/settings",
            },
          ],
        },
        rpc: {
          state: () => emptyState(),
          pullRequests: () => ({ items: [] }),
          recap_agents: recapAgents,
        } as never,
      },
    );

    const archivedChip = await slot.findByRole("link", {
      name: "Investigate flaky webhook test",
    });
    expect(recapAgents).toHaveBeenCalledTimes(1);
    expect(recapAgents).toHaveBeenCalledWith({
      threadIds: ["thr_arch", "thr_gone"],
    });
    expect(archivedChip.getAttribute("href")).toBe(
      "/projects/proj_2/threads/thr_arch",
    );
    expect(archivedChip.dataset.tone).toBe("muted");

    fireEvent.focus(archivedChip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Archived");
    expect(popover.textContent).toContain("web-app");

    const goneChip = slot.getByRole("link", { name: "thr_gone" });
    expect(goneChip.dataset.tone).toBe("muted");
  });
});
