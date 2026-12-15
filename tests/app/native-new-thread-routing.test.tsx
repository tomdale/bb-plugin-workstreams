// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { useComposer } from "@get-bb/plugin-sdk/app";
import { NewThreadRouting } from "../../src/app/composer/NewThreadRouting.tsx";
import { disposeRoutingModels } from "../../src/app/composer/new-work.ts";
import { setComposerPreset } from "../../src/app/composer/preset.ts";
import { routeDelay } from "../../src/app/composer/timing.ts";
import type { Preview } from "../../src/server/preview.ts";
import { NO_PROJECT } from "../../src/domain/workstreamProject.ts";
import { emptyState } from "./fixtures.ts";

const draftKey = vi.hoisted(() => ({
  fixed: null as string | null,
}));
vi.mock("@get-bb/plugin-sdk/app", async (original) => {
  const sdk = await original<typeof import("@get-bb/plugin-sdk/app")>();
  const pinned = new WeakMap<object, object>();
  return {
    ...sdk,
    useComposer: () => {
      const composer = sdk.useComposer();
      if (!draftKey.fixed) return composer;
      let proxy = pinned.get(composer);
      if (!proxy) {
        proxy = new Proxy(composer, {
          get: (target, property) => {
            if (property === "key") return draftKey.fixed;
            return Reflect.get(target, property, target);
          },
        });
        pinned.set(composer, proxy);
      }
      return proxy as typeof composer;
    },
  };
});

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  disposeRoutingModels();
  draftKey.fixed = null;
});

const identityDecision: Preview = {
  id: "route-alpha",
  traceId: "trace-alpha",
  confidence: "high",
  reason: "Belongs in Alpha",
  subject: "Alpha",
  workstreamId: "ws_alpha",
  title: "Alpha parser",
};

function RootComposer() {
  const composer = useComposer();
  return (
    <main data-app-composer-role="primary">
      <NewThreadRouting />
      <form
        data-promptbox=""
        onSubmit={(event) => {
          event.preventDefault();
          void composer.submit({ experimental_data: null });
        }}
      >
        <button type="submit">Host submit</button>
      </form>
    </main>
  );
}

function ComposerWithProjectPick() {
  const composer = useComposer();
  return (
    <main data-app-composer-role="primary">
      <NewThreadRouting />
      <button
        type="button"
        onClick={() =>
          void composer.setSelection({ projectId: "project-beta" })
        }
      >
        Pick Beta
      </button>
      <button
        type="button"
        onClick={() => void composer.setSelection({ projectId: NO_PROJECT })}
      >
        Pick No project
      </button>
      <form
        data-promptbox=""
        onSubmit={(event) => {
          event.preventDefault();
          void composer.submit({ experimental_data: null });
        }}
      >
        <button type="submit">Host submit</button>
      </form>
    </main>
  );
}

