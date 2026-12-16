// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ExperimentalProviderModelPickerProps,
  ExperimentalProviderModelPickerValue,
} from "@get-bb/plugin-sdk/app";

type FakePickerController = {
  autoNormalize?: ExperimentalProviderModelPickerValue | null;
  delayMs?: number;
  providerSwitchDelayMs?: number;
  providerSwitchResult?: ExperimentalProviderModelPickerValue;
};

let controller: FakePickerController = {};

vi.mock("@get-bb/plugin-sdk/app", () => ({
  experimental_Icon: function FakeIcon({ name }: { name: string }) {
    return <span data-icon={name} />;
  },
  experimental_ProviderModelPicker: function FakeProviderModelPicker({
    value,
    onChange,
    disabled,
  }: ExperimentalProviderModelPickerProps) {
    const [open, setOpen] = useState(false);
    const [pendingModel, setPendingModel] = useState<string | null>(null);

    // Mirrors BB's PluginProviderModelPicker auto-normalizing unrecognized
    // values in a useEffect once the catalog finishes loading.
    useEffect(() => {
      const normalized = controller.autoNormalize;
      if (!normalized) return;
      if (
        normalized.providerId === value.providerId &&
        normalized.model === value.model &&
        normalized.reasoningLevel === value.reasoningLevel &&
        normalized.serviceTier === value.serviceTier
      ) {
        return;
      }
      if (controller.delayMs) {
        const timer = setTimeout(
          () => onChange(normalized),
          controller.delayMs,
        );
        return () => clearTimeout(timer);
      }
      onChange(normalized);
    }, [
      onChange,
      value.model,
      value.providerId,
      value.reasoningLevel,
      value.serviceTier,
    ]);

    // Mirrors handleModelChange setting state and emitting in useEffect.
    useEffect(() => {
      if (!pendingModel) return;
      onChange({ ...value, model: pendingModel });
      setPendingModel(null);
    }, [onChange, pendingModel, value]);

    return (
      <div data-testid="fake-picker">
        <button
          type="button"
          aria-label="Provider, model and reasoning"
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              onChange({ ...value, reasoningLevel: "high" });
            }
          }}
        >
          {value.model}
        </button>
        {open
          ? createPortal(
              // Test double handling Escape inside the mock dialog.
              // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
              <div
                role="dialog"
                tabIndex={-1}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setOpen(false);
                }}
              >
                <div role="group" aria-label="Providers">
                  <button
                    type="button"
                    onClick={() => {
                      const next = controller.providerSwitchResult ?? {
                        providerId: "codex",
                        model: "gpt-6.2-sol",
                        reasoningLevel: "medium",
                      };
                      setTimeout(
                        () => onChange(next),
                        controller.providerSwitchDelayMs ?? 10,
                      );
                    }}
                  >
                    Codex
                  </button>
                </div>
                <input aria-label="Search models" />
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    setPendingModel("vercel-ai-gateway/openai/gpt-6.2-sol");
                    setOpen(false);
                  }}
                >
                  GPT-6.2 Sol
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={false}
                  onClick={() =>
                    onChange({ ...value, reasoningLevel: "medium" })
                  }
                >
                  Medium
                </button>
              </div>,
              document.body,
            )
          : null}
      </div>
    );
  },
}));

import { ModelField } from "../../src/app/settings/ModelField.tsx";

afterEach(() => {
  cleanup();
  controller = {};
  vi.useRealTimers();
});

