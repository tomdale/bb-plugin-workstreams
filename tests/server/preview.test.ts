import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../src/server/db.ts";
import { summarize, type Inference } from "../../src/server/model.ts";
import { ComposerPreview } from "../../src/server/preview.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { createTestPluginHost } from "./test-host.ts";

const hosts: ReturnType<typeof createTestPluginHost>[] = [];

function createPreviewHarness(answer: {
  title: string | null;
  workstream: {
    workstreamId: string | null;
    proposed: {
      name: string;
      description: string;
      parentId: string | null;
    } | null;
    scopeShift: boolean;
  } | null;
}) {
  const host = createTestPluginHost({ pluginId: `preview-${hosts.length}` });
  hosts.push(host);
  host.harness.sdk.stub("projects.list", async () => []);
  const db = openDatabase(host.bb);
  const workstreamStore = new WorkstreamStore(db);
  const inference = {
    run: async () => ({
      value: answer,
      traceId: "trace-1",
    }),
  } as unknown as Inference;
  const previewer = new ComposerPreview({
    sdk: () => host.bb.sdk,
    workstreamStore,
    workstreamChoice: {
      draft: (project) => ({
        project,
        draft: true,
        checkout: null,
        workstreams: workstreamStore.list(),
        counts: {},
        hints: [],
        current: null,
      }),
    },
    inference,
    model: async () => ({ kind: "gateway", model: "test/fast" }),
  });
  return { workstreamStore, previewer };
}

afterEach(async () => {
  await Promise.all(
    hosts.splice(0).map((host) => host.harness.lifecycle.dispose()),
  );
});

describe("ComposerPreview", () => {
  it("routes a child proposal under a thread-holding workstream to that parent", async () => {
    const proposed = {
      name: "Read Aloud",
      description: "Audio narration for Harbor Guide pages.",
      parentId: "",
    };
    const { workstreamStore, previewer } = createPreviewHarness({
      title: "Adding read aloud feature",
      workstream: {
        workstreamId: null,
        proposed,
        scopeShift: false,
      },
    });
    const guide = workstreamStore.create("Harbor Guide", "Documentation book");
    workstreamStore.assign("t-existing", guide.id, { provenance: "automatic" });
    proposed.parentId = guide.id;

    const notes: string[] = [];
    const result = await previewer.preview("Add read aloud to Harbor Guide", {
      explain: (note) => notes.push(note),
    });

    expect(result).toMatchObject({
      subject: "Harbor Guide",
      workstreamId: guide.id,
      proposal: null,
      confidence: "medium",
      title: "Adding read aloud feature",
    });
    expect(notes).toContain(
      'The start call proposed "Harbor Guide › Read Aloud", whose parent holds threads, so the draft routes to "Harbor Guide".',
    );
  });

  it("shows the parent path when proposing a new workstream inside a group", async () => {
    const proposed = {
      name: "Read Aloud",
      description: "Audio narration capability.",
      parentId: "",
    };
    const { workstreamStore, previewer } = createPreviewHarness({
      title: "Adding read aloud feature",
      workstream: {
        workstreamId: null,
        proposed,
        scopeShift: false,
      },
    });
    const group = workstreamStore.create("Harbor", "Core platform");
    workstreamStore.create("Sidebar", "Sidebar views", group.id);
    proposed.parentId = group.id;

    const result = await previewer.preview("Add read aloud to Harbor");

    expect(result).toMatchObject({
      subject: "Harbor › Read Aloud",
      workstreamId: null,
      proposal: proposed,
      confidence: "medium",
    });
  });

  it("shows the parent path when proposing a child under an empty top-level workstream", async () => {
    const proposed = {
      name: "Read Aloud",
      description: "Audio narration for Harbor Guide.",
      parentId: "",
    };
    const { workstreamStore, previewer } = createPreviewHarness({
      title: "Adding read aloud feature",
      workstream: {
        workstreamId: null,
        proposed,
        scopeShift: false,
      },
    });
    const guide = workstreamStore.create("Harbor Guide", "Documentation book");
    proposed.parentId = guide.id;

    const result = await previewer.preview("Add read aloud to Harbor Guide");

    expect(result).toMatchObject({
      subject: "Harbor Guide › Read Aloud",
      workstreamId: null,
      proposal: proposed,
      confidence: "medium",
    });
  });

  it("shows the bare name for a top-level proposal", async () => {
    const proposed = {
      name: "Atlas",
      description: "Standalone mapping utility.",
      parentId: null,
    };
    const { previewer } = createPreviewHarness({
      title: "Starting Atlas app",
      workstream: {
        workstreamId: null,
        proposed,
        scopeShift: false,
      },
    });

    const result = await previewer.preview("Start the Atlas mapping app");

    expect(result).toMatchObject({
      subject: "Atlas",
      workstreamId: null,
      proposal: proposed,
      confidence: "medium",
    });
  });
});

describe("summarize workstream paths", () => {
  const workstreams = [
    {
      id: "guide",
      name: "Harbor Guide",
      description: null,
      parentId: null,
      aliases: [],
    },
    {
      id: "platform",
      name: "Harbor",
      description: null,
      parentId: null,
      aliases: [],
    },
    {
      id: "sidebar",
      name: "Sidebar",
      description: null,
      parentId: "platform",
      aliases: [],
    },
  ];

  it("includes parent paths on proposed child workstreams and nested choices", () => {
    expect(
      summarize(
        "start",
        {
          title: "Adding read aloud feature",
          workstream: {
            workstreamId: null,
            proposed: {
              name: "Read Aloud",
              description: "Audio narration.",
              parentId: "guide",
            },
            scopeShift: false,
          },
        },
        { choice: { workstreams } },
      ),
    ).toBe(
      "title “Adding read aloud feature” · new workstream Harbor Guide › Read Aloud",
    );

    expect(
      summarize(
        "workstream-choice",
        {
          workstreamId: "sidebar",
          proposed: null,
          scopeShift: false,
        },
        { workstreams },
      ),
    ).toBe("Harbor › Sidebar");

    expect(
      summarize(
        "turn-end",
        {
          status: { state: "complete" },
          title: null,
          goal: null,
          workstream: {
            workstreamId: null,
            proposed: {
              name: "Read Aloud",
              description: "Audio narration.",
              parentId: "guide",
            },
            scopeShift: true,
          },
        },
        { choice: { workstreams } },
      ),
    ).toBe("complete · new workstream Harbor Guide › Read Aloud (scope shift)");
  });

  it("keeps top-level proposals and unknown parent IDs readable", () => {
    expect(
      summarize(
        "workstream-choice",
        {
          workstreamId: null,
          proposed: {
            name: "Atlas",
            description: "Standalone tool.",
            parentId: null,
          },
          scopeShift: false,
        },
        { workstreams },
      ),
    ).toBe("new workstream Atlas");

    expect(
      summarize(
        "workstream-choice",
        {
          workstreamId: null,
          proposed: {
            name: "Read Aloud",
            description: "Audio narration.",
            parentId: "missing",
          },
          scopeShift: false,
        },
        { workstreams },
      ),
    ).toBe("new workstream Read Aloud");
  });
});
