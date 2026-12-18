// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
const routeState = vi.hoisted(() => ({ threadId: null as string | null }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@get-bb/plugin-sdk/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-bb/plugin-sdk/app")>()),
  useBbContext: () => ({ projectId: null, threadId: routeState.threadId }),
}));

import {
  experimental_useSidebarThreads,
  useComposer,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { NewThreadRouting } from "../../src/app/composer/NewThreadRouting.tsx";
import { RecapCard } from "../../src/app/composer/RecapCard.tsx";
import { UpNextAdvanceSwitch } from "../../src/app/upNext/UpNextAdvanceSwitch.tsx";
import { PrApprovalInteraction } from "../../src/app/prApproval/PrApprovalCard.tsx";
import {
  QuestionAnchor,
  QuestionInteraction,
} from "../../src/app/question/QuestionCard.tsx";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import {
  ADVANCE_ON_SEND_DELAY_MS,
  AdvanceOnSend,
  RECENT_SUBMIT_COOLDOWN_MS,
} from "../../src/app/upNext/AdvanceOnSend.tsx";
import {
  isAdvanceOnSendToggleAvailable,
  markWorkstreamsInteractionDismissed,
  notifyNewThreadSubmitted,
  notifyThreadSubmitted,
  resetAdvanceOnSendState,
  subscribeThreadSubmitted,
  toggleAdvanceOnSend,
  trackWorkstreamsInteraction,
} from "../../src/app/upNext/advanceOnSend.ts";
import { ADVANCE_ON_SEND_TOAST_ID } from "../../src/app/upNext/moveNotice.ts";
import { NextUpCommandBridge } from "../../src/app/upNext/NextUpCommand.tsx";
import { publishSidebarUpNext } from "../../src/app/upNext/sidebarOrder.ts";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  toast.mockClear();
  routeState.threadId = null;
  publishSidebarUpNext(null);
  resetAdvanceOnSendState();
  vi.useRealTimers();
});

const waitingOnUser = (latestAttentionAt: number) => ({
  sectionId: "sec_a",
  hasPendingInteraction: true,
  indicator: "waiting-for-input" as const,
  latestAttentionAt,
});

const threading = () => [
  sidebarThread("ask", waitingOnUser(300)),
  sidebarThread("beta", waitingOnUser(200)),
  sidebarThread("other", waitingOnUser(100)),
];

type Sidebar = { threads: PluginSidebarThread[] };

function Host({
  sidebar,
  children,
}: {
  sidebar: Sidebar;
  children?: ReactNode;
}) {
  experimental_useSidebarThreads().threads = sidebar.threads;
  return (
    <>
      <ServerStateRealtime />
      <NextUpCommandBridge />
      <AdvanceOnSend />
      {children}
    </>
  );
}

function SendButton() {
  const composer = useComposer();
  return (
    <button
      type="button"
      onClick={() => void composer.submit({ experimental_data: null })}
    >
      Host send
    </button>
  );
}

async function mount({
  viewed,
  threads = threading(),
  advanceOnSend = true,
  showAdvanceToggle = true,
  pendingQuestions = [],
  sidebarDraftThreadIds = [],
  rpc = {},
  composer,
  children,
}: {
  viewed: string | null;
  threads?: PluginSidebarThread[];
  advanceOnSend?: boolean;
  showAdvanceToggle?: boolean;
  pendingQuestions?: string[];
  sidebarDraftThreadIds?: string[];
  rpc?: Record<string, (...args: any[]) => unknown>;
  composer?: {
    text?: string;
    threadId?: string;
    kind?: "thread" | "new-thread";
    projectId?: string | null;
  };
  children?: ReactNode;
}) {
  routeState.threadId = viewed;
  const sidebar: Sidebar = { threads };
  let storedPrefs = parsePrefs({
    upNext: { advanceOnSend, showAdvanceToggle },
  });
  const scope =
    composer?.kind === "new-thread" || viewed === null
      ? {
          kind: "new-thread" as const,
          projectId: composer?.projectId ?? "proj_1",
        }
      : {
          kind: "thread" as const,
          threadId: composer?.threadId ?? viewed,
          projectId: composer?.projectId ?? "proj_1",
          environmentId: null,
        };
  const slot = renderSlot({ component: Host }, { sidebar, children }, {
    context: { threadId: viewed, projectId: null },
    sidebarThreads: {
      status: "ready",
      threads,
      sections: [section("sec_a", "Alpha")],
      projects: [],
      experimental_archived: null,
    },
    sidebarDraftThreadIds,
    composer: {
      text: composer?.text ?? "Sounds good",
      scope,
    },
    settings: {},
    rpc: {
      prefs: () => ({ prefs: storedPrefs }),
      setPrefs: ({ patch }: { patch: Parameters<typeof mergePrefs>[1] }) => {
        storedPrefs = mergePrefs(storedPrefs, patch);
        return { prefs: storedPrefs };
      },
      recapPrefs: () => ({ prefs: { layout: "full" } }),
      recap_get: () => ({
        recap: null,
        dismissed: false,
        waitingCancelled: false,
        files: null,
      }),
      question_pending: () => null,
      pr_review_active: () => null,
      state: () => ({
        ...emptyState(),
        pendingQuestions,
      }),
      ...rpc,
    },
  } as never);
  await act(async () => {
    await slot.emitRealtime("changed", {});
  });
  return { ...slot, sidebar };
}

async function waitDelay() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ADVANCE_ON_SEND_DELAY_MS + 20);
  });
}

