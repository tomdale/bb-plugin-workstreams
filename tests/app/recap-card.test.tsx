// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { RecapCard } from "../../src/app/composer/RecapCard.tsx";
import {
  beginArrivingEnhancedResponse,
  settleArrivingEnhancedResponse,
  setThreadEnhancedResponseTurns,
  resetActiveEnhancedResponsesForTest,
} from "../../src/app/postTurn/activeEnhancedResponses.ts";
import {
  ARCHIVE_REFRESH_CHANNEL,
  archiveChannel,
} from "../../src/domain/changes.ts";
import {
  analysisArchiveId,
  recapInputSchema,
  recapSchema,
  toRecap,
  type RecapFiles,
} from "../../src/domain/recap.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";
import { hintText } from "./hints.ts";

const interactionOverride = vi.hoisted(() => ({
  value: null as boolean | null,
}));
const markdownRendering = vi.hoisted(() => ({
  enabled: false,
  fileUrls: false,
}));
vi.mock("@get-bb/plugin-sdk/app", async (importActual) => {
  const actual = await importActual<typeof import("@get-bb/plugin-sdk/app")>();
  const React = await import("react");
  const { default: ReactMarkdown } = await import("react-markdown");
  return {
    ...actual,
    Markdown: (props: React.ComponentProps<typeof actual.Markdown>) =>
      React.createElement(
        "div",
        {
          "data-testid": "recap-markdown-document",
          "data-thread-id": props.experimental_document?.threadId,
          "data-root-path": props.experimental_document?.rootPath,
          "data-target": JSON.stringify(props.experimental_document?.target),
        },
        // The SDK harness renders plain text; anchor regressions need BB's parser.
        markdownRendering.enabled
          ? React.createElement(
              ReactMarkdown,
              {
                ...(markdownRendering.fileUrls
                  ? {
                      // BB emits file URLs for local Markdown anchors. The default
                      // SDK harness has neither the parser nor this routing step.
                      urlTransform: (url: string) => url,
                      components: {
                        a: ({
                          href,
                          children,
                          title,
                        }: {
                          href?: string;
                          children?: React.ReactNode;
                          title?: string;
                        }) =>
                          React.createElement(
                            "a",
                            {
                              href: href?.startsWith("/")
                                ? `file://${href}`
                                : href,
                              title,
                            },
                            children,
                          ),
                      },
                    }
                  : {}),
              },
              props.content,
            )
          : React.createElement(actual.Markdown, props),
      ),
    experimental_useSidebarThreads: () => {
      const state = actual.experimental_useSidebarThreads();
      return interactionOverride.value === null
        ? state
        : {
            ...state,
            threads: state.threads.map((thread) =>
              thread.id === "t1"
                ? {
                    ...thread,
                    hasPendingInteraction: interactionOverride.value,
                  }
                : thread,
            ),
          };
    },
  };
});

// The harness's composer can't start a send after mount, so tests force the
// sending state through this override; null defers to the real hook.
const sendingOverride = vi.hoisted(() => ({ value: null as boolean | null }));
vi.mock("../../src/app/composer/useContinuing.ts", async (importActual) => {
  const actual =
    await importActual<
      typeof import("../../src/app/composer/useContinuing.ts")
    >();
  return {
    ...actual,
    useContinuing: (input: Parameters<typeof actual.useContinuing>[0]) => {
      const real = actual.useContinuing(input);
      return sendingOverride.value ?? real;
    },
  };
});

afterEach(() => {
  markdownRendering.enabled = false;
  markdownRendering.fileUrls = false;
  sendingOverride.value = null;
  interactionOverride.value = null;
  resetActiveEnhancedResponsesForTest();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Radix sizes a hint's arrow with a ResizeObserver, which jsdom lacks.
function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

// Continuing a thread declines that recap for the browser session. Each test
// needs a distinct identity without resetting the app's entire module graph.
let recapId: string;
beforeEach(({ task }) => {
  recapId = task.id;
});

const RECAP = {
  turnId: "turn",
  at: 1,
  state: "complete",
  headline: "Building the card",
  latest: ["Card renders"],
  review: [],
  links: [],
  next: [],
};

async function mount(
  options: {
    layout?: string;
    composer?: { text?: string };
    recap?: Record<string, unknown> | null;
    hasEnhancedResponse?: boolean;
    composerShell?: "anchored" | "loading" | "without anchor";
    files?: RecapFiles | null;
    archivable?: boolean;
    archiveStatus?: () =>
      { recapId: string | null } | Promise<{ recapId: string | null }>;
    pendingThreadId?: string;
    threads?: ReturnType<typeof sidebarThread>[];
    archive?: () => { ok: boolean } | Promise<{ ok: boolean }>;
    send?: (input: unknown) => { ok: boolean } | Promise<{ ok: boolean }>;
    agents?: (input: { threadIds: string[] }) => { agents: unknown[] };
    watchRpc?: Record<string, (input: unknown) => unknown>;
    openTab?: () => boolean;
  } = {},
) {
  const banner = {
    component: options.composerShell
      ? () => (
          <div data-app-composer="">
            <RecapCard />
            <div
              data-promptbox=""
              style={{ backgroundColor: "rgb(60, 70, 80)" }}
            />
            {options.composerShell !== "without anchor" && (
              <div data-follow-up-composer-anchor="">
                {options.composerShell === "anchored" && (
                  <div
                    data-promptbox=""
                    style={{ backgroundColor: "rgb(10, 20, 30)" }}
                  />
                )}
              </div>
            )}
          </div>
        )
      : options.watchRpc
        ? () => (
            <>
              <ServerStateRealtime />
              <RecapCard />
            </>
          )
        : RecapCard,
  };
  let recap =
    options.recap === null ? null : { ...RECAP, id: recapId, ...options.recap };
  let dismissed = false;
  let waitingCancelled = false;
  return renderSlot(
    banner,
    {},
    {
      composer: {
        ...options.composer,
        scope: {
          kind: "thread",
          projectId: "proj_1",
          environmentId: null,
          threadId: "t1",
        },
      },
      sidebarThreads: {
        sections: [
          { id: "ws", name: "Workstream", createdAt: 0, updatedAt: 0 },
        ],
        threads: options.threads ?? [
          sidebarThread("t1", {
            latestAttentionAt: 500,
            hasPendingInteraction: options.pendingThreadId === "t1",
          }),
          sidebarThread("other", {
            hasPendingInteraction: options.pendingThreadId === "other",
          }),
        ],
      },
      rpc: {
        recapPrefs: () => ({
          prefs: {
            required: true,
            layout: options.layout ?? "full",
          },
        }),
        state: () => emptyState(),
        ...options.watchRpc,
        archiveStatus:
          options.archiveStatus ??
          (() => ({
            recapId: options.archivable ? (recap?.id ?? null) : null,
          })),
        archive: options.archive ?? (() => ({ ok: true })),
        recap_get: () => ({
          recap,
          dismissed,
          waitingCancelled,
          hasEnhancedResponse: options.hasEnhancedResponse ?? false,
          files:
            options.files === undefined
              ? { environmentId: "env_1", root: "/work", hostId: "host_1" }
              : options.files,
        }),
        recap_dismiss: () => {
          dismissed = true;
          if (recap?.state === "waiting") waitingCancelled = true;
          return { ok: true };
        },
        recap_restore: () => {
          dismissed = false;
          return { ok: true };
        },
        recap_send:
          options.send ??
          (() => {
            throw new Error("unexpected recap_send");
          }),
        recap_agents: (input: unknown) =>
          options.agents?.(input as { threadIds: string[] }) ?? { agents: [] },
      },
      ...(options.openTab
        ? { experimental_panel: { openTab: options.openTab } }
        : {}),
    },
  );
}

it("renders a stored card's full values with code formatting and clickable links", async () => {
  markdownRendering.enabled = true;
  const explanation =
    "The full explanation must survive the card conversion without dropping its final conclusion "
      .repeat(3)
      .trim();
  const markdown = `${explanation} with \`non-null\` and [the schema](https://example.com/schema)`;
  // Longer than the tool accepts: rows stored before the tool set the card.
  const recap = recapSchema.parse({
    id: recapId,
    turnId: "turn",
    at: 1,
    state: "complete",
    headline: markdown,
    latest: [markdown],
    review: [],
    links: [],
    next: [{ title: "Inspect", message: explanation }],
  });
  const send = vi.fn(() => ({ ok: true }));
  const slot = await mount({ recap, send });
  const heading = await slot.findByRole("heading", { level: 2 });
  expect(heading.textContent).toBe(
    `${explanation} with non-null and the schema`,
  );
  expect(heading.querySelector("code")?.textContent).toBe("non-null");
  expect(heading.querySelector("a")?.getAttribute("href")).toBe(
    "https://example.com/schema",
  );
  expect(await slot.findAllByRole("link", { name: "the schema" })).toHaveLength(
    2,
  );
  fireEvent.click(await slot.findByRole("button", { name: "Inspect" }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ action: explanation }),
    ),
  );
});

