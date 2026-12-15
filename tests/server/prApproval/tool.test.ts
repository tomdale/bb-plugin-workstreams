import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestPluginHost } from "../test-host.ts";
import { openDatabase } from "../../../src/server/db.ts";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { registerPrApprovalTool } from "../../../src/server/prApproval/tool.ts";
import {
  PR_APPROVAL_TOOL_NAME,
  prApprovalToolResultSchema,
} from "../../../src/server/prApproval/contracts.ts";
import { deliveredCardId } from "../../../src/domain/deliveredCard.ts";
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

function deliveredPayload(
  store: QuestionStore,
  send: ReturnType<typeof vi.fn>,
  index = 0,
) {
  const sent = send.mock.calls[index]?.[0] as SentInput;
  const text = sent.input[0]?.text ?? "";
  const card = deliveredCardId(text);
  expect(card?.tool).toBe(PR_APPROVAL_TOOL_NAME);
  const record = store.recordById(card!.id);
  expect(record && "kind" in record && record.kind).toBe(
    "pull-request-approval",
  );
  return {
    sent,
    text,
    result: prApprovalToolResultSchema.parse(
      record && "result" in record ? record.result : null,
    ),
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
  it("opens a durable pull-request-approval form without locking the composer and delivers the edited approval payload", async () => {
    const { host, store, send } = setup();
    const raw = (await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_pr" },
    )) as { content: Array<{ type: string; text?: string }> };
    expect(raw.content[0]?.text).toBe(AWAITING_USER_RESULT_TEXT);
    expect(host.harness.pendingInteractions).toHaveLength(0);

    const pending = store.pending("thr_pr")!;
    expect(pending).not.toBeNull();
    expect(pending.recoverable).toBe(true);
    expect(isPrApprovalPayload(pending.payload)).toBe(true);

    await store.answer("thr_pr", pending.id, {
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

    expect(send).toHaveBeenCalledTimes(1);
    const { text, result: parsed } = deliveredPayload(store, send);
    expect(text).toContain("Approved with edits:");
    expect(text).toContain("Add purpose-built pull request approval card");
    expect(text).toContain("Draft: true (Draft)");
    // Unedited body is not echoed in the delivered user message.
    expect(text).not.toContain("Adds a purpose-built PR review card.");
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

    store.attach("thr_pr", "pint_pr", { id: pending.id });
    const history = await store.atInteraction("thr_pr", "pint_pr");
    expect(history && "kind" in history && history.kind).toBe(
      "pull-request-approval",
    );
    expect(history?.status).toBe("answered");
  });

  it("delivers change requests with feedback and attached images", async () => {
    const { host, store, send } = setup();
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
    const pending = store.pending("thr_pr")!;
    await store.answer("thr_pr", pending.id, {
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

    expect(send).toHaveBeenCalledTimes(1);
    const { sent, text, result: parsed } = deliveredPayload(store, send);
    expect(text).toContain("Changes requested");
    expect(text).toContain("Add this screenshot to the Verification section.");
    expect(text).toContain("shot.png");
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

  it("survives plugin reloads without calling requestInput or waking the agent", async () => {
    const send = vi.fn(async (_args: SentInput) => ({}));
    let store!: QuestionStore;
    const plugin = (bb: Parameters<typeof registerPrApprovalTool>[0]) => {
      store = new QuestionStore(openDatabase(bb), bb);
      registerPrApprovalTool(bb, store);
    };
    host = createTestPluginHost({
      pluginId: "workstreams",
      sdk: { threads: { send } },
    });
    plugin(host.bb);

    const raw = (await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_reload" },
    )) as { content: Array<{ type: string; text?: string }> };
    expect(raw.content[0]?.text).toBe(AWAITING_USER_RESULT_TEXT);
    expect(host.harness.pendingInteractions).toHaveLength(0);

    const pending = store.pending("thr_reload")!;
    expect(pending.recoverable).toBe(true);

    host = await host.harness.lifecycle.reload(plugin);
    const afterReload = store.pending("thr_reload");
    expect(afterReload?.id).toBe(pending.id);
    expect(afterReload?.recoverable).toBe(true);
    expect(send).not.toHaveBeenCalled();

    await store.answer("thr_reload", pending.id, {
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
    });
    expect(send).toHaveBeenCalledTimes(1);
    const { text, result: parsed } = deliveredPayload(store, send);
    expect(text).toContain("Approved after reload");
    expect(parsed.decision).toBe("approved");
    expect(parsed.pullRequests[0]?.title).toBe("Approved after reload");
    expect(store.pending("thr_reload")).toBeNull();
  });

  it("answers a durable PR approval via store.answer (inline and Queue paths)", async () => {
    const { host, store, send } = setup();
    await host.harness.behavior.callAgentTool(
      PR_APPROVAL_TOOL_NAME,
      sampleInput,
      { threadId: "thr_queue" },
    );
    const pending = store.pending("thr_queue")!;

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
    expect(send).toHaveBeenCalledTimes(1);
    const { text, result: parsed } = deliveredPayload(store, send);
    expect(text).toContain("Approved as shown:");
    expect(text).not.toContain("Adds a purpose-built PR review card.");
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

    await store.answer("thr_update", pending.id, {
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

    expect(send).toHaveBeenCalledTimes(1);
    const { text, result: parsed } = deliveredPayload(store, send);
    expect(text).toContain("Keep the old bullet too.");
    expect(text).toContain("#42");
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

    await store.answer("thr_evidence", pending.id, {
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
    expect(send).toHaveBeenCalledTimes(1);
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
    await host.harness.behavior.callAgentTool(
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
