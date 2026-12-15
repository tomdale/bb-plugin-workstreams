// @vitest-environment jsdom
import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  groupCollapseKey,
  useCollapsed,
} from "../../src/app/sidebar/useCollapsed.ts";
afterEach(() => {
  vi.restoreAllMocks();
  act(() => {
    window.localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage"));
  });
  cleanup();
});
it("shares toggle state between mounted surfaces and retains workstream identity across native sections", () => {
  const first = renderHook(() => useCollapsed());
  const second = renderHook(() => useCollapsed());
  const oldKey = groupCollapseKey("section-old", "workstream");
  act(() => first.result.current.toggle(oldKey));
  expect(
    second.result.current.isCollapsed(
      groupCollapseKey("section-new", "workstream"),
    ),
  ).toBe(true);
  act(() =>
    second.result.current.toggle(groupCollapseKey("section-new", "workstream")),
  );
  expect(first.result.current.isCollapsed(oldKey)).toBe(false);
});
it("keeps toggles observable when writes fail but reads still work", () => {
  const hook = renderHook(() => useCollapsed());
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError");
  });
  act(() => hook.result.current.toggle("workstream"));
  expect(hook.result.current.isCollapsed("workstream")).toBe(true);
  act(() => hook.result.current.toggle("workstream"));
  expect(hook.result.current.isCollapsed("workstream")).toBe(false);
});
it("ignores malformed persisted values and receives cross-window changes", () => {
  window.localStorage.setItem(
    "workstreams:v2:collapsed",
    JSON.stringify({ workstream: "false", valid: true }),
  );
  const hook = renderHook(() => useCollapsed());
  expect(hook.result.current.isCollapsed("workstream")).toBe(false);
  expect(hook.result.current.isCollapsed("valid")).toBe(true);
  act(() => {
    window.localStorage.setItem(
      "workstreams:v2:collapsed",
      JSON.stringify({ workstream: true }),
    );
    window.dispatchEvent(new StorageEvent("storage"));
  });
  expect(hook.result.current.isCollapsed("workstream")).toBe(true);
});
it("sets all sibling keys to the clicked key's toggled state in one update", () => {
  const hook = renderHook(() => useCollapsed());
  act(() => hook.result.current.toggle("b"));
  expect(hook.result.current.isCollapsed("a")).toBe(false);
  expect(hook.result.current.isCollapsed("b")).toBe(true);
  expect(hook.result.current.isCollapsed("c")).toBe(false);

  // Clicking an expanded key with siblings collapses all of them, including already-collapsed ones.
  act(() => hook.result.current.toggleAll("a", ["a", "b", "c"]));
  expect(hook.result.current.isCollapsed("a")).toBe(true);
  expect(hook.result.current.isCollapsed("b")).toBe(true);
  expect(hook.result.current.isCollapsed("c")).toBe(true);

  // Expanding one individually leaves mixed state; toggling a collapsed key expands every sibling.
  act(() => hook.result.current.toggle("b"));
  expect(hook.result.current.isCollapsed("b")).toBe(false);
  act(() => hook.result.current.toggleAll("a", ["a", "b", "c"]));
  expect(hook.result.current.isCollapsed("a")).toBe(false);
  expect(hook.result.current.isCollapsed("b")).toBe(false);
  expect(hook.result.current.isCollapsed("c")).toBe(false);
});
it("expands multiple keys in one update and skips writes when already expanded", () => {
  const hook = renderHook(() => useCollapsed());
  act(() => hook.result.current.toggleAll("a", ["a", "b"]));
  expect(hook.result.current.isCollapsed("a")).toBe(true);
  expect(hook.result.current.isCollapsed("b")).toBe(true);
  expect(hook.result.current.isCollapsed("dormant", true)).toBe(true);

  const setItem = vi.spyOn(Storage.prototype, "setItem");
  act(() => hook.result.current.expand(["a", "b", "dormant"]));
  expect(setItem).toHaveBeenCalledTimes(1);
  expect(hook.result.current.isCollapsed("a")).toBe(false);
  expect(hook.result.current.isCollapsed("b")).toBe(false);
  expect(hook.result.current.isCollapsed("dormant", true)).toBe(false);

  // Expanding already-open keys writes nothing.
  setItem.mockClear();
  act(() => hook.result.current.expand(["a", "b", "dormant"]));
  expect(setItem).not.toHaveBeenCalled();
});
