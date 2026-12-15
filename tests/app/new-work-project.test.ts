/**
 * How the New thread composer tracks the user's explicit project choice across
 * banner remounts, stale kept-alive views, and one-shot workstream ＋ presets.
 */
import { expect, it, vi } from "vitest";
import {
  acquireRoutingModel,
  NewWork,
  releaseRoutingModel,
} from "../../src/app/composer/new-work.ts";
import { DEBOUNCE_MS } from "../../src/app/composer/timing.ts";

const deps = {
  route: async () => ({
    id: "preview",
    traceId: null,
    confidence: "low" as const,
    reason: "No workstream",
    subject: null,
  }),
  cancelRoute: () => {},
};

it("treats the project BB resolves as no choice, and a change after it as yours", () => {
  const work = new NewWork(deps);
  work.observeSelection({});
  work.observeSelection({ projectId: "a" });
  expect(work.hasUserProjectChoice()).toBe(false);
  // BB can pass through no project while switching.
  work.observeSelection({});
  work.observeSelection({ projectId: "b" });
  expect(work.hasUserProjectChoice()).toBe(true);
  expect(work.snapshot().userProjectId).toBe("b");
  work.dispose();
});

it("ignores an older selection a kept-alive view reports again", () => {
  const work = new NewWork(deps);
  const a = { projectId: "a" };
  const b = { projectId: "b" };
  work.observeSelection(a);
  work.markPresetProject("b");
  work.observeSelection(b);
  work.observeSelection(a);
  expect(work.snapshot().selection).toBe(b);
  expect(work.hasUserProjectChoice()).toBe(false);
  work.dispose();
});

it("keeps the draft's choices across a banner remount until the draft is sent", () => {
  const create = vi.fn(() => new NewWork(deps));
  const work = acquireRoutingModel("draft", create);
  work.observe("Fix the parser");
  work.observeSelection({ projectId: "a" });
  work.selectIdentity({ workstreamId: "w", label: "W" });
  work.observeSelection({ projectId: "b" });
  releaseRoutingModel("draft", work);
  // The project change remounted the banner.
  const replacement = acquireRoutingModel("draft", create);
  expect(replacement).toBe(work);
  expect(create).toHaveBeenCalledOnce();
  expect(work.snapshot()).toMatchObject({
    identity: { workstreamId: "w", provenance: "manual" },
    userProjectId: "b",
  });
  work.markSubmitted();
  work.observe("");
  expect(work.snapshot()).toMatchObject({
    identity: null,
    userProjectId: null,
  });
  releaseRoutingModel("draft", work);
});

it("clears the draft's identity only for a sent draft, not an emptied one", () => {
  const work = new NewWork(deps);
  work.observe("Fix the parser");
  work.selectIdentity({ workstreamId: "w", label: "W" });
  work.observe("");
  expect(work.snapshot().identity?.workstreamId).toBe("w");
  work.dispose();
});

it("asks the preview only about a project you chose, never an initial, preset, or previous-draft project", async () => {
  vi.useFakeTimers();
  try {
    const route = vi.fn(deps.route);
    const work = new NewWork({ ...deps, route });
    // BB resolves an initial project; it is not your choice.
    work.observeSelection({ projectId: "a" });
    work.observe("Look for plugins in the BB plugin market");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(route).toHaveBeenCalledTimes(1);
    expect(route).toHaveBeenLastCalledWith(expect.any(String), null);

    // A one-shot preset project landing does not re-ask the preview.
    work.markPresetProject("b");
    work.observeSelection({ projectId: "b" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2);
    expect(route).toHaveBeenCalledTimes(1);

    // Typing more asks again, still with no picked project.
    work.observe("Look for plugins in the BB plugin market for PRs");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(route).toHaveBeenCalledTimes(2);
    expect(route).toHaveBeenLastCalledWith(expect.any(String), null);

    // A project you choose re-asks the preview with that project while automatic.
    work.observeSelection({ projectId: "c" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(route).toHaveBeenCalledTimes(3);
    expect(route).toHaveBeenLastCalledWith(expect.any(String), "c");

    // Once you pick a workstream manually, changing project does not spend a preview call.
    work.selectIdentity({ workstreamId: "w", label: "W" });
    work.observeSelection({ projectId: "d" });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2);
    expect(route).toHaveBeenCalledTimes(3);

    // Sending clears your choice so the next draft does not inherit project d.
    work.markSubmitted();
    work.observe("");
    work.observe("Investigate unrelated plugin metrics");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(route).toHaveBeenCalledTimes(4);
    expect(route).toHaveBeenLastCalledWith(
      "Investigate unrelated plugin metrics",
      null,
    );
    work.dispose();
  } finally {
    vi.useRealTimers();
  }
});