function RootComposerWithPickerRow() {
  return (
    <main data-app-composer-role="primary">
      <div data-promptbox-shell="">
        <NewThreadRouting />
        <form data-promptbox="" />
        <div>
          <div>
            <button type="button" data-promptbox-project-control="">
              Project
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

function DialogComposer() {
  const composer = useComposer();
  return (
    <div role="dialog">
      <main data-app-composer-role="primary">
        <NewThreadRouting />
        <form
          data-promptbox=""
          onSubmit={(event) => {
            event.preventDefault();
            void composer.submit({ experimental_data: null });
          }}
        >
          <button type="submit">Host submit</button>
        </form>
      </main>
    </div>
  );
}

type TestWorkstream = {
  id: string;
  name: string;
  description: string;
  parentId: string | null;
  aliases: string[];
  projectId?: string | null;
  projectSource?: "manual" | "disabled" | null;
};

function mount(
  decision: Preview,
  options: {
    component?: typeof RootComposer;
    workstreams?: TestWorkstream[];
    groups?: Record<string, string>;
    unanimousProjects?: Record<string, string>;
    projects?: { id: string; name: string; kind: string }[];
    defaultProjectId?: string;
  } = {},
) {
  const Component = options.component ?? RootComposer;
  const route = vi.fn(async () => decision);
  const routeCancel = vi.fn(async () => ({ canceled: true }));
  const draftIdentity = vi.fn(async () => ({ filed: false }));
  const projectList = vi.fn(
    async () =>
      options.projects ?? [
        { id: "project-alpha", name: "Alpha", kind: "directory" },
        { id: "project-beta", name: "Beta", kind: "directory" },
      ],
  );
  const workstreams = options.workstreams ?? [
    {
      id: "ws_alpha",
      name: "Alpha",
      description: "Alpha product",
      parentId: null,
      aliases: [],
      projectId: "project-beta",
      projectSource: "manual" as const,
    },
  ];
  const treePayload = {
    workstreams,
    groups: options.groups ?? {},
    assignments: {},
    revision: 1,
    unanimousProjects: options.unanimousProjects ?? {},
  };

  const slot = renderSlot(
    { component: Component },
    {},
    {
      sdk: {
        projects: { list: projectList },
        threads: {
          get: vi.fn(async () => ({
            id: "thread-parser",
            projectId: "project-alpha",
          })),
        },
      } as never,
      composer: {
        scope: { kind: "new-thread", projectId: "project-alpha" },
        text: "",
        selection: {
          projectId: "project-alpha",
          environment: { type: "project-default" },
        },
      } as never,
      rpc: {
        prefs: () => ({
          prefs: {
            newWork: {
              organizeAsYouWrite: true,
              defaultProjectId: options.defaultProjectId ?? "",
            },
          },
        }),
        state: () => ({
          ...emptyState(),
          tree: treePayload,
        }),
        tree: () => treePayload,
        preview: route,
        previewCancel: routeCancel,
        draftIdentity,
      },
    },
  );

  return { slot, route, draftIdentity, projectList };
}

async function typePrompt(
  slot: ReturnType<typeof mount>["slot"],
  text: string,
) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(() => slot.behavior.setComposerText(text));
    await act(async () => vi.advanceTimersByTimeAsync(routeDelay(text)));
  } finally {
    vi.useRealTimers();
  }
}

it("fills the field with the settled preview and submits it without switching projects", async () => {
  const { slot, route } = mount(identityDecision);
  await typePrompt(slot, "Fix the parser in Alpha");
  const field = await screen.findByRole("button", {
    name: "Workstream: Alpha",
  });
  expect(field.dataset.wsAuto).toBe("true");
  expect(route).toHaveBeenCalledTimes(1);
  // Preview never changes BB's project selector.
  expect(slot.inspection.composer.selection?.projectId).toBe("project-alpha");
  expect(slot.inspection.composer.selections).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  expect(slot.inspection.composer.submits[0]).toEqual({
    experimental_data: {
      draftKey: expect.any(String),
      identity: {
        workstreamId: "ws_alpha",
        proposal: null,
        provenance: "automatic",
        settled: true,
        title: "Alpha parser",
        traceId: "trace-alpha",
      },
    },
  });
});

it("routes submit from a form mounted after the loading placeholder", async () => {
  const { slot } = mount(identityDecision);
  await typePrompt(slot, "Fix the parser in Alpha");
  const original = screen
    .getByRole("button", { name: "Host submit" })
    .closest("form")!;
  const replacement = original.cloneNode(true) as HTMLFormElement;
  const placeholder = document.createElement("div");
  original.replaceWith(placeholder);
  placeholder.replaceWith(replacement);
  const nativeSubmit = vi.fn((event: Event) => event.preventDefault());
  replacement.addEventListener("submit", nativeSubmit);

  fireEvent.click(replacement.querySelector("button")!);
  expect(nativeSubmit).not.toHaveBeenCalled();
  expect(slot.inspection.composer.submits).toEqual([
    {
      experimental_data: {
        draftKey: expect.any(String),
        identity: expect.objectContaining({ workstreamId: "ws_alpha" }),
      },
    },
  ]);
});