it("stays in the current thread when Advance after sending is off", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "beta", advanceOnSend: false });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("advances to the next Up Next thread after a local composer send", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    children: (
      <>
        <RecapCard />
        <SendButton />
      </>
    ),
  });
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("does not advance when submitting inside an inline message editor", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    children: (
      <div data-inline-message-editor-frame="">
        <RecapCard />
        <SendButton />
      </div>
    ),
  });
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("advances after clicking a RecapCard next action, but not on failure or Shift-click", async () => {
  let failSend = true;
  const recap = {
    id: "rec_1",
    turnId: "turn_1",
    state: "complete" as const,
    headline: "Finished checks",
    latest: ["All tests passed"],
    review: [],
    links: [],
    next: [{ title: "Ship it", message: "Open the pull request" }],
    at: 200,
  };
  const threads = [
    sidebarThread("ask", waitingOnUser(300)),
    sidebarThread("beta", {
      sectionId: "sec_a",
      hasPendingInteraction: false,
      isUnread: true,
      latestAttentionAt: 200,
    }),
    sidebarThread("other", waitingOnUser(100)),
  ];
  const slot = await mount({
    viewed: "beta",
    threads,
    composer: { text: "" },
    rpc: {
      recap_get: () => ({
        recap,
        dismissed: false,
        waitingCancelled: false,
        files: null,
      }),
      recap_send: async () => {
        if (failSend) throw new Error("Network error");
        return { ok: true };
      },
    },
    children: <RecapCard />,
  });

  const actionButton = await slot.findByRole("button", { name: "Ship it" });
  vi.useFakeTimers({ toFake: ["setTimeout"] });

  // Shift-click inserts into composer without sending.
  await act(async () => {
    fireEvent.click(actionButton, { shiftKey: true });
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Failed recap_send does not advance.
  await act(async () => {
    fireEvent.click(actionButton);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Successful recap_send advances.
  failSend = false;
  await act(async () => {
    fireEvent.click(actionButton);
  });
  await waitDelay();
  // ask (needs-input, 300) and other (needs-input, 100) outrank unread beta,
  // so Up Next orders ["ask", "other", "beta"] and beta wraps to ask.
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
});

it("advances after submitting a live AskUserQuestion card, not on dismiss or failure", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let shouldFail = true;
  const submit = vi.fn(async () => {
    if (shouldFail) throw new Error("Failed");
  });
  const cancel = vi.fn(async () => undefined);
  const interaction = {
    id: "int_1",
    threadId: "beta",
    kind: "plugin" as const,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [
            { value: "fast", label: "Fast" },
            { value: "safe", label: "Safe" },
          ],
        },
      ],
    },
  };
  const slot = await mount({
    viewed: "beta",
    pendingQuestions: ["beta"],
    children: (
      <QuestionInteraction
        interaction={interaction as never}
        submit={submit}
        cancel={cancel}
      />
    ),
  });

  fireEvent.click(slot.getByText("Fast"));
  // Failed submit does not advance.
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Submit/i }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Dismiss does not advance even if hasPendingInteraction clears while active.
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Dismiss/i }));
  });
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, hasPendingInteraction: false, status: "active" }
        : thread,
    );
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <QuestionInteraction
          interaction={interaction as never}
          submit={submit}
          cancel={cancel}
        />
      </Host>,
    );
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Successful submit advances.
  shouldFail = false;
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Submit/i }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("advances after submitting a recoverable question card via QuestionAnchor", async () => {
  const pending = {
    id: "q_1",
    recoverable: true,
    hidden: false,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [
            { value: "fast", label: "Fast" },
            { value: "safe", label: "Safe" },
          ],
        },
      ],
    },
  };
  const threads = threading().map((thread) =>
    thread.id === "beta" ? { ...thread, hasPendingInteraction: false } : thread,
  );
  const slot = await mount({
    viewed: "beta",
    threads,
    pendingQuestions: ["beta"],
    composer: { text: "" },
    rpc: {
      question_pending: () => pending,
      question_answer: async () => ({ ok: true }),
    },
    children: <QuestionAnchor />,
  });

  fireEvent.click(await slot.findByText("Fast"));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Submit/i }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("advances after submitting a live PR approval card", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const submit = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const interaction = {
    id: "int_pr",
    threadId: "beta",
    kind: "plugin" as const,
    payload: {
      kind: "pull-request-approval" as const,
      pullRequests: [
        {
          id: "pr_1",
          action: "create" as const,
          repository: "acme/web",
          head: "tomdale/fix",
          base: "main",
          title: "Fix header",
          body: "Fixes alignment.",
          draft: false,
        },
      ],
    },
  };
  const slot = await mount({
    viewed: "beta",
    pendingQuestions: ["beta"],
    children: (
      <PrApprovalInteraction
        interaction={interaction as never}
        submit={submit}
        cancel={cancel}
      />
    ),
  });

  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Approve/i }));
  });
  await waitDelay();
  expect(submit).toHaveBeenCalledOnce();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("advances when a native BB pending interaction clears and the turn keeps running", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const initial = threading().map((thread) =>
    thread.id === "beta"
      ? { ...thread, status: "active" as const, hasPendingInteraction: true }
      : thread,
  );
  const slot = await mount({ viewed: "beta", threads: initial });

  await act(async () => {
    slot.sidebar.threads = initial.map((thread) =>
      thread.id === "beta"
        ? { ...thread, status: "active" as const, hasPendingInteraction: false }
        : thread,
    );
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("does not advance when a native pending interaction stops instead of running", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const initial = threading().map((thread) =>
    thread.id === "beta"
      ? { ...thread, status: "active" as const, hasPendingInteraction: true }
      : thread,
  );
  const slot = await mount({ viewed: "beta", threads: initial });

  await act(async () => {
    slot.sidebar.threads = initial.map((thread) =>
      thread.id === "beta"
        ? { ...thread, status: "idle" as const, hasPendingInteraction: false }
        : thread,
    );
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("ignores native transitions for a Workstreams-owned or recently dismissed interaction", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const initial = threading().map((thread) =>
    thread.id === "beta"
      ? { ...thread, status: "active" as const, hasPendingInteraction: true }
      : thread,
  );
  const untrack = trackWorkstreamsInteraction("beta");
  const slot = await mount({ viewed: "beta", threads: initial });

  markWorkstreamsInteractionDismissed("beta");
  untrack();
  await act(async () => {
    slot.sidebar.threads = initial.map((thread) =>
      thread.id === "beta"
        ? { ...thread, status: "active" as const, hasPendingInteraction: false }
        : thread,
    );
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("follows the sidebar order, wraps to the top, and stays put when Up Next has no other thread", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "beta" });
  await act(async () => publishSidebarUpNext(["ask", "other", "beta"]));
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);

  // With only the current thread in Up Next, stay put.
  const alone = await mount({
    viewed: "ask",
    threads: [sidebarThread("ask", waitingOnUser(300))],
  });
  await act(async () => publishSidebarUpNext(["ask"]));
  await act(async () => notifyThreadSubmitted("ask"));
  await waitDelay();
  expect(alone.inspection.navigateCalls).toEqual([]);
});

it("ignores submissions for non-active threads (such as a child card inside its parent)", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "ask" });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("does not bounce back to a just-submitted thread during rapid back-to-back sends", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  const two = [
    sidebarThread("ask", waitingOnUser(300)),
    sidebarThread("beta", waitingOnUser(200)),
  ];
  const slot = await mount({ viewed: "ask", threads: two });
  await act(async () => publishSidebarUpNext(["ask", "beta"]));

  // Send in ask -> advances to beta.
  await act(async () => notifyThreadSubmitted("ask"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "beta" },
  ]);

  // Route is now beta, but BB hasn't flipped ask to running in sidebar yet.
  await act(async () => {
    routeState.threadId = "beta";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  // Does not bounce back to ask while ask is within the recent-submit cooldown.
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "beta" },
  ]);

  // Once the cooldown passes (and ask is still idle), ask is eligible again.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RECENT_SUBMIT_COOLDOWN_MS + 50);
  });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "beta" },
    { method: "toThread", threadId: "ask" },
  ]);
});