it("leaves where to go after archiving to the move-away observer", async () => {
  // Every archive of the thread in view, the recap card's included, lands
  // where `AdvanceAfterLeaving` sends it, so the card opens nothing itself.
  const slot = await mount({
    archivable: true,
    threads: [
      sidebarThread("t1", { sectionId: "ws", latestAttentionAt: 500 }),
      sidebarThread("waiting", {
        sectionId: "ws",
        hasPendingInteraction: true,
        latestAttentionAt: 400,
      }),
    ],
  });
  fireEvent.click(await slot.findByRole("button", { name: "Archive" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((c) => c.method === "archive"),
    ).toHaveLength(1),
  );
  await act(async () => {});
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("does not navigate when archive fails", async () => {
  const slot = await mount({
    archivable: true,
    archive: async () => {
      throw new Error("Outstanding work");
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Archive" }));
  await slot.findByText("Outstanding work");
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("renders structured subrows for completed items", async () => {
  const slot = await mount({
    recap: {
      latest: [
        {
          text: "Changed the recap parser",
          detail: "Legacy strings still work",
        },
        "Added compatibility coverage",
      ],
    },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.textContent).toContain("Changed the recap parser");
  expect(region.textContent).toContain("Legacy strings still work");
  expect(region.textContent).toContain("Added compatibility coverage");
  expect(region.querySelectorAll('li[data-progress="done"]')).toHaveLength(2);
  expect(slot.getByText("Legacy strings still work").className).toContain(
    "text-muted-foreground",
  );
  expect(
    slot.getByText("Legacy strings still work").parentElement?.tagName,
  ).toBe("DIV");
});

it("shows the goal, latest results, and Dismiss under them", async () => {
  const slot = await mount();
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(slot.getByRole("heading", { name: "Building the card" })).toBeTruthy();
  expect(region.textContent).toContain("Card renders");
  expect(region.textContent).toContain("Complete");
  expect(slot.queryByRole("heading", { name: "Done" })).toBeNull();
  expect(slot.queryByRole("heading", { name: "Review" })).toBeNull();
  expect(slot.queryByRole("heading", { name: "Links" })).toBeNull();
  expect(slot.getByRole("button", { name: "Dismiss recap" })).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
});

it.each(["full", "minimal"])(
  "renders recap heading Markdown through the host renderer in %s",
  async (layout) => {
    const goal =
      "Fixed **login** with `vc login` and [the guide](https://example.com)";
    const slot = await mount({ layout, recap: { headline: goal } });
    await slot.findByRole("region", { name: "Latest recap" });
    const heading = slot.getByRole("heading", { level: 2 });
    expect(
      heading.querySelector('[data-testid="bb-markdown"]')?.textContent,
    ).toBe(goal);
  },
);

it.each(["full", "minimal"])(
  "shows links on complete recaps in %s and hides them on blocked recaps",
  async (layout) => {
    const completeSlot = await mount({
      layout,
      recap: {
        links: [{ title: "Source", location: "/work/src/settings.ts" }],
      },
    });
    await completeSlot.findByRole("region", { name: "Latest recap" });
    expect(completeSlot.getByRole("list", { name: "Links" })).toBeTruthy();
    expect(completeSlot.getByText("Source")).toBeTruthy();
    completeSlot.lifecycle.unmount();

    const blockedSlot = await mount({
      layout,
      recap: {
        state: "blocked",
        unblock: ["Grant access"],
        links: [{ title: "Source", location: "/work/src/settings.ts" }],
      },
    });
    await blockedSlot.findByRole("region", { name: "Latest recap" });
    expect(blockedSlot.queryByRole("list", { name: "Links" })).toBeNull();
  },
);

const WORKING = {
  state: "waiting",
  headline: "Workers and tests are running",
  timeout: 60,
  at: Date.now(),
  latest: [],
};
const progress = (region: HTMLElement) =>
  [...region.querySelectorAll("li[data-progress]")].map(
    (li) => `${li.getAttribute("data-progress")}:${li.textContent}`,
  );

it("shows the Waiting goal as the title and the countdown in the footer", async () => {
  const slot = await mount({ recap: WORKING });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.textContent).toContain("Waiting");
  const goalHeading = slot.getByRole("heading", {
    name: /Workers and tests are running/,
  });
  const countdown = await slot.findByLabelText("Status check countdown");
  expect(countdown.textContent).toMatch(/^[01]:\d{2}$/);
  expect(goalHeading.contains(countdown)).toBe(false);
  expect(countdown.parentElement?.textContent).toMatch(
    /^Next check in [01]:\d{2}$/,
  );
  const progress = slot.getByTestId("status-check-progress");
  expect(progress.style.width).toMatch(/%$/);
  expect(
    slot.queryByRole("button", { name: "Cancel status check" }),
  ).toBeNull();
  expect(slot.queryByRole("list", { name: "Awaited agents" })).toBeNull();
  expect(slot.queryByRole("heading", { name: "Next" })).toBeNull();
  expect(slot.queryByRole("heading", { name: "Review" })).toBeNull();
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
});

it.each(["full", "minimal"])(
  "checks and cancels an active PR watch in the %s waiting card",
  async (layout) => {
    const watch = {
      id: "watch-1",
      url: "https://github.com/example/compiler/pull/17",
      prId: "pr-1",
      threadId: "t1",
      status: "active",
      events: ["checks_settled", "new_comments"],
      note: "Read the failing build log",
      triggeredAt: null as number | null,
    };
    let items = [watch, { ...watch, id: "other", threadId: "other" }];
    const check = vi.fn(() => ({ watch }));
    const cancel = vi.fn(() => {
      items = [];
      return { cancelled: true };
    });
    const slot = await mount({
      layout,
      recap: WORKING,
      watchRpc: {
        state: () => ({ ...emptyState(), pullRequestWatches: items }),
        pullRequestWatchCheckNow: check,
        pullRequestWatchCancel: cancel,
      },
    });
    const link = await slot.findByRole("link", { name: "example/compiler#17" });
    expect(link.getAttribute("href")).toBe(watch.url);
    expect(
      slot.inspection.rpcCalls.some(
        (call) => call.method === "pullRequestWatches",
      ),
    ).toBe(false);
    expect(
      slot.getByText("Watching for completed checks, new comments"),
    ).toBeTruthy();
    expect(slot.getByText(watch.note)).toBeTruthy();
    expect(slot.queryByLabelText("Status check countdown")).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Check now" }));
    });
    expect(slot.getByText("Still watching")).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(slot.queryByText("Still watching")).toBeNull();
    // When Check now fires a wake on a persistent active watch, triggeredAt
    // advances so the row does not falsely say "Still watching".
    check.mockReturnValueOnce({ watch: { ...watch, triggeredAt: 9999 } });
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Check now" }));
    });
    expect(slot.queryByText("Still watching")).toBeNull();
    vi.useRealTimers();
    expect(check).toHaveBeenCalledWith({ id: watch.id });
    await waitFor(() =>
      expect(
        slot.getByRole("button", { name: "Cancel" }).hasAttribute("disabled"),
      ).toBe(false),
    );
    fireEvent.click(slot.getByRole("button", { name: "Cancel" }));
    await act(async () => slot.behavior.emitRealtime("changed", {}));
    expect(await slot.findByLabelText("Status check countdown")).toBeTruthy();
    expect(cancel).toHaveBeenCalledWith({ id: watch.id });
    expect(
      slot.queryByRole("list", { name: "Watched pull requests" }),
    ).toBeNull();
  },
);

it("keeps the countdown beside a watch that does not cover the wait, and shows an unreadable pull request", async () => {
  const watch = {
    id: "watch-1",
    url: "https://github.com/example/compiler/pull/17",
    prId: "pr-1",
    threadId: "t1",
    status: "active",
    events: ["checks_settled"],
    note: null,
    pausesStatusCheck: false,
    readError: "gh is not signed in to github.com on this machine.",
  };
  const slot = await mount({
    recap: WORKING,
    watchRpc: {
      state: () => ({ ...emptyState(), pullRequestWatches: [watch] }),
    },
  });
  expect(
    await slot.findByRole("list", { name: "Watched pull requests" }),
  ).toBeTruthy();
  expect(slot.getByLabelText("Status check countdown")).toBeTruthy();
  expect(
    slot.getByText(
      "Couldn’t read this pull request: gh is not signed in to github.com on this machine.",
    ),
  ).toBeTruthy();
});

it("shows the countdown while the shared snapshot loads and if its read fails", async () => {
  let fail!: (reason: Error) => void;
  const state = new Promise((_, reject) => {
    fail = reject;
  });
  const slot = await mount({
    recap: WORKING,
    watchRpc: { state: () => state },
  });
  const countdown = await slot.findByLabelText("Status check countdown");
  await act(async () => fail(new Error("offline")));
  expect(slot.getByLabelText("Status check countdown")).toBe(countdown);
  expect(
    slot.inspection.rpcCalls.some(
      (call) => call.method === "pullRequestWatches",
    ),
  ).toBe(false);
});

it("keeps the watch available when a manual check fails", async () => {
  const slot = await mount({
    recap: WORKING,
    watchRpc: {
      state: () => ({
        ...emptyState(),
        pullRequestWatches: [
          {
            id: "watch",
            threadId: "t1",
            status: "active",
            events: ["checks_settled"],
            url: "https://github.com/example/compiler/pull/17",
          },
        ],
      }),
      pullRequestWatchCheckNow: () => {
        throw new Error("offline");
      },
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Check now" }));
  expect(
    await slot.findByText("Couldn’t check this pull request"),
  ).toBeTruthy();
  expect(
    slot.getByRole("button", { name: "Cancel" }).hasAttribute("disabled"),
  ).toBe(false);
});

it("says the check is due once the countdown runs out", async () => {
  const slot = await mount({
    recap: { ...WORKING, at: Date.now() - 120_000 },
  });
  expect(await slot.findByText("Checking now")).toBeTruthy();
  expect(slot.queryByLabelText("Status check countdown")).toBeNull();
  expect(slot.queryByTestId("status-check-progress")).toBeNull();
});

it("does not start an interval for an already-due status check", async () => {
  const interval = vi.spyOn(globalThis, "setInterval");
  const slot = await mount({
    recap: { ...WORKING, at: Date.now() - 120_000 },
  });
  expect(await slot.findByText("Checking now")).toBeTruthy();
  expect(interval.mock.calls.filter(([, delay]) => delay === 1_000)).toEqual(
    [],
  );
});

it("clears the countdown interval on its final Checking now tick", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const interval = vi.spyOn(globalThis, "setInterval");
  const cleared = vi.spyOn(globalThis, "clearInterval");
  const slot = await mount({
    recap: { ...WORKING, at: Date.now(), timeout: 2 },
  });
  await slot.findByLabelText("Status check countdown");
  const countdowns = interval.mock.calls.filter(([, delay]) => delay === 1_000);
  expect(countdowns).toHaveLength(1);
  const countdownIndex = interval.mock.calls.findIndex(
    ([, delay]) => delay === 1_000,
  );
  const timer = interval.mock.results[countdownIndex]!.value;

  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(slot.getByText("Checking now")).toBeTruthy();
  expect(cleared).toHaveBeenCalledWith(timer);
});

it.each(["full", "minimal"])(
  "uses the Waiting goal as the title (%s)",
  async (layout) => {
    const slot = await mount({
      layout,
      recap: { ...WORKING, headline: "Build the release" },
    });
    await slot.findByRole("region", { name: "Latest recap" });
    const heading = slot.getByRole("heading", { name: "Build the release" });
    expect(
      heading.querySelector("[data-testid='bb-markdown']")?.className,
    ).toContain(layout === "minimal" ? "0.6875rem" : "0.8125rem");
    expect(
      (await slot.findByLabelText("Status check countdown")).textContent,
    ).toMatch(/^[01]:\d{2}$/);
  },
);

it.each(["full", "minimal"])(
  "cancels the status check when the waiting card is dismissed (%s)",
  async (layout) => {
    const slot = await mount({ layout, recap: WORKING });
    fireEvent.click(await slot.findByRole("button", { name: "Dismiss recap" }));
    await waitFor(() =>
      expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull(),
    );
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "recap_dismiss",
      input: { threadId: "t1", recapId },
    });
    fireEvent.click(await slot.findByRole("button", { name: "Show recap" }));
    const region = await slot.findByRole("region", { name: "Latest recap" });
    await waitFor(() =>
      expect(region.textContent).toContain("Check cancelled"),
    );
    expect(region.textContent).toContain("Workers and tests are running");
    expect(slot.queryByLabelText("Status check countdown")).toBeNull();
    expect(slot.queryByTestId("status-check-progress")).toBeNull();
  },
);

it.each([1, 2])(
  "lists %i awaited agents under the goal with links and live status",
  async (agentCount) => {
    const agents = [
      { threadId: "thr_ui_agent", task: "Building the theme toggle UI" },
      { threadId: "thr_server_agent", task: "Adding theme preference support" },
    ].slice(0, agentCount);
    const slot = await mount({
      recap: {
        ...WORKING,
        headline: "Building the theme toggle",
        waitingAgents: agents,
      },
      threads: [
        sidebarThread("t1"),
        sidebarThread("thr_ui_agent", { title: "UI agent", status: "active" }),
        sidebarThread("thr_server_agent", { title: "Server agent" }),
      ],
    });
    const region = await slot.findByRole("region", { name: "Latest recap" });
    expect(region.textContent).toContain("Waiting");
    expect(
      slot.getByRole("heading", { name: "Building the theme toggle" }),
    ).toBeTruthy();
    const list = slot.getByRole("list", { name: "Awaited agents" });
    const rows = [...list.querySelectorAll("li")];
    expect(rows.map((row) => row.getAttribute("data-agent-status"))).toEqual(
      ["running", "done"].slice(0, agentCount),
    );
    expect(rows[0]!.textContent).toContain("Building the theme toggle UI");
    expect(rows[0]!.textContent).toContain("Working");
    expect(
      rows[0]!.querySelector("[aria-label='Agent status']")?.className,
    ).toContain("sr-only");
    expect(slot.getByRole("link", { name: "UI agent" })).toBeTruthy();
    if (agentCount === 2) {
      expect(rows[1]!.textContent).toContain("Adding theme preference support");
      expect(rows[1]!.textContent).toContain("Finished");
      expect(slot.getByRole("link", { name: "Server agent" })).toBeTruthy();
    } else {
      expect(slot.queryByRole("link", { name: "Server agent" })).toBeNull();
    }
    expect(
      (await slot.findByLabelText("Status check countdown")).parentElement
        ?.textContent,
    ).toMatch(/^Next check in /);
  },
);

it("reads hidden agent threads from the server", async () => {
  const slot = await mount({
    recap: {
      ...WORKING,
      waitingAgents: [
        { threadId: "thr_hidden", task: "Run the suite" },
        { threadId: "thr_gone", task: "Lint the code" },
      ],
    },
    agents: ({ threadIds }) => ({
      agents: threadIds.includes("thr_hidden")
        ? [
            {
              threadId: "thr_hidden",
              projectId: "proj_1",
              title: "Suite runner",
              status: "active",
              runtimeStatus: "active",
              hasPendingInteraction: false,
              isArchived: false,
            },
          ]
        : [],
    }),
  });
  const list = await slot.findByRole("list", { name: "Awaited agents" });
  const link = await slot.findByRole("link", { name: "Suite runner" });
  expect(link.getAttribute("href")).toBe("/projects/proj_1/threads/thr_hidden");
  const rows = [...list.querySelectorAll("li")];
  expect(rows.map((row) => row.getAttribute("data-agent-status"))).toEqual([
    "running",
    "unknown",
  ]);
  expect(rows[0]!.textContent).toContain("Suite runner");
  expect(rows[0]!.textContent).toContain("Run the suite");
  expect(rows[0]!.textContent).toContain("Working");
  expect(rows[1]!.textContent).toContain("Agent");
  expect(rows[1]!.textContent).toContain("Unavailable");
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "recap_agents",
    input: { threadIds: ["thr_hidden", "thr_gone"] },
  });
});

it.each([
  [{ hasPendingInteraction: true }, "input", "Needs input"],
  [
    { status: "error" as const, runtimeStatus: "error" as const },
    "error",
    "Failed",
  ],
  [
    { status: "idle" as const, runtimeStatus: "provisioning" as const },
    "running",
    "Starting",
  ],
])("shows an awaited agent's status %#", async (overrides, tone, label) => {
  const slot = await mount({
    recap: {
      ...WORKING,
      waitingAgents: [{ threadId: "thr_agent", task: "Run the suite" }],
    },
    threads: [sidebarThread("t1"), sidebarThread("thr_agent", overrides)],
  });
  const list = await slot.findByRole("list", { name: "Awaited agents" });
  const row = list.querySelector("li")!;
  expect(row.getAttribute("data-agent-status")).toBe(tone);
  expect(slot.getByLabelText("Agent status").textContent).toBe(label);
});

it("shows the Waiting goal as the title in the compact card", async () => {
  const slot = await mount({
    layout: "minimal",
    recap: { ...WORKING, headline: "Workers are running" },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(
    slot.getByRole("heading", { name: /Workers are running/ }),
  ).toBeTruthy();
  expect(slot.queryByRole("heading", { name: "Building the card" })).toBeNull();
  expect(
    (await slot.findByLabelText("Status check countdown")).textContent,
  ).toMatch(/^[01]:\d{2}$/);
  expect(region.textContent).not.toContain("Inspect worker results");
  expect(slot.queryByRole("heading", { name: "Tasks" })).toBeNull();
});

it.each([
  ["without next actions", []],
  ["with next actions", ["Inspect the result"]],
])("keeps Archive at the right %s", async (_label, next) => {
  const slot = await mount({
    archivable: true,
    recap: { next },
  });
  const archive = await slot.findByRole("button", { name: "Archive" });
  expect(archive.className).toContain("ml-auto");
});

it("shows the goal, results, and an icon-only Archive in the compact complete card", async () => {
  const slot = await mount({ layout: "minimal", archivable: true });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(slot.getByRole("heading", { name: "Building the card" })).toBeTruthy();
  expect(progress(region)).toEqual(["done:Done: Card renders"]);
  const archive = await slot.findByRole("button", { name: "Archive" });
  expect(archive.textContent).toBe("");
  fireEvent.click(archive);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "archive",
      input: { threadId: "t1", recapId },
    }),
  );
});

it.each(["full", "minimal"])(
  "shows a short answer's complete recap as its title alone in %s",
  async (layout) => {
    const slot = await mount({
      layout,
      archivable: true,
      recap: { headline: "Python 3.9 or newer is required", latest: [] },
    });
    const region = await slot.findByRole("region", { name: "Latest recap" });
    expect(
      slot.getByRole("heading", { name: "Python 3.9 or newer is required" }),
    ).toBeTruthy();
    // No empty results list or row under the title.
    expect(region.querySelector("ul")).toBeNull();
    expect(region.querySelector("section")).toBeNull();
    expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
  },
);

it("sets the card's text in BB's phone type tokens", async () => {
  const slot = await mount({
    layout: "minimal",
    archivable: true,
    recap: { state: "complete", review: ["Open Settings"] },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  const primary = (text: string) =>
    slot.getByText(text).closest('[class~="max-md:pointer-coarse:text-base"]');
  // On a phone the goal and the rows are `text-base`, the timeline's size,
  // rather than the card's fluid sizes.
  expect(primary("Building the card")).not.toBeNull();
  expect(primary("Open Settings")).not.toBeNull();
  // Small text follows BB's secondary token, and the corner buttons its
  // coarse-pointer icon-button size.
  expect(
    region.querySelector('[class~="max-md:pointer-coarse:text-xs"]'),
  ).not.toBeNull();
  expect(
    slot.getByRole("button", { name: "Dismiss recap" }).className,
  ).toContain("max-md:pointer-coarse:size-9");
});

it("shrinks the card's text on a very narrow pane only for a mouse", async () => {
  const slot = await mount({ layout: "minimal" });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  const scroller = region.querySelector(".thread-scrollbar")!;
  // A phone narrower than 20rem keeps BB's sizes: the 10px fallback is
  // gated on a fine pointer.
  expect(scroller.className).toContain(
    "@max-[20rem]/recap:pointer-fine:[&_*]:!text-[0.625rem]",
  );
  expect(scroller.className).not.toMatch(/recap:\[&_\*\]:!text/);
});

it("shows the goal and only the review steps in the compact review card", async () => {
  const slot = await mount({
    layout: "minimal",
    archivable: true,
    recap: { state: "complete", review: ["Open Settings"] },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(slot.getByRole("heading", { name: "Building the card" })).toBeTruthy();
  expect(region.textContent).toContain("Open Settings");
  expect(region.textContent).not.toContain("Card renders");
  expect(slot.queryByRole("heading", { name: "Review" })).toBeNull();
  expect(
    (await slot.findByRole("button", { name: "Archive" })).textContent,
  ).toBe("");
});

it("resolves inline recap file links from the thread workspace root", async () => {
  const slot = await mount({
    recap: {
      state: "complete",
      review: [
        "Inspect [README.md](/work/README.md) and [the guide](docs/guide.md)",
      ],
    },
  });
  const markdowns = await slot.findAllByTestId("recap-markdown-document");
  const markdown = markdowns.find((element) =>
    element.textContent?.includes("Inspect [README.md]"),
  );
  expect(markdown).toBeDefined();
  expect(markdown!.getAttribute("data-thread-id")).toBe("t1");
  expect(markdown!.getAttribute("data-root-path")).toBe("/work");
  expect(JSON.parse(markdown!.getAttribute("data-target")!)).toEqual({
    kind: "workspace",
    environmentId: "env_1",
    path: "__recap__.md",
  });
});

it.each(["full", "minimal"])(
  "opens inline out-of-workspace notes through the host in %s",
  async (layout) => {
    markdownRendering.enabled = true;
    markdownRendering.fileUrls = true;
    const slot = await mount({
      layout,
      recap: {
        headline:
          "**Saved [backup notes](/home/test/.bb/backups/recap/README.md) safely**",
        latest: [
          {
            text: "Backed up recap data",
            detail:
              'Read [restoration `abc1234` notes](/tmp/My Notes.md#L12-L14 "Restore notes")',
          },
        ],
      },
    });
    await waitFor(() =>
      expect(
        slot
          .getByRole("region", { name: "Latest recap" })
          .classList.contains(layout === "minimal" ? "px-3" : "px-4"),
      ).toBe(true),
    );
    const backup = await waitFor(() => {
      const link = slot.getByRole("link", { name: "backup notes" });
      expect(link.closest("strong")?.textContent).toBe(
        "Saved backup notes safely",
      );
      return link;
    });
    fireEvent.click(backup);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_openFilePreview",
      options: {
        target: {
          kind: "host",
          hostId: "host_1",
          path: "/home/test/.bb/backups/recap/README.md",
        },
        location: null,
      },
    });
    const notes = slot.getByRole("link", { name: "restoration abc1234 notes" });
    expect(notes.getAttribute("title")).toBe("Restore notes");
    expect(
      slot.queryByRole("button", { name: "Copy commit abc1234" }),
    ).toBeNull();
    fireEvent.click(notes);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_openFilePreview",
      options: {
        target: { kind: "host", hostId: "host_1", path: "/tmp/My Notes.md" },
        location: { kind: "range", startLine: 12, endLine: 14 },
      },
    });
  },
);

it("routes explicit file URLs through the host even when the workspace root is unavailable", async () => {
  markdownRendering.enabled = true;
  markdownRendering.fileUrls = true;
  const slot = await mount({
    files: { environmentId: "env_1", root: null, hostId: "host_1" },
    recap: {
      state: "complete",
      review: ["Inspect [notes](file:///tmp/notes.md)"],
    },
  });
  fireEvent.click(await slot.findByRole("link", { name: "notes" }));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "experimental_openFilePreview",
    options: {
      target: { kind: "host", hostId: "host_1", path: "/tmp/notes.md" },
      location: null,
    },
  });
});

