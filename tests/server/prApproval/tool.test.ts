import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestPluginHost } from "../test-host.ts";
import { openDatabase } from "../../../src/server/db.ts";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { registerPrApprovalTool } from "../../../src/server/prApproval/tool.ts";
import {
  PR_APPROVAL_RENDERER_ID,
  PR_APPROVAL_TOOL_NAME,
  prApprovalToolResultSchema,
} from "../../../src/server/prApproval/contracts.ts";
import {
  DELIVERED_PR_APPROVAL_PREFIX,
  deliveredPrApprovalResult,
} from "../../../src/server/prApproval/history.ts";
import { isPrApprovalPayload } from "../../../src/server/questions/pending-contracts.ts";

let host: ReturnType<typeof createTestPluginHost> | null = null;
afterEach(async () => {
  await host?.harness.lifecycle.dispose();
  host = null;
});

type SentInput = {
  threadId: string;
  mode: string;
  input: Array<{ type: string; text?: string; url?: string }>;
};

function setup() {
  host = createTestPluginHost({ pluginId: "workstreams" });
  const send = vi.fn(async (_args: SentInput) => ({}));
  host.harness.sdk.stub("threads.send", send);
  const db = openDatabase(host.bb);
  const store = new QuestionStore(db, host.bb);
  registerPrApprovalTool(host.bb, store);
  return { host, db, store, send };
}

async function waitForInteraction(h: ReturnType<typeof createTestPluginHost>) {
  await vi.waitFor(() => expect(h.harness.pendingInteractions).toHaveLength(1));
  return h.harness.pendingInteractions[0]!;
}

function deliveredPayload(send: ReturnType<typeof vi.fn>, index = 0) {
  const sent = send.mock.calls[index]?.[0] as SentInput;
  const text = sent.input[0]?.text ?? "";
  expect(text.startsWith(DELIVERED_PR_APPROVAL_PREFIX)).toBe(true);
  return {
    sent,
    result: prApprovalToolResultSchema.parse(deliveredPrApprovalResult(text)),
  };
}

const sampleInput = {
  pullRequests: [
    {
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/pr-review-card",
      base: "main",
      title: "Add dedicated pull request review card",
      body: "## Summary\n\nAdds a purpose-built PR review card.",
      draft: false,
    },
  ],
};

