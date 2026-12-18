// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { useState } from "react";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  DebugFeedbackOverlay,
  FeedbackDialog,
} from "../../src/app/debug/FeedbackDialog.tsx";
import {
  collectClientContext,
  defaultFeedbackShortcut,
  isDebugFeedbackAvailable,
  matchesFeedbackShortcut,
  openDebugFeedback,
  parseAriaShortcut,
  registerFeedbackBridge,
  type FeedbackOpenRequest,
} from "../../src/app/debug/feedbackStore.ts";
import { CardModalShell } from "../../src/app/kits/cards/CardModalShell.tsx";
import { debugFeedbackThreadAction } from "../../src/app/thread/threadActions.ts";

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  toast.mockClear();
  toast.error.mockClear();
  if (!URL.createObjectURL) {
    URL.createObjectURL = vi.fn(() => "blob:mock-preview");
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = vi.fn();
  }
});

afterEach(() => {
  cleanup();
});

const prefs = (advanced: Record<string, unknown>) => ({
  prefs: {
    sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
    threads: { autoTitle: true },
    newWork: { organizeAsYouWrite: true },
    advanced: {
      hostId: "",
      debugUi: false,
      debugFeedback: true,
      ...advanced,
    },
  },
});

const targetResponse = {
  projectId: "proj_ws_plugin",
  projectName: "bb-plugin-workstreams",
  workstreamId: "ws_plugin",
  workstreamName: "Workstreams Plugin",
  error: null,
};