it.each([
  {
    path: "/work/notes.md",
    files: { environmentId: "env_1", root: "/work", hostId: "host_1" },
  },
  {
    path: "/tmp/notes.md",
    files: { environmentId: "env_1", root: "/work", hostId: null },
  },
  { path: "https://example.com/notes", files: null },
  { path: "/threads/thread-id", files: null },
])(
  "leaves workspace files, missing host identities and other links to the host renderer: $path",
  async ({ path, files }) => {
    markdownRendering.enabled = true;
    markdownRendering.fileUrls = true;
    const slot = await mount({
      files,
      recap: { headline: `[notes](${path})` },
    });
    const link = await slot.findByRole("link", { name: "notes" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(slot.inspection.navigateCalls).toEqual([]);
  },
);

it.each(["metaKey", "ctrlKey", "shiftKey", "altKey"])(
  "preserves %s clicks on file links",
  async (modifier) => {
    markdownRendering.enabled = true;
    markdownRendering.fileUrls = true;
    const slot = await mount({ recap: { headline: "[notes](/tmp/notes.md)" } });
    const link = await slot.findByRole("link", { name: "notes" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link, { [modifier]: true });
    expect(slot.inspection.navigateCalls).toEqual([]);
  },
);

it.each(["full", "minimal"])(
  "renders stored Complete recap file paths with spaces as anchors in %s",
  async (layout) => {
    markdownRendering.enabled = true;
    const slot = await mount({
      layout,
      recap: {
        headline: "Wrote [the plan](Documents/Example App/Production Plan.md)",
        latest: [
          {
            text: "Added [production plan](Documents/Example App/Production Plan.md): roadmap",
            detail:
              "Read [design notes](/work/docs/Design Notes.md) after abc1234",
          },
        ],
      },
    });
    const region = await slot.findByRole("region", { name: "Latest recap" });
    for (const label of ["the plan", "production plan"])
      expect(slot.getByRole("link", { name: label }).getAttribute("href")).toBe(
        "Documents/Example%20App/Production%20Plan.md",
      );
    expect(
      slot.getByRole("link", { name: "design notes" }).getAttribute("href"),
    ).toBe("/work/docs/Design%20Notes.md");
    expect(region.textContent).not.toContain("](Documents/");
    expect(
      slot.getByRole("button", { name: "Open commit abc1234" }),
    ).toBeTruthy();
    const document = slot
      .getByRole("link", { name: "production plan" })
      .closest('[data-testid="recap-markdown-document"]')!;
    expect(document.getAttribute("data-root-path")).toBe("/work");
    expect(JSON.parse(document.getAttribute("data-target")!)).toEqual({
      kind: "workspace",
      environmentId: "env_1",
      path: "__recap__.md",
    });
  },
);

it.each(["full", "minimal"])(
  "renders Review file links without turning their titles into commit chips in %s",
  async (layout) => {
    markdownRendering.enabled = true;
    const slot = await mount({
      layout,
      recap: {
        state: "complete",
        review: [
          'Inspect [the draft](docs/My Draft.md "Review ) abc1234"), [notes](<docs/My ) abc1234.md>), and `[example](docs/My Draft.md)`',
        ],
      },
    });
    const link = await slot.findByRole("link", { name: "the draft" });
    expect(link.getAttribute("href")).toBe("docs/My%20Draft.md");
    expect(link.getAttribute("title")).toBe("Review ) abc1234");
    expect(slot.getByRole("link", { name: "notes" }).getAttribute("href")).toBe(
      "docs/My%20)%20abc1234.md",
    );
    expect(
      slot.queryByRole("button", { name: "Copy commit abc1234" }),
    ).toBeNull();
    expect(slot.queryByRole("link", { name: "example" })).toBeNull();
  },
);

it.each([
  {
    text: "[plan](docs/plan.md (Value < abc1234))",
    label: "plan",
    href: "docs/plan.md",
  },
  {
    text: "[the `[` parser abc1234](docs/plan.md)",
    label: "the [ parser abc1234",
    href: "docs/plan.md",
  },
  {
    text: String.raw`[plan](docs/My \&amp; Notes.md)`,
    label: "plan",
    href: "docs/My%20&amp;%20Notes.md",
  },
])(
  "preserves the target and label of stored $text",
  async ({ text, label, href }) => {
    markdownRendering.enabled = true;
    const recap = toRecap(
      recapInputSchema.parse({
        state: "complete",
        headline: "Wrote the plan",
        latest: [text],
      }),
      { id: recapId, turnId: "turn", at: 1 },
    );
    const slot = await mount({ recap });
    const link = await slot.findByRole("link", { name: label });
    expect(link.getAttribute("href")).toBe(href);
    expect(
      slot.queryByRole("button", { name: "Copy commit abc1234" }),
    ).toBeNull();
  },
);

it("shows UI review steps without artifact links", async () => {
  const slot = await mount({
    recap: {
      state: "complete",
      review: [
        "Open Settings → Appearance and choose Dark; expect dark panels",
      ],
    },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  expect(
    slot.getByText(
      "Open Settings → Appearance and choose Dark; expect dark panels",
    ),
  ).toBeTruthy();
  expect(slot.queryByRole("list", { name: "Links" })).toBeNull();
});

it("shows structured review steps with expected results", async () => {
  const slot = await mount({
    recap: {
      state: "complete",
      review: [
        { text: "Open Appearance", detail: "Dark is available" },
        { text: "Reload Settings", detail: "Dark stays selected" },
      ],
    },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.querySelectorAll("ol > li")).toHaveLength(2);
  expect(slot.queryByText("Expect")).toBeNull();
  expect(slot.getByText("Dark is available")).toBeTruthy();
  expect(slot.getByText("Dark stays selected")).toBeTruthy();
});

it.each(["full"])(
  "shows the review check, its links, and archive acceptance in %s",
  async (layout) => {
    const slot = await mount({
      layout,
      archivable: true,
      recap: {
        state: "complete",
        review: [
          "Review the pull request, report, and notes; expect matching findings",
        ],
        links: [
          { title: "Pull request", location: "https://github.com/o/r/pull/1" },
          { title: "Report", location: "/work/report.md" },
          // Outside the workspace: still a link, through the host.
          { title: "Notes", location: "/tmp/notes.md" },
        ],
      },
    });
    const region = await slot.findByRole("region", { name: "Latest recap" });
    expect(region.textContent).toContain("Ready for review");
    expect(slot.getByRole("heading", { name: "Review" })).toBeTruthy();
    // Links belong to the review row, not a section of their own.
    expect(slot.queryByRole("heading", { name: "Links" })).toBeNull();
    expect(
      slot
        .getByRole("list", { name: "Links" })
        .closest("section")
        ?.querySelector("h3")?.textContent,
    ).toBe("Review");
    expect(region.textContent).toContain(
      "Review the pull request, report, and notes; expect matching findings",
    );
    const reportLink = slot.getByText("Report").closest("a");
    const notesLink = slot.getByText("Notes").closest("a");
    const prLink = slot.getByText("Pull request").closest("a");
    expect(reportLink).toBeTruthy();
    expect(reportLink?.getAttribute("href")).toBe("./report.md");
    expect(notesLink).toBeTruthy();
    expect(notesLink?.getAttribute("href")).toBe("./%2Ftmp%2Fnotes.md");
    expect(prLink).toBeTruthy();
    expect(prLink?.getAttribute("href")).toBe("https://github.com/o/r/pull/1");

    fireEvent.click(reportLink!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_openFilePreview",
      options: {
        target: {
          kind: "workspace",
          environmentId: "env_1",
          path: "report.md",
        },
        location: null,
      },
    });

    fireEvent.click(notesLink!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_openFilePreview",
      options: {
        target: {
          kind: "host",
          hostId: "host_1",
          path: "/tmp/notes.md",
        },
        location: null,
      },
    });
    // One review step reads as plain text.
    expect(
      slot
        .getByText(
          "Review the pull request, report, and notes; expect matching findings",
        )
        .closest("li"),
    ).toBeNull();
    const archive = await slot.findByRole("button", { name: "Archive" });
    // Sized and styled like the suggested actions beside it.
    expect(archive.className).toContain("h-7");
    expect(archive.className).toContain("text-[11.5px]");
    expect(archive.className).toContain("border-border");
    fireEvent.click(archive);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "archive",
        input: { threadId: "t1", recapId },
      }),
    );
  },
);

it.each([
  {
    location: "/work/Project Files/review (final).md",
    href: "./Project%20Files%2Freview%20(final).md",
    target: {
      kind: "workspace",
      environmentId: "env_1",
      path: "Project Files/review (final).md",
    },
  },
  {
    location: "/tmp/Review Files/review (final).md",
    href: "./%2Ftmp%2FReview%20Files%2Freview%20(final).md",
    target: {
      kind: "host",
      hostId: "host_1",
      path: "/tmp/Review Files/review (final).md",
    },
  },
])(
  "opens the literal stored review path from $location",
  async ({ location, href, target }) => {
    markdownRendering.enabled = true;
    const recap = recapSchema.parse({
      id: recapId,
      turnId: "turn",
      at: 1,
      state: "complete",
      headline: "Review the report",
      latest: [],
      review: ["Inspect the report"],
      links: [{ title: "Report", location }],
      next: [],
    });
    const slot = await mount({ recap });
    const link = await slot.findByRole("link", { name: "Report" });
    expect(link.getAttribute("href")).toBe(href);
    fireEvent.click(link);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "experimental_openFilePreview",
      options: { target, location: null },
    });
  },
);