it("cancels a pending advance when the user navigates away before the delay settles", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "beta" });
  await act(async () => notifyThreadSubmitted("beta"));
  await act(async () => {
    routeState.threadId = "ask";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("places a child thread on its parent row when advancing", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const threads = [
    sidebarThread("ask", waitingOnUser(300)),
    sidebarThread("child", { ...waitingOnUser(400), parentThreadId: "ask" }),
    sidebarThread("beta", waitingOnUser(200)),
  ];
  const slot = await mount({ viewed: "child", threads });
  await act(async () => notifyThreadSubmitted("child"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "beta" },
  ]);
});

it("falls back to the next Up Next thread if the chosen target starts running during the delay", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "ask" });
  await act(async () => notifyThreadSubmitted("ask"));
  // Before the delay settles, beta starts running.
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, status: "active", hasPendingInteraction: false }
        : thread,
    );
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).toHaveBeenCalledWith(
    "Opened “Title other”",
    expect.objectContaining({
      id: ADVANCE_ON_SEND_TOAST_ID,
      description: "From “Title ask”",
    }),
  );
});

it("shows a toast with Go back that reopens the thread you sent from and replaces prior advance toasts", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "beta" });

  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();

  expect(toast).toHaveBeenCalledOnce();
  const [title, options] = toast.mock.calls[0]!;
  expect(title).toBe("Opened “Title other”");
  expect(options.id).toBe(ADVANCE_ON_SEND_TOAST_ID);
  expect(options.description).toBe("From “Title beta”");
  expect(options.action.label).toBe("Go back");

  await act(async () => options.action.onClick());
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
    { method: "toThread", threadId: "beta" },
  ]);

  // Advancing again from another thread reuses the same toast id so toasts do not stack.
  await act(async () => {
    routeState.threadId = "other";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await act(async () => notifyThreadSubmitted("other"));
  await waitDelay();

  expect(toast).toHaveBeenCalledTimes(2);
  const [secondTitle, secondOptions] = toast.mock.calls[1]!;
  expect(secondTitle).toBe("Opened “Title ask”");
  expect(secondOptions.id).toBe(ADVANCE_ON_SEND_TOAST_ID);
  expect(secondOptions.description).toBe("From “Title other”");
});

it("shows no toast when staying put or when the user navigated away during the delay", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await mount({
    viewed: "ask",
    threads: [sidebarThread("ask", waitingOnUser(300))],
  });
  await act(async () => publishSidebarUpNext(["ask"]));
  await act(async () => notifyThreadSubmitted("ask"));
  await waitDelay();
  expect(toast).not.toHaveBeenCalled();

  const cancelled = await mount({ viewed: "beta" });
  await act(async () => notifyThreadSubmitted("beta"));
  await act(async () => {
    routeState.threadId = "ask";
    cancelled.rerender(<Host sidebar={cancelled.sidebar} />);
  });
  await waitDelay();
  expect(toast).not.toHaveBeenCalled();
});

