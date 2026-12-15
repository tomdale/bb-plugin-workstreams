// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { NewThreadRouting } from "../../src/app/composer/NewThreadRouting.tsx";
import { DEBOUNCE_MS } from "../../src/app/composer/timing.ts";
import type { Preview } from "../../src/server/preview.ts";
import { emptyState } from "./fixtures.ts";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function RootComposer() {
  return (
    <main data-app-composer-role="primary">
      <NewThreadRouting />
      <form data-promptbox="" />
    </main>
  );
}

describe("composer attached pull requests", () => {
  it("shows status icon, number, and title for fetched pull requests and clears them when removed", async () => {
    const pr42 = "https://github.com/acme/monorepo/pull/42";
    const pr99 = "https://github.com/acme/monorepo/pull/99";
    const pr7 = "https://github.com/acme/monorepo/pull/7";
    const pr8 = "https://github.com/acme/monorepo/pull/8";

    const preview = vi.fn(async (input: unknown): Promise<Preview> => {
      const { prompt } = input as { prompt: string };
      const pullRequests = [
        ...(prompt.includes(pr42)
          ? [
              {
                url: pr42,
                repository: "acme/monorepo",
                number: 42,
                title: "Send idempotency key on debits",
                state: "OPEN" as const,
                isDraft: false,
              },
            ]
          : []),
        ...(prompt.includes(pr99)
          ? [
              {
                url: pr99,
                repository: "acme/monorepo",
                number: 99,
                title: "WIP retry backoff",
                state: "OPEN" as const,
                isDraft: true,
              },
            ]
          : []),
        ...(prompt.includes(pr7)
          ? [
              {
                url: pr7,
                repository: "acme/monorepo",
                number: 7,
                title: "Shipped billing ledger",
                state: "MERGED" as const,
                isDraft: false,
              },
            ]
          : []),
        ...(prompt.includes(pr8)
          ? [
              {
                url: pr8,
                repository: "acme/monorepo",
                number: 8,
                title: "Abandoned experiment",
                state: "CLOSED" as const,
                isDraft: false,
              },
            ]
          : []),
      ];
      return {
        id: `preview-${pullRequests.length}`,
        traceId: null,
        confidence: "medium",
        reason: "Suggested from the draft.",
        subject: "Billing",
        workstreamId: "ws_billing",
        title: "Reviewing billing changes",
        ...(pullRequests.length > 0 ? { pullRequests } : {}),
      };
    });

    const slot = renderSlot(
      { component: RootComposer },
      {},
      {
        composer: {
          text: "",
          scope: { kind: "new-thread", projectId: "proj_1" },
          selection: { projectId: "proj_1" },
        },
        rpc: {
          prefs: () => ({
            prefs: {
              advanced: { debugUi: false },
              newWork: { suggestions: true },
            },
          }),
          state: () => emptyState(),
          tree: () => ({
            workstreams: [
              {
                id: "ws_billing",
                name: "Billing",
                description: "",
                parentId: null,
                aliases: [],
                projectId: "proj_1",
              },
            ],
            groups: {},
            assignments: {},
            revision: 1,
          }),
          draftIdentity: async () => ({ filed: false }),
          preview,
          previewCancel: async () => ({ canceled: true }),
        },
        sdk: { projects: { list: async () => [] } },
      },
    );

    try {
      expect(
        screen.queryByRole("list", { name: "Attached pull requests" }),
      ).toBeNull();

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        await slot.behavior.setComposerText(
          `compare ${pr42} ${pr99} ${pr7} ${pr8}`,
        );
        await act(async () => {
          await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
        });
      } finally {
        vi.useRealTimers();
      }

      const list = await screen.findByRole("list", {
        name: "Attached pull requests",
      });
      expect(list.hasAttribute("data-ws-composer-prs-multiple")).toBe(true);

      const openLink = screen.getByRole("link", {
        name: "PR #42: Send idempotency key on debits (acme/monorepo, Open)",
      });
      expect(openLink.getAttribute("href")).toBe(pr42);
      expect(openLink.getAttribute("data-pr-state")).toBe("open");
      expect(openLink.textContent).toContain("#42");
      expect(openLink.textContent).toContain("Send idempotency key on debits");

      expect(
        screen
          .getByRole("link", {
            name: "PR #99: WIP retry backoff (acme/monorepo, Draft)",
          })
          .getAttribute("data-pr-state"),
      ).toBe("draft");
      expect(
        screen
          .getByRole("link", {
            name: "PR #7: Shipped billing ledger (acme/monorepo, Merged)",
          })
          .getAttribute("data-pr-state"),
      ).toBe("merged");
      expect(
        screen
          .getByRole("link", {
            name: "PR #8: Abandoned experiment (acme/monorepo, Closed)",
          })
          .getAttribute("data-pr-state"),
      ).toBe("closed");

      // Typing more text while keeping one PR URL drops the removed PRs right
      // away while keeping the remaining PR visible without waiting for a new
      // preview round-trip.
      await slot.behavior.setComposerText(`review ${pr42} carefully`);
      await waitFor(() => {
        expect(screen.queryByRole("link", { name: /PR #99:/ })).toBeNull();
      });
      expect(screen.getByRole("link", { name: /PR #42:/ })).toBeTruthy();

      // Removing the last PR URL hides the indicator immediately.
      await slot.behavior.setComposerText("review this carefully");
      await act(async () => {});
      expect(
        screen.queryByRole("list", { name: "Attached pull requests" }),
      ).toBeNull();
    } finally {
      slot.lifecycle.unmount();
    }
  });
});
