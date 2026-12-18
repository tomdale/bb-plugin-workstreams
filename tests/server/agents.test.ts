import { afterEach, describe, expect, it } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { fakeWorld } from "./fake-bb.ts";
import { WORKER_THREAD_MARKER } from "../../src/domain/worker.ts";
import { RECAP_INSTRUCTIONS, recapToolSchema } from "../../src/domain/recap.ts";
import { QUESTION_INSTRUCTIONS } from "../../src/server/questions/tool-definition.ts";
import { AWAITING_USER_RESULT_TEXT } from "../../src/server/questions/store.ts";
import { PR_APPROVAL_INSTRUCTIONS } from "../../src/server/prApproval/tool-definition.ts";
import { PR_APPROVAL_TOOL_NAME } from "../../src/server/prApproval/contracts.ts";
import {
  PR_REVIEW_ADD_FINDING_INSTRUCTIONS,
  PR_REVIEW_APPROVAL_INSTRUCTIONS,
} from "../../src/server/prReview/tool-definition.ts";
import { REVIEW_TRIAGE_INSTRUCTIONS } from "../../src/server/reviewTriage/tool-definition.ts";
import { REVIEW_TRIAGE_TOOL_NAME } from "../../src/server/reviewTriage/contracts.ts";
import {
  WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS,
  WATCH_PULL_REQUEST_INSTRUCTIONS,
} from "../../src/server/prWatch/tool.ts";
import { RESPONSE_INSTRUCTIONS } from "../../src/domain/postTurn/instructions.ts";
import { WORKSTREAMS_TODO_INSTRUCTIONS } from "../../src/server/todos/tool.ts";

/**
 * bb's cap on each instruction contribution, in characters: it cuts longer
 * `configure` and `contributeInstructions` output at this length, and
 * rejects a tool whose registered instructions are longer
 * (apps/server/src/services/threads/thread-runtime-config.ts and
 * packages/plugin-sdk/src/internal/host-policy.ts in bb).
 */
const BB_INSTRUCTIONS_MAX_CHARS = 4096;

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