it("reacts to realtime preference changes without reloading", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: "beta", advanceOnSend: false });
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: true } }),
    });
  });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("shows the Up Next header switch based on Show Auto toggle, independent of whether auto-advance is on", async () => {
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    showAdvanceToggle: false,
    children: <UpNextAdvanceSwitch />,
  });
  expect(
    slot.queryByRole("switch", { name: "Advance to Up Next after sending" }),
  ).toBeNull();

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { advanceOnSend: false, showAdvanceToggle: true },
      }),
    });
  });
  const toggle = slot.getByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(toggle.textContent).toBe("Auto");

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { advanceOnSend: true, showAdvanceToggle: false },
      }),
    });
  });
  expect(
    slot.queryByRole("switch", { name: "Advance to Up Next after sending" }),
  ).toBeNull();
});

it("toggles and persists Advance after sending across composer sends, cards, and native interactions", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const submit = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const interaction = {
    id: "int_pause",
    threadId: "beta",
    kind: "plugin" as const,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "fast", label: "Fast" }],
        },
      ],
    },
  };
  const slot = await mount({
    viewed: "beta",
    children: (
      <>
        <RecapCard />
        <UpNextAdvanceSwitch />
        <SendButton />
      </>
    ),
  });

  const toggle = slot.getByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  // Mouse-down keeps focus in the composer or approval card.
  const mousedown = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
  });
  toggle.dispatchEvent(mousedown);
  expect(mousedown.defaultPrevented).toBe(true);

  // Flip off via the Auto switch and verify it persists through setPrefs.
  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
  ).toEqual([
    {
      method: "setPrefs",
      input: { patch: { upNext: { advanceOnSend: false } } },
    },
  ]);

  // 1. Composer send does not advance while off.
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // 2. Direct card/plan submission signal does not advance while off.
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // 3. Workstreams AskUserQuestion submission does not advance while off.
  await act(async () => {
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <UpNextAdvanceSwitch />
        <QuestionInteraction
          interaction={interaction as never}
          submit={submit}
          cancel={cancel}
        />
      </Host>,
    );
  });
  fireEvent.click(slot.getByText("Fast"));
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: /Submit/i }));
  });
  await waitDelay();
  expect(submit).toHaveBeenCalledOnce();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // 4. Native BB pending interaction resolution does not advance while off.
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, hasPendingInteraction: true, status: "idle" }
        : thread,
    );
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <UpNextAdvanceSwitch />
      </Host>,
    );
  });
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, hasPendingInteraction: false, status: "active" }
        : thread,
    );
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <UpNextAdvanceSwitch />
      </Host>,
    );
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Flip on to resume; subsequent send advances normally. Since beta is no
  // longer in Up Next after going active above, it opens the top row ("ask").
  const resumedToggle = slot.getByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  await act(async () => {
    fireEvent.click(resumedToggle);
  });
  expect(resumedToggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
});

it("keeps Auto state synced across surfaces and cancels in-flight advances when turned off", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    children: (
      <>
        <UpNextAdvanceSwitch />
        <UpNextAdvanceSwitch />
      </>
    ),
  });
  const toggles = slot.getAllByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  expect(toggles).toHaveLength(2);
  expect(toggles[0]!.getAttribute("aria-checked")).toBe("true");
  expect(toggles[1]!.getAttribute("aria-checked")).toBe("true");

  // Trigger a send, then flip off before the 50ms delay elapses.
  await act(async () => notifyThreadSubmitted("beta"));
  await act(async () => {
    fireEvent.click(toggles[0]!);
  });
  expect(toggles[0]!.getAttribute("aria-checked")).toBe("false");
  expect(toggles[1]!.getAttribute("aria-checked")).toBe("false");
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Switching to another thread preserves the off state.
  await act(async () => {
    routeState.threadId = "ask";
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <UpNextAdvanceSwitch />
      </Host>,
    );
  });
  expect(
    slot
      .getByRole("switch", { name: "Advance to Up Next after sending" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  await act(async () => notifyThreadSubmitted("ask"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("disables advancing and the toggle command when Show Auto toggle is off in Settings", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    showAdvanceToggle: false,
    children: <UpNextAdvanceSwitch />,
  });
  expect(
    slot.queryByRole("switch", { name: "Advance to Up Next after sending" }),
  ).toBeNull();
  expect(isAdvanceOnSendToggleAvailable()).toBe(false);

  // Even though upNext.advanceOnSend is true, advancing stays off while the
  // Show Auto toggle setting is off.
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // The command palette toggle is a no-op while Show Auto toggle is off.
  await act(async () => toggleAdvanceOnSend());
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "setPrefs"),
  ).toEqual([]);

  // Re-enabling Show Auto toggle restores the switch, command, and advancing.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: true },
      }),
    });
  });
  expect(isAdvanceOnSendToggleAvailable()).toBe(true);
  expect(
    slot
      .getByRole("switch", { name: "Advance to Up Next after sending" })
      .getAttribute("aria-checked"),
  ).toBe("true");

  // Turning Show Auto toggle off mid-delay cancels an in-flight advance.
  await act(async () => notifyThreadSubmitted("beta"));
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: false, advanceOnSend: true },
      }),
    });
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Re-enabling Show Auto toggle lets the next send advance.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: true },
      }),
    });
  });
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);

  // With Show Auto toggle on, the command palette toggles advanceOnSend cleanly.
  const enabledSlot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    showAdvanceToggle: true,
    children: <UpNextAdvanceSwitch />,
  });
  expect(isAdvanceOnSendToggleAvailable()).toBe(true);
  await act(async () => toggleAdvanceOnSend());
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(enabledSlot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("advances to the top Up Next thread after starting a new thread, including when BB opens the new thread first", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: null,
    rpc: {
      preview: () => ({ title: null, workstream: null }),
      previewCancel: () => ({ ok: true }),
      draftIdentity: () => ({ ok: true }),
    },
    children: (
      <main data-app-composer-role="primary">
        <NewThreadRouting />
        <SendButton />
      </main>
    ),
  });

  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  // Simulate BB's default post-create behavior: the new thread enters the
  // sidebar and BB navigates from null to the new thread before 50ms.
  await act(async () => {
    slot.sidebar.threads = [
      ...slot.sidebar.threads,
      sidebarThread("thr_new", {
        sectionId: "sec_a",
        status: "active",
        displayTitle: "Fix parser bug",
      }),
    ];
    routeState.threadId = "thr_new";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();

  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
  expect(toast).toHaveBeenCalledOnce();
  const [title, options] = toast.mock.calls[0]!;
  expect(title).toBe("Opened “Title ask”");
  expect(options.id).toBe(ADVANCE_ON_SEND_TOAST_ID);
  expect(options.description).toBe("From “Fix parser bug”");

  await act(async () => options.action.onClick());
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
    { method: "toThread", threadId: "thr_new" },
  ]);
});

