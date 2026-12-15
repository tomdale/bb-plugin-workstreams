// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { DebugThreadButton } from "../../src/app/debug/DebugThreadButton.tsx";
import { draftSubject } from "../../src/app/debug/subjects.ts";
import type { DebugSubject } from "../../src/domain/debug-thread.ts";

beforeEach(() => {
  window.localStorage.clear();
  toast.mockClear();
  toast.error.mockClear();
});
afterEach(cleanup);

const subject = (overrides: Partial<DebugSubject> = {}): DebugSubject => ({
  surface: "Organizing suggestions in the sidebar",
  headline: "Merge Payments into Billing",
  facts: [{ label: "Suggestion", value: "Merge Payments into Billing" }],
  calls: { traceIds: ["tr_1"] },
  ...overrides,
});

const trace = (id: string) => ({
  id,
  at: 1,
  kind: "tidy",
  status: "ok",
  label: `${id} label`,
  model: "test/model",
  durationMs: 1,
  replayOf: null,
  usage: null,
  error: null,
  summary: null,
  threads: [],
  provider: "test",
  thinking: "off",
  system: "",
  prompt: `prompt for ${id}`,
  input: null,
  response: "{}",
  reasoning: null,
  stopReason: "stop",
  parsed: {},
  outcome: null,
  links: [],
  replays: [],
});

const prefs = (advanced: Record<string, unknown>) => ({
  prefs: {
    sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
    threads: { autoTitle: true },
    newWork: { homeProjectId: "", suggestions: true },
    advanced: { hostId: "", ...advanced },
  },
});

function mount(
  advanced: Record<string, unknown>,
  target: DebugSubject = subject(),
  handlers: Record<string, unknown> = {},
) {
  return renderSlot(
    { component: DebugThreadButton },
    { subject: target },
    {
      settings: {},
      rpc: {
        prefs: () => prefs(advanced),
        traces: () => ({ traces: [] }),
        trace: ({ id }: { id: string }) => ({ trace: trace(id) }),
        debugThread: () => ({ threadId: "th_debug" }),
        ...handlers,
      } as never,
    },
  );
}

it("stays out of the UI unless the debug UI shows it", async () => {
  const off = mount({ debugUi: false, debugDiscuss: true });
  // Preferences load asynchronously; give the store its answer first.
  await waitFor(() =>
    expect(off.inspection.rpcCalls.some((c) => c.method === "prefs")).toBe(
      true,
    ),
  );
  expect(screen.queryByRole("button", { name: /new thread/ })).toBeNull();
  off.unmount();
  const narrowed = mount({ debugUi: true, debugDiscuss: false });
  await waitFor(() =>
    expect(narrowed.inspection.rpcCalls.some((c) => c.method === "prefs")).toBe(
      true,
    ),
  );
  expect(screen.queryByRole("button", { name: /new thread/ })).toBeNull();
  narrowed.unmount();
  mount({ debugUi: true, debugDiscuss: true });
  expect(
    await screen.findByRole("button", { name: "Debug in new thread" }),
  ).toBeTruthy();
});

it("opens a prompt and starts a thread carrying the suggestion and its model call when left blank", async () => {
  const slot = mount({ debugUi: true, debugDiscuss: true });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Debug in new thread",
    }),
  );
  // Clicking the trigger opens the optional prompt instead of starting right away.
  const dialog = await screen.findByRole("dialog", {
    name: "Debug in new thread",
  });
  expect(dialog.textContent).toContain("Merge Payments into Billing");
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
  ).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
    ).toBe(true),
  );
  const sent = slot.inspection.rpcCalls.find(
    (call) => call.method === "debugThread",
  )!.input as { title: string; message: string };
  expect(sent.title).toBe("Debug: Merge Payments into Billing");
  expect(sent.message).toContain("Organizing suggestions in the sidebar");
  expect(sent.message).toContain("prompt for tr_1");
  expect(sent.message).not.toContain("## Question");
  // Default submission starts in the background with a toast action to open it.
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    "Debug thread started",
    expect.objectContaining({
      action: expect.objectContaining({
        label: "Open",
        onClick: expect.any(Function),
      }),
    }),
  );
  const toastOptions = toast.mock.calls[0]?.[1] as {
    action?: { onClick?: () => void };
  };
  toastOptions.action?.onClick?.();
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toThread",
    threadId: "th_debug",
  });
});

it("includes optional question or feedback typed in the prompt", async () => {
  const slot = mount({ debugUi: true, debugDiscuss: true });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Debug in new thread",
    }),
  );
  const input = await screen.findByLabelText("Question or feedback (optional)");
  fireEvent.change(input, {
    target: { value: "Why were there no suggested next actions?" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
    ).toBe(true),
  );
  const sent = slot.inspection.rpcCalls.find(
    (call) => call.method === "debugThread",
  )!.input as { title: string; message: string };
  expect(sent.message).toContain(
    "## Question\nWhy were there no suggested next actions?",
  );
  expect(sent.message).toContain(
    "Answer the question above and diagnose why this came out the way it did.",
  );
});

