// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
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
import { AdvanceOnSendToggle } from "../../src/app/composer/AdvanceOnSendToggle.tsx";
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
  RECENT_SUBMIT_GRACE_MS,
} from "../../src/app/upNext/AdvanceOnSend.tsx";
import {
  isAdvanceOnSendEnabled,
  isAdvanceOnSendPaused,
  markWorkstreamsInteractionDismissed,
  notifyNewThreadSubmitted,
  notifyThreadSubmitted,
  resetAdvanceOnSendState,
  setAdvanceOnSendPaused,
  trackWorkstreamsInteraction,
} from "../../src/app/upNext/advanceOnSend.ts";
import { ADVANCE_ON_SEND_TOAST_ID } from "../../src/app/upNext/moveNotice.ts";
import { NextUpCommandBridge } from "../../src/app/upNext/NextUpCommand.tsx";
import { publishSidebarUpNext } from "../../src/app/upNext/sidebarOrder.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";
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
  pendingQuestions = [],
  rpc = {},
  composer,
  children,
}: {
  viewed: string | null;
  threads?: PluginSidebarThread[];
  advanceOnSend?: boolean;
  pendingQuestions?: string[];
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
    composer: {
      text: composer?.text ?? "Sounds good",
      scope,
    },
    settings: {},
    rpc: {
      prefs: () => ({
        prefs: parsePrefs({ upNext: { advanceOnSend } }),
      }),
      recapPrefs: () => ({ prefs: { layout: "full" } }),
      recap_get: () => ({
        recap: null,
        dismissed: false,
        waitingCancelled: false,
        capped: false,
        reminders: 0,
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
        capped: false,
        reminders: 0,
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
    rpc: {
      question_pending: () => pending,
      question_recover: async () => ({ ok: true }),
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
  // Does not bounce back to ask while ask is within the recent-submit grace window.
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "beta" },
  ]);

  // Once the grace window passes (and ask is still idle), ask is eligible again.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RECENT_SUBMIT_GRACE_MS + 50);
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
  const alone = await mount({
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

it("shows the composer toggle only while Advance after sending is enabled", async () => {
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    children: <AdvanceOnSendToggle />,
  });
  expect(
    slot.queryByRole("checkbox", { name: "Advance to Up Next after sending" }),
  ).toBeNull();

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: true } }),
    });
  });
  const toggle = slot.getByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(toggle.textContent).toBe("Up Next");

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: false } }),
    });
  });
  expect(
    slot.queryByRole("checkbox", { name: "Advance to Up Next after sending" }),
  ).toBeNull();
});

it("pauses and resumes auto-advance across composer sends, cards, and native interactions", async () => {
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
        <AdvanceOnSendToggle />
        <SendButton />
      </>
    ),
  });

  const toggle = slot.getByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  // Mouse-down keeps focus where it is so typing + toggling + Enter still sends.
  const preventDefault = vi.fn();
  fireEvent.mouseDown(toggle, { preventDefault });
  const mousedown = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
  });
  toggle.dispatchEvent(mousedown);
  expect(mousedown.defaultPrevented).toBe(true);

  // Uncheck to pause session-wide.
  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");

  // 1. Composer send does not advance while paused.
  await act(async () => {
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).not.toHaveBeenCalled();

  // 2. Direct card/plan submission signal does not advance while paused.
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // 3. Workstreams AskUserQuestion submission does not advance while paused.
  await act(async () => {
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <AdvanceOnSendToggle />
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

  // 4. Native BB pending interaction resolution does not advance while paused.
  await act(async () => {
    slot.sidebar.threads = slot.sidebar.threads.map((thread) =>
      thread.id === "beta"
        ? { ...thread, hasPendingInteraction: true, status: "idle" }
        : thread,
    );
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <AdvanceOnSendToggle />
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
        <AdvanceOnSendToggle />
      </Host>,
    );
  });
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Check again to resume; subsequent send advances normally. Since beta is no
  // longer in Up Next after going active above, it opens the top row ("ask").
  const resumedToggle = slot.getByRole("checkbox", {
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

it("keeps pause state synced session-wide across composers and cancels in-flight advances", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    children: (
      <>
        <AdvanceOnSendToggle />
        <AdvanceOnSendToggle />
      </>
    ),
  });
  const toggles = slot.getAllByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(toggles).toHaveLength(2);
  expect(toggles[0]!.getAttribute("aria-checked")).toBe("true");
  expect(toggles[1]!.getAttribute("aria-checked")).toBe("true");

  // Trigger a send, then pause before the 50ms delay elapses.
  await act(async () => notifyThreadSubmitted("beta"));
  await act(async () => {
    fireEvent.click(toggles[0]!);
  });
  expect(toggles[0]!.getAttribute("aria-checked")).toBe("false");
  expect(toggles[1]!.getAttribute("aria-checked")).toBe("false");
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Switching to another thread preserves the session-wide pause.
  await act(async () => {
    routeState.threadId = "ask";
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <AdvanceOnSendToggle />
      </Host>,
    );
  });
  expect(
    slot
      .getByRole("checkbox", { name: "Advance to Up Next after sending" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  await act(async () => notifyThreadSubmitted("ask"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("clears the temporary pause when Advance after sending is disabled in Settings", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: true,
    children: <AdvanceOnSendToggle />,
  });
  await act(async () => setAdvanceOnSendPaused(true));
  expect(
    slot
      .getByRole("checkbox", { name: "Advance to Up Next after sending" })
      .getAttribute("aria-checked"),
  ).toBe("false");

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: false } }),
    });
  });
  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: true } }),
    });
  });

  expect(
    slot
      .getByRole("checkbox", { name: "Advance to Up Next after sending" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});

it("shows the composer toggle in the primary New thread composer but not inside dialogs", async () => {
  const slot = await mount({
    viewed: null,
    advanceOnSend: true,
    children: (
      <>
        <main data-app-composer-role="primary">
          <AdvanceOnSendToggle />
        </main>
        <div role="dialog">
          <div data-app-composer-role="primary">
            <AdvanceOnSendToggle />
          </div>
        </div>
      </>
    ),
  });
  const toggles = slot.getAllByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(toggles).toHaveLength(1);
  expect(toggles[0]!.getAttribute("aria-checked")).toBe("true");

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: false } }),
    });
  });
  expect(
    slot.queryByRole("checkbox", { name: "Advance to Up Next after sending" }),
  ).toBeNull();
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
        <AdvanceOnSendToggle />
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