it("advances from New thread when BB stays on compose and links Go back to the created thread or compose", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: null });

  // Case 1: BB stays on `/` and adds the newly created thread to the sidebar.
  await act(async () => notifyNewThreadSubmitted());
  await act(async () => {
    slot.sidebar.threads = [
      ...slot.sidebar.threads,
      sidebarThread("thr_created", {
        sectionId: "sec_a",
        status: "starting",
        displayTitle: "Draft release notes",
      }),
    ];
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
  const [, firstOptions] = toast.mock.calls[0]!;
  expect(firstOptions.description).toBe("From “Draft release notes”");
  await act(async () => firstOptions.action.onClick());
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
    { method: "toThread", threadId: "thr_created" },
  ]);

  // Case 2: BB stays on `/` and no new thread is in the sidebar yet.
  toast.mockClear();
  await act(async () => notifyNewThreadSubmitted());
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
    { method: "toThread", threadId: "thr_created" },
    { method: "toThread", threadId: "ask" },
  ]);
  const [, secondOptions] = toast.mock.calls[0]!;
  expect(secondOptions.description).toBe("From new thread");
  await act(async () => secondOptions.action.onClick());
  expect(slot.inspection.navigateCalls[3]).toEqual({
    method: "toCompose",
    options: undefined,
  });
});

it("pauses and resumes auto-advance for new threads from the Up Next header switch", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: null,
    rpc: {
      preview: () => ({ title: null, workstream: null }),
      previewCancel: () => ({ ok: true }),
      draftIdentity: () => ({ ok: true }),
    },
    children: (
      <>
        <UpNextAdvanceSwitch />
        <main data-app-composer-role="primary">
          <NewThreadRouting />
          <SendButton />
        </main>
      </>
    ),
  });

  const toggle = slot.getByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  // Flip off to pause session-wide.
  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");

  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // Flip back on to resume and verify new-thread sends advance again.
  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => notifyNewThreadSubmitted());
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
});