it.each(["textarea", "input", "rich editor"])(
  "routes direct Enter from a %s exactly once",
  async (kind) => {
    const { slot } = mount(identityDecision);
    await typePrompt(slot, "Fix the parser in Alpha");
    const form = screen
      .getByRole("button", { name: "Host submit" })
      .closest("form")!;
    const editor = document.createElement(
      kind === "rich editor" ? "div" : kind,
    );
    if (kind === "rich editor") {
      editor.setAttribute("contenteditable", "true");
      editor.setAttribute("role", "textbox");
    }
    form.prepend(editor);
    const hostKeydown = vi.fn();
    editor.addEventListener("keydown", hostKeydown);
    const popup = document.createElement("div");
    popup.setAttribute("data-promptbox-typeahead-menu", "");
    form.append(popup);
    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(true);
    popup.remove();
    const popover = document.createElement("div");
    popover.setAttribute("data-slot", "popover-content");
    form.append(popover);
    popover.append(editor);
    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(true);
    form.prepend(editor);
    expect(fireEvent.keyDown(editor, { key: "Enter", shiftKey: true })).toBe(
      true,
    );
    expect(fireEvent.keyDown(editor, { key: "Enter", isComposing: true })).toBe(
      true,
    );
    fireEvent.compositionStart(editor);
    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(true);
    fireEvent.compositionEnd(editor);
    expect(slot.inspection.composer.submits).toHaveLength(0);
    expect(hostKeydown).toHaveBeenCalledTimes(5);

    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(false);
    expect(hostKeydown).toHaveBeenCalledTimes(5);
    fireEvent.submit(form);
    expect(slot.inspection.composer.submits).toEqual([
      {
        experimental_data: {
          draftKey: expect.any(String),
          identity: expect.objectContaining({ workstreamId: "ws_alpha" }),
        },
      },
    ]);
  },
);

it("places the workstream picker in the host picker row", async () => {
  mount(identityDecision, { component: RootComposerWithPickerRow });
  const picker = await screen.findByRole("button", {
    name: "Workstream: Automatic",
  });
  expect(picker).toBeTruthy();
  expect(picker.getAttribute("data-ws-identity-control")).toBe("");
  expect(screen.getAllByRole("button", { name: /Workstream:/ })).toHaveLength(
    1,
  );
});

