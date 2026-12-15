// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Repair } from "../../src/app/page/RepairPreview.tsx";
import { sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

it("shows a read-only preview before an explicit apply and reports skipped corrections", async () => {
  const applied = vi.fn();
  const call = vi.fn(async (method: string) =>
    method === "repairPreview"
      ? {
          id: "plan",
          at: 1,
          definitionKey: "tree",
          rows: [
            {
              threadId: "t",
              title: "Pipeline audit",
              from: "Alpha",
              to: "Beta",
              error: null,
            },
          ],
        }
      : { changed: 0, skipped: 1 },
  );
  renderSlot(
    {
      component: () => (
        <Repair rpc={{ call } as never} threadIds={["t"]} onApplied={applied} />
      ),
    },
    {},
    {
      sidebarThreads: {
        status: "ready",
        threads: [sidebarThread("t", { title: "Pipeline audit" })],
        sections: [],
        projects: [],
      },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Preview moves" }));
  const chip = await screen.findByRole("link", { name: "Pipeline audit" });
  expect(chip.classList.contains("ws-thread-chip")).toBe(true);
  expect(chip.closest("li")?.textContent).toContain(
    "Pipeline audit: Alpha → Beta",
  );
  expect(screen.getByRole("status").textContent).toContain(
    "1 move ready for review",
  );
  expect(call).toHaveBeenCalledTimes(1);
  expect(applied).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply the preview" }));
  await screen.findByText(/Moved 0 threads; skipped 1/);
  expect(call).toHaveBeenLastCalledWith("repairApply", {
    planId: "plan",
  });
  expect(applied).toHaveBeenCalledOnce();
});