it("cancels a pending new-thread advance on manual navigation or when Up Next is empty", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({ viewed: null });

  // Manual click onto an existing thread before 50ms cancels.
  await act(async () => notifyNewThreadSubmitted());
  await act(async () => {
    routeState.threadId = "beta";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // Manual navigation from the newly created thread onto another thread cancels.
  await act(async () => {
    routeState.threadId = null;
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await act(async () => notifyNewThreadSubmitted());
  await act(async () => {
    routeState.threadId = "thr_new";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await act(async () => {
    routeState.threadId = "beta";
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Navigating away to a non-thread page (e.g. Settings) cancels.
  await act(async () => {
    routeState.threadId = null;
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
  await act(async () => notifyNewThreadSubmitted());
  window.history.pushState({}, "", "/settings");
  try {
    await waitDelay();
    expect(slot.inspection.navigateCalls).toEqual([]);
  } finally {
    window.history.pushState({}, "", "/");
  }

  // When Up Next has no eligible thread, stay put with no toast.
  slot.lifecycle.unmount();
  const empty = await mount({ viewed: null, threads: [] });
  await act(async () => notifyNewThreadSubmitted());
  await waitDelay();
  expect(empty.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("does not send a message or auto-advance when dismissing a durable inline question card", async () => {
  let pending: {
    id: string;
    recoverable: boolean;
    hidden: boolean;
    payload: {
      questions: {
        id: string;
        shortLabel: string;
        prompt: string;
        multiSelect: boolean;
        allowFreeText: boolean;
        options: { value: string; label: string }[];
      }[];
    };
  } | null = {
    id: "q_dismiss",
    recoverable: true,
    hidden: false,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [
            { value: "fast", label: "Fast" },
            { value: "safe", label: "Safe" },
          ],
        },
      ],
    },
  };
  const answer = vi.fn(async () => ({ ok: true }));
  const recover = vi.fn(async () => ({ ok: true }));
  const hide = vi.fn(async ({ hidden }: { hidden: boolean }) => {
    if (pending) pending = { ...pending, hidden };
    return { ok: true };
  });
  const threads = threading().map((thread) =>
    thread.id === "beta" ? { ...thread, hasPendingInteraction: false } : thread,
  );
  const slot = await mount({
    viewed: "beta",
    threads,
    pendingQuestions: ["beta"],
    composer: { text: "" },
    rpc: {
      question_pending: () => pending,
      question_hide: hide,
      question_answer: answer,
      question_recover: recover,
      presentations: async () => ({
        enabled: false,
        checking: false,
        pendingTurns: [],
        items: [],
      }),
    },
    children: <QuestionAnchor />,
  });

  const dismissButton = await slot.findByRole("button", { name: "Dismiss" });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(dismissButton);
  });
  await act(async () => {
    await slot.emitRealtime("question:beta", {});
  });
  await waitDelay();

  expect(hide).toHaveBeenCalledWith({
    threadId: "beta",
    id: "q_dismiss",
    hidden: true,
  });
  expect(answer).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("skips AdvanceOnSend after interactive card submission when the thread composer has an unsent draft", async () => {
  const pending = {
    id: "q_draft",
    recoverable: true,
    hidden: false,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [
            { value: "fast", label: "Fast" },
            { value: "safe", label: "Safe" },
          ],
        },
      ],
    },
  };
  const threads = threading().map((thread) =>
    thread.id === "beta" ? { ...thread, hasPendingInteraction: false } : thread,
  );
  const answer = vi.fn(async () => ({ ok: true }));

  // Case 1: Draft lives in the mounted thread composer (via QuestionAnchor).
  const withComposerDraft = await mount({
    viewed: "beta",
    threads,
    pendingQuestions: ["beta"],
    composer: { text: "Wait, also check edge cases" },
    rpc: {
      question_pending: () => pending,
      question_answer: answer,
      presentations: async () => ({
        enabled: false,
        checking: false,
        pendingTurns: [],
        items: [],
      }),
    },
    children: <QuestionAnchor />,
  });

  fireEvent.click(await withComposerDraft.findByText("Fast"));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(withComposerDraft.getByRole("button", { name: /Submit/i }));
  });
  await waitDelay();
  expect(answer).toHaveBeenCalledOnce();
  expect(withComposerDraft.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  withComposerDraft.lifecycle.unmount();

  // Case 2: Draft is reported by BB's sidebar draft store (e.g., PR approval
  // card or inline brief form submitting while composer has unsent text).
  vi.useRealTimers();
  const prSubmit = vi.fn(async () => undefined);
  const prInteraction = {
    id: "int_pr_draft",
    threadId: "beta",
    kind: "plugin" as const,
    payload: {
      kind: "pull-request-approval" as const,
      pullRequests: [
        {
          id: "pr_1",
          action: "create" as const,
          repository: "acme/web",
          head: "tomdale/fix",
          base: "main",
          title: "Fix header",
          body: "Fixes alignment.",
          draft: false,
        },
      ],
    },
  };
  const withSidebarDraft = await mount({
    viewed: "beta",
    pendingQuestions: ["beta"],
    sidebarDraftThreadIds: ["beta"],
    children: (
      <PrApprovalInteraction
        interaction={prInteraction as never}
        submit={prSubmit}
        cancel={vi.fn(async () => undefined)}
      />
    ),
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(withSidebarDraft.getByRole("button", { name: /Approve/i }));
  });
  await waitDelay();
  expect(prSubmit).toHaveBeenCalledOnce();
  expect(withSidebarDraft.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  withSidebarDraft.lifecycle.unmount();

  // Case 3: Native BB pending interaction transition also stays put when a
  // composer draft exists on the active thread.
  vi.useRealTimers();
  const nativeThreads = threading().map((thread) =>
    thread.id === "beta"
      ? { ...thread, status: "active" as const, hasPendingInteraction: true }
      : thread,
  );
  const withNativeDraft = await mount({
    viewed: "beta",
    threads: nativeThreads,
    sidebarDraftThreadIds: ["beta"],
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    withNativeDraft.sidebar.threads = nativeThreads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, status: "active" as const, hasPendingInteraction: false }
        : thread,
    );
    withNativeDraft.rerender(<Host sidebar={withNativeDraft.sidebar} />);
  });
  await waitDelay();
  expect(withNativeDraft.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
});

it("inverts Auto-advance for one action via the Option+Enter composer command in thread and new-thread composers", async () => {
  const app = await loadPluginApp(() => import("../../src/app/index.tsx"));
  const command = app.composerCommands.find(
    (entry) => entry.id === "send-invert-advance-on-send",
  );
  expect(command).toBeDefined();

  // 1. Thread composer with Auto ON: Option+Enter sends and stays put;
  //    subsequent plain send still advances, and ArrivalTracker listeners still see the send.
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const observedSubmissions: Array<string | null> = [];
  const stopObserved = subscribeThreadSubmitted((id) =>
    observedSubmissions.push(id),
  );
  let capturedComposer: ReturnType<typeof useComposer> | null = null;
  function CaptureComposer() {
    capturedComposer = useComposer();
    return null;
  }
  const onSlot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    composer: { text: "Keep working here" },
    children: (
      <>
        <RecapCard />
        <CaptureComposer />
        <SendButton />
      </>
    ),
  });
  expect(command!.isAvailable?.({ composer: capturedComposer! } as never)).toBe(
    true,
  );
  await act(async () => {
    await command!.run({ composer: capturedComposer! } as never);
  });
  await waitDelay();
  expect(observedSubmissions).toEqual(["beta"]);
  expect(onSlot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // A subsequent plain send still advances normally.
  await act(async () => {
    capturedComposer!.replace({ text: "Now advance", mentions: [] });
  });
  await act(async () => {
    fireEvent.click(onSlot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(onSlot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  stopObserved();
  onSlot.lifecycle.unmount();

  // 2. Thread composer with Auto OFF: Option+Enter advances once;
  //    subsequent plain send stays put; failed submit does not leak inversion.
  vi.useRealTimers();
  toast.mockClear();
  capturedComposer = null;
  const offSlot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    composer: { text: "One-off advance" },
    children: (
      <>
        <RecapCard />
        <CaptureComposer />
        <SendButton />
      </>
    ),
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  expect(command!.isAvailable?.({ composer: capturedComposer! } as never)).toBe(
    true,
  );
  await act(async () => {
    await command!.run({ composer: capturedComposer! } as never);
  });
  await waitDelay();
  expect(offSlot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  expect(toast).toHaveBeenCalledOnce();

  // Next plain send stays put because Auto is still OFF.
  offSlot.inspection.navigateCalls.length = 0;
  toast.mockClear();
  await act(async () => {
    capturedComposer!.replace({ text: "Stay here", mentions: [] });
  });
  await act(async () => {
    fireEvent.click(offSlot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(offSlot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // Failed Option+Enter submit clears its armed invert cleanly.
  await act(async () => {
    capturedComposer!.replace({ text: "Try again", mentions: [] });
  });
  const failingComposer = {
    ...capturedComposer!,
    submit: vi.fn(async () => {
      throw new Error("Send failed");
    }),
  };
  await expect(
    command!.run({ composer: failingComposer } as never),
  ).rejects.toThrow("Send failed");
  await act(async () => {
    fireEvent.click(offSlot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(offSlot.inspection.navigateCalls).toEqual([]);

  // Refill draft so availability guards test DOM/pref checks rather than isEmpty.
  await act(async () => {
    capturedComposer!.replace({ text: "Ready to send", mentions: [] });
  });

  // Availability guards: typeahead menu and inline editor yield Enter to BB.
  const menu = document.createElement("div");
  menu.setAttribute("data-promptbox-typeahead-menu", "");
  document.body.appendChild(menu);
  expect(command!.isAvailable?.({ composer: capturedComposer! } as never)).toBe(
    false,
  );
  menu.remove();

  const editorFrame = document.createElement("div");
  editorFrame.setAttribute("data-inline-message-editor-frame", "");
  const editorInput = document.createElement("input");
  editorFrame.appendChild(editorInput);
  document.body.appendChild(editorFrame);
  editorInput.focus();
  expect(command!.isAvailable?.({ composer: capturedComposer! } as never)).toBe(
    false,
  );
  editorFrame.remove();

  // Disabling Show Auto toggle disables the composer command too.
  await act(async () => {
    await offSlot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: false, advanceOnSend: false },
      }),
    });
  });
  expect(command!.isAvailable?.({ composer: capturedComposer! } as never)).toBe(
    false,
  );
  offSlot.lifecycle.unmount();

  // 3. New-thread composer: Option+Enter preserves NewThreadRouting metadata
  //    and inverts Auto in both directions.
  vi.useRealTimers();
  toast.mockClear();
  capturedComposer = null;
  const newThreadOff = await mount({
    viewed: null,
    advanceOnSend: false,
    composer: {
      kind: "new-thread",
      projectId: "proj_1",
      text: "Kick off a background task",
    },
    rpc: {
      preview: () => ({
        decision: null,
        pullRequests: [],
      }),
      draftIdentity: () => ({ ok: true }),
      noteNewThreadSubmit: () => ({ ok: true }),
    },
    children: (
      <div data-app-composer-role="primary">
        <NewThreadRouting />
        <CaptureComposer />
      </div>
    ),
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    await command!.run({ composer: capturedComposer! } as never);
  });
  await waitDelay();
  expect(newThreadOff.inspection.composer.submits).toEqual([
    expect.objectContaining({
      experimental_data: expect.objectContaining({
        draftKey: capturedComposer!.key,
      }),
    }),
  ]);
  expect(newThreadOff.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);
  newThreadOff.lifecycle.unmount();

  vi.useRealTimers();
  toast.mockClear();
  capturedComposer = null;
  const newThreadOn = await mount({
    viewed: null,
    advanceOnSend: true,
    composer: {
      kind: "new-thread",
      projectId: "proj_1",
      text: "Stay on this new thread",
    },
    rpc: {
      preview: () => ({
        decision: null,
        pullRequests: [],
      }),
      draftIdentity: () => ({ ok: true }),
      noteNewThreadSubmit: () => ({ ok: true }),
    },
    children: (
      <div data-app-composer-role="primary">
        <NewThreadRouting />
        <CaptureComposer />
      </div>
    ),
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    await command!.run({ composer: capturedComposer! } as never);
  });
  await waitDelay();
  expect(newThreadOn.inspection.composer.submits).toHaveLength(1);
  expect(newThreadOn.inspection.navigateCalls).toEqual([]);
});

it("inverts Auto-advance on Option-click of BB's native Send button without leaking after a blocked click", async () => {
  let sendComposer: ReturnType<typeof useComposer> | null = null;
  function NativeSendButton({ blocked = false }: { blocked?: boolean }) {
    const composer = useComposer();
    sendComposer = composer;
    return (
      <button
        type="submit"
        data-promptbox-submit-action=""
        onClick={() => {
          if (!blocked) void composer.submit({ experimental_data: null });
        }}
      >
        Send
      </button>
    );
  }

  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    children: (
      <div data-app-composer-role="primary">
        <RecapCard />
        <NativeSendButton />
      </div>
    ),
  });

  // Option-click Send while Auto is ON: stays put.
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Send" }), {
      altKey: true,
    });
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Plain click Send afterwards: advances normally.
  await act(async () => {
    sendComposer!.replace({ text: "Second message", mentions: [] });
  });
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);

  // Turn Auto OFF: Option-click Send advances once.
  slot.inspection.navigateCalls.length = 0;
  await act(async () => {
    sendComposer!.replace({ text: "Third message", mentions: [] });
  });
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: false },
      }),
    });
  });
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Send" }), {
      altKey: true,
    });
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
  slot.lifecycle.unmount();

  // A blocked Option-click followed by plain Enter clears the armed inversion.
  vi.useRealTimers();
  const blockedSlot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    children: (
      <div data-app-composer-role="primary">
        <RecapCard />
        <textarea aria-label="Prompt" />
        <NativeSendButton blocked />
        <SendButton />
      </div>
    ),
  });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  fireEvent.click(blockedSlot.getByRole("button", { name: "Send" }), {
    altKey: true,
  });
  fireEvent.keyDown(blockedSlot.getByLabelText("Prompt"), { key: "Enter" });
  await act(async () => {
    fireEvent.click(blockedSlot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(blockedSlot.inspection.navigateCalls).toEqual([]);
});

it("inverts Auto-advance on Option-click of RecapCard next actions in both directions and in the overflow menu", async () => {
  const recap = {
    id: "rec_opt",
    turnId: "turn_opt",
    state: "complete" as const,
    headline: "Checks passed",
    latest: ["Suite green"],
    review: [],
    links: [],
    next: [{ title: "Ship it", message: "Open the pull request" }],
    at: 200,
  };
  const threads = [
    sidebarThread("ask", waitingOnUser(300)),
    sidebarThread("beta", {
      sectionId: "sec_a",
      hasPendingInteraction: false,
      isUnread: true,
      latestAttentionAt: 200,
    }),
    sidebarThread("other", waitingOnUser(100)),
  ];

  const slot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    threads,
    composer: { text: "" },
    rpc: {
      recap_get: () => ({
        recap,
        dismissed: false,
        waitingCancelled: false,
        files: null,
      }),
      recap_send: async () => ({ ok: true }),
    },
    children: <RecapCard />,
  });

  const actionButton = await slot.findByRole("button", { name: "Ship it" });
  vi.useFakeTimers({ toFake: ["setTimeout"] });

  // Auto ON + Option-click: sends recap_send and stays on beta.
  await act(async () => {
    fireEvent.click(actionButton, { altKey: true });
  });
  await waitDelay();
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "recap_send"),
  ).toHaveLength(1);
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Auto OFF + Option-click: sends recap_send and advances once.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: true, advanceOnSend: false },
      }),
    });
  });
  await act(async () => {
    fireEvent.click(actionButton, { altKey: true });
  });
  await waitDelay();
  expect(
    slot.inspection.rpcCalls.filter((call) => call.method === "recap_send"),
  ).toHaveLength(2);
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "ask" },
  ]);

  // Auto OFF + plain click afterwards: stays put.
  slot.inspection.navigateCalls.length = 0;
  await act(async () => {
    fireEvent.click(actionButton);
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Show Auto toggle OFF + Option-click: stays put.
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({
        upNext: { showAdvanceToggle: false, advanceOnSend: false },
      }),
    });
  });
  await act(async () => {
    fireEvent.click(actionButton, { altKey: true });
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
  slot.lifecycle.unmount();

  // Collapsed overflow Next actions menu honors Option-held selection.
  vi.useRealTimers();
  const cwSpy = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("basis-0") ? 80 : 0;
    });
  const swSpy = vi
    .spyOn(HTMLElement.prototype, "scrollWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-next-actions-measure") ? 240 : 0;
    });
  try {
    const menuSlot = await mount({
      viewed: "beta",
      advanceOnSend: false,
      threads,
      composer: { text: "" },
      rpc: {
        recap_get: () => ({
          recap,
          dismissed: false,
          waitingCancelled: false,
          files: null,
        }),
        recap_send: async () => ({ ok: true }),
      },
      children: <RecapCard />,
    });
    await menuSlot.findByRole("region", { name: "Latest recap" });
    fireEvent(window, new Event("resize"));
    const trigger = await menuSlot.findByRole("button", {
      name: "Next actions",
    });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const item = await menuSlot.findByRole("menuitem", { name: /Ship it/ });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await act(async () => {
      fireEvent.click(item, { altKey: true });
    });
    await waitDelay();
    expect(menuSlot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: "ask" },
    ]);
  } finally {
    cwSpy.mockRestore();
    swSpy.mockRestore();
  }
});