describe("Debug feedback thread action & command bridge", () => {
  it("disables the command bridge when Debug UI or Feedback composer is off", async () => {
    const off = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        settings: {},
        rpc: {
          prefs: () => prefs({ debugUi: false, debugFeedback: true }),
        } as never,
      },
    );
    await waitFor(() =>
      expect(off.inspection.rpcCalls.some((c) => c.method === "prefs")).toBe(
        true,
      ),
    );
    expect(isDebugFeedbackAvailable()).toBe(false);
    expect(openDebugFeedback("thr_1")).toBe(false);
    off.unmount();

    const narrowed = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        settings: {},
        rpc: {
          prefs: () => prefs({ debugUi: true, debugFeedback: false }),
        } as never,
      },
    );
    await waitFor(() =>
      expect(
        narrowed.inspection.rpcCalls.some((c) => c.method === "prefs"),
      ).toBe(true),
    );
    expect(isDebugFeedbackAvailable()).toBe(false);
    expect(openDebugFeedback("thr_1")).toBe(false);
  });

  it("detects the composer crown in visible Workstreams surfaces", () => {
    const crown = document.createElement("div");
    crown.setAttribute("data-ws-composer-crown", "false");
    crown.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);
    document.body.appendChild(crown);
    try {
      expect(collectClientContext().visibleSurfaces).toContain("recap-card");
    } finally {
      crown.remove();
    }
  });

  it("reports exact Workstreams markers in the reporting thread and excludes hidden or clipped surfaces", () => {
    const fixture = document.createElement("div");
    fixture.innerHTML = `
      <div data-split-pane-id="left" data-focused="true">
        <div data-thread-window><div data-ws-pr-review-card></div></div>
      </div>
      <div data-split-pane-id="right" data-focused="false">
        <div data-thread-window>
          <div data-ws-recap-thread="reported"></div>
          <div data-ws-document data-ws-plan></div>
          <div data-ws-document data-ws-enhanced-response></div>
          <div style="display: none"><div data-ws-pr-approval-card></div></div>
          <div hidden><div data-ws-question-card></div></div>
          <div style="overflow-y: auto" id="viewport"><div class="ws-goal-overlay" id="clipped"></div></div>
        </div>
      </div>
      <div class="ws-list"></div>`;
    document.body.append(fixture);
    for (const element of fixture.querySelectorAll("*")) {
      element.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200);
    }
    const brief = fixture.querySelector("[data-ws-enhanced-response]")!;
    brief.getBoundingClientRect = () =>
      new DOMRect(0, window.innerHeight, 300, 200);
    fixture.querySelector("#clipped")!.getBoundingClientRect = () =>
      new DOMRect(0, 220, 100, 40);
    const open = vi.fn();
    const unregister = registerFeedbackBridge({ enabled: true, open });
    try {
      expect(collectClientContext().visibleSurfaces).toEqual([
        "pr-review-card",
        "workstreams-sidebar",
      ]);
      expect(openDebugFeedback("reported")).toBe(true);
      expect(open.mock.calls[0]?.[0].clientContext.visibleSurfaces).toEqual([
        "recap-card",
        "workstreams-sidebar",
      ]);

      brief.getBoundingClientRect = () => new DOMRect(0, 50, 300, 100);
      expect(collectClientContext("reported").visibleSurfaces).toEqual([
        "recap-card",
        "post-turn-enhanced-response",
        "workstreams-sidebar",
      ]);

      fixture
        .querySelector('[data-split-pane-id="right"]')!
        .setAttribute("aria-hidden", "true");
      expect(collectClientContext("reported").visibleSurfaces).toEqual([
        "workstreams-sidebar",
      ]);
    } finally {
      unregister();
      fixture.remove();
    }
  });

  it("does not count a plan or an unrelated region labelled Latest recap", () => {
    const fixture = document.createElement("div");
    fixture.innerHTML =
      '<div aria-label="Latest recap"></div><div data-ws-document data-ws-plan></div>';
    for (const element of fixture.children) {
      element.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);
    }
    document.body.append(fixture);
    try {
      expect(collectClientContext().visibleSurfaces).toEqual([]);
    } finally {
      fixture.remove();
    }
  });

  it("opens the composer when the header thread action runs while enabled", async () => {
    const slot = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        settings: {},
        rpc: {
          prefs: () => prefs({ debugUi: true, debugFeedback: true }),
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    await waitFor(() => expect(isDebugFeedbackAvailable()).toBe(true));

    const action = debugFeedbackThreadAction({ id: "thr_42" }, { debug: true });
    expect(action).not.toBeNull();
    action!.run({ requestRename: () => undefined });

    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();
    expect(
      await screen.findByText(/Workstreams Plugin · bb-plugin-workstreams/),
    ).toBeTruthy();
    slot.unmount();
  });

  it("can be opened via the command helper when enabled", async () => {
    const slot = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        settings: {},
        rpc: {
          prefs: () => prefs({ debugUi: true, debugFeedback: true }),
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    await waitFor(() => expect(isDebugFeedbackAvailable()).toBe(true));
    expect(openDebugFeedback("thr_cmd")).toBe(true);
    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();
    slot.unmount();
  });

  it("opens on top of an open PR review modal via Cmd-Option-B (including macOS Option+B key), allows window clipping without closing the modal, and isolates Escape and backdrop dismissal", async () => {
    const onModalOpenChange = vi.fn();

    function LiveOverlayWithModal() {
      const [modalOpen, setModalOpen] = useState(true);
      return (
        <>
          <CardModalShell
            open={modalOpen}
            onOpenChange={(next) => {
              onModalOpenChange(next);
              setModalOpen(next);
            }}
            title="PR review"
          >
            <div data-ws-pr-review-layout="dialog">
              <p>PR review finding body</p>
              <textarea aria-label="Review comment" defaultValue="Draft" />
            </div>
          </CardModalShell>
          <DebugFeedbackOverlay />
        </>
      );
    }

    const slot = renderSlot(
      { component: LiveOverlayWithModal },
      {},
      {
        context: { projectId: "proj_1", threadId: "thr_review" },
        settings: {},
        experimental_commandShortcuts: {
          "debug-feedback": {
            ariaKeyshortcuts: "Meta+Alt+B",
            label: "⌘⌥B",
          },
        },
        rpc: {
          prefs: () => prefs({ debugUi: true, debugFeedback: true }),
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    await waitFor(() => expect(isDebugFeedbackAvailable()).toBe(true));
    const reviewComment = screen.getByRole("textbox", {
      name: "Review comment",
    });
    reviewComment.focus();

    // Press macOS Cmd+Option+B (which produces key "∫" with code "KeyB") while focused inside the PR review modal.
    fireEvent.keyDown(reviewComment, {
      key: "∫",
      code: "KeyB",
      metaKey: true,
      altKey: true,
    });

    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();

    const feedbackDialog = document.querySelector("[data-ws-feedback-dialog]");
    const feedbackOverlay = document.querySelector(
      "[data-ws-feedback-overlay]",
    );
    expect(feedbackDialog?.className).toContain("z-[80]");
    expect(feedbackOverlay?.className).toContain("z-[80]");
    expect(
      feedbackOverlay?.getAttribute("data-ws-feedback-capture-ignore"),
    ).toBe("true");
    // Underlying PR review modal stays open.
    expect(screen.getByText("PR review finding body")).toBeTruthy();
    expect(onModalOpenChange).not.toHaveBeenCalled();

    // Click "Clip window" — WindowClipOverlay mounts above the PR review modal with pointer-events-auto.
    fireEvent.click(screen.getByRole("button", { name: "Clip window" }));
    const clipOverlay = await screen.findByRole("region", {
      name: "Clip window screenshot",
    });
    expect(clipOverlay.className).toContain("z-[90]");
    expect(clipOverlay.className).toContain("pointer-events-auto");

    // Dragging on the clip overlay must not close the PR review modal underneath.
    fireEvent.pointerDown(clipOverlay, {
      button: 0,
      clientX: 40,
      clientY: 40,
    });
    expect(onModalOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("PR review finding body")).toBeTruthy();

    // Pressing Escape cancels clipping without closing the PR review modal.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();
    expect(onModalOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("PR review finding body")).toBeTruthy();

    // Pressing Escape while FeedbackDialog is open closes ONLY FeedbackDialog, leaving the PR review modal open.
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Workstreams feedback" }),
      ).toBeNull(),
    );
    expect(onModalOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("PR review finding body")).toBeTruthy();

    // Reopen via shortcut, then click the feedback backdrop — closes ONLY FeedbackDialog.
    fireEvent.keyDown(window, {
      key: "b",
      code: "KeyB",
      metaKey: true,
      altKey: true,
    });
    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();
    const backdrop = document.querySelector("[data-ws-feedback-overlay]")!;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Workstreams feedback" }),
      ).toBeNull(),
    );
    expect(onModalOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("PR review finding body")).toBeTruthy();

    slot.unmount();
  });

  it("invokes feedback away from a thread (threadId: null) via keyboard shortcut and submits with threadId null", async () => {
    const slot = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        context: { projectId: null, threadId: null },
        settings: {},
        experimental_commandShortcuts: {
          "debug-feedback": {
            ariaKeyshortcuts: "Control+Shift+F",
            label: "⌃⇧F",
          },
        },
        rpc: {
          prefs: () => prefs({ debugUi: true, debugFeedback: true }),
          debugFeedbackTarget: () => targetResponse,
          debugFeedback: () => ({
            threadId: "thr_global_fb",
            projectId: "proj_ws_plugin",
            workstreamId: "ws_plugin",
          }),
        } as never,
      },
    );

    await waitFor(() => expect(isDebugFeedbackAvailable()).toBe(true));

    // Default Cmd+Alt+B does NOT trigger when rebound to Control+Shift+F.
    fireEvent.keyDown(window, {
      key: "b",
      code: "KeyB",
      metaKey: true,
      altKey: true,
    });
    expect(
      screen.queryByRole("heading", { name: "Workstreams feedback" }),
    ).toBeNull();

    // Rebound shortcut opens feedback even with threadId === null.
    fireEvent.keyDown(window, {
      key: "F",
      code: "KeyF",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(
      await screen.findByRole("heading", { name: "Workstreams feedback" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("checkbox", { name: "Include thread context" }),
    ).toBeNull();
    expect(
      screen.getByText(/Includes current view info, recent traces/),
    ).toBeTruthy();

    const textarea = screen.getByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, {
      target: { value: "Overview tab spacing looks tight" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));

    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
      ).toBe(true),
    );
    const call = slot.inspection.rpcCalls.find(
      (c) => c.method === "debugFeedback",
    );
    expect(call?.input).toMatchObject({
      threadId: null,
      message: "Overview tab spacing looks tight",
    });

    slot.unmount();
  });

  it("ignores the keyboard shortcut when Debug UI or Feedback composer is disabled", async () => {
    const slot = renderSlot(
      { component: DebugFeedbackOverlay },
      {},
      {
        context: { projectId: null, threadId: null },
        settings: {},
        experimental_commandShortcuts: {
          "debug-feedback": {
            ariaKeyshortcuts: "Meta+Alt+B",
            label: "⌘⌥B",
          },
        },
        rpc: {
          prefs: () => prefs({ debugUi: false, debugFeedback: true }),
        } as never,
      },
    );

    await waitFor(() =>
      expect(slot.inspection.rpcCalls.some((c) => c.method === "prefs")).toBe(
        true,
      ),
    );
    fireEvent.keyDown(window, {
      key: "b",
      code: "KeyB",
      metaKey: true,
      altKey: true,
    });
    expect(
      screen.queryByRole("heading", { name: "Workstreams feedback" }),
    ).toBeNull();
    slot.unmount();
  });

  it("detects portaled Workstreams modals in visibleSurfaces", () => {
    const modal = document.createElement("div");
    modal.setAttribute("data-ws-pr-review-layout", "dialog");
    modal.getBoundingClientRect = () => new DOMRect(100, 50, 900, 600);
    document.body.appendChild(modal);
    try {
      expect(collectClientContext().visibleSurfaces).toContain(
        "pr-review-modal",
      );
    } finally {
      modal.remove();
    }
  });

  it("parses aria-keyshortcuts and matches macOS Option+B events cleanly", () => {
    expect(parseAriaShortcut("Meta+Alt+B")).toEqual({
      meta: true,
      control: false,
      alt: true,
      shift: false,
      key: "B",
    });
    expect(parseAriaShortcut("Control+Alt+b")).toEqual({
      meta: false,
      control: true,
      alt: true,
      shift: false,
      key: "b",
    });
    // Rejects bare letter shortcuts without a modifier or function key.
    expect(parseAriaShortcut("b")).toBeNull();

    const macDefault = defaultFeedbackShortcut(true);
    expect(
      matchesFeedbackShortcut(
        {
          key: "∫",
          code: "KeyB",
          metaKey: true,
          ctrlKey: false,
          altKey: true,
          shiftKey: false,
          repeat: false,
          isComposing: false,
        },
        macDefault,
      ),
    ).toBe(true);
    expect(
      matchesFeedbackShortcut(
        {
          key: "b",
          code: "KeyB",
          metaKey: true,
          ctrlKey: false,
          altKey: true,
          shiftKey: false,
          repeat: true,
          isComposing: false,
        },
        macDefault,
      ),
    ).toBe(false);
  });
});

