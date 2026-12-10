import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import { fakeWorld, isStart, type FakeCompletion } from "./fake-bb.ts";
import type { PullRequestRead } from "../../src/domain/pullRequests.ts";
import { READ_DETAILS } from "../domain/pull-request-read.ts";
import { openDatabase } from "../../src/server/db.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

const url = (n: number) => `https://github.com/acme/shelves/pull/${n}`;
const read = (number: number): PullRequestRead => ({
  number,
  title: `PR ${number}`,
  body: "",
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: `branch-${number}`,
  headRefOid: "aaa",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  mergedAt: null,
  closedAt: null,
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  reviewDecision: null,
  ...READ_DETAILS,
  checks: [],
});

async function setup(
  options: {
    slow?: boolean;
    complete?: FakeCompletion;
    title?: string | null;
    titles?: Record<number, string>;
    readGitHubContext?: (input: {
      hostname: string;
      urls: string[];
    }) => unknown[];
  } = {},
) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  world = await fakeWorld({
    complete: options.complete,
    readPullRequests: async ({ urls }) => {
      if (options.slow) await gate;
      return urls.map((u) => {
        const number = Number(u.split("/").pop());
        return {
          outcome: "found",
          url: u,
          pullRequest: {
            ...read(number),
            title: options.titles?.[number] ?? `PR ${number}`,
          },
        };
      });
    },
    readGitHubContext: options.readGitHubContext,
  });
  const w = world;
  const thread = w.addThread("t_prompt", {
    title: options.title === undefined ? null : options.title,
    status: "active",
    createdAt: Date.now(),
  });
  // Keep workstream settled manually so start asks only for title + PR relevance.
  new WorkstreamStore(openDatabase(w.bb)).assign("t_prompt", null, {
    provenance: "manual",
  });
  const hook = w.harness.registrations.hooks["message.dispatch"]!;
  const dispatch = (text: string, extra: Record<string, unknown> = {}) =>
    hook(
      makeMessageDispatchHookContext({
        thread,
        input: { text },
        initiator: "user",
        senderThreadId: null,
        parentThreadId: null,
        origin: "app",
        attempt: "start-turn",
        experimental_submission: null,
        ...extra,
      } as never),
    );
  const links = async () =>
    (
      (await w.harness.behavior.callRpc("pullRequests", {})) as {
        items: { url: string; links: { threadId: string; source: string }[] }[];
      }
    ).items.map((pr) => [
      pr.url,
      pr.links.map((l) => `${l.threadId}:${l.source}`),
    ]);
  return { w, thread, dispatch, links, release };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