it("inverts Auto-advance on Option-click of QuestionCard submit in both directions", async () => {
  const submit = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const interaction = {
    id: "int_opt_q",
    threadId: "beta",
    kind: "plugin" as const,
    payload: {
      questions: [
        {
          id: "q1",
          shortLabel: "Mode",
          prompt: "Which mode?",
          multiSelect: false,
          allowFreeText: true,
          options: [{ value: "fast", label: "Fast" }],
        },
      ],
    },
  };

  // Auto ON + Option-click Submit: stays in beta.
  const onSlot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    children: (
      <QuestionInteraction
        interaction={interaction as never}
        submit={submit}
        cancel={cancel}
      />
    ),
  });
  fireEvent.click(onSlot.getByText("Fast"));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(onSlot.getByRole("button", { name: /Submit/i }), {
      altKey: true,
    });
  });
  await waitDelay();
  expect(submit).toHaveBeenCalledOnce();
  expect(onSlot.inspection.navigateCalls).toEqual([]);
  onSlot.lifecycle.unmount();

  // Auto OFF + Option-click Submit: advances once.
  vi.useRealTimers();
  submit.mockClear();
  const offSlot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    children: (
      <QuestionInteraction
        interaction={interaction as never}
        submit={submit}
        cancel={cancel}
      />
    ),
  });
  fireEvent.click(offSlot.getByText("Fast"));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  await act(async () => {
    fireEvent.click(offSlot.getByRole("button", { name: /Submit/i }), {
      altKey: true,
    });
  });
  await waitDelay();
  expect(submit).toHaveBeenCalledOnce();
  expect(offSlot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});