describe("ModelField", () => {
  it("ignores unprompted catalog auto-normalization on mount and shows the stored model", async () => {
    controller.autoNormalize = {
      providerId: "pi",
      model: "anthropic/claude-fable-5-2",
      reasoningLevel: "medium",
    };
    const onChange = vi.fn();
    render(
      <ModelField
        label="Name and organize new threads"
        description="Titles a new thread."
        choice={{
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "none",
        }}
        onChange={onChange}
      />,
    );

    const stored = await screen.findByTestId("ws-unlisted-model");
    expect(stored.textContent).toBe("openai/gpt-6.1-sol");
    expect(onChange).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /Not in Pi's model list; still runs directly via AI Gateway\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/claude-fable-5-2/)).toBeNull();
  });

  it("lets the user replace an unlisted stored model explicitly, or cancel without saving", async () => {
    controller.autoNormalize = {
      providerId: "pi",
      model: "anthropic/claude-fable-5-2",
      reasoningLevel: "medium",
    };
    const onChange = vi.fn();
    render(
      <ModelField
        label="Suggest changes"
        description="Suggests splits."
        choice={{
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "medium",
        }}
        onChange={onChange}
      />,
    );

    expect((await screen.findByTestId("ws-unlisted-model")).textContent).toBe(
      "openai/gpt-6.1-solmedium",
    );
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    // Opening Change starts a draft without saving the fallback automatically.
    expect(onChange).not.toHaveBeenCalled();
    expect(
      screen.getByText(/hidden worker thread and takes several seconds longer/),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("ws-unlisted-model")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Provider, model and reasoning" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "GPT-6.2 Sol" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Provider, model and reasoning" })
          .textContent,
      ).toBe("vercel-ai-gateway/openai/gpt-6.2-sol"),
    );
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      kind: "provider",
      providerId: "pi",
      model: "vercel-ai-gateway/openai/gpt-6.2-sol",
      reasoningLevel: "medium",
    });
  });

  it("ignores unprompted reasoning or tier normalization without hiding the picker", () => {
    controller.autoNormalize = {
      providerId: "pi",
      model: "vercel-ai-gateway/anthropic/claude-sonnet-5.5",
      reasoningLevel: "medium",
      serviceTier: "default",
    };
    const onChange = vi.fn();
    render(
      <ModelField
        label="Enhanced responses"
        description="Composes documents."
        choice={{
          kind: "gateway",
          model: "anthropic/claude-sonnet-5.5",
        }}
        onChange={onChange}
      />,
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ws-unlisted-model")).toBeNull();
    expect(screen.getByTestId("fake-picker")).toBeTruthy();
  });

  it("blocks delayed catalog auto-normalization even if the user already opened the trigger", async () => {
    vi.useFakeTimers();
    controller.autoNormalize = {
      providerId: "pi",
      model: "anthropic/claude-fable-5-2",
      reasoningLevel: "medium",
    };
    controller.delayMs = 200;
    const onChange = vi.fn();
    render(
      <ModelField
        label="Update threads after each turn"
        description="Updates thread metadata."
        choice={{
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "none",
        }}
        onChange={onChange}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Provider, model and reasoning" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("ws-unlisted-model")).toBeTruthy();
  });

  it("saves explicit model, reasoning, keyboard, and provider-tab selections", async () => {
    const onChange = vi.fn();
    render(
      <ModelField
        label="Arrange categories"
        description="Arranges categories."
        choice={{
          kind: "gateway",
          model: "anthropic/claude-sonnet-5.5",
          reasoningLevel: "medium",
        }}
        onChange={onChange}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: "Provider, model and reasoning",
    });

    // Keyboard reasoning step on the trigger
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "provider",
      providerId: "pi",
      model: "vercel-ai-gateway/anthropic/claude-sonnet-5.5",
      reasoningLevel: "high",
    });

    // Clicking a model option in the portaled popover (emits in useEffect)
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "GPT-6.2 Sol" }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        kind: "provider",
        providerId: "pi",
        model: "vercel-ai-gateway/openai/gpt-6.2-sol",
        reasoningLevel: "medium",
      }),
    );

    // Clicking a reasoning radio in the portaled popover
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("radio", { name: "Medium" }));
    expect(onChange).toHaveBeenCalledTimes(3);

    // Clicking a provider tab whose preview resolves asynchronously while open
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        kind: "provider",
        providerId: "codex",
        model: "gpt-6.2-sol",
        reasoningLevel: "medium",
      }),
    );
  });

  it("ignores a stale provider preview if the popover is closed with Escape first", async () => {
    vi.useFakeTimers();
    controller.providerSwitchDelayMs = 200;
    const onChange = vi.fn();
    render(
      <ModelField
        label="Arrange categories"
        description="Arranges categories."
        choice={{
          kind: "gateway",
          model: "anthropic/claude-sonnet-5.5",
          reasoningLevel: "medium",
        }}
        onChange={onChange}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Provider, model and reasoning" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Codex" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(onChange).not.toHaveBeenCalled();
  });
});