it("pauses and resumes auto-advance from the New thread composer toggle", async () => {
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
        <AdvanceOnSendToggle />
        <SendButton />
      </main>
    ),
  });

  const toggle = slot.getByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  // Uncheck in the New thread composer to pause session-wide.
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

  // Switching to a thread preserves the session-wide pause.
  await act(async () => {
    routeState.threadId = "beta";
    await slot.behavior.setComposerScope({
      kind: "thread",
      threadId: "beta",
      projectId: "proj_1",
      environmentId: null,
    });
    slot.rerender(
      <Host sidebar={slot.sidebar}>
        <AdvanceOnSendToggle />
      </Host>,
    );
  });
  const threadToggle = slot.getByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(threadToggle.getAttribute("aria-checked")).toBe("false");

  // Resume from the thread composer and verify new-thread sends advance again.
  await act(async () => {
    fireEvent.click(threadToggle);
  });
  expect(threadToggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => {
    routeState.threadId = null;
    slot.rerender(<Host sidebar={slot.sidebar} />);
  });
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

it("shows the Up Next header switch only while enabled, syncs with the composer toggle, and keeps focus", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const slot = await mount({
    viewed: "beta",
    advanceOnSend: false,
    children: (
      <>
        <UpNextAdvanceSwitch />
        <AdvanceOnSendToggle />
      </>
    ),
  });
  expect(isAdvanceOnSendEnabled()).toBe(false);
  expect(
    slot.queryByRole("switch", { name: "Advance to Up Next after sending" }),
  ).toBeNull();

  await act(async () => {
    await slot.emitRealtime("prefs", {
      prefs: parsePrefs({ upNext: { advanceOnSend: true } }),
    });
  });
  expect(isAdvanceOnSendEnabled()).toBe(true);

  const headerSwitch = slot.getByRole("switch", {
    name: "Advance to Up Next after sending",
  });
  const composerToggle = slot.getByRole("checkbox", {
    name: "Advance to Up Next after sending",
  });
  expect(headerSwitch.getAttribute("aria-checked")).toBe("true");
  expect(composerToggle.getAttribute("aria-checked")).toBe("true");

  // Mouse-down keeps focus in the composer or approval card.
  const mousedown = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
  });
  headerSwitch.dispatchEvent(mousedown);
  expect(mousedown.defaultPrevented).toBe(true);

  // Clicking the header switch pauses session-wide and flips the composer checkbox.
  await act(async () => {
    fireEvent.click(headerSwitch);
  });
  expect(isAdvanceOnSendPaused()).toBe(true);
  expect(headerSwitch.getAttribute("aria-checked")).toBe("false");
  expect(composerToggle.getAttribute("aria-checked")).toBe("false");

  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([]);

  // Clicking the composer checkbox resumes and flips the header switch back on.
  await act(async () => {
    fireEvent.click(composerToggle);
  });
  expect(isAdvanceOnSendPaused()).toBe(false);
  expect(headerSwitch.getAttribute("aria-checked")).toBe("true");
  expect(composerToggle.getAttribute("aria-checked")).toBe("true");

  await act(async () => notifyThreadSubmitted("beta"));
  await waitDelay();
  expect(slot.inspection.navigateCalls).toEqual([
    { method: "toThread", threadId: "other" },
  ]);
});