describe("next-action instruction contract", () => {
  it.each([["recap tool", RECAP_INSTRUCTIONS]])(
    "requires optional follow-ups after completed work in the %s",
    (_, text) => {
      expect(text).toMatch(/required on complete/);
      expect(text).toMatch(
        /omit only when no concrete follow-up exists \(rare, even on factual answers\)/,
      );
      expect(text).toMatch(
        /a gap, limit, or natural next step an answer surfaces/,
      );
      expect(text).toMatch(
        /a short factual answer states the answer itself and omits latest, review, and links\./,
      );
      expect(text).toMatch(/a PR unopened, unmerged, or awaiting review/);
      expect(text).toMatch(/a result only the user can check/);
      expect(text).toMatch(/a decision they still own/);
      expect(text).toMatch(/an optional improvement or unauthorized change/);
      expect(text).toMatch(/not blocking approval|never requests approval/);
      expect(text).toMatch(/automatic execution|or executes/);
      expect(text).toContain("Do authorized continuations yourself");
      expect(text).toMatch(
        /unauthorized action (is a Next item|belongs here), not (in )?a question card/,
      );
    },
  );
  it.each([["recap tool", RECAP_INSTRUCTIONS]])(
    "treats a route as complete in the %s",
    (_, text) => {
      expect(text).toContain(
        "a route that leaves the destination owning follow-up is complete",
      );
      expect(text).toContain("how the destination reports back");
    },
  );
  it("states the same Next requirement in the recap field schema", () => {
    const description = recapToolSchema.shape.next.description ?? "";
    expect(description).toContain(
      "omitting only when no concrete follow-up exists (rare, even on factual answers)",
    );
    expect(description).toContain(
      "a gap, limit, or natural next step the answer surfaces",
    );
    expect(description).toContain("how the destination reports back");
  });
  it("carries its Next example in the tool instructions alone", () => {
    expect(RECAP_INSTRUCTIONS).toMatch(/"next":\[/);
  });
  it("keeps results and Next out of a waiting recap", () => {
    expect(RECAP_INSTRUCTIONS).toContain(
      "Omit latest, review, links, and next.",
    );
  });
  it("tells agents that user chat messages close open cards", () => {
    expect(QUESTION_INSTRUCTIONS).toMatch(
      /user message in chat closes an open card/i,
    );
    expect(QUESTION_INSTRUCTIONS).toMatch(/reopen the card/i);
    expect(RECAP_INSTRUCTIONS).toMatch(
      /user chat message closes any earlier card/i,
    );
    expect(RECAP_INSTRUCTIONS).toMatch(
      /call WorkstreamsRecap unless this turn opens a card/i,
    );
    expect(AWAITING_USER_RESULT_TEXT).toMatch(
      /user message in chat closes this card/i,
    );
    expect(AWAITING_USER_RESULT_TEXT).toMatch(/in this turn/i);
  });
});

describe("configure", () => {
  async function setup() {
    world = await fakeWorld();
    const w = world;
    const alpha = w.addSection("Alpha");
    w.addThread("task", { sectionId: alpha.id, title: "Fix tabs" });
    w.addThread("kid", { parentThreadId: "task", title: "Write test" });
    await w.harness.behavior.callRpc("refresh", null);
    return w;
  }
  const resolve = (
    w: World,
    thread: { id: string; parentThreadId?: string | null },
    extra: Parameters<typeof makePluginAgentConfigurationContext>[0] = {},
  ) =>
    w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        ...extra,
        thread: { parentThreadId: null, ...thread, ...extra.thread },
      }),
    );
  /** Everything the session's agent reads: tool instructions, then `configure`'s. */
  const delivered = (resolved: Awaited<ReturnType<typeof resolve>>) =>
    [...resolved.tools.map((tool) => tool.instructions), resolved.instructions]
      .filter((text): text is string => text !== null)
      .join("\n\n");

  it("configures tools independently of thread hierarchy and workstream choice", async () => {
    const w = await setup();
    const task = await resolve(w, { id: "task" });
    expect(task.instructions).not.toContain("Alpha");
    expect(task.instructions).not.toContain("task thread");
    expect(task.instructions).not.toContain("bb workstreams handoff");
    expect(task.instructions).not.toContain("wf task new");
    expect(task.instructions).toContain(
      "Always track PRs you open or work on while open",
    );
    expect(task.instructions).toContain("bb workstreams pr track <url>");
    expect(task.instructions).toContain("bb workstreams pr list --json");
    expect(task.instructions).toContain("bb workstreams pr unlink <url>");
    expect(task.tools.map((tool) => tool.name)).toEqual([
      "WorkstreamsRecap",
      "AskUserQuestion",
      PR_APPROVAL_TOOL_NAME,
      "AddPullRequestReviewFinding",
      "RequestPullRequestReviewApproval",
      REVIEW_TRIAGE_TOOL_NAME,
      "WatchPullRequest",
    ]);
    expect(delivered(task)).toContain(RECAP_INSTRUCTIONS);
    expect(delivered(task)).not.toContain(WORKSTREAMS_TODO_INSTRUCTIONS);
    expect(delivered(task)).toContain(PR_APPROVAL_INSTRUCTIONS);
    expect(delivered(task)).toContain(PR_REVIEW_ADD_FINDING_INSTRUCTIONS);
    expect(delivered(task)).toContain(PR_REVIEW_APPROVAL_INSTRUCTIONS);
    expect(delivered(task)).toContain(REVIEW_TRIAGE_INSTRUCTIONS);
    expect(REVIEW_TRIAGE_INSTRUCTIONS.length).toBeLessThanOrEqual(
      BB_INSTRUCTIONS_MAX_CHARS,
    );
    expect(REVIEW_TRIAGE_INSTRUCTIONS).toMatch(
      /one or more incoming GitHub pull request review comments or threads/i,
    );
    expect(REVIEW_TRIAGE_INSTRUCTIONS).toMatch(
      /single thread awaiting reply-and-resolve approval/i,
    );
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS.length).toBeLessThanOrEqual(
      BB_INSTRUCTIONS_MAX_CHARS,
    );
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS).toMatch(
      /use RequestReviewTriage for any incoming PR review comment or thread/i,
    );
    expect(PR_REVIEW_APPROVAL_INSTRUCTIONS).toMatch(
      /open the pull request review card by default/i,
    );
    expect(PR_REVIEW_APPROVAL_INSTRUCTIONS).toContain("findings: []");
    expect(PR_REVIEW_APPROVAL_INSTRUCTIONS).toMatch(
      /do not reopen RequestPullRequestReviewApproval as a fresh review/i,
    );
    expect(PR_REVIEW_APPROVAL_INSTRUCTIONS).toMatch(
      /pass that previous session ID when reopening/i,
    );
    expect(delivered(task)).toContain(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS);
    expect(delivered(task)).toContain(WATCH_PULL_REQUEST_INSTRUCTIONS);
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain(
      "creates, contributes to",
    );
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain("checks_failed");
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain(
      "Reviews without approval (COMMENT, REQUEST_CHANGES): always watch re_review_needed, state_changed",
    );
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain(
      "APPROVE: re_review_needed only with archiveOnClose: true, archiveOnTimeout: true",
    );
    expect(PR_REVIEW_APPROVAL_INSTRUCTIONS).toContain(
      "APPROVE: re_review_needed only with archiveOnClose: true and archiveOnTimeout: true",
    );
    expect(PR_APPROVAL_INSTRUCTIONS).toContain("WatchPullRequest");
    expect(REVIEW_TRIAGE_INSTRUCTIONS).toContain("WatchPullRequest");
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain(
      "Leave unrelated PRs unwatched",
    );
    expect(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS).toContain(
      "offer to watch blocking external PRs in Next",
    );
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS).toMatch(
      /stays active.*do not re-arm/i,
    );
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS).toMatch(/Check CI/);
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS).toMatch(
      /do not reopen a fresh review card/i,
    );
    expect(WATCH_PULL_REQUEST_INSTRUCTIONS).toMatch(
      /resolve addressed threads/i,
    );
    expect(RECAP_INSTRUCTIONS).toContain("WatchPullRequest");
    const kid = await resolve(w, { id: "kid", parentThreadId: "task" });
    expect(delivered(kid)).toEqual(delivered(task));
    expect(kid.tools.map((tool) => tool.name)).toEqual(
      task.tools.map((tool) => tool.name),
    );
  });

  it("keeps worker threads out of recap enrollment and role instructions", async () => {
    const w = await setup();
    const worker = await resolve(
      w,
      { id: "worker" },
      {
        pluginMetadata: {
          [WORKER_THREAD_MARKER.key]: WORKER_THREAD_MARKER.value,
          kind: "task",
          filedSectionId: w.sections[0]!.id,
          filedAt: Date.now(),
        },
      },
    );
    expect(worker.instructions).toBeNull();
    expect(worker.tools).toEqual([]);
    expect(
      w.bb.storage
        .database()
        .prepare("SELECT thread_id FROM ws_agent_recap WHERE thread_id = ?")
        .get("worker"),
    ).toBeUndefined();

    const normal = await resolve(w, { id: "ordinary" });
    expect(normal.tools.map((tool) => tool.name)).toEqual([
      "WorkstreamsRecap",
      "AskUserQuestion",
      PR_APPROVAL_TOOL_NAME,
      "AddPullRequestReviewFinding",
      "RequestPullRequestReviewApproval",
      REVIEW_TRIAGE_TOOL_NAME,
      "WatchPullRequest",
    ]);
    expect(delivered(normal)).toContain(RECAP_INSTRUCTIONS);
  });

  it("stays out of side chats, and gives unknown threads only the recap", async () => {
    const w = await setup();
    const side = await resolve(
      w,
      { id: "task" },
      {
        origin: { kind: "fork", pluginId: "side-chat" },
      },
    );
    // Side chats can still ask questions, but get no role or recap.
    expect(delivered(side)).not.toContain("WorkstreamsRecap");
    expect(delivered(side)).not.toContain("bb workstreams pr track");
    expect(side.tools.map((tool) => tool.name)).toEqual(["AskUserQuestion"]);
    // A thread with no role yet still ends its turns with a recap.
    const unknown = await resolve(w, { id: "hidden-helper" });
    expect(delivered(unknown)).toContain("bb workstreams pr track");
    expect(delivered(unknown)).toContain("WorkstreamsRecap");
    expect(delivered(unknown)).toContain(RECAP_INSTRUCTIONS);
  });

  it("configures unseen threads independently of role metadata freshness", async () => {
    const w = await setup();
    const fresh = await resolve(
      w,
      { id: "brand-new" },
      {
        pluginMetadata: {
          kind: "task",
          filedSectionId: w.sections[0]!.id,
          filedAt: Date.now(),
        },
      },
    );
    expect(fresh.instructions).not.toContain("Alpha");
    expect(delivered(fresh)).toContain(RECAP_INSTRUCTIONS);
    const copy = await resolve(
      w,
      { id: "hidden-fork" },
      {
        pluginMetadata: {
          kind: "task",
          filedSectionId: w.sections[0]!.id,
          filedAt: Date.now() - 60 * 60_000,
        },
      },
    );
    expect(delivered(copy)).toEqual(delivered(fresh));
    expect(copy.tools.map((tool) => tool.name)).toEqual(
      fresh.tools.map((tool) => tool.name),
    );
  });

  it("omits default PR-watch instructions when pullRequests.watchByDefault is off", async () => {
    const w = await setup();
    const enabled = await resolve(w, { id: "task" });
    expect(enabled.instructions).toContain(
      WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS,
    );
    await w.harness.behavior.callRpc("setPrefs", {
      patch: { pullRequests: { watchByDefault: false } },
    });
    const disabled = await resolve(w, { id: "task" });
    expect(delivered(disabled)).not.toContain(
      WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS,
    );
    expect(delivered(disabled)).not.toContain("watch it by default");
    expect(disabled.tools.map((tool) => tool.name)).toContain(
      "WatchPullRequest",
    );
    await w.harness.behavior.callRpc("setPrefs", {
      patch: { pullRequests: { watchByDefault: true } },
    });
    expect((await resolve(w, { id: "task" })).instructions).toContain(
      WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS,
    );
  });

  it("gives non-side-chat threads WorkstreamsTodo only while experimental todos is on", async () => {
    const w = await setup();
    const before = await resolve(w, { id: "task" });
    expect(before.tools.map((tool) => tool.name)).not.toContain(
      "WorkstreamsTodo",
    );
    expect(delivered(before)).not.toContain(WORKSTREAMS_TODO_INSTRUCTIONS);

    await w.harness.behavior.callRpc("setPrefs", {
      patch: { todos: { enabled: true } },
    });
    const enabled = await resolve(w, { id: "task" });
    expect(enabled.tools.map((tool) => tool.name)).toContain("WorkstreamsTodo");
    expect(delivered(enabled)).toContain(WORKSTREAMS_TODO_INSTRUCTIONS);

    const side = await resolve(
      w,
      { id: "task" },
      { origin: { kind: "fork", pluginId: "side-chat" } },
    );
    expect(side.tools.map((tool) => tool.name)).not.toContain(
      "WorkstreamsTodo",
    );
    expect(delivered(side)).not.toContain(WORKSTREAMS_TODO_INSTRUCTIONS);

    await w.harness.behavior.callRpc("setPrefs", {
      patch: { todos: { enabled: false } },
    });
    const disabled = await resolve(w, { id: "task" });
    expect(disabled.tools.map((tool) => tool.name)).not.toContain(
      "WorkstreamsTodo",
    );
    expect(delivered(disabled)).not.toContain(WORKSTREAMS_TODO_INSTRUCTIONS);
  });

  it("scopes the writing skill, live recap and tool feedback to thread authors", async () => {
    const w = await setup();
    const rpc = w.harness.behavior;
    const patch = (mode: string) =>
      rpc.callRpc("setPresentationPrefs", { patch: { enabled: true, mode } });
    await patch("thread");
    const task = await resolve(w, { id: "task" });
    expect(task.skills).toEqual(["workstreams-response"]);
    expect(task.instructions).toContain("Thread agent mode");
    expect(task.instructions).toContain("ws-checks");
    expect(task.instructions).not.toContain(RESPONSE_INSTRUCTIONS);
    expect(task.instructions!.length).toBeLessThanOrEqual(
      BB_INSTRUCTIONS_MAX_CHARS,
    );
    expect(
      (await resolve(w, { id: "kid", parentThreadId: "task" })).skills,
    ).toEqual([]);
    expect(
      (
        await resolve(
          w,
          { id: "side" },
          { origin: { kind: "fork", pluginId: "side-chat" } },
        )
      ).skills,
    ).toEqual([]);
    w.turn("task");
    const report = () =>
      rpc.callAgentTool(
        "WorkstreamsRecap",
        {
          state: "complete",
          headline: "Updated the calendar",
          latest: ["Two tests timed out"],
        },
        { threadId: "task" },
      );
    expect(JSON.stringify(await report())).toContain(
      "Keep failed runs visible",
    );
    expect(await rpc.callRpc("state", null)).toMatchObject({
      recaps: { task: { live: true } },
    });
    await patch("presenter");
    expect(JSON.stringify(await report())).not.toContain(
      "Keep failed runs visible",
    );
    expect((await resolve(w, { id: "task" })).skills).toEqual([]);
  });

  it("gives top-level threads the plain response contract while Enhanced responses is on", async () => {
    const w = await setup();
    const before = await resolve(w, { id: "task" });
    expect(before.instructions).not.toContain(RESPONSE_INSTRUCTIONS);
    await w.harness.behavior.callRpc("setPresentationPrefs", {
      patch: { enabled: true },
    });
    const root = await resolve(w, { id: "task" });
    expect(root.instructions).toContain(RESPONSE_INSTRUCTIONS);
    expect(root.tools.map((tool) => tool.name)).toEqual([
      "WorkstreamsRecap",
      "AskUserQuestion",
      PR_APPROVAL_TOOL_NAME,
      "AddPullRequestReviewFinding",
      "RequestPullRequestReviewApproval",
      REVIEW_TRIAGE_TOOL_NAME,
      "WatchPullRequest",
    ]);
    // Recap and question guidance are unchanged.
    expect(delivered(root)).toContain(RECAP_INSTRUCTIONS);
    expect(delivered(root)).toContain(QUESTION_INSTRUCTIONS);
    expect(root.instructions!.length).toBeLessThanOrEqual(
      BB_INSTRUCTIONS_MAX_CHARS,
    );
    // Child threads and side chats keep the contract they had.
    const kid = await resolve(w, { id: "kid", parentThreadId: "task" });
    expect(kid.instructions).toEqual(before.instructions);
    const side = await resolve(
      w,
      { id: "task" },
      { origin: { kind: "fork", pluginId: "side-chat" } },
    );
    expect(side.instructions).not.toContain(RESPONSE_INSTRUCTIONS);
    await w.harness.behavior.callRpc("setPresentationPrefs", {
      patch: { enabled: false },
    });
    expect((await resolve(w, { id: "task" })).instructions).toEqual(
      before.instructions,
    );
  });

  it.each([
    ["a task thread", {}],
    ["a task thread with Todos", { todos: true }],
    ["a provider with its own question tool", { nativeQuestions: true }],
    ["a side chat", { sideChat: true }],
    ["a task thread with Enhanced responses", { presenting: "presenter" }],
    ["a task thread in Thread agent mode", { presenting: "thread" }],
    [
      "a native-questions thread in Thread agent mode",
      { nativeQuestions: true, presenting: "thread" },
    ],
    ["a task thread with no recap", { noRecap: true }],
  ] as const)(
    "keeps each instruction contribution within bb's limit for %s",
    async (
      _,
      options: {
        nativeQuestions?: boolean;
        sideChat?: boolean;
        presenting?: "presenter" | "thread";
        noRecap?: boolean;
        todos?: boolean;
      },
    ) => {
      const w = await setup();
      if (options.noRecap)
        await w.harness.behavior.callRpc("setRecapPrefs", {
          patch: { required: false },
        });
      if (options.presenting)
        await w.harness.behavior.callRpc("setPresentationPrefs", {
          patch: { enabled: true, mode: options.presenting },
        });
      if (options.todos)
        await w.harness.behavior.callRpc("setPrefs", {
          patch: { todos: { enabled: true } },
        });
      const { agentConfigurationProvider, agentTools } =
        w.harness.inspection.registrations;
      // The plugin's own output, before bb would cut anything.
      const configured = agentConfigurationProvider!(
        makePluginAgentConfigurationContext({
          thread: { id: "task", parentThreadId: null },
          ...(options.sideChat
            ? { origin: { kind: "fork", pluginId: "side-chat" } }
            : {}),
          ...(options.nativeQuestions
            ? {
                provider: {
                  capabilities: { supportsNativeUserQuestion: true },
                },
              }
            : {}),
        }),
      );
      const selected = configured.tools.map((tool) =>
        typeof tool === "string" ? tool : tool.name,
      );
      const contributions = [
        configured.instructions ?? null,
        ...agentTools
          .filter((tool) => selected.includes(tool.name))
          .map((tool) => tool.instructions),
      ].filter((text): text is string => text !== null);
      for (const text of contributions)
        expect(text.length).toBeLessThanOrEqual(BB_INSTRUCTIONS_MAX_CHARS);
      // Each requirement reaches the agent whole.
      const text = contributions.join("\n\n");
      expect(text).toContain(QUESTION_INSTRUCTIONS);
      expect(selected.includes(PR_APPROVAL_TOOL_NAME)).toBe(!options.sideChat);
      expect(selected.includes("WatchPullRequest")).toBe(!options.sideChat);
      const expectTodos = !options.sideChat && Boolean(options.todos);
      expect(selected.includes("WorkstreamsTodo")).toBe(expectTodos);
      if (!options.sideChat) {
        expect(text).toContain(PR_APPROVAL_INSTRUCTIONS);
        expect(text).toContain(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS);
      } else {
        expect(text).not.toContain(PR_APPROVAL_INSTRUCTIONS);
        expect(text).not.toContain(WATCH_PULL_REQUEST_DEFAULT_INSTRUCTIONS);
      }
      if (expectTodos) {
        expect(text).toContain(WORKSTREAMS_TODO_INSTRUCTIONS);
      } else {
        expect(text).not.toContain(WORKSTREAMS_TODO_INSTRUCTIONS);
      }

      const recap = !options.sideChat && !options.noRecap;
      if (recap) expect(text).toContain("required on complete");
      else expect(text).not.toContain("required on complete");
      if (recap) expect(text).toContain(RECAP_INSTRUCTIONS);
      else expect(text).not.toContain(RECAP_INSTRUCTIONS);
      expect(selected.includes("WorkstreamsRecap")).toBe(recap);
      expect(text).not.toContain(":::reply");
    },
  );
});
