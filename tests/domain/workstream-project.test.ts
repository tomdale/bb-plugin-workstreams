import { expect, it } from "vitest";
import {
  explicitProject,
  NO_PROJECT,
  unanimousThreadProject,
  unanimousThreadProjects,
  workstreamProject,
} from "../../src/domain/workstreamProject.ts";
import type { Workstream } from "../../src/domain/workstreams.ts";

const workstream = (
  id: string,
  extra: Partial<Workstream> = {},
): Workstream => ({
  id,
  name: id,
  description: "",
  parentId: null,
  aliases: [],
  ...extra,
});

const workstreams = [
  workstream("parent", { projectId: "p1", projectSource: "manual" }),
  workstream("child", { parentId: "parent" }),
  workstream("off", { parentId: "parent", projectSource: "disabled" }),
  workstream("group"),
  workstream("a", { parentId: "group" }),
  workstream("b", { parentId: "group" }),
  workstream("bare"),
];

it("resolves explicit default projects and disabled opt-outs", () => {
  expect(explicitProject("child", workstreams)).toEqual({
    kind: "project",
    projectId: "p1",
  });
  expect(explicitProject("off", workstreams)).toEqual({ kind: "none" });
  expect(explicitProject("bare", workstreams)).toBeNull();
});

it("derives unanimous open-thread projects per workstream and group", () => {
  const threads = [
    { workstreamId: "a", projectId: "p2" },
    { workstreamId: "a", projectId: "p2" },
    { workstreamId: "b", projectId: "p3" },
    { workstreamId: "bare", projectId: "p4" },
  ];
  expect(unanimousThreadProject("a", workstreams, threads)).toBe("p2");
  expect(unanimousThreadProject("b", workstreams, threads)).toBe("p3");
  expect(unanimousThreadProject("group", workstreams, threads)).toBeNull();
  expect(unanimousThreadProject("bare", workstreams, threads)).toBe("p4");
  expect(unanimousThreadProjects(workstreams, threads)).toEqual({
    a: "p2",
    b: "p3",
    bare: "p4",
  });
});

it("prefers explicit default, then unanimous open threads, then No project", () => {
  const unanimous = { a: "p2", off: "p2", child: "p2", bare: "p4" };
  expect(workstreamProject("child", workstreams, unanimous)).toBe("p1");
  expect(workstreamProject("off", workstreams, unanimous)).toBe(NO_PROJECT);
  expect(workstreamProject("a", workstreams, unanimous)).toBe("p2");
  expect(workstreamProject("group", workstreams, unanimous)).toBe(NO_PROJECT);
  expect(workstreamProject("bare", workstreams, {})).toBe(NO_PROJECT);
  // Unavailable projects fall back safely to No project.
  expect(workstreamProject("a", workstreams, unanimous, new Set(["p1"]))).toBe(
    NO_PROJECT,
  );
  expect(
    workstreamProject("child", workstreams, unanimous, new Set(["p2"])),
  ).toBe(NO_PROJECT);
});

it("uses the global defaultProjectId fallback when no explicit or unanimous project applies, unless disabled", () => {
  const available = new Set(["p1", "p2", "p_default"]);
  expect(
    workstreamProject("bare", workstreams, {}, available, "p_default"),
  ).toBe("p_default");
  expect(
    workstreamProject("group", workstreams, {}, available, "p_default"),
  ).toBe("p_default");
  // Unanimous open threads still beat the global fallback.
  expect(
    workstreamProject("a", workstreams, { a: "p2" }, available, "p_default"),
  ).toBe("p2");
  // Explicit No project (disabled) still beats the global fallback.
  expect(
    workstreamProject("off", workstreams, {}, available, "p_default"),
  ).toBe(NO_PROJECT);
  // Unavailable global default falls back to No project.
  expect(
    workstreamProject("bare", workstreams, {}, available, "p_deleted"),
  ).toBe(NO_PROJECT);
});