describe("linking pull requests judged relevant by start and turn-end", () => {
  it("links only pull requests the start call selects and skips background mentions", async () => {
    const { w, dispatch, links } = await setup({
      complete: ({ prompt }) => {
        if (isStart(prompt))
          return JSON.stringify({
            title: { verb: "Reviewing", subject: "shelf labels PR" },
            trackPullRequests: ["pr1"],
          });
        return JSON.stringify({
          recap: "Reviewed.",
          state: "complete",
          ask: null,
        });
      },
    });
    const decision = await dispatch(
      `Review ${url(1)} (follows the same pattern as ${url(2)}) and see https://github.com/acme/shelves/issues/3`,
    );
    expect(decision).toMatchObject({ action: "proceed" });
    await vi.waitFor(async () =>
      expect(await links()).toEqual([[url(1), ["t_prompt:prompt"]]]),
    );
    const startCall = w.completions.find((c) => isStart(c.prompt));
    const candidates = startCall?.prompt.match(
      /<pull_request_candidates>\n([\s\S]*?)\n<\/pull_request_candidates>/,
    )?.[1];
    expect(candidates).toContain("[pr1] acme/shelves#1");
    expect(candidates).toContain("[pr2] acme/shelves#2");
    expect(candidates).not.toContain("issues/3");
  });

  it("links nothing when start judges all mentioned PRs irrelevant (such as pasted traces)", async () => {
    const { dispatch, links } = await setup({
      complete: ({ prompt }) => {
        if (isStart(prompt))
          return JSON.stringify({
            title: { verb: "Diagnosing", subject: "split suggestion" },
            trackPullRequests: [],
          });
        return JSON.stringify({
          recap: "Diagnosed.",
          state: "complete",
          ask: null,
        });
      },
    });
    const decision = await dispatch(
      `A Workstreams debug thread.\n\`\`\`text\n- [r1] ${url(1)}\n- [r2] ${url(2)}\n\`\`\``,
    );
    expect(decision).toMatchObject({ action: "proceed" });
    await settle();
    expect(await links()).toEqual([]);
  });

  it("does not wait for GitHub before the message proceeds", async () => {
    const { dispatch, links, release } = await setup({
      slow: true,
      complete: ({ prompt }) => {
        if (isStart(prompt))
          return JSON.stringify({
            title: { verb: "Reviewing", subject: "shelf labels" },
            trackPullRequests: ["pr1"],
          });
        return JSON.stringify({
          recap: "Done.",
          state: "complete",
          ask: null,
        });
      },
    });
    const decision = await dispatch(`Look at ${url(1)}`);
    expect(decision).toMatchObject({ action: "proceed" });
    expect(await links()).toEqual([]);
    release();
    await vi.waitFor(async () =>
      expect(await links()).toEqual([[url(1), ["t_prompt:prompt"]]]),
    );
  });

  it("links pull requests judged relevant by turn-end on follow-up prompts without re-asking about earlier turns", async () => {
    const { w, links } = await setup({
      title: "Working on shelves",
      complete: ({ prompt }) => {
        if (prompt.includes("[pr1] acme/shelves#10"))
          return JSON.stringify({
            recap: "Reviewed PR 10.",
            state: "complete",
            ask: null,
            goal: "Review PR 10.",
            digest: "Reviewed PR 10.",
            title: null,
            trackPullRequests: ["pr1"],
          });
        return JSON.stringify({
          recap: "Done.",
          state: "complete",
          ask: null,
          goal: "Keep working.",
          digest: "Worked on shelves.",
          title: null,
        });
      },
    });
    const current = w.threads.get("t_prompt")!;
    w.threads.set("t_prompt", {
      ...current,
      status: "idle",
      latestAttentionAt: 1000,
      updatedAt: 1000,
    });
    w.converse(
      "t_prompt",
      [`Implement caching using the pattern from ${url(5)}`],
      "Implemented caching.",
    );
    await w.harness.behavior.runCli(["analyze", "t_prompt"]);
    expect(await links()).toEqual([]);

    // Turn 2 asks to review PR 10; turn-end evaluates only the new request.
    w.threads.set("t_prompt", {
      ...w.threads.get("t_prompt")!,
      status: "idle",
      latestAttentionAt: 2000,
      updatedAt: 2000,
    });
    w.converse(
      "t_prompt",
      [
        `Implement caching using the pattern from ${url(5)}`,
        `Now review ${url(10)}`,
      ],
      "Reviewed PR 10.",
    );
    await w.harness.behavior.runCli(["analyze", "t_prompt"]);
    await vi.waitFor(async () =>
      expect(await links()).toEqual([[url(10), ["t_prompt:prompt"]]]),
    );
    const turn2Call = w.completions.at(-1)!;
    const turn2Candidates = turn2Call.prompt.match(
      /<pull_request_candidates>\n([\s\S]*?)\n<\/pull_request_candidates>/,
    )?.[1];
    expect(turn2Candidates).toContain("[pr1] acme/shelves#10");
    expect(turn2Candidates).not.toContain("acme/shelves#5");

    // Turn 3 has no new PR URLs, so turn-end does not include candidates even if PR 10 was unlinked.
    await w.harness.behavior.runCli(["pr", "unlink", url(10)], {
      threadId: "t_prompt",
    });
    expect(await links()).toEqual([]);
    w.threads.set("t_prompt", {
      ...w.threads.get("t_prompt")!,
      status: "idle",
      latestAttentionAt: 3000,
      updatedAt: 3000,
    });
    w.converse(
      "t_prompt",
      [
        `Implement caching using the pattern from ${url(5)}`,
        `Now review ${url(10)}`,
        "Add one more test case",
      ],
      "Added test case.",
    );
    await w.harness.behavior.runCli(["analyze", "t_prompt"]);
    expect(w.completions.at(-1)!.prompt).not.toContain(
      "<pull_request_candidates>",
    );
    expect(await links()).toEqual([]);
  });

  it("links PRs mentioned in the assistant reply, enriches titles from GitHub or tracked PRs, and supplies linked PR context on later turns", async () => {
    const { w, links } = await setup({
      title: "Checking PR #482",
      titles: { 482: "Add batch shelf export commands" },
      readGitHubContext: ({ urls }) =>
        urls.map((u) => ({
          outcome: "found",
          url: u,
          item: {
            kind: "pull-request",
            url: u,
            repository: "acme/shelves",
            number: 482,
            title: "Add batch shelf export commands",
            body: "",
            state: "OPEN",
            labels: [],
          },
        })),
      complete: ({ prompt }) => {
        if (prompt.includes("[pr1] acme/shelves#482"))
          return JSON.stringify({
            recap: "Checked PR status.",
            state: "complete",
            ask: null,
            goal: "Track the batch shelf export CLI PR.",
            digest: "Tracking the batch shelf export CLI PR.",
            title: { verb: "Checking", subject: "shelf export commands" },
            trackPullRequests: ["pr1"],
          });
        return JSON.stringify({
          recap: "Followed up.",
          state: "complete",
          ask: null,
          goal: null,
          digest: null,
          title: null,
        });
      },
    });
    const current = w.threads.get("t_prompt")!;
    w.threads.set("t_prompt", {
      ...current,
      status: "idle",
      latestAttentionAt: 1000,
      updatedAt: 1000,
    });
    w.converse(
      "t_prompt",
      ["check status of shelf export PR thread"],
      `Status of [acme/shelves#482](${url(482)}): 3 lint errors remain.`,
    );
    await w.harness.behavior.runCli(["analyze", "t_prompt"]);
    await vi.waitFor(async () =>
      expect(await links()).toEqual([[url(482), ["t_prompt:prompt"]]]),
    );
    const turn1Prompt = w.completions.at(-1)!.prompt;
    expect(turn1Prompt).toContain(
      `[pr1] acme/shelves#482 (open) — Add batch shelf export commands (${url(482)})`,
    );
    expect(w.githubContextReads).toHaveLength(1);

    // Turn 2: PR #482 is now linked, so turn-end supplies it in <linked_pull_requests> instead of candidates.
    w.threads.set("t_prompt", {
      ...w.threads.get("t_prompt")!,
      status: "idle",
      latestAttentionAt: 2000,
      updatedAt: 2000,
    });
    w.converse(
      "t_prompt",
      ["check status of shelf export PR thread", "did the lint errors clear?"],
      "All checks are now green.",
    );
    await w.harness.behavior.runCli(["analyze", "t_prompt"]);
    const turn2Prompt = w.completions.at(-1)!.prompt;
    expect(turn2Prompt).toContain("<linked_pull_requests>");
    expect(turn2Prompt).toContain(
      "- acme/shelves#482 (open) — Add batch shelf export commands",
    );
    expect(turn2Prompt).not.toContain("<pull_request_candidates>");
  });

  it("resolves shorthand PR #N mentions on start from already-tracked PRs without calling GitHub context", async () => {
    const { w, dispatch, links } = await setup({
      titles: { 482: "Add batch shelf export commands" },
      complete: ({ prompt }) => {
        if (isStart(prompt))
          return JSON.stringify({
            title: { verb: "Checking", subject: "shelf export commands" },
            trackPullRequests: ["pr1"],
          });
        return JSON.stringify({
          recap: "Checked.",
          state: "complete",
          ask: null,
        });
      },
    });
    // Track PR #482 on another thread first.
    w.addThread("t_other", {
      title: "Implementing export CLI",
      status: "idle",
    });
    await w.harness.behavior.runCli(["pr", "track", url(482)], {
      threadId: "t_other",
    });

    const decision = await dispatch("Check status of PR #482");
    expect(decision).toMatchObject({ action: "proceed" });
    await vi.waitFor(async () =>
      expect(await links()).toEqual([
        [url(482), ["t_other:explicit", "t_prompt:prompt"]],
      ]),
    );
    const startCall = w.completions.find((c) => isStart(c.prompt));
    expect(startCall?.prompt).toContain(
      `[pr1] acme/shelves#482 (open) — Add batch shelf export commands (${url(482)})`,
    );
    expect(w.githubContextReads).toHaveLength(0);
  });
});

describe("linking pull requests an update card names", () => {
  it("links the pull request of each update draft, by URL or by repository and number", async () => {
    const { w, links } = await setup({ title: "Review" });
    void w.harness.behavior.callAgentTool(
      "RequestPullRequestApproval",
      {
        pullRequests: [
          {
            action: "update",
            repository: "acme/shelves",
            number: 1,
            url: url(1),
            head: "labels",
            base: "main",
            title: "Add shelf labels",
            body: "",
          },
          {
            action: "update",
            repository: "acme/shelves",
            number: 2,
            head: "racks",
            base: "labels",
            title: "Add rack labels",
            body: "",
          },
        ],
      },
      { threadId: "t_prompt" },
    );
    await vi.waitFor(async () =>
      expect(await links()).toEqual([
        [url(1), ["t_prompt:approval"]],
        [url(2), ["t_prompt:approval"]],
      ]),
    );
  });
});
