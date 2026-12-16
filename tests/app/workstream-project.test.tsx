// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { WorkstreamTree } from "../../src/app/page/organize/WorkstreamTree.tsx";
import { mergePrefs, parsePrefs } from "../../src/domain/prefs.ts";
import { chooseOption } from "./select.ts";

Element.prototype.scrollIntoView ??= () => {};
afterEach(cleanup);

it.each([
  {
    initial: null,
    source: null,
    unanimous: {},
    option: "Example project",
    expected: "project",
    automatic: false,
  },
  {
    initial: "project",
    source: "manual" as const,
    unanimous: {},
    option: "No project",
    expected: null,
    automatic: false,
  },
  {
    initial: null,
    source: "disabled" as const,
    unanimous: {},
    option: "Automatic · No project",
    expected: null,
    automatic: true,
  },
  {
    initial: null,
    source: "disabled" as const,
    unanimous: { workstream: "project" },
    defaultProjectId: "",
    option: "Automatic · Example project",
    expected: null,
    automatic: true,
  },
  {
    initial: null,
    source: "disabled" as const,
    unanimous: {},
    defaultProjectId: "project",
    option: "Automatic · Example project",
    expected: null,
    automatic: true,
  },
])(
  "saves a workstream's project as $expected from its editor ($option)",
  async ({
    initial,
    source,
    unanimous,
    defaultProjectId = "",
    option,
    expected,
    automatic,
  }) => {
    const call = vi.fn(async () => ({}));
    const workstream = {
      id: "workstream",
      name: "Example",
      parentId: null,
      description: "",
      aliases: [],
      projectId: initial,
      projectSource: source,
    };
    const slot = renderSlot(
      { component: WorkstreamTree },
      {
        ws: {
          server: {
            tree: {
              workstreams: [workstream],
              assignments: {},
              unanimousProjects: unanimous,
            },
          },
          projection: { rowOf: new Map() },
          projects: [{ id: "project", name: "Example project" }],
          rpc: { call },
        } as never,
      },
      {
        sdk: {} as never,
        rpc: {
          prefs: () => ({
            prefs: mergePrefs(parsePrefs({}), {
              newWork: { defaultProjectId },
            }),
          }),
        } as never,
      },
    );
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((entry) => entry.method === "prefs"),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "Show 1 empty" }));
    fireEvent.click(screen.getByRole("button", { name: "Example" }));
    chooseOption(screen.getByRole("combobox", { name: "Project" }), option);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("workstreamUpdate", {
        workstreamId: "workstream",
        description: "",
        aliases: [],
        projectId: expected,
        ...(automatic ? { projectAutomatic: true } : {}),
      }),
    );
  },
);