describe("RequestPullRequestApproval tool and durable store", () => {
  it("opens a pull-request-approval interaction and delivers the edited approval payload", async () => {
    const { host, store, send } = setup();
    const raw = (await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_pr" },
    )) as { content: Array<{ type: string; text?: string }> };
    expect(raw.content[0]?.text).toBe(AWAITING_USER_RESULT_TEXT);

    const interaction = await waitForInteraction(host);
    expect(interaction.rendererId).toBe(PR_APPROVAL_RENDERER_ID);
    const pending = store.pending("thr_pr");
    expect(pending).not.toBeNull();
    expect(pending && isPrApprovalPayload(pending.payload)).toBe(true);

    host.harness.submitInteraction(interaction.id, {
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: "Add purpose-built pull request approval card",
          body: "## Summary\n\nAdds a purpose-built PR review card.",
          draft: true,
        },
      ],
    });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const { result: parsed } = deliveredPayload(send);
    expect(parsed.decision).toBe("approved");
    expect(parsed.edited).toBe(true);
    expect(parsed.pullRequests[0]?.title).toBe(
      "Add purpose-built pull request approval card",
    );
    expect(parsed.pullRequests[0]?.draft).toBe(true);
    expect(parsed.pullRequests[0]?.editedFields).toEqual(["title", "draft"]);
    expect(parsed.pullRequests[0]?.original).toEqual({
      title: "Add dedicated pull request review card",
      draft: false,
    });
    expect(store.pending("thr_pr")).toBeNull();

    store.attach("thr_pr", interaction.id, { id: pending!.id });
    const history = await store.atInteraction("thr_pr", interaction.id);
    expect(history && "kind" in history && history.kind).toBe(
      "pull-request-approval",
    );
    expect(history?.status).toBe("answered");
  });

  it("delivers change requests with feedback and attached images", async () => {
    const { host, send } = setup();
    host.harness.sdk.stub("threads.get", async () => ({
      id: "thr_pr",
      projectId: "proj_target",
    }));
    host.harness.sdk.stub("projects.attachments.read", async () => ({
      bytes: Buffer.from("fake-png"),
      mimeType: "image/png",
      sizeBytes: 8,
    }));
    host.harness.sdk.stub("projects.attachments.upload", async () => ({
      type: "localImage",
      path: "copied/shot.png",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 8,
    }));

    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_pr" },
    );
    const interaction = await waitForInteraction(host);
    host.harness.submitInteraction(interaction.id, {
      kind: "pull-request-approval",
      decision: "changes_requested",
      pullRequests: [
        {
          id: "pr0",
          title: sampleInput.pullRequests[0]!.title,
          body: sampleInput.pullRequests[0]!.body,
          draft: false,
        },
      ],
      feedback: "Add this screenshot to the Verification section.",
      attachments: [
        {
          type: "localImage",
          projectId: "proj_other",
          path: "uploads/shot.png",
          name: "shot.png",
          mimeType: "image/png",
          sizeBytes: 8,
        },
      ],
    });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const { sent, result: parsed } = deliveredPayload(send);
    expect(parsed.decision).toBe("changes_requested");
    expect(parsed.feedback).toBe(
      "Add this screenshot to the Verification section.",
    );
    expect(parsed.attachments?.[0]?.projectId).toBe("proj_target");
    expect(sent.input[1]).toEqual({
      type: "image",
      url: `data:image/png;base64,${Buffer.from("fake-png").toString("base64")}`,
    });
  });

  it("opens requestInput outside the tool call's AsyncLocalStorage and survives plugin reloads without waking the agent", async () => {
    const activeToolCall = new AsyncLocalStorage<{ callId: string }>();
    const send = vi.fn(async (_args: SentInput) => ({}));
    let store!: QuestionStore;
    let seenStoreInsideRequestInput: unknown = "unset";
    const plugin = (bb: Parameters<typeof registerPrApprovalTool>[0]) => {
      store = new QuestionStore(openDatabase(bb), bb);
      registerPrApprovalTool(bb, store);
    };
    host = createTestPluginHost({
      pluginId: "workstreams",
      sdk: { threads: { send } },
    });
    plugin(host.bb);
    const originalRequestInput = host.bb.ui.requestInput.bind(host.bb.ui);
    host.bb.ui.requestInput = ((request, options) => {
      seenStoreInsideRequestInput = activeToolCall.getStore();
      return originalRequestInput(request, options);
    }) as typeof host.bb.ui.requestInput;

    const raw = (await activeToolCall.run({ callId: "call_1" }, () =>
      host!.harness.behavior.callAgentTool(PR_APPROVAL_TOOL_NAME, sampleInput, {
        threadId: "thr_reload",
      }),
    )) as { content: Array<{ type: string; text?: string }> };
    expect(raw.content[0]?.text).toBe(AWAITING_USER_RESULT_TEXT);
    expect(seenStoreInsideRequestInput).toBeUndefined();

    await waitForInteraction(host);
    const pending = store.pending("thr_reload")!;
    expect(pending.recoverable).toBe(false);

    // Reloading the plugin disposes the old generation (interrupting its native
    // waiter with `plugin-disposed`) and activates a new generation on the same
    // database without sending any failure notice to the thread.
    host = await host.harness.lifecycle.reload(plugin);
    const afterReload = store.pending("thr_reload");
    expect(afterReload?.id).toBe(pending.id);
    expect(afterReload?.recoverable).toBe(true);
    expect(send).not.toHaveBeenCalled();

    await store.recover(
      "thr_reload",
      pending.id,
      {
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          {
            id: "pr0",
            title: "Approved after reload",
            body: sampleInput.pullRequests[0]!.body,
            draft: false,
          },
        ],
      },
      false,
    );
    expect(send).toHaveBeenCalledTimes(1);
    const { result: parsed } = deliveredPayload(send);
    expect(parsed.decision).toBe("approved");
    expect(parsed.pullRequests[0]?.title).toBe("Approved after reload");
    expect(store.pending("thr_reload")).toBeNull();
  });

  it("recovers an interrupted PR review by delivering the result as a message", async () => {
    const { host, store, send } = setup();
    let resolveInteraction!: (value: {
      outcome: "cancelled";
      reason: "timeout";
    }) => void;
    host.bb.ui.requestInput = () =>
      new Promise((resolve) => {
        resolveInteraction = resolve;
      });

    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_pr" },
    );
    const pending = store.pending("thr_pr")!;
    expect(pending.recoverable).toBe(false);

    resolveInteraction({ outcome: "cancelled", reason: "timeout" });
    await vi.waitFor(() =>
      expect(store.pending("thr_pr")?.recoverable).toBe(true),
    );
    expect(send).not.toHaveBeenCalled();

    const recoverable = store.pending("thr_pr");
    expect(recoverable?.id).toBe(pending.id);
    expect(recoverable?.recoverable).toBe(true);

    await store.recover(
      "thr_pr",
      pending.id,
      {
        kind: "pull-request-approval",
        decision: "approved",
        pullRequests: [
          {
            id: "pr0",
            title: "Recovered title edit",
            body: sampleInput.pullRequests[0]!.body,
            draft: false,
          },
        ],
      },
      false,
    );

    expect(send).toHaveBeenCalledTimes(1);
    const { sent } = deliveredPayload(send);
    expect(sent.input[0]?.text).toContain("Recovered title edit");
    expect(store.pending("thr_pr")).toBeNull();
  });

  it("answers a live PR review via store.answer (Queue path)", async () => {
    const { host, store, send } = setup();
    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_queue" },
    );
    const interaction = await waitForInteraction(host);
    const pending = store.pending("thr_queue")!;

    host.harness.sdk.stub("threads.interactions.list", async () => [
      {
        id: interaction.id,
        status: "pending",
        origin: {
          kind: "plugin",
          pluginId: "workstreams",
          rendererId: PR_APPROVAL_RENDERER_ID,
        },
        payload: { kind: "plugin", data: { durableId: pending.id } },
      },
    ]);
    host.harness.sdk.stub(
      "threads.interactions.respond",
      async ({ interactionId, value }) => {
        host.harness.submitInteraction(interactionId, value);
        return {};
      },
    );

    await store.answer("thr_queue", pending.id, {
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: sampleInput.pullRequests[0]!.title,
          body: sampleInput.pullRequests[0]!.body,
          draft: false,
        },
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const { result: parsed } = deliveredPayload(send);
    expect(parsed.decision).toBe("approved");
    expect(parsed.edited).toBe(false);
  });

  it("enriches update PRs with existing GitHub snapshot and maps feedbackPrId to feedbackTarget", async () => {
    host = createTestPluginHost({ pluginId: "workstreams" });
    const send = vi.fn(async (_args: SentInput) => ({}));
    host.harness.sdk.stub("threads.send", send);
    const db = openDatabase(host.bb);
    const store = new QuestionStore(db, host.bb);
    registerPrApprovalTool(host.bb, store, async () => ({
      title: "Current GitHub title",
      body: "Current GitHub body",
      draft: true,
    }));

    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      {
        pullRequests: [
          {
            action: "update",
            repository: "tomdale/bb-plugin-workstreams",
            head: "tomdale/fix-scroll",
            base: "main",
            number: 42,
            title: "Proposed updated title",
            body: "Proposed updated body",
          },
        ],
      },
      { threadId: "thr_update" },
    );

    const interaction = await waitForInteraction(host);
    const pending = store.pending("thr_update")!;
    expect(isPrApprovalPayload(pending.payload)).toBe(true);
    if (isPrApprovalPayload(pending.payload)) {
      expect(pending.payload.pullRequests[0]?.existing).toEqual({
        title: "Current GitHub title",
        body: "Current GitHub body",
        draft: true,
      });
      // Seeded from existing.draft when agent omitted draft on update.
      expect(pending.payload.pullRequests[0]?.draft).toBe(true);
    }

    host.harness.submitInteraction(interaction.id, {
      kind: "pull-request-approval",
      decision: "changes_requested",
      feedback: "Keep the old bullet too.",
      feedbackPrId: "pr0",
      pullRequests: [
        {
          id: "pr0",
          title: "Proposed updated title",
          body: "Proposed updated body",
          draft: false,
        },
      ],
    });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const { result: parsed } = deliveredPayload(send);
    expect(parsed.decision).toBe("changes_requested");
    expect(parsed.feedbackTarget).toEqual({
      id: "pr0",
      repository: "tomdale/bb-plugin-workstreams",
      head: "tomdale/fix-scroll",
      title: "Proposed updated title",
      number: 42,
    });
    expect(parsed.pullRequests[0]?.editedFields).toEqual(["draft"]);
  });

  it("enriches PRs with branch code evidence without overwriting agent-supplied fields", async () => {
    host = createTestPluginHost({ pluginId: "workstreams" });
    const send = vi.fn(async (_args: SentInput) => ({}));
    host.harness.sdk.stub("threads.send", send);
    const db = openDatabase(host.bb);
    const store = new QuestionStore(db, host.bb);
    registerPrApprovalTool(host.bb, store, undefined, async () => ({
      commits: [{ sha: "1234abc", subject: "from git checkout" }],
      stats: { filesChanged: 2, additions: 40, deletions: 5, totalCommits: 1 },
      files: [
        { path: "src/a.ts", additions: 40, deletions: 5, status: "modified" },
      ],
      pushed: false,
    }));

    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      {
        pullRequests: [
          {
            ...sampleInput.pullRequests[0]!,
            commits: [{ sha: "aaaa111", subject: "explicit agent commit" }],
          },
        ],
      },
      { threadId: "thr_evidence" },
    );

    const interaction = await waitForInteraction(host);
    const pending = store.pending("thr_evidence")!;
    expect(isPrApprovalPayload(pending.payload)).toBe(true);
    if (isPrApprovalPayload(pending.payload)) {
      const pr = pending.payload.pullRequests[0]!;
      expect(pr.commits).toEqual([
        { sha: "aaaa111", subject: "explicit agent commit" },
      ]);
      expect(pr.stats).toEqual({
        filesChanged: 2,
        additions: 40,
        deletions: 5,
        totalCommits: 1,
      });
      expect(pr.files).toEqual([
        { path: "src/a.ts", additions: 40, deletions: 5, status: "modified" },
      ]);
      expect(pr.pushed).toBe(false);
    }

    host.harness.submitInteraction(interaction.id, {
      kind: "pull-request-approval",
      decision: "approved",
      pullRequests: [
        {
          id: "pr0",
          title: sampleInput.pullRequests[0]!.title,
          body: sampleInput.pullRequests[0]!.body,
          draft: false,
        },
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });
});

describe("RequestPullRequestApproval update links", () => {
  it("tells the server which existing pull requests an update card names", async () => {
    host = createTestPluginHost({ pluginId: "workstreams" });
    const notices: [string, string[]][] = [];
    registerPrApprovalTool(
      host.bb,
      new QuestionStore(openDatabase(host.bb), host.bb),
      undefined,
      undefined,
      (threadId, urls) => notices.push([threadId, urls]),
    );
    const update = (extra: Record<string, unknown>) => ({
      ...sampleInput.pullRequests[0]!,
      action: "update",
      ...extra,
    });
    void host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      {
        pullRequests: [
          update({
            number: 12,
            url: "https://github.com/tomdale/bb-plugin-workstreams/pull/12",
          }),
          update({ number: 13, head: "tomdale/next" }),
          { ...sampleInput.pullRequests[0]!, head: "tomdale/new" },
        ],
      },
      { threadId: "thr_pr" },
    );
    await waitForInteraction(host);
    expect(notices).toEqual([
      [
        "thr_pr",
        [
          "https://github.com/tomdale/bb-plugin-workstreams/pull/12",
          "https://github.com/tomdale/bb-plugin-workstreams/pull/13",
        ],
      ],
    ]);
  });
});
