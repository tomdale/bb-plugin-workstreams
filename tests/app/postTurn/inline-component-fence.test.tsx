// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InlineComponentFence } from "../../../src/app/postTurn/InlineComponentFence.tsx";
import { useRegisterThreadComposer } from "../../../src/app/commit/panel.ts";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const MESSAGE = {
  id: "msg-inline-1",
  threadId: "thr_inline_test",
  turnId: "turn-1",
  projectId: "proj-1",
};

const Original = () => <pre data-test-original="">raw code fence</pre>;

function mountFence(
  props: Partial<Parameters<typeof InlineComponentFence>[0]> & {
    code: string;
    language: string;
  },
  options?: {
    enabled?: boolean;
    mode?: "thread" | "presenter";
    debugUi?: boolean;
    onSend?: ReturnType<typeof vi.fn>;
  },
) {
  const send = options?.onSend ?? vi.fn().mockResolvedValue({});
  return renderSlot(
    { component: InlineComponentFence },
    {
      status: "closed",
      index: 0,
      message: MESSAGE,
      Original,
      ...props,
    },
    {
      rpc: {
        prefs: () => ({
          prefs: {
            advanced: {
              debugUi: options?.debugUi ?? false,
            },
          },
        }),
        presentationPrefs: () => ({
          prefs: {
            enabled: options?.enabled ?? true,
            mode: options?.mode ?? "thread",
            model: { kind: "gateway", model: "openai/gpt-6-luna" },
          },
        }),
      },
      sdk: {
        threads: {
          send,
        },
      } as never,
    },
  );
}

describe("InlineComponentFence", () => {
  it("shows a calm streaming placeholder before JSON closes", async () => {
    const slot = mountFence({
      language: "ws-checks",
      status: "streaming",
      code: '{"title":"Verification","items":[{"name":"lint"',
    });
    expect(slot.getByText("Rendering checks…")).toBeTruthy();
    expect(slot.queryByTestId("raw")).toBeNull();
  });

  it("renders valid ws-checks inline when closed", async () => {
    const slot = mountFence({
      language: "ws-checks",
      status: "closed",
      code: JSON.stringify({
        title: "Verification",
        items: [
          {
            name: "npm test",
            result: "passed",
            totals: { passed: 10, failed: 0 },
          },
        ],
      }),
    });
    expect(await slot.findByText(/Verification/)).toBeTruthy();
    expect(
      slot.container.querySelector("[data-ws-inline-component]"),
    ).not.toBeNull();
  });

  it("falls back to Original when JSON is invalid or Enhanced responses is off", async () => {
    const invalid = mountFence({
      language: "ws-checks",
      status: "closed",
      code: "{bad json",
    });
    expect(
      invalid.container.querySelector("[data-test-original]"),
    ).not.toBeNull();
    expect(
      invalid.container.querySelector("[data-ws-inline-component-debug-error]"),
    ).toBeNull();

    cleanup();

    const disabled = mountFence(
      {
        language: "ws-caveat",
        status: "closed",
        code: JSON.stringify({ tone: "warning", text: "Heads up" }),
      },
      { enabled: false, debugUi: true },
    );
    await waitFor(() =>
      expect(
        disabled.container.querySelector("[data-test-original]"),
      ).not.toBeNull(),
    );
    expect(
      disabled.container.querySelector(
        "[data-ws-inline-component-debug-error]",
      ),
    ).toBeNull();
  });

  it("shows the inlineComponent parse error above Original when Debug UI is on", async () => {
    const slot = mountFence(
      {
        language: "ws-links",
        status: "closed",
        code: JSON.stringify({
          items: [{ label: "Bad", url: "javascript:alert(1)" }],
        }),
      },
      { debugUi: true },
    );

    const bar = await waitFor(() => {
      const el = slot.container.querySelector(
        "[data-ws-inline-component-debug-error]",
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(bar.textContent).toContain("ws-links failed to render:");
    expect(bar.textContent).toContain("Use an https:// or http:// URL.");
    expect(slot.container.querySelector("[data-test-original]")).not.toBeNull();
  });

  it("drafts selected ws-decisions replyText into the registered thread composer", async () => {
    const replace = vi.fn();
    function ComposerHost() {
      useRegisterThreadComposer(MESSAGE.threadId, { replace } as never);
      return null;
    }
    const host = render(<ComposerHost />);
    try {
      const slot = mountFence({
        language: "ws-decisions",
        status: "closed",
        code: JSON.stringify({
          prompt: "Rollout strategy",
          options: [
            {
              label: "Canary first",
              recommended: true,
              replyText: "Ship to canary first.",
            },
            {
              label: "Ship directly",
              replyText: "Ship directly to all users.",
            },
          ],
        }),
      });
      fireEvent.click(await slot.findByText("Canary first"));
      expect(replace).toHaveBeenCalledTimes(1);
      const updater = replace.mock.calls[0]?.[0] as (current: {
        text: string;
        mentions: unknown[];
      }) => { text: string; mentions: unknown[] };
      expect(updater({ text: "", mentions: [] }).text).toBe(
        "Ship to canary first.",
      );
    } finally {
      host.unmount();
    }
  });

  it("sends Approved. on ws-plan Approve and persists settled state", async () => {
    const onSend = vi.fn().mockResolvedValue({});
    const slot = mountFence(
      {
        language: "ws-plan",
        status: "closed",
        code: JSON.stringify({
          title: "Rollout plan",
          steps: [{ title: "Run migration" }],
          replies: ["Skip migration"],
        }),
      },
      { onSend },
    );
    fireEvent.click(await slot.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend).toHaveBeenCalledWith({
      threadId: MESSAGE.threadId,
      mode: "queue-if-active",
      input: [{ type: "text", text: "Approved.", mentions: [] }],
    });
    expect(await slot.findByText("Approved")).toBeTruthy();
  });
});
