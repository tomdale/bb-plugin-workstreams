import { expect, it } from "vitest";
import { explicitProject } from "../../src/domain/workstreamProject.ts";
import type { Workstream } from "../../src/domain/workstreams.ts";

const workstreams: Workstream[] = [
  {
    id: "parent",
    name: "Root",
    description: "",
    aliases: [],
    parentId: null,
    projectId: "project-root",
  },
  {
    id: "child",
    name: "Child",
    description: "",
    aliases: [],
    parentId: "parent",
  },
  {
    id: "override",
    name: "Override",
    description: "",
    aliases: [],
    parentId: "parent",
    projectId: "project-child",
  },
];

it("uses the group's associated project unless the workstream overrides it", () => {
  expect(explicitProject("parent", workstreams)).toEqual({
    kind: "project",
    projectId: "project-root",
  });
  expect(explicitProject("child", workstreams)).toEqual({
    kind: "project",
    projectId: "project-root",
  });
  expect(explicitProject("override", workstreams)).toEqual({
    kind: "project",
    projectId: "project-child",
  });
});

it("leaves unknown, unassociated, and cyclic workstreams without a project", () => {
  expect(explicitProject(null, workstreams)).toBeNull();
  expect(explicitProject("missing", workstreams)).toBeNull();
  expect(
    explicitProject("child", [{ ...workstreams[1]!, parentId: "child" }]),
  ).toBeNull();
});
