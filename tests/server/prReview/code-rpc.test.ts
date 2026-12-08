import { it, expect, vi } from "vitest";
import { fakeWorld } from "../fake-bb.ts";
import { trackedPullRequestSchema } from "../../../src/domain/pullRequests.ts";
import { PullRequestStore } from "../../../src/server/pullRequests/store.ts";
import { threadId, pullRequest, finding } from "./fixtures.ts";
it("reads code on the thread machine and returns cached path comments even when disconnected", async () => {
  const reader = vi.fn((input) => ({
    path: input.path,
    patch: "sample patch",
    files: { old: null, new: "new" },
    threads: [],
    commentable: { LEFT: [], RIGHT: [3] },
    anchor: { status: "current" },
  }));
  const w = await fakeWorld({ readPrReviewCode: reader });
  try {
    w.addThread(threadId);
    w.harness.sdk.stub("environments.get", async () => ({
      id: "env",
      hostId: "machine",
      path: "/work/widgets",
    }));
    const thread = {
      id: "t",
      path: "widget.ts",
      isResolved: true,
      isOutdated: false,
      line: 3,
      commentsCount: 1,
      comments: [
        {
          id: "c",
          author: "sam",
          body: "Existing comment",
          createdAt: null,
          updatedAt: null,
        },
      ],
    };
    const item = trackedPullRequestSchema.parse({
      ...pullRequest,
      id: "p",
      url: "https://github.com/example/widgets/pull/7",
      hostname: "github.com",
      title: "Widgets",
      body: "",
      status: "ready",
      reason: "",
      hostId: "machine",
      links: [],
      checks: [],
      headRefName: "topic",
      baseRefName: "main",
      headRefOid: "bbcdef1",
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      lastSuccessAt: 1,
      error: null,
      closedAt: null,
      mergedAt: null,
      expiresAt: null,
      reviewThreads: [thread, { ...thread, id: "another", path: "other" }],
    });
    new PullRequestStore(w.bb.storage.database()).put(
      { item, failures: 0, nextPollAt: null },
      1,
    );
    const raw = (await w.harness.behavior.callAgentTool(
      "AddPullRequestReviewFinding",
      {
        pullRequest,
        finding: {
          ...finding("one"),
          orientation: {
            ...finding("one").orientation,
            path: "origin",
            line: 9,
          },
        },
      },
      { threadId },
    )) as { content: { text: string }[] };
    const { session } = JSON.parse(raw.content[0]!.text);
    const request = { threadId, session, findingId: "one" };
    const load = () => w.harness.behavior.callRpc("pr_review_code", request);
    expect(await load()).toMatchObject({
      anchor: { status: "current" },
      threads: [{ id: "c", resolved: true }],
    });
    expect(reader).toHaveBeenCalledWith(
      expect.objectContaining({
        headSha: pullRequest.headSha,
        currentHeadSha: "bbcdef1",
        workspacePath: "/work/widgets",
        line: 3,
      }),
      "machine",
    );
    expect(reader.mock.lastCall?.[0]).toMatchObject({
      path: "widget.ts",
      line: 3,
      side: "RIGHT",
    });
    await w.harness.behavior.callRpc("pr_review_save_draft", {
      threadId,
      session,
      decision: {
        findingId: "one",
        decision: "post",
        comment: {
          body: "Move here",
          target: { kind: "line", path: "other", side: "LEFT", line: 17 },
        },
      },
    });
    await load();
    expect(reader.mock.lastCall?.[0]).toMatchObject({
      path: "other",
      side: "LEFT",
      line: 17,
    });
    await w.harness.behavior.callRpc("pr_review_code", {
      ...request,
      path: "trace",
    });
    const peek = reader.mock.lastCall?.[0];
    expect(peek.path).toBe("trace");
    expect(peek).not.toHaveProperty("line");
    expect(peek).not.toHaveProperty("side");
    w.hostStatuses.set("machine", "disconnected");
    expect(await load()).toMatchObject({
      anchor: { status: "unavailable" },
      threads: [{ id: "c" }],
    });
    // 1 pre-review target check on AddPullRequestReviewFinding + 3 pr_review_code reads.
    expect(reader).toHaveBeenCalledTimes(4);
    await expect(
      w.harness.behavior.callRpc("pr_review_code", {
        ...request,
        threadId: "other",
      }),
    ).rejects.toThrow();
  } finally {
    await w.harness.lifecycle.dispose();
  }
});