it("submits in the background on Enter, leaves Shift+Enter as a newline, and closes on Cancel", async () => {
  const slot = mount({ debugUi: true, debugDiscuss: true });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Debug in new thread",
    }),
  );
  await screen.findByRole("dialog", { name: "Debug in new thread" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
  ).toBe(false);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Debug in new thread",
    }),
  );
  const input = await screen.findByLabelText("Question or feedback (optional)");
  fireEvent.change(input, { target: { value: "Check the title prompt" } });

  const shiftEnterNotCanceled = fireEvent.keyDown(input, {
    key: "Enter",
    shiftKey: true,
  });
  expect(shiftEnterNotCanceled).toBe(true);
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
  ).toBe(false);

  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
  ).toBe(false);

  const plainEnterNotCanceled = fireEvent.keyDown(input, { key: "Enter" });
  expect(plainEnterNotCanceled).toBe(false);
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
    ).toBe(true),
  );
  const sent = slot.inspection.rpcCalls.find(
    (call) => call.method === "debugThread",
  )!.input as { message: string };
  expect(sent.message).toContain("## Question\nCheck the title prompt");
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    "Debug thread started",
    expect.objectContaining({
      action: expect.objectContaining({ label: "Open" }),
    }),
  );
});

it("submits and activates the new thread on Cmd+Enter, Ctrl+Enter, and Start & open", async () => {
  for (const trigger of ["meta", "ctrl", "button"] as const) {
    toast.mockClear();
    const createdId = `th_debug_${trigger}`;
    const slot = mount({ debugUi: true, debugDiscuss: true }, subject(), {
      debugThread: () => ({ threadId: createdId }),
    });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Debug in new thread",
      }),
    );
    const input = await screen.findByLabelText(
      "Question or feedback (optional)",
    );
    fireEvent.change(input, { target: { value: `Open now (${trigger})` } });

    if (trigger === "meta") {
      fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    } else if (trigger === "ctrl") {
      fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Start & open" }));
    }

    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
      ).toBe(true),
    );
    expect(slot.inspection.navigateCalls).toEqual([
      { method: "toThread", threadId: createdId },
    ]);
    expect(toast).not.toHaveBeenCalled();

    slot.unmount();
  }
});

it("reads the calls linked to an entry rather than a named id", async () => {
  const slot = mount(
    { debugUi: true, debugDiscuss: true },
    subject({ calls: { link: { kind: "entry", ref: "e1" } } }),
    { traces: () => ({ traces: [trace("tr_2")] }) },
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Debug in new thread",
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: /Start thread/ }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
    ).toBe(true),
  );
  expect(
    slot.inspection.rpcCalls.find((call) => call.method === "traces")?.input,
  ).toEqual({ link: { kind: "entry", ref: "e1" }, limit: 6 });
  const sent = slot.inspection.rpcCalls.find(
    (call) => call.method === "debugThread",
  )!.input as { message: string };
  expect(sent.message).toContain("prompt for tr_2");
});

it("says so when the thread cannot start, keeps the draft, and opens nothing", async () => {
  const slot = mount({ debugUi: true, debugDiscuss: true }, subject(), {
    debugThread: () => {
      throw new Error("Choose a debug threads project");
    },
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Debug in new thread",
    }),
  );
  const input = (await screen.findByLabelText(
    "Question or feedback (optional)",
  )) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Keep this question" } });
  fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      "Couldn't start a debug thread: Choose a debug threads project",
    ),
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "Choose a debug threads project",
  );
  expect(input.value).toBe("Keep this question");
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("stops the click before the row around it hears it", async () => {
  const reactHeard = vi.fn();
  function Wrapped({ subject: target }: { subject: DebugSubject }) {
    return (
      <div role="presentation" onClick={reactHeard} onPointerDown={reactHeard}>
        <DebugThreadButton subject={target} />
      </div>
    );
  }
  const slot = renderSlot(
    { component: Wrapped },
    { subject: subject() },
    {
      settings: {},
      rpc: {
        prefs: () => prefs({ debugUi: true, debugDiscuss: true }),
        traces: () => ({ traces: [] }),
        trace: ({ id }: { id: string }) => ({ trace: trace(id) }),
        debugThread: () => ({ threadId: "th_debug" }),
      } as never,
    },
  );
  const button = await screen.findByRole("button", {
    name: "Debug in new thread",
  });
  // Rows navigate or start a drag on the events a click is made of.
  const heard = vi.fn();
  document.body.addEventListener("click", heard);
  document.body.addEventListener("pointerdown", heard);
  try {
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(heard).not.toHaveBeenCalled();
    expect(reactHeard).not.toHaveBeenCalled();
  } finally {
    document.body.removeEventListener("click", heard);
    document.body.removeEventListener("pointerdown", heard);
  }
  // Clicking inside the portaled dialog does not bubble to the React row either.
  const startButton = await screen.findByRole("button", {
    name: /Start thread/,
  });
  fireEvent.pointerDown(startButton);
  fireEvent.click(startButton);
  expect(reactHeard).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "debugThread"),
    ).toBe(true),
  );
});

it("labels a composer preview's synthesized reason without attributing it to the model", () => {
  const result = draftSubject(
    {
      id: "preview_1",
      confidence: "medium",
      reason: "Suggested from the draft.",
      subject: "Plugins",
      workstreamId: "ws_plugins",
      title: "Investigating usage metrics",
      traceId: "tr_1",
    },
    "check why usage metrics are missing",
  );
  expect(result.facts).toContainEqual({
    label: "How it was chosen",
    value: "Suggested from the draft.",
  });
  expect(
    result.facts.some((fact) => fact.label === "Reason the model gave"),
  ).toBe(false);

  const withoutReason = draftSubject(
    {
      id: "preview_2",
      confidence: "low",
      reason: "",
      subject: null,
      traceId: "tr_2",
    },
    "hello",
  );
  expect(
    withoutReason.facts.some((fact) => fact.label === "How it was chosen"),
  ).toBe(false);
});
