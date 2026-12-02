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

it("changes the status slot only under the header whose widest mark changed", async () => {
  const slot = await mount(
    [
      sidebarThread("a", { sectionId: "sec_a" }),
      sidebarThread("sibling", { sectionId: "sec_a" }),
      sidebarThread("b", { sectionId: "sec_b" }),
    ],
    { settings: { showRecent: false, showUpNext: false } },
  );
  const widths = (name: string) =>
    [
      ...slot
        .getByRole("region", { name })
        .querySelectorAll<HTMLElement>(".ws-status-slot"),
    ].map((el) => el.style.getPropertyValue("--ws-slot-width"));
  await slot.findByRole("region", { name: "Beta" });
  expect(widths("Alpha")).toEqual(["0px", "0px"]);
  const renders = vi.spyOn(presentation, "presentRow");
  slot.replaceThread("a", (thread) => ({ ...thread, indicator: "runtime" }));
  expect(widths("Alpha")).toEqual(["14px", "14px"]);
  expect(widths("Beta")).toEqual(["0px"]);
  expect(renders).toHaveBeenCalledTimes(2);
  slot.lifecycle.unmount();
});