describe("FeedbackDialog composer, window clipping, and submission", () => {
  const baseRequest: FeedbackOpenRequest = {
    threadId: "thr_99",
    clientContext: {
      pathname: "/threads/thr_99",
      viewport: { width: 1280, height: 800, devicePixelRatio: 2 },
      theme: "dark",
      visibleSurfaces: ["recap-card"],
    },
  };

  it("clips a window region, attaches the screenshot, uploads on submit, and starts the thread in the background", async () => {
    const upload = vi.fn(
      async ({
        projectId,
        clientFile,
      }: {
        projectId: string;
        clientFile: File;
      }) => ({
        type: "localImage" as const,
        path: `.bb/attachments/${projectId}/${clientFile.name}`,
        name: clientFile.name,
        mimeType: "image/png",
        sizeBytes: 1024,
      }),
    );

    const capture = vi.fn(async (rect) => ({
      file: new File(
        [new Uint8Array([137, 80, 78, 71])],
        "workstreams-clip.png",
        {
          type: "image/png",
        },
      ),
      previewUrl: "blob:clip-1",
      width: rect ? Math.round(rect.width) : 1280,
      height: rect ? Math.round(rect.height) : 800,
      kind: rect ? ("clip" as const) : ("full-window" as const),
    }));

    const onOpenChange = vi.fn();

    const slot = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange,
        capture,
      },
      {
        settings: {},
        sdk: {
          projects: {
            attachments: { upload },
          },
        } as never,
        rpc: {
          debugFeedbackTarget: () => targetResponse,
          debugFeedback: () => ({
            threadId: "thr_feedback_new",
            projectId: "proj_ws_plugin",
            workstreamId: "ws_plugin",
          }),
        } as never,
      },
    );

    const textarea = await screen.findByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, {
      target: { value: "Recap card overlaps the reply block" },
    });

    // Open the interactive window clip overlay.
    fireEvent.click(screen.getByRole("button", { name: "Clip window" }));
    const overlay = await screen.findByRole("region", {
      name: "Clip window screenshot",
    });

    // Drag a 240x160 selection rectangle.
    fireEvent.pointerDown(overlay, { button: 0, clientX: 100, clientY: 120 });
    fireEvent.pointerMove(overlay, { clientX: 340, clientY: 280 });
    fireEvent.pointerUp(overlay, { clientX: 340, clientY: 280 });

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledWith({
      x: 100,
      y: 120,
      width: 240,
      height: 160,
    });

    // Dialog returns with screenshot thumbnail attached and message preserved.
    expect(
      await screen.findByRole("button", { name: "Preview screenshot 1" }),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Feedback or question",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("Recap card overlaps the reply block");

    // Submit the feedback.
    fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));

    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
      ).toBe(true),
    );

    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj_ws_plugin",
      }),
    );

    const call = slot.inspection.rpcCalls.find(
      (c) => c.method === "debugFeedback",
    );
    expect(call?.input).toEqual({
      threadId: "thr_99",
      includeThreadContext: true,
      message: "Recap card overlaps the reply block",
      screenshots: [
        {
          path: ".bb/attachments/proj_ws_plugin/workstreams-clip.png",
          name: "workstreams-clip.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          sourceProjectId: "proj_ws_plugin",
          width: 240,
          height: 160,
          kind: "clip",
        },
      ],
      clientContext: baseRequest.clientContext,
    });

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(slot.inspection.navigateCalls).toEqual([]);
    expect(toast).toHaveBeenCalledWith(
      "Feedback thread started",
      expect.objectContaining({
        description: "Running in Workstreams Plugin",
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
    expect(slot.inspection.navigateCalls).toContainEqual(
      expect.objectContaining({ threadId: "thr_feedback_new" }),
    );
  });

  it("supports Full window capture and Escape to cancel clipping without losing the draft", async () => {
    const capture = vi.fn(async () => ({
      file: new File([new Uint8Array([1])], "workstreams-window.png", {
        type: "image/png",
      }),
      previewUrl: "blob:full-window",
      width: 1280,
      height: 800,
      kind: "full-window" as const,
    }));

    renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange: vi.fn(),
        capture,
      },
      {
        settings: {},
        rpc: {
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    const textarea = await screen.findByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, { target: { value: "Draft text" } });

    // Start clipping, then hit Escape — should cancel cleanly with draft intact.
    fireEvent.click(screen.getByRole("button", { name: "Clip window" }));
    await screen.findByRole("region", { name: "Clip window screenshot" });
    fireEvent.keyDown(window, { key: "Escape" });

    expect(
      (
        (await screen.findByRole("textbox", {
          name: "Feedback or question",
        })) as HTMLTextAreaElement
      ).value,
    ).toBe("Draft text");
    expect(capture).not.toHaveBeenCalled();

    // Now clip the full window.
    fireEvent.click(screen.getByRole("button", { name: "Clip window" }));
    fireEvent.click(await screen.findByRole("button", { name: "Full window" }));

    await waitFor(() => expect(capture).toHaveBeenCalledWith(null));
    expect(
      await screen.findByRole("button", { name: "Preview screenshot 1" }),
    ).toBeTruthy();

    // Remove the screenshot.
    fireEvent.click(
      screen.getByRole("button", { name: "Remove screenshot 1" }),
    );
    expect(
      screen.queryByRole("button", { name: "Preview screenshot 1" }),
    ).toBeNull();
  });

  it("submits in the background on Enter and leaves Shift+Enter as a newline", async () => {
    const onOpenChange = vi.fn();
    const slot = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange,
      },
      {
        settings: {},
        rpc: {
          debugFeedbackTarget: () => targetResponse,
          debugFeedback: () => ({
            threadId: "thr_feedback_enter",
            projectId: "proj_ws_plugin",
            workstreamId: "ws_plugin",
          }),
        } as never,
      },
    );

    const textarea = await screen.findByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, {
      target: { value: "Line 1" },
    });

    // Shift+Enter does not submit or prevent the native newline.
    const shiftEnterNotCanceled = fireEvent.keyDown(textarea, {
      key: "Enter",
      shiftKey: true,
    });
    expect(shiftEnterNotCanceled).toBe(true);
    expect(
      slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
    ).toBe(false);

    // IME composition Enter does not submit.
    fireEvent.keyDown(textarea, {
      key: "Enter",
      isComposing: true,
    });
    expect(
      slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
    ).toBe(false);

    // Plain Enter submits in the background without switching threads.
    const plainEnterNotCanceled = fireEvent.keyDown(textarea, {
      key: "Enter",
    });
    expect(plainEnterNotCanceled).toBe(false);

    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
      ).toBe(true),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(slot.inspection.navigateCalls).toEqual([]);
    expect(toast).toHaveBeenCalledWith(
      "Feedback thread started",
      expect.objectContaining({
        description: "Running in Workstreams Plugin",
      }),
    );
  });

  it("submits and activates the new thread on Cmd+Enter, Ctrl+Enter, and Start & open", async () => {
    for (const trigger of ["meta", "ctrl", "button"] as const) {
      toast.mockClear();
      const onOpenChange = vi.fn();
      const createdId = `thr_feedback_${trigger}`;
      const slot = renderSlot(
        { component: FeedbackDialog },
        {
          open: true,
          request: baseRequest,
          onOpenChange,
        },
        {
          settings: {},
          rpc: {
            debugFeedbackTarget: () => targetResponse,
            debugFeedback: () => ({
              threadId: createdId,
              projectId: "proj_ws_plugin",
              workstreamId: "ws_plugin",
            }),
          } as never,
        },
      );

      const textarea = await screen.findByRole("textbox", {
        name: "Feedback or question",
      });
      fireEvent.change(textarea, {
        target: { value: `Open right away (${trigger})` },
      });

      if (trigger === "meta") {
        fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
      } else if (trigger === "ctrl") {
        fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
      } else {
        fireEvent.click(screen.getByRole("button", { name: "Start & open" }));
      }

      await waitFor(() =>
        expect(
          slot.inspection.rpcCalls.some((c) => c.method === "debugFeedback"),
        ).toBe(true),
      );
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(slot.inspection.navigateCalls).toEqual([
        expect.objectContaining({ threadId: createdId }),
      ]);
      expect(toast).not.toHaveBeenCalled();

      slot.unmount();
    }
  });

  it("persists draft text and screenshots across unmount/reload and clears on submit", async () => {
    const capture = vi.fn(async () => ({
      file: new File([new Uint8Array([137, 80, 78, 71])], "reload-clip.png", {
        type: "image/png",
      }),
      previewUrl: "blob:reload-clip",
      width: 320,
      height: 180,
      kind: "full-window" as const,
    }));

    const firstMount = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange: vi.fn(),
        capture,
      },
      {
        settings: {},
        rpc: {
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    const textarea = await screen.findByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, {
      target: { value: "Unsent bug report before reload" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Clip window" }));
    fireEvent.click(await screen.findByRole("button", { name: "Full window" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Preview screenshot 1" }),
      ).not.toBeNull(),
    );
    await waitFor(() =>
      expect(
        window.sessionStorage.getItem(
          `ws-feedback-draft:${baseRequest.threadId}`,
        ),
      ).toContain("reload-clip.png"),
    );

    // Simulate a plugin reload tearing down the React tree without closing.
    firstMount.unmount();

    const secondMount = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange: vi.fn(),
        capture,
      },
      {
        settings: {},
        sdk: {
          projects: {
            attachments: {
              upload: vi.fn(async ({ projectId, clientFile }) => ({
                type: "localImage" as const,
                path: `.bb/attachments/${projectId}/${clientFile.name}`,
                name: clientFile.name,
                mimeType: "image/png",
                sizeBytes: 4,
              })),
            },
          },
        } as never,
        rpc: {
          debugFeedbackTarget: () => targetResponse,
          debugFeedback: () => ({
            threadId: "thr_feedback_reloaded",
            projectId: "proj_ws_plugin",
            workstreamId: "ws_plugin",
          }),
        } as never,
      },
    );

    expect(
      (
        (await screen.findByRole("textbox", {
          name: "Feedback or question",
        })) as HTMLTextAreaElement
      ).value,
    ).toBe("Unsent bug report before reload");
    expect(
      await screen.findByRole("button", { name: "Preview screenshot 1" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));
    await waitFor(() =>
      expect(
        secondMount.inspection.rpcCalls.some(
          (c) => c.method === "debugFeedback",
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(
        window.sessionStorage.getItem(
          `ws-feedback-draft:${baseRequest.threadId}`,
        ),
      ).toBeNull(),
    );
    secondMount.unmount();
  });

  it("includes thread context by default and omits thread details when unchecked, persisting the toggle across reloads", async () => {
    const firstMount = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange: vi.fn(),
      },
      {
        settings: {},
        rpc: {
          debugFeedbackTarget: () => targetResponse,
        } as never,
      },
    );

    const checkbox = await screen.findByRole("checkbox", {
      name: "Include thread context",
    });
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/About thr_99/)).toBeTruthy();
    expect(
      screen.getByText(/Includes thread state, recent traces/),
    ).toBeTruthy();

    fireEvent.click(checkbox);
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("General feedback")).toBeTruthy();
    expect(
      screen.getByText(
        /Omits thread context; includes viewport and Workstreams settings/,
      ),
    ).toBeTruthy();

    const textarea = screen.getByRole("textbox", {
      name: "Feedback or question",
    });
    fireEvent.change(textarea, {
      target: { value: "General UX suggestion" },
    });

    await waitFor(() =>
      expect(
        window.sessionStorage.getItem(
          `ws-feedback-draft:${baseRequest.threadId}`,
        ),
      ).toContain('"includeThreadContext":false'),
    );

    // Simulate reload: unchecked preference and draft text restore cleanly.
    firstMount.unmount();

    const onOpenChange = vi.fn();
    const secondMount = renderSlot(
      { component: FeedbackDialog },
      {
        open: true,
        request: baseRequest,
        onOpenChange,
      },
      {
        settings: {},
        rpc: {
          debugFeedbackTarget: () => targetResponse,
          debugFeedback: () => ({
            threadId: "thr_feedback_no_ctx",
            projectId: "proj_ws_plugin",
            workstreamId: "ws_plugin",
          }),
        } as never,
      },
    );

    const restoredCheckbox = await screen.findByRole("checkbox", {
      name: "Include thread context",
    });
    expect(restoredCheckbox.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: /Start thread/ }));
    await waitFor(() =>
      expect(
        secondMount.inspection.rpcCalls.some(
          (c) => c.method === "debugFeedback",
        ),
      ).toBe(true),
    );

    const call = secondMount.inspection.rpcCalls.find(
      (c) => c.method === "debugFeedback",
    );
    expect(call?.input).toEqual({
      threadId: null,
      includeThreadContext: false,
      message: "General UX suggestion",
      screenshots: [],
      clientContext: {
        viewport: { width: 1280, height: 800, devicePixelRatio: 2 },
        theme: "dark",
      },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    secondMount.unmount();
  });
});