it("lists several review steps", async () => {
  const slot = await mount({
    recap: {
      state: "complete",
      review: ["Open New work and type a request", "Expand Debug"],
    },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  const steps = [...region.querySelectorAll("section")].find((section) =>
    section.textContent?.startsWith("Review"),
  )!;
  // Steps are numbered in order.
  expect([...steps.querySelectorAll("li")].map((li) => li.textContent)).toEqual(
    ["1.Open New work and type a request", "2.Expand Debug"],
  );
});

it("withdraws Archive once the user continues the thread", async () => {
  const slot = await mount({ archivable: true });
  await slot.findByRole("button", { name: "Archive" });
  await slot.setComposerText("One more thing");
  await waitFor(() =>
    expect(slot.queryByRole("button", { name: "Archive" })).toBeNull(),
  );
  // Clearing the draft doesn't bring it back for this recap.
  await slot.setComposerText("");
  expect(slot.getByRole("region", { name: "Latest recap" })).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
});

it("shows the live thread recap while writing but defers next actions", async () => {
  sendingOverride.value = true;
  const recap = { ...RECAP, id: recapId, live: true, next: ["Check again"] };
  const slot = await mount({
    recap,
    watchRpc: { state: () => ({ ...emptyState(), recaps: { t1: recap } }) },
  });
  expect(
    await slot.findByRole("region", { name: "Latest recap" }),
  ).toBeTruthy();
  expect(slot.queryByText("Check again")).toBeNull();
  sendingOverride.value = false;
  slot.lifecycle.rerender(<RecapCard />);
  expect((await slot.findAllByText("Check again")).length).toBeGreaterThan(0);
});

it("still offers Archive when the recap arrives while the turn is running", async () => {
  sendingOverride.value = true;
  const slot = await mount({ archivable: true });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "recap_get"),
    ).toBe(true),
  );
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "archiveStatus"),
  ).toBe(false);

  sendingOverride.value = false;
  slot.lifecycle.rerender(<RecapCard />);
  expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
});

