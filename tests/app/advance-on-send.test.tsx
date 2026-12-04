// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const routeState = vi.hoisted(() => ({ threadId: null as string | null }));
vi.mock("@get-bb/plugin-sdk/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@get-bb/plugin-sdk/app")>()),
  useBbContext: () => ({ projectId: null, threadId: routeState.threadId }),
}));

import {
  experimental_useSidebarThreads,
  useComposer,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { RecapCard } from "../../src/app/composer/RecapCard.tsx";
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
  markWorkstreamsInteractionDismissed,
  notifyThreadSubmitted,
  resetAdvanceOnSendState,
  trackWorkstreamsInteraction,
} from "../../src/app/upNext/advanceOnSend.ts";
import { NextUpCommandBridge } from "../../src/app/upNext/NextUpCommand.tsx";
import { publishSidebarUpNext } from "../../src/app/upNext/sidebarOrder.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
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
  viewed: string;
  threads?: PluginSidebarThread[];
  advanceOnSend?: boolean;
  pendingQuestions?: string[];
  rpc?: Record<string, (...args: any[]) => unknown>;
  composer?: { text?: string; threadId?: string };
  children?: ReactNode;
}) {
  routeState.threadId = viewed;
  const sidebar: Sidebar = { threads };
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
      scope: {
        kind: "thread",
        threadId: composer?.threadId ?? viewed,
        projectId: "proj_1",
        environmentId: null,
      },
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
