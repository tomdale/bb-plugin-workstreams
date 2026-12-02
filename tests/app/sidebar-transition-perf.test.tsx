// @vitest-environment jsdom
import { StrictMode, memo } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ActiveThreadProvider,
  useIsActiveThread,
} from "../../src/app/sidebar/activeThread.tsx";
import * as presentation from "../../src/app/sidebar/presentation.ts";
import { mount } from "./sidebar-fixture.tsx";
import { sidebarThread } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("updates every mounted copy of the old and new active threads in Strict Mode", () => {
  const errors = vi.spyOn(console, "error");
  const renders = vi.fn();
  const Copy = memo(function Copy({ id }: { id: string }) {
    renders(id);
    return <span data-active={useIsActiveThread(id)}>{id}</span>;
  });
  const list = (active: string | null, ids: string[]) => (
    <StrictMode>
      <ActiveThreadProvider id={active}>
        {ids.map((id, i) => (
          <Copy key={`${id}:${i}`} id={id} />
        ))}
      </ActiveThreadProvider>
    </StrictMode>
  );
  const ids = ["a", "b", "b", "other"];
  const slot = render(list("a", ids));
  const selected = () =>
    Array.from(
      slot.container.querySelectorAll('[data-active="true"]'),
      (el) => el.textContent,
    );
  renders.mockClear();
  slot.rerender(list("b", ids));
  expect(selected()).toEqual(["b", "b"]);
  expect(new Set(renders.mock.calls.flat())).toEqual(new Set(["a", "b"]));
  slot.rerender(list("new", ["a", "new", "other"]));
  expect(selected()).toEqual(["new"]);
  slot.rerender(list(null, ["a", "new", "other"]));
  expect(selected()).toEqual([]);
  expect(errors).not.toHaveBeenCalled();
});

it("updates the shared workstream status slot via CSS variables without re-rendering other rows", async () => {
  const slot = await mount(
    [
      sidebarThread("a", { sectionId: "sec_a" }),
      sidebarThread("sibling", { sectionId: "sec_a" }),
      sidebarThread("b", { sectionId: "sec_b" }),
    ],
    { settings: { showRecent: false, showUpNext: false } },
  );
  await slot.findByRole("region", { name: "Beta" });
  const list = slot.container.querySelector<HTMLElement>(".ws-list")!;
  expect(list.style.getPropertyValue("--ws-group-slot-width")).toBe("0px");
  expect(list.style.getPropertyValue("--ws-group-slot-margin")).toBe("2px");
  expect(list.style.getPropertyValue("--ws-group-slot-opacity")).toBe("0");
  expect(list.hasAttribute("data-group-slot-collapsed")).toBe(true);
  const renders = vi.spyOn(presentation, "presentRow");
  slot.replaceThread("a", (thread) => ({ ...thread, indicator: "runtime" }));
  expect(list.style.getPropertyValue("--ws-group-slot-width")).toBe("14px");
  expect(list.style.getPropertyValue("--ws-group-slot-margin")).toBe("0px");
  expect(list.style.getPropertyValue("--ws-group-slot-opacity")).toBe("1");
  expect(list.hasAttribute("data-group-slot-collapsed")).toBe(false);
  expect(renders).toHaveBeenCalledTimes(1);
  slot.lifecycle.unmount();
});