it("re-checks archiveStatus when archive eligibility signals arrive for this thread", async () => {
  let eligible: string | null = null;
  const slot = await mount({
    archiveStatus: () => ({ recapId: eligible }),
  });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
    ).toHaveLength(1),
  );
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();

  // Signals for other threads do not trigger a re-check.
  await slot.behavior.emitRealtime(archiveChannel("other"), {});
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
  ).toHaveLength(1);

  // Once a dependent settles and this thread's channel fires, Archive appears.
  eligible = recapId;
  await slot.behavior.emitRealtime(archiveChannel("t1"), {});
  expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
  ).toHaveLength(2);
});

it("keeps Archive steady during re-check and hides it if eligibility drops", async () => {
  let resolveCheck: ((value: { recapId: string | null }) => void) | null = null;
  let calls = 0;
  const slot = await mount({
    archiveStatus: () => {
      calls += 1;
      if (calls === 1) return { recapId };
      return new Promise<{ recapId: string | null }>((resolve) => {
        resolveCheck = resolve;
      });
    },
  });
  await slot.findByRole("button", { name: "Archive" });

  await slot.behavior.emitRealtime(archiveChannel("t1"), {});
  await waitFor(() => expect(calls).toBe(2));
  // Does not flicker off while the re-check is in flight.
  expect(slot.getByRole("button", { name: "Archive" })).toBeTruthy();

  await act(async () => {
    resolveCheck?.({ recapId: null });
  });
  await waitFor(() =>
    expect(slot.queryByRole("button", { name: "Archive" })).toBeNull(),
  );
});

it("does not re-check archiveStatus after the user declined Archive by drafting", async () => {
  const slot = await mount({ archivable: true });
  await slot.findByRole("button", { name: "Archive" });
  const before = slot.inspection.rpcCalls.filter(
    (c) => c.method === "archiveStatus",
  ).length;
  await slot.setComposerText("Follow-up");
  await waitFor(() =>
    expect(slot.queryByRole("button", { name: "Archive" })).toBeNull(),
  );
  await slot.setComposerText("");

  await slot.behavior.emitRealtime(archiveChannel("t1"), {});
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
  ).toHaveLength(before);
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
});

it("still offers Archive if the user drafted while the turn was running and cleared it", async () => {
  sendingOverride.value = true;
  const slot = await mount({
    archivable: true,
    composer: { text: "Queued thought" },
    recap: { id: "r-midturn-draft" },
  });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "recap_get"),
    ).toBe(true),
  );
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();

  await slot.setComposerText("");
  sendingOverride.value = false;
  slot.lifecycle.rerender(<RecapCard />);
  expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
});

it("does not permanently decline Archive from initial composer text cleared before continuing", async () => {
  const slot = await mount({
    archivable: true,
    composer: { text: "Stale draft from previous thread" },
    recap: { id: "r-stale-draft" },
  });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "recap_get"),
    ).toBe(true),
  );
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();

  await slot.setComposerText("");
  expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
});

it("retries archiveStatus after a transient RPC failure", async () => {
  let attempts = 0;
  const slot = await mount({
    recap: { id: "r-retry" },
    archiveStatus: () => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error("plugin reloading"));
      return { recapId: "r-retry" };
    },
  });
  expect(
    await slot.findByRole("button", { name: "Archive" }, { timeout: 3_000 }),
  ).toBeTruthy();
  expect(attempts).toBe(2);
});

it("re-checks archiveStatus when the plugin server broadcasts a startup refresh", async () => {
  let eligible: string | null = null;
  const slot = await mount({
    recap: { id: "r-reload" },
    archiveStatus: () => ({ recapId: eligible }),
  });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
    ).toHaveLength(1),
  );
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();

  eligible = "r-reload";
  await slot.behavior.emitRealtime(ARCHIVE_REFRESH_CHANNEL, {});
  expect(await slot.findByRole("button", { name: "Archive" })).toBeTruthy();
  expect(
    slot.inspection.rpcCalls.filter((c) => c.method === "archiveStatus"),
  ).toHaveLength(2);
});

it("restores a dismissed recap without archiving", async () => {
  const slot = await mount({ archivable: true, recap: { id: "r2" } });
  fireEvent.click(await slot.findByRole("button", { name: "Dismiss recap" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "recap_dismiss",
      input: { threadId: "t1", recapId: "r2" },
    }),
  );
  await waitFor(() =>
    expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull(),
  );
  fireEvent.click(await slot.findByRole("button", { name: "Show recap" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "recap_restore",
      input: { threadId: "t1", recapId: "r2" },
    }),
  );
  expect(
    await slot.findByRole("region", { name: "Latest recap" }),
  ).toBeTruthy();
  expect(slot.inspection.rpcCalls.some((c) => c.method === "archive")).toBe(
    false,
  );
});

it("lets a live question card supersede the recap", async () => {
  const slot = await mount({ pendingThreadId: "t1" });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "recap_get"),
    ).toBe(true),
  );
  expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull();
});

it("keeps the recap when only another thread needs input", async () => {
  const slot = await mount({ pendingThreadId: "other" });
  expect(
    await slot.findByRole("region", { name: "Latest recap" }),
  ).toBeTruthy();
});

it("hides on live input and restores the same recap when input clears", async () => {
  const slot = await mount();
  await slot.findByRole("region", { name: "Latest recap" });
  interactionOverride.value = true;
  await slot.setComposerText("Draft retained during input");
  expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull();
  interactionOverride.value = false;
  await slot.setComposerText("Draft retained after input");
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.textContent).toContain("Card renders");
});

