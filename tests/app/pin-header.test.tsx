// @vitest-environment jsdom
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PinHeaderAction } from "../../src/app/header/PinHeaderAction.tsx";
import { sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

function mount({
  showPinButton,
  compact = false,
  threads = [sidebarThread("t1", { title: "Task" })],
  sdk,
}: {
  /** Omitted leaves the stored preferences without the field. */
  showPinButton?: boolean;
  compact?: boolean;
  threads?: PluginSidebarThread[];
  sdk?: Parameters<typeof renderSlot>[2] extends infer O
    ? O extends { sdk?: infer S }
      ? S
      : never
    : never;
} = {}) {
  return renderSlot(
    { component: PinHeaderAction },
    { threadId: "t1", projectId: "proj_1", isCompactViewport: compact },
    {
      rpc: {
        prefs: () => ({
          prefs: {
            threads: showPinButton === undefined ? {} : { showPinButton },
          },
        }),
      },
      sidebarThreads: { threads },
      sdk,
    },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

it("shows an icon-only Pin button and pins the thread on click", async () => {
  const response = makeThreadResponse({ id: "t1" });
  const slot = mount({
    sdk: {
      threads: {
        pin: async () => response,
      },
    },
  });
  const button = await slot.findByRole("button", { name: "Pin" });
  expect(button.textContent).toBe("");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(button.querySelector('[data-icon="Pin"]')).not.toBeNull();
  fireEvent.click(button);
  await waitFor(() =>
    expect(slot.inspection.sdkCalls).toContainEqual({
      method: "threads.pin",
      args: [{ threadId: "t1" }],
    }),
  );
  slot.lifecycle.unmount();
});

it("shows an active Unpin button when pinned and unpins on click", async () => {
  const response = makeThreadResponse({ id: "t1" });
  const slot = mount({
    threads: [sidebarThread("t1", { title: "Task", isPinned: true })],
    sdk: {
      threads: {
        unpin: async () => response,
      },
    },
  });
  const button = await slot.findByRole("button", { name: "Unpin" });
  expect(button.textContent).toBe("");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button);
  await waitFor(() =>
    expect(slot.inspection.sdkCalls).toContainEqual({
      method: "threads.unpin",
      args: [{ threadId: "t1" }],
    }),
  );
  slot.lifecycle.unmount();
});

it("reports errors with BB's error toast when pinning or unpinning fails", async () => {
  const pinSlot = mount({
    sdk: {
      threads: {
        pin: async () => {
          throw new Error("Pin failed");
        },
      },
    },
  });
  fireEvent.click(await pinSlot.findByRole("button", { name: "Pin" }));
  await waitFor(() =>
    expect(pinSlot.inspection.experimental_errorToasts).toContainEqual(
      expect.objectContaining({ fallbackMessage: "Failed to pin thread." }),
    ),
  );
  pinSlot.lifecycle.unmount();

  const unpinSlot = mount({
    threads: [sidebarThread("t1", { title: "Task", isPinned: true })],
    sdk: {
      threads: {
        unpin: async () => {
          throw new Error("Unpin failed");
        },
      },
    },
  });
  fireEvent.click(await unpinSlot.findByRole("button", { name: "Unpin" }));
  await waitFor(() =>
    expect(unpinSlot.inspection.experimental_errorToasts).toContainEqual(
      expect.objectContaining({ fallbackMessage: "Failed to unpin thread." }),
    ),
  );
  unpinSlot.lifecycle.unmount();
});

it("ignores repeated clicks while a pin mutation is in flight", async () => {
  let resolvePin!: () => void;
  const pin = vi.fn(
    () =>
      new Promise<ReturnType<typeof makeThreadResponse>>((resolve) => {
        resolvePin = () => resolve(makeThreadResponse({ id: "t1" }));
      }),
  );
  const slot = mount({ sdk: { threads: { pin } } });
  const button = await slot.findByRole("button", { name: "Pin" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(pin).toHaveBeenCalledTimes(1);
  resolvePin();
  await waitFor(() => {
    fireEvent.click(button);
    expect(pin).toHaveBeenCalledTimes(2);
  });
  slot.lifecycle.unmount();
});

it("stays hidden when the setting is off", async () => {
  const slot = mount({ showPinButton: false });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
    ).toBe(true),
  );
  await settle();
  expect(slot.queryByRole("button")).toBeNull();
  slot.lifecycle.unmount();
});

it("hides for a thread outside the active sidebar list", async () => {
  const slot = mount({ threads: [sidebarThread("other")] });
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.some((call) => call.method === "prefs"),
    ).toBe(true),
  );
  await settle();
  expect(slot.queryByRole("button")).toBeNull();
  slot.lifecycle.unmount();
});

it("keeps the same icon-only button on compact viewports", async () => {
  const slot = mount({ compact: true });
  const button = await slot.findByRole("button", { name: "Pin" });
  expect(button.textContent).toBe("");
  slot.lifecycle.unmount();
});