it("submits a settled no-workstream preview so ThreadStart does not re-ask", async () => {
  const unsure: Preview = {
    ...identityDecision,
    id: "route-unsure",
    confidence: "low",
    subject: null,
    workstreamId: null,
    title: "Checking priorities",
  };
  const { slot, route } = mount(unsure);
  await typePrompt(slot, "Something multi-topic");
  await waitFor(() => expect(route).toHaveBeenCalledTimes(1));
  expect(
    screen.getByRole("button", { name: "Workstream: Automatic" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  expect(slot.inspection.composer.submits[0]).toEqual({
    experimental_data: {
      draftKey: expect.any(String),
      identity: {
        workstreamId: null,
        proposal: null,
        provenance: "automatic",
        settled: true,
        title: "Checking priorities",
        traceId: "trace-alpha",
      },
    },
  });
});

it("submits a picked No workstream when selecting it", async () => {
  const { slot } = mount(identityDecision);
  await typePrompt(slot, "Some unresolvable request");
  fireEvent.click(
    await screen.findByRole("button", { name: "Workstream: Alpha" }),
  );
  fireEvent.click(await screen.findByRole("option", { name: "No workstream" }));
  await screen.findByRole("button", { name: "Workstream: No workstream" });
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  expect(slot.inspection.composer.submits[0]).toEqual({
    experimental_data: {
      draftKey: expect.any(String),
      identity: {
        workstreamId: null,
        proposal: null,
        provenance: "manual",
      },
    },
  });
});

it("manually selecting a workstream in the picker does not switch the composer project", async () => {
  const { slot } = mount(identityDecision);
  fireEvent.click(
    await screen.findByRole("button", { name: "Workstream: Automatic" }),
  );
  fireEvent.click(await screen.findByRole("option", { name: /Alpha/ }));
  await screen.findByRole("button", { name: "Workstream: Alpha" });
  expect(slot.inspection.composer.selection?.projectId).toBe("project-alpha");
  expect(slot.inspection.composer.selections).toEqual([]);
});

it("submits proposal identity when proposing a new workstream", async () => {
  const proposalDecision: Preview = {
    id: "route-billing",
    traceId: "trace-billing",
    confidence: "high",
    reason: "A new effort",
    subject: "Billing",
    proposal: { name: "Billing", description: "Invoices" },
    title: "Adding invoice billing",
  };
  const { slot } = mount(proposalDecision);
  await typePrompt(slot, "Add invoice billing");
  await screen.findByRole("button", { name: "Workstream: Billing" });
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  expect(slot.inspection.composer.submits[0]).toEqual({
    experimental_data: {
      draftKey: expect.any(String),
      identity: {
        workstreamId: null,
        proposal: { name: "Billing", description: "Invoices" },
        provenance: "automatic",
        settled: true,
        title: "Adding invoice billing",
        traceId: "trace-billing",
      },
    },
  });
});

it("does not render routing controls or intercept submits when inside a dialog", async () => {
  const { slot, route } = mount(identityDecision, {
    component: DialogComposer,
  });
  await typePrompt(slot, "Fix the parser in Alpha");
  expect(screen.queryByRole("button", { name: /Workstream:/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
  expect(slot.inspection.composer.submits[0]).toEqual({
    experimental_data: null,
  });
  expect(route).not.toHaveBeenCalled();
});

it("reports the draft's identity so a plain Enter gets its workstream", async () => {
  const { slot, draftIdentity } = mount(identityDecision);
  await typePrompt(slot, "Fix the parser in Alpha");
  await screen.findByRole("button", { name: "Workstream: Alpha" });
  await waitFor(() =>
    expect(draftIdentity).toHaveBeenLastCalledWith({
      draftKey: expect.any(String),
      text: "Fix the parser in Alpha",
      identity: {
        workstreamId: "ws_alpha",
        proposal: null,
        provenance: "automatic",
        settled: true,
        title: "Alpha parser",
        traceId: "trace-alpha",
      },
    }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Workstream: Alpha" }),
  );
  fireEvent.click(await screen.findByRole("option", { name: "No workstream" }));
  await waitFor(() =>
    expect(draftIdentity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        identity: { workstreamId: null, proposal: null, provenance: "manual" },
      }),
    ),
  );
});

it("seeds the project once on ＋ from explicit default, unanimous threads, or No project", async () => {
  // 1. Explicit default project on workstream
  setComposerPreset({ sectionId: "section-alpha" }, "Alpha");
  const first = mount(identityDecision, {
    groups: { "section-alpha": "ws_alpha" },
  });
  await waitFor(() =>
    expect(first.slot.inspection.composer.selection?.projectId).toBe(
      "project-beta",
    ),
  );
  const field = await screen.findByRole("button", {
    name: "Workstream: Alpha",
  });
  expect(field.dataset.wsAuto).not.toBe("true");
  await typePrompt(first.slot, "Add an example");
  fireEvent.click(screen.getByRole("button", { name: "Host submit" }));
  await waitFor(() =>
    expect(first.slot.inspection.composer.submits).toHaveLength(1),
  );
  expect(first.slot.inspection.composer.submits[0]).toEqual({
    experimental_data: {
      draftKey: expect.any(String),
      identity: {
        workstreamId: null,
        proposal: null,
        provenance: "inherited",
        sectionId: "section-alpha",
      },
    },
  });
  cleanup();
  disposeRoutingModels();

  // 2. No explicit default, unanimous open threads → uses that unanimous project
  setComposerPreset({ workstreamId: "ws_unanimous" }, "Unanimous");
  const second = mount(identityDecision, {
    workstreams: [
      {
        id: "ws_unanimous",
        name: "Unanimous",
        description: "",
        parentId: null,
        aliases: [],
      },
    ],
    unanimousProjects: { ws_unanimous: "project-beta" },
  });
  await waitFor(() =>
    expect(second.slot.inspection.composer.selection?.projectId).toBe(
      "project-beta",
    ),
  );
  cleanup();
  disposeRoutingModels();

  // 3. No explicit default and mixed/no open threads → falls back to No project
  setComposerPreset({ workstreamId: "ws_mixed" }, "Mixed");
  const third = mount(identityDecision, {
    workstreams: [
      {
        id: "ws_mixed",
        name: "Mixed",
        description: "",
        parentId: null,
        aliases: [],
      },
    ],
    unanimousProjects: {},
  });
  await waitFor(() =>
    expect(third.slot.inspection.composer.selection?.projectId).toBe(
      NO_PROJECT,
    ),
  );
  cleanup();
  disposeRoutingModels();

  // 4. Explicit disabled ("No project") overrides unanimous threads → No project
  setComposerPreset({ workstreamId: "ws_disabled" }, "Disabled");
  const fourth = mount(identityDecision, {
    workstreams: [
      {
        id: "ws_disabled",
        name: "Disabled",
        description: "",
        parentId: null,
        aliases: [],
        projectId: null,
        projectSource: "disabled",
      },
    ],
    unanimousProjects: { ws_disabled: "project-beta" },
  });
  await waitFor(() =>
    expect(fourth.slot.inspection.composer.selection?.projectId).toBe(
      NO_PROJECT,
    ),
  );
  cleanup();
  disposeRoutingModels();

  // 5. Global defaultProjectId applies when open threads are mixed/empty, but not when disabled
  setComposerPreset({ workstreamId: "ws_mixed" }, "Mixed");
  const fifth = mount(identityDecision, {
    workstreams: [
      {
        id: "ws_mixed",
        name: "Mixed",
        description: "",
        parentId: null,
        aliases: [],
      },
    ],
    unanimousProjects: {},
    defaultProjectId: "project-beta",
  });
  await waitFor(() =>
    expect(fifth.slot.inspection.composer.selection?.projectId).toBe(
      "project-beta",
    ),
  );
});

it("falls back to No project on ＋ when an explicit project is unavailable", async () => {
  setComposerPreset({ workstreamId: "ws_gone" }, "Gone");
  const { slot } = mount(identityDecision, {
    workstreams: [
      {
        id: "ws_gone",
        name: "Gone",
        description: "",
        parentId: null,
        aliases: [],
        projectId: "project-deleted",
        projectSource: "manual",
      },
    ],
  });
  await waitFor(() =>
    expect(slot.inspection.composer.selection?.projectId).toBe(NO_PROJECT),
  );
});

it("does not overwrite a project the user picks while ＋ lookup is in flight", async () => {
  let release!: () => void;
  setComposerPreset({ workstreamId: "ws_alpha" }, "Alpha");
  const { slot, projectList } = mount(identityDecision, {
    component: ComposerWithProjectPick,
    workstreams: [
      {
        id: "ws_alpha",
        name: "Alpha",
        description: "",
        parentId: null,
        aliases: [],
        projectId: NO_PROJECT,
        projectSource: "disabled",
      },
    ],
  });
  // Hold the first projects list call until after the user picks Beta.
  projectList.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve([
            { id: "project-alpha", name: "Alpha", kind: "directory" },
            { id: "project-beta", name: "Beta", kind: "directory" },
          ]);
      }),
  );
  cleanup();
  setComposerPreset({ workstreamId: "ws_alpha" }, "Alpha");
  const held = renderSlot(
    { component: ComposerWithProjectPick },
    {},
    {
      sdk: {
        projects: {
          list: () =>
            new Promise((resolve) => {
              release = () =>
                resolve([
                  { id: "project-alpha", name: "Alpha", kind: "directory" },
                  { id: "project-beta", name: "Beta", kind: "directory" },
                ]);
            }),
        },
        threads: { get: vi.fn() },
      } as never,
      composer: {
        scope: { kind: "new-thread", projectId: "project-alpha" },
        text: "",
        selection: { projectId: "project-alpha" },
      } as never,
      rpc: {
        prefs: () => ({ prefs: { newWork: { organizeAsYouWrite: true } } }),
        state: () => emptyState(),
        tree: () => ({
          workstreams: [
            {
              id: "ws_alpha",
              name: "Alpha",
              description: "",
              parentId: null,
              aliases: [],
              projectId: null,
              projectSource: "disabled",
            },
          ],
          groups: {},
          assignments: {},
          revision: 1,
          unanimousProjects: {},
        }),
        preview: vi.fn(async () => identityDecision),
        previewCancel: vi.fn(async () => ({ canceled: true })),
        draftIdentity: vi.fn(async () => ({ filed: false })),
      },
    },
  );
  expect(slot).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Pick Beta" }));
  await waitFor(() =>
    expect(held.inspection.composer.selection?.projectId).toBe("project-beta"),
  );
  await act(async () => release());
  expect(held.inspection.composer.selection?.projectId).toBe("project-beta");
});