it("stays up while the user drafts a message", async () => {
  const slot = await mount();
  await slot.findByRole("region", { name: "Latest recap" });
  await slot.setComposerText("About that recap, ");
  expect(slot.getByRole("region", { name: "Latest recap" })).toBeTruthy();
});

it("holds the card's space the moment sending hides it", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return {
        height: this.classList.contains("flow-root") ? 120 : 0,
      } as DOMRect;
    },
  );
  const slot = await mount();
  await slot.findByRole("region", { name: "Latest recap" });
  const heights: string[] = [];
  const observer = new MutationObserver(() => {
    const held = slot.container.querySelector<HTMLElement>(
      "[aria-hidden='true'].flow-root",
    );
    if (held) heights.push(held.style.height);
  });
  observer.observe(slot.container, { childList: true, subtree: true });
  sendingOverride.value = true;
  // Any composer update re-renders the card with the override applied.
  await slot.setComposerText("Next, ");
  observer.disconnect();
  expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull();
  // The slot arrived with the card's height, in place of the card.
  expect(heights[0]).toBe("120px");
  // Outside BB's thread scroller the slot goes once the card has dissolved.
  await waitFor(() =>
    expect(slot.container.querySelector("[aria-hidden='true']")).toBeNull(),
  );
});

it.each([false, true])(
  "holds the cached slot height with observer delivered=%s",
  async (delivered) => {
    const observers: {
      callback: ResizeObserverCallback;
      target?: Element;
      disconnected: boolean;
    }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        state: (typeof observers)[number];
        constructor(callback: ResizeObserverCallback) {
          this.state = { callback, disconnected: false };
          observers.push(this.state);
        }
        observe(target: Element) {
          this.state.target = target;
        }
        disconnect() {
          this.state.disconnected = true;
        }
      },
    );
    const slotReads: HTMLElement[] = [];
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("flow-root")) slotReads.push(this);
        return {
          height: this.classList.contains("flow-root") ? 120 : 0,
        } as DOMRect;
      },
    );
    const slot = await mount();
    const card = await slot.findByRole("region", { name: "Latest recap" });
    const shown = card.parentElement!;
    expect(slotReads).toHaveLength(0);
    const observer = observers.find((item) => item.target === shown)!;
    expect(observer).toBeTruthy();
    if (delivered)
      observer.callback(
        [
          {
            target: shown,
            borderBoxSize: [{ blockSize: 182.5 }],
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    await slot.setComposerText("Draft keeps the recap visible");
    expect(slot.getByRole("region", { name: "Latest recap" })).toBe(card);
    expect(slotReads).toHaveLength(0);
    const heights: string[] = [];
    const mutations = new MutationObserver(() => {
      const held = slot.container.querySelector<HTMLElement>(
        "[aria-hidden='true'].flow-root",
      );
      if (held) heights.push(held.style.height);
    });
    mutations.observe(slot.container, { childList: true, subtree: true });
    interactionOverride.value = true;
    await slot.setComposerText("Question owns the ending");
    mutations.disconnect();
    expect(heights[0]).toBe(delivered ? "182.5px" : "120px");
    expect(slotReads).toHaveLength(delivered ? 0 : 1);
    expect(observer.disconnected).toBe(true);
    interactionOverride.value = false;
    await slot.setComposerText("Draft retained after question");
    expect(
      await slot.findByRole("region", { name: "Latest recap" }),
    ).toBeTruthy();
  },
);

it.each([false, true])(
  "settles a returning card entrance with unmount=%s",
  async (unmount) => {
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "animate",
    );
    const animations: {
      element: HTMLElement;
      finish(): void;
      cancel: ReturnType<typeof vi.fn>;
    }[] = [];
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: function (this: HTMLElement) {
        let finish!: () => void;
        let reject!: (reason: Error) => void;
        const finished = new Promise<void>((yes, no) => {
          finish = yes;
          reject = no;
        });
        const animation = {
          element: this,
          finish,
          finished,
          cancel: vi.fn(() => reject(new Error("cancelled"))),
        };
        animations.push(animation);
        return animation;
      },
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return {
          height: this.classList.contains("relative") ? 60 : 120,
        } as DOMRect;
      },
    );
    try {
      const slot = await mount();
      await slot.findByRole("region", { name: "Latest recap" });
      interactionOverride.value = true;
      await slot.setComposerText("Question opens");
      const exit = animations[0]!;
      interactionOverride.value = false;
      await slot.setComposerText("Question clears");
      expect(exit.cancel).toHaveBeenCalledOnce();
      const returning = animations.slice(1);
      expect(returning).toHaveLength(2);
      expect(
        returning.some((animation) =>
          animation.element.classList.contains("flow-root"),
        ),
      ).toBe(true);
      expect(
        returning.some(
          (animation) =>
            animation.element.getAttribute("aria-label") === "Latest recap",
        ),
      ).toBe(true);
      if (unmount) {
        slot.lifecycle.unmount();
        expect(
          returning.every(
            (animation) => animation.cancel.mock.calls.length === 1,
          ),
        ).toBe(true);
        await act(async () => {});
      } else {
        await act(async () => returning[0]!.finish());
        expect(
          returning.every(
            (animation) => animation.cancel.mock.calls.length === 0,
          ),
        ).toBe(true);
        await act(async () => returning[1]!.finish());
        expect(
          returning.every(
            (animation) => animation.cancel.mock.calls.length === 1,
          ),
        ).toBe(true);
        expect(slot.getByRole("region", { name: "Latest recap" })).toBeTruthy();
        slot.lifecycle.unmount();
      }
    } finally {
      if (original)
        Object.defineProperty(HTMLElement.prototype, "animate", original);
      else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  },
);

it("opens the Commit tab for commit hashes and renders thread mentions as styled chips", async () => {
  const slot = await mount({
    recap: { latest: ["Pushed cef48186269c for @thread:other"] },
    openTab: () => true,
  });
  await slot.findByRole("region", { name: "Latest recap" });
  const sha = slot.getByRole("button", { name: "Open commit cef48186269c" });
  expect(sha.classList.contains("ws-sha-chip")).toBe(true);
  expect(sha.dataset.docSha).toBe("cef48186269c");
  expect(sha.textContent).toBe("cef4818");
  const threadChip = slot.getByRole("link", { name: "Title other" });
  expect(threadChip.classList.contains("ws-thread-chip")).toBe(true);
  expect(threadChip.dataset.docThread).toBe("other");
  expect(threadChip.getAttribute("href")).toBe(
    "/projects/proj_1/threads/other",
  );

  fireEvent.click(sha);
  expect(slot.inspection.experimental_panelCalls).toEqual([
    {
      method: "openTab",
      options: {
        tab: {
          id: "commit",
          context: { kind: "thread" },
          availability: "action",
        },
        params: { sha: "cef48186269c", environmentId: "env_1" },
        title: "cef4818",
      },
    },
  ]);
});

it("falls back to click-to-copy for commit hashes without a workspace", async () => {
  const slot = await mount({
    files: null,
    recap: { latest: ["Pushed cef48186269c"] },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  const sha = slot.getByRole("button", { name: "Copy commit cef48186269c" });
  expect(sha.classList.contains("ws-sha-chip")).toBe(true);
  expect(sha.dataset.docSha).toBe("cef48186269c");
  expect(sha.textContent).toBe("cef4818");
  fireEvent.click(sha);
  await waitFor(() =>
    expect(slot.inspection.experimental_clipboardWrites).toEqual([
      { text: "cef48186269c" },
    ]),
  );
});

it("renders GitHub commit links in recap prose as SHA chips", async () => {
  const commitUrl = "https://github.com/acme/web/commit/cef48186269c";
  const slot = await mount({
    recap: { latest: [`Shipped [cef4818](${commitUrl})`] },
    openTab: () => true,
  });
  await slot.findByRole("region", { name: "Latest recap" });
  const chip = slot.getByRole("link", { name: "Open commit cef48186269c" });
  expect(chip.classList.contains("ws-sha-chip")).toBe(true);
  expect(chip.getAttribute("href")).toBe(commitUrl);
  expect(chip.textContent).toBe("cef4818");

  fireEvent.click(chip);
  expect(slot.inspection.experimental_panelCalls).toContainEqual({
    method: "openTab",
    options: {
      tab: {
        id: "commit",
        context: { kind: "thread" },
        availability: "action",
      },
      params: { sha: "cef48186269c", environmentId: "env_1" },
      title: "cef4818",
    },
  });
});

it("shows full sentence-case action labels and sends each message", async () => {
  const messages = ["Run the full test suite", "Open a pull request"];
  const slot = await mount({ recap: { next: messages } });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  const list = slot.getByRole("list", { name: "Next actions" });
  expect(region.contains(list)).toBe(true);
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
  for (const message of messages) {
    const button = slot.getByRole("button", { name: message });
    expect(button.textContent).toBe(message);
    expect(list.textContent).toContain(message);
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "recap_send",
        input: { threadId: "t1", recapId, action: message },
      }),
    );
  }
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "recap_send"),
  ).toHaveLength(2);
});

it("Shift-clicks a suggested action into the composer without sending", async () => {
  const slot = await mount({
    composer: { text: "Already drafting: " },
    recap: {
      next: [
        {
          title: "Run tests",
          message: "Run the full test suite and summarize failures",
        },
      ],
    },
  });
  const button = await slot.findByRole("button", { name: "Run tests" });
  fireEvent.click(button, { shiftKey: true });

  expect(slot.inspection.composer.text).toBe(
    "Already drafting: Run the full test suite and summarize failures",
  );
  expect(slot.inspection.composer.focusCount).toBe(1);
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "recap_send"),
  ).toBe(false);
});

