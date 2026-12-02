// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RecapCard } from "../../src/app/composer/RecapCard.tsx";
import { emptyState, sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const RECAP = {
  id: "recap-1",
  turnId: "turn",
  at: 1,
  state: "complete",
  headline: "Building the card",
  latest: ["Card renders"],
  review: [],
  links: [],
  next: [],
};

function mount(dismissed: boolean) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return renderSlot(
    { component: RecapCard },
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
      sidebarThreads: { sections: [], threads: [sidebarThread("t1")] },
      rpc: {
        recapPrefs: () => ({
          prefs: {
            required: true,
            reminders: 3,
            layout: "full",
            hashDigits: null,
            hashLetters: null,
          },
        }),
        state: () => ({
          ...emptyState(),
          recaps: { t1: RECAP },
          dismissedRecaps: dismissed ? [RECAP.id] : [],
        }),
        archiveStatus: () => ({ recapId: null }),
        // The card's own read never answers: what shows is the snapshot's.
        recap_get: () => new Promise(() => {}),
        recap_agents: () => ({ agents: [] }),
      },
    },
  );
}

it("draws the snapshot's recap before its own read answers", async () => {
  const slot = await mount(false);
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.textContent).toContain("Building the card");
});

it("offers a dismissed snapshot recap back before its own read answers", async () => {
  const slot = await mount(true);
  await slot.findByRole("button", { name: "Show recap" });
  await waitFor(() =>
    expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull(),
  );
});