it("styles action labels neutrally and explains described, plain, and titled actions in hints", async () => {
  stubResizeObserver();
  const slot = await mount({
    recap: {
      next: [
        {
          title: "Run tests",
          message: "Run the full test suite and summarize failures",
          description: "Check for regressions before shipping",
        },
        "Summarize changes",
        { title: "Inspect changes", message: "Inspect the final changes" },
      ],
    },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  const button = slot.getByRole("button", { name: "Run tests" });
  expect(button.textContent).toBe("Run tests");
  expect(button.className).toContain("text-foreground");
  expect(button.className).not.toContain("text-(--ws-complete-text)");
  expect(button.className).toContain("border-border");
  expect(button.className).toContain("bg-transparent");
  expect(button.getAttribute("aria-description")).toBeNull();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.pointerMove(button, { pointerType: "mouse" });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  const hint = slot.getByRole("tooltip");
  expect(hint.textContent).toContain("Check for regressions before shipping");
  expect(hint.textContent).toContain("Click to send");
  expect(hint.textContent).toContain("click to edit");
  expect(hint.querySelector('kbd[aria-label="Shift"]')).toBeTruthy();
  fireEvent.pointerLeave(button, { pointerType: "mouse" });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(
    await hintText(slot.getByRole("button", { name: "Summarize changes" })),
  ).toBe("Click to send\u00b7\u21e7click to edit");
  expect(
    await hintText(slot.getByRole("button", { name: "Inspect changes" })),
  ).toContain("Inspect the final changes");
  vi.useRealTimers();
  fireEvent.click(button);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "recap_send",
      input: {
        threadId: "t1",
        recapId,
        action: "Run the full test suite and summarize failures",
      },
    }),
  );
});

it("edits an overflow action into the composer while Shift is held", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("basis-0") ? 80 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-next-actions-measure") ? 240 : 0;
    },
  );
  const slot = await mount({
    composer: { text: "Please " },
    recap: { next: ["Review the diff"] },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  fireEvent(window, new Event("resize"));
  const trigger = await slot.findByRole("button", { name: "Next actions" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const item = await slot.findByRole("menuitem", { name: "Review the diff" });
  // The menu keeps no edit rows of its own; Shift turns a pick into an edit.
  expect(slot.queryByRole("menuitem", { name: "Edit in composer" })).toBeNull();
  expect(slot.queryByText("Edit in composer")).toBeNull();

  fireEvent.keyDown(window, { key: "Shift" });
  const indicator = await slot.findByText("Edit in composer");
  expect(
    indicator.parentElement?.querySelector('kbd[aria-label="Shift"]'),
  ).toBeTruthy();
  fireEvent.keyUp(window, { key: "Shift" });
  await waitFor(() => expect(slot.queryByText("Edit in composer")).toBeNull());

  fireEvent.keyDown(window, { key: "Shift" });
  fireEvent.click(item);

  expect(slot.inspection.composer.text).toBe("Please Review the diff");
  expect(slot.inspection.composer.focusCount).toBe(1);
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "recap_send"),
  ).toBe(false);
});

it("shows Option-click Auto-advance hints on action tooltips and in the overflow menu", async () => {
  const { parsePrefs } = await import("../../src/domain/prefs.ts");
  const slot = await mount({
    recap: { next: ["Run tests"] },
    watchRpc: {
      prefs: () => ({
        prefs: parsePrefs({
          upNext: { showAdvanceToggle: true, advanceOnSend: true },
        }),
      }),
    },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  const button = slot.getByRole("button", { name: "Run tests" });

  // Auto ON -> Option clicks send and stay.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  expect(await hintText(button)).toContain("click to send and stay");

  // Auto OFF -> Option clicks send and advance.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: false },
      }),
    });
  });
  expect(await hintText(button)).toContain("click to send and advance");

  // Show Auto toggle OFF -> Option hint disappears.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: false, advanceOnSend: false },
      }),
    });
  });
  const withoutToggle = await hintText(button);
  expect(withoutToggle).not.toContain("click to send and stay");
  expect(withoutToggle).not.toContain("click to send and advance");
  vi.useRealTimers();
  slot.lifecycle.unmount();

  // Overflow menu shows the Option footer when Alt is held, with Shift taking precedence.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("basis-0") ? 80 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-next-actions-measure") ? 240 : 0;
    },
  );
  const menuSlot = await mount({
    recap: { next: ["Review the diff"] },
    watchRpc: {
      prefs: () => ({
        prefs: parsePrefs({
          upNext: { showAdvanceToggle: true, advanceOnSend: true },
        }),
      }),
    },
  });
  await menuSlot.findByRole("region", { name: "Latest recap" });
  fireEvent(window, new Event("resize"));
  const trigger = await menuSlot.findByRole("button", { name: "Next actions" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  await menuSlot.findByRole("menuitem", { name: "Review the diff" });

  fireEvent.keyDown(window, { key: "Alt" });
  expect(await menuSlot.findByText("Send and stay")).toBeTruthy();

  // Holding Shift alongside Alt keeps Shift's Edit in composer footer.
  fireEvent.keyDown(window, { key: "Shift", altKey: true });
  expect(await menuSlot.findByText("Edit in composer")).toBeTruthy();
  expect(menuSlot.queryByText("Send and stay")).toBeNull();

  fireEvent.keyUp(window, { key: "Shift", altKey: true });
  expect(await menuSlot.findByText("Send and stay")).toBeTruthy();

  await act(async () => {
    await menuSlot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: false },
      }),
    });
  });
  expect(await menuSlot.findByText("Send and advance")).toBeTruthy();

  fireEvent.keyUp(window, { key: "Alt" });
  await waitFor(() =>
    expect(menuSlot.queryByText("Send and advance")).toBeNull(),
  );
});

it("collapses wrapping action buttons into a menu", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("basis-0") ? 80 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-next-actions-measure") ? 240 : 0;
    },
  );
  const slot = await mount({
    recap: {
      next: [
        {
          title: "Run tests",
          message: "Run the full test suite",
          description: "Check for regressions",
        },
        {
          title: "Open pull request",
          message: "Open a pull request for the change",
        },
      ],
    },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  fireEvent(window, new Event("resize"));
  const trigger = await slot.findByRole("button", { name: "Next actions" });
  expect(trigger.className).toContain("text-foreground");
  expect(trigger.textContent).toContain("Next actions");
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const item = await slot.findByRole("menuitem", { name: /Run tests/ });
  expect(item.textContent).toContain("Check for regressions");
  fireEvent.click(item);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "recap_send",
      input: {
        threadId: "t1",
        recapId,
        action: "Run the full test suite",
      },
    }),
  );
});

it("sends no next actions for a waiting recap", async () => {
  const slot = await mount({
    recap: {
      state: "waiting",
      headline: "Running tests",
      timeout: 60,
      latest: [],
    },
  });
  await slot.findByRole("region", { name: "Latest recap" });
  expect(slot.queryByRole("list", { name: "Next actions" })).toBeNull();
});

it("keeps the other next action buttons idle while one is sending", async () => {
  let resolve!: (value: { ok: boolean }) => void;
  const sent = new Promise<{ ok: boolean }>((done) => {
    resolve = done;
  });
  const slot = await mount({
    recap: { next: ["Run the full test suite", "Open a pull request"] },
    send: () => sent,
  });
  await slot.findByRole("region", { name: "Latest recap" });
  fireEvent.click(
    slot.getByRole("button", { name: "Run the full test suite" }),
  );
  await waitFor(() =>
    expect(
      slot
        .getByRole("button", { name: "Open a pull request" })
        .getAttribute("disabled"),
    ).not.toBeNull(),
  );
  resolve({ ok: true });
  await waitFor(() =>
    expect(
      slot
        .getByRole("button", { name: "Open a pull request" })
        .getAttribute("disabled"),
    ).toBeNull(),
  );
});

it("re-reads its recap only for changes that can concern its thread", async () => {
  const slot = await mount();
  await slot.findByRole("region", { name: "Latest recap" });
  const reads = () =>
    slot.inspection.rpcCalls.filter((call) => call.method === "recap_get")
      .length;
  const before = reads();
  const changes = {
    epoch: "e1",
    revisions: {
      analysis: 1,
      upNextSignals: 1,
      lastViewedAt: 1,
      arrivals: 0,
      recaps: 1,
      questions: 0,
      order: 0,
      snoozes: 0,
      tree: 0,
      suggestions: 0,
      todos: 0,
    },
  };
  await slot.behavior.emitRealtime("changed", {
    ...changes,
    threadIds: ["other"],
  });
  await slot.behavior.emitRealtime("changed", { ...changes, threadIds: [] });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(reads()).toBe(before);
  await slot.behavior.emitRealtime("changed", {
    ...changes,
    threadIds: ["t1"],
  });
  await waitFor(() => expect(reads()).toBe(before + 1));
  // A write that names no threads may have changed this one.
  await slot.behavior.emitRealtime("changed", changes);
  await waitFor(() => expect(reads()).toBe(before + 2));
});

it("keeps the full recap until the arriving brief settles", async () => {
  const slot = await mount({ archivable: true });
  const card = await slot.findByRole("region", { name: "Latest recap" });
  act(() => {
    beginArrivingEnhancedResponse("t1", "turn");
    setThreadEnhancedResponseTurns("t1", ["turn"]);
  });
  expect(card.hasAttribute("data-ws-composer-crown")).toBe(false);
  act(() => settleArrivingEnhancedResponse("t1", "turn"));
  expect(
    slot
      .getByRole("region", { name: "Latest recap" })
      .hasAttribute("data-ws-composer-crown"),
  ).toBe(true);
});
it.each([
  ["anchored", "rgb(10, 20, 30)"],
  ["loading", ""],
  ["without anchor", "rgb(60, 70, 80)"],
] as const)(
  "matches the crown background to the %s follow-up composer",
  async (composerShell, color) => {
    const slot = await mount({
      composerShell,
      hasEnhancedResponse: true,
      archivable: true,
    });
    const crown = await slot.findByRole("region", { name: "Latest recap" });
    expect(crown.hasAttribute("data-ws-composer-crown")).toBe(true);
    expect(crown.style.getPropertyValue("--ws-crown-bg")).toBe(color);
  },
);

it("switches to the slim Composer Crown when the active turn has a live Canvas brief", async () => {
  const send = vi.fn(async () => ({ ok: true }));
  const archive = vi.fn(async () => ({ ok: true }));
  const slot = await mount({
    hasEnhancedResponse: true,
    archivable: true,
    send,
    archive,
    recap: {
      state: "complete",
      headline: "Fast classifier reliably picks ready threads",
      latest: ["Ran 70 calls with zero errors"],
      review: ["Check the 8 surfaced items"],
      links: [
        { title: "Full probe report", location: "https://example.com/report" },
        { title: "PR #42", location: "https://example.com/pr/42" },
      ],
      next: [
        {
          title: "Test narrow checks",
          message: "Run the narrow factual check probe",
        },
        "Design Up Next scoring",
      ],
    },
  });
  const region = await slot.findByRole("region", { name: "Latest recap" });
  expect(region.hasAttribute("data-ws-composer-crown")).toBe(true);
  // Slim crown holds Next actions + Archive + dismiss; links float above it
  // and state word + headline live inside the brief's inline header.
  expect(region.textContent).not.toContain("Ready for review");
  const floatingLinks = region.querySelector("[data-ws-floating-links]")!;
  expect(floatingLinks).not.toBeNull();
  expect(floatingLinks.textContent).toContain("Full probe report");
  const crownBar = region.querySelector(".ws-composer-crown")!;
  expect(crownBar).not.toBeNull();
  expect(crownBar.textContent).not.toContain("Full probe report");
  expect(region.textContent).not.toContain("Fast classifier reliably picks");
  expect(region.textContent).not.toContain("Ran 70 calls with zero errors");
  expect(
    region.querySelector('a[href="https://example.com/report"]'),
  ).not.toBeNull();
  // All links float above the crown without hiding behind a +N overflow menu.
  expect(floatingLinks.textContent).toContain("PR #42");
  expect(
    region.querySelector('a[href="https://example.com/pr/42"]'),
  ).not.toBeNull();
  expect(slot.queryByRole("button", { name: "Show 1 more link" })).toBeNull();

  // Archive is icon-only with accessible label and wired before drafting.
  const archiveBtn = await slot.findByRole("button", { name: "Archive" });
  expect(archiveBtn.textContent).toBe("");
  expect(archiveBtn.querySelector('[data-icon="Archive"]')).not.toBeNull();
  fireEvent.click(archiveBtn);
  await waitFor(() => expect(archive).toHaveBeenCalledTimes(1));

  // Click sends, Shift-click inserts into composer without sending.
  const narrowBtn = slot.getByRole("button", { name: "Test narrow checks" });
  fireEvent.click(narrowBtn);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ action: "Run the narrow factual check probe" }),
    ),
  );
  fireEvent.click(narrowBtn, { shiftKey: true });
  expect(send).toHaveBeenCalledTimes(1);
  expect(slot.inspection.composer.text).toBe(
    "Run the narrow factual check probe",
  );
  expect(slot.inspection.composer.focusCount).toBe(1);

  // Dismiss remains wired in the crown.
  fireEvent.click(slot.getByRole("button", { name: "Dismiss recap" }));
  await waitFor(() =>
    expect(slot.queryByRole("region", { name: "Latest recap" })).toBeNull(),
  );
});

it("keeps the full RecapCard for waiting turns and collapses empty crown shells", async () => {
  // Waiting turns never collapse into the slim crown.
  const waitingSlot = await mount({
    hasEnhancedResponse: true,
    recap: {
      state: "waiting",
      headline: "Waiting on CI build",
      timeout: 120,
      latest: [],
      review: [],
      links: [],
      next: [],
    },
  });
  const waitingRegion = await waitingSlot.findByRole("region", {
    name: "Latest recap",
  });
  expect(waitingRegion.hasAttribute("data-ws-composer-crown")).toBe(false);
  expect(waitingRegion.textContent).toContain("Waiting on CI build");
  waitingSlot.unmount();

  // A live brief with links only (no Next actions or Archive) floats the links
  // above the composer without rendering an empty fused crown bar.
  const linksOnlySlot = await mount({
    hasEnhancedResponse: true,
    archivable: false,
    recap: {
      state: "complete",
      headline: "Links ready",
      latest: ["Two PRs ready"],
      links: [
        { title: "PR #1", location: "https://example.com/1" },
        { title: "PR #2", location: "https://example.com/2" },
      ],
      next: [],
    },
  });
  const linksOnlyRegion = await linksOnlySlot.findByRole("region", {
    name: "Latest recap",
  });
  expect(
    linksOnlyRegion.querySelector("[data-ws-floating-links]")?.textContent,
  ).toContain("PR #1");
  expect(
    linksOnlyRegion.querySelector("[data-ws-floating-links]")?.textContent,
  ).toContain("PR #2");
  expect(linksOnlyRegion.querySelector(".ws-composer-crown")).toBeNull();
  linksOnlySlot.unmount();

  // A live brief with no links, next actions, or Archive offer hides the empty crown.
  const emptyCrownSlot = await mount({
    hasEnhancedResponse: true,
    archivable: false,
    recap: {
      state: "complete",
      headline: "Done",
      latest: ["All set"],
      links: [],
      next: [],
    },
  });
  await waitFor(() =>
    expect(
      emptyCrownSlot.queryByRole("region", { name: "Latest recap" }),
    ).toBeNull(),
  );
});

it("renders fallback next actions in the Composer Crown on unreported needs-input turns without offering Archive", async () => {
  const sendFallback = vi.fn(() => ({ ok: true as const }));
  const dismissFallback = vi.fn(() => ({ ok: true as const }));
  const archiveStatus = vi.fn(() => ({ recapId: analysisArchiveId(500) }));
  const slot = await mount({
    recap: null,
    archiveStatus,
    watchRpc: {
      state: () => ({
        ...emptyState(),
        analysis: {
          t1: {
            recap: "Proposed Batch 1 with 29 archive candidates.",
            state: "needs-input",
            ask: "Archive Batch 1?",
            title: "Cleaning old BB threads",
            goal: "Archive completed threads.",
            digest: "Auditing old threads.",
            revision: 500,
            at: 501,
            model: "openai/gpt-6-luna",
            reported: false,
            next: [
              {
                title: "Archive 28 clear threads",
                message: "Archive the 28 clear Batch 1 threads",
                description: "Skips the unfinished CLI PR review",
              },
              {
                title: "Archive all 29 threads",
                message: "Archive all 29 Batch 1 threads",
              },
            ],
            traceId: null,
          },
        },
      }),
      analysis_send_next: sendFallback,
      analysis_dismiss_next: dismissFallback,
    },
  });

  const region = await slot.findByRole("region", {
    name: "Suggested next actions",
  });
  expect(region.hasAttribute("data-ws-composer-crown")).toBe(true);
  // Never queries archiveStatus or shows Archive for needs-input fallbacks.
  expect(slot.queryByRole("button", { name: "Archive" })).toBeNull();
  expect(archiveStatus).not.toHaveBeenCalled();

  const btn = slot.getByRole("button", { name: "Archive 28 clear threads" });
  fireEvent.click(btn);
  await waitFor(() =>
    expect(sendFallback).toHaveBeenCalledWith({
      threadId: "t1",
      revision: 500,
      action: "Archive the 28 clear Batch 1 threads",
    }),
  );

  // Shift-click inserts into composer draft instead of sending.
  fireEvent.click(btn, { shiftKey: true });
  expect(sendFallback).toHaveBeenCalledTimes(1);
  expect(slot.inspection.composer.text).toBe(
    "Archive the 28 clear Batch 1 threads",
  );

  // Dismiss hides the crown immediately and notifies the server.
  fireEvent.click(
    slot.getByRole("button", { name: "Dismiss suggested actions" }),
  );
  await waitFor(() => {
    expect(dismissFallback).toHaveBeenCalledWith({
      threadId: "t1",
      revision: 500,
    });
    expect(
      slot.queryByRole("region", { name: "Suggested next actions" }),
    ).toBeNull();
  });
});

it("offers Archive on an inferred complete fallback only when archiveStatus confirms eligibility, and hides everything when recap is disabled", async () => {
  const archive = vi.fn(() => ({ ok: true as const }));
  const archiveStatus = vi.fn(() => ({ recapId: analysisArchiveId(500) }));
  const completeAnalysis = {
    recap: "Answered the question.",
    state: "complete" as const,
    ask: null,
    title: "Explaining archive rules",
    goal: null,
    digest: null,
    revision: 500,
    at: 501,
    model: "openai/gpt-6-luna",
    reported: false,
    next: [
      { title: "Add regression test", message: "Add a regression test for it" },
    ],
    traceId: null,
  };

  const eligibleSlot = await mount({
    recap: null,
    archive,
    archiveStatus,
    watchRpc: {
      state: () => ({
        ...emptyState(),
        analysis: { t1: completeAnalysis },
      }),
    },
  });
  const archiveBtn = await eligibleSlot.findByRole("button", {
    name: "Archive",
  });
  expect(archiveStatus).toHaveBeenCalledTimes(1);
  fireEvent.click(archiveBtn);
  await waitFor(() =>
    expect(archive).toHaveBeenCalledWith({
      threadId: "t1",
      recapId: analysisArchiveId(500),
    }),
  );
  eligibleSlot.unmount();

  // When archiveStatus declines eligibility on an inferred complete turn with no
  // next actions, nothing renders.
  const ineligibleSlot = await mount({
    recap: null,
    archiveStatus: () => ({ recapId: null }),
    watchRpc: {
      state: () => ({
        ...emptyState(),
        analysis: { t1: { ...completeAnalysis, next: [] } },
      }),
    },
  });
  await waitFor(() =>
    expect(
      ineligibleSlot.queryByRole("region", { name: "Suggested next actions" }),
    ).toBeNull(),
  );
  ineligibleSlot.unmount();

  // When recaps are disabled in Settings, fallback actions and Archive stay hidden.
  const disabledSlot = await mount({
    recap: null,
    archiveStatus,
    watchRpc: {
      recapPrefs: () => ({ prefs: { required: false, layout: "full" } }),
      state: () => ({
        ...emptyState(),
        analysis: { t1: completeAnalysis },
      }),
    },
  });
  await waitFor(() =>
    expect(
      disabledSlot.queryByRole("region", { name: "Suggested next actions" }),
    ).toBeNull(),
  );
});
