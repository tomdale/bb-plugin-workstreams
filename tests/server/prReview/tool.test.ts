import { expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { fakeWorld } from "../fake-bb.ts";
import { setup, threadId, pullRequest, finding } from "./fixtures.ts";
import {
  addPrReviewFindingToolResultSchema,
  prReviewToolResultSchema,
  prReviewSessionSchema,
  PR_REVIEW_RENDERER_ID,
  type PrReviewResponse,
} from "../../../src/server/prReview/contracts.ts";
import { deliveredPrReviewResult } from "../../../src/server/prReview/history.ts";
import { buildPrReviewPayload } from "../../../src/server/prReview/translate.ts";

it.each(["dispatch", "recap", "queued request"])(
  "closes abandoned streams and orphaned approvals on %s",
  async (event) => {
    const { host, db, sessions } = setup();
    try {
      const questions = new QuestionStore(db, host.bb, undefined, sessions);
      const input = { threadId, pullRequest, findings: [finding("one")] };
      const waiting = sessions.prepareForApproval(input);
      questions.open(threadId, buildPrReviewPayload(waiting), "turn");
      const orphan = sessions.prepareForApproval(input);
      const stream = sessions.addFinding({ ...input, finding: finding("two") });
      const start = {
        seq: 1,
        createdAt: 0,
        type: "turn/started",
        scope: { kind: "turn", turnId: "turn" },
        data: {},
      };
      host.harness.sdk.stub("threads.events.list", async () => [start]);
      await questions.onActive(threadId);
      await questions.onDispatch({
        thread: { id: threadId },
        input: {
          text: "[Workstreams waiting 0f3a]\nThe waiting timeout expired.",
        },
      });
      expect(sessions.require(threadId, stream.session).status).toBe(
        "streaming",
      );
      if (event === "recap") await questions.onRecap(threadId, "turn");
      else if (event === "queued request") {
        host.harness.sdk.stub("threads.events.list", async () => [
          {
            seq: 2,
            createdAt: Date.now() + 1,
            type: "client/turn/requested",
            scope: { kind: "thread" },
            data: { input: [{ type: "text", text: "Next task" }] },
          },
          start,
        ]);
        await questions.onActive(threadId);
      } else
        await questions.onDispatch({
          thread: { id: threadId },
          input: { text: "Start another task" },
        });
      expect(sessions.require(threadId, stream.session).status).toBe(
        "dismissed",
      );
      expect(sessions.require(threadId, orphan.session).status).toBe(
        "dismissed",
      );
      expect(sessions.require(threadId, waiting.session).status).toBe(
        event === "recap" ? "awaiting_review" : "dismissed",
      );
    } finally {
      await host.harness.lifecycle.dispose();
    }
  },
);

it.each(["invalid answer", "request error", "dismissal"])(
  "keeps saved decisions recoverable after %s",
  async (mode) => {
    const w = await fakeWorld();
    try {
      w.addThread(threadId);
      const tool = (name: string, args: unknown) =>
        w.harness.behavior.callAgentTool(name, args, { threadId });
      const { session } = unpack(
        await tool("AddPullRequestReviewFinding", {
          pullRequest,
          finding: finding("a"),
        }),
      );
      const key = { threadId, session };
      await w.harness.behavior.callRpc("pr_review_save_draft", {
        ...key,
        decision: { findingId: "a", decision: "skip" },
      });
      if (mode === "request error")
        vi.spyOn(w.bb.ui, "requestInput").mockRejectedValueOnce(
          new Error("Disconnected"),
        );
      const call = tool("RequestPullRequestReviewApproval", {
        session,
        pullRequest,
      });
      if (mode === "request error") {
        expect(await call).toMatchObject({ isError: true });
      } else {
        expect(await call).toEqual({
          content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
        });
        await vi.waitFor(() =>
          expect(w.harness.pendingInteractions).toHaveLength(1),
        );
        const id = w.harness.pendingInteractions[0]!.id;
        if (mode === "dismissal") {
          const question = (await w.harness.behavior.callRpc(
            "question_pending",
            { threadId },
          )) as { id: string };
          w.harness.sdk.stub("threads.interactions.list", async () => [
            {
              id,
              status: "pending",
              origin: {
                kind: "plugin",
                pluginId: "workstreams",
                rendererId: PR_REVIEW_RENDERER_ID,
              },
              payload: { kind: "plugin", data: { durableId: question.id } },
            },
          ]);
          w.harness.sdk.stub(
            "threads.interactions.cancel",
            async ({ interactionId }) => {
              w.harness.cancelInteraction(interactionId);
              return {};
            },
          );
          await w.harness.behavior.callRpc("question_hide", {
            threadId,
            id: question.id,
            hidden: true,
          });
        } else w.harness.submitInteraction(id, { kind: "invalid" });
      }
      await vi.waitFor(async () => {
        const pending = (await w.harness.behavior.callRpc("question_pending", {
          threadId,
        })) as { id: string; recoverable: boolean } | null;
        expect(pending).toMatchObject({
          recoverable: true,
          payload: { session },
        });
      });
      const pending = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string };
      expect(w.sent).toHaveLength(0);
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({
        status: "awaiting_review",
        decisions: { a: { decision: "skip" } },
      });
      await w.harness.behavior.callRpc("question_recover", {
        threadId,
        id: pending.id,
        dismiss: false,
        value: {
          kind: "pull-request-review",
          session,
          outcome: "submit",
          review: { event: "COMMENT", body: "Looks good" },
          findings: [{ id: "a", decision: "skip", edited: false }],
        },
      });
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({ status: "submitted" });
    } finally {
      await w.harness.lifecycle.dispose();
    }
  },
);
const unpack = (result: unknown) =>
  JSON.parse((result as { content: { text: string }[] }).content[0]!.text);
it.each(["composer", "queue", "restart"] as const)(
  "streams, discusses and approves the exact edited review via %s",
  async (route) => {
    let w = await fakeWorld();
    w.addThread(threadId);
    try {
      const tool = (name: string, args: unknown, signal?: AbortSignal) =>
        w.harness.behavior.callAgentTool(name, args, { threadId, signal });
      const pending = async () => {
        await vi.waitFor(() =>
          expect(w.harness.pendingInteractions).toHaveLength(1),
        );
        return w.harness.pendingInteractions[0]!;
      };
      const first = addPrReviewFindingToolResultSchema.parse(
        unpack(
          await tool("AddPullRequestReviewFinding", {
            pullRequest,
            finding: finding("a"),
            expectedCount: 2,
          }),
        ),
      );
      const { session } = first;
      const key = { session, threadId };
      const edited = {
        ...finding("a").comment,
        body: "Keep the previously saved value.",
      };
      await w.harness.behavior.callRpc("pr_review_save_draft", {
        ...key,
        decision: { findingId: "a", decision: "post", comment: edited },
      });
      const second = addPrReviewFindingToolResultSchema.parse(
        unpack(
          await tool("AddPullRequestReviewFinding", {
            pullRequest,
            session,
            finding: finding("b"),
          }),
        ),
      );
      expect(second).toMatchObject({
        session,
        decidedCount: 1,
        findingCount: 2,
      });
      expect(
        await tool("RequestPullRequestReviewApproval", {
          session,
          pullRequest,
          summary: "Please revise",
          proposedEvent: "REQUEST_CHANGES",
        }),
      ).toEqual({
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      });
      const card = await pending();
      expect(card.rendererId).toBe(PR_REVIEW_RENDERER_ID);
      const discuss: PrReviewResponse = {
        kind: "pull-request-review",
        session,
        outcome: "discuss",
        findings: [
          { id: "a", decision: "post", edited: true, comment: edited },
          {
            id: "b",
            decision: "discuss",
            edited: false,
            feedback: "Is the value already saved?",
          },
        ],
      };
      w.harness.submitInteraction(card.id, discuss);
      await vi.waitFor(() => expect(w.sent).toHaveLength(1));
      const [discussInput] = w.sent.at(-1)!.input as { text: string }[];
      expect(deliveredPrReviewResult(discussInput!.text)).toMatchObject({
        outcome: "discuss",
      });
      const f = finding("b");
      expect(
        await tool("RequestPullRequestReviewApproval", {
          session,
          pullRequest,
          findings: [
            {
              ...f,
              comment: { ...f.comment, body: "Revised" },
              reply: "Only on retry.",
            },
          ],
        }),
      ).toEqual({
        content: [{ type: "text", text: AWAITING_USER_RESULT_TEXT }],
      });
      const final = await pending();
      await w.harness.behavior.emitThreadEvent("interaction.pending", {
        thread: w.threads.get(threadId)!,
        interaction: {
          id: final.id,
          threadId,
          status: "pending",
          turnId: null,
          origin: {
            kind: "plugin",
            pluginId: "workstreams",
            rendererId: final.rendererId,
          },
          payload: { kind: "plugin", data: final.payload },
        } as never,
      });
      const active = prReviewSessionSchema.parse(
        await w.harness.behavior.callRpc("pr_review_active", { threadId }),
      );
      expect(active).toMatchObject({
        decisions: {
          a: { decision: "post", comment: edited },
          b: { decision: "undecided" },
        },
        findings: [
          { id: "a", revision: 1 },
          {
            id: "b",
            revision: 2,
            lastUserNote: "Is the value already saved?",
            previousBody: "Keep b",
          },
        ],
      });
      const answer: PrReviewResponse = {
        kind: "pull-request-review",
        session,
        outcome: "submit",
        review: { event: "COMMENT", body: "Final summary" },
        findings: [
          { id: "a", decision: "post", edited: true, comment: edited },
          { id: "b", decision: "skip", edited: false },
        ],
      };
      const { id } = (await w.harness.behavior.callRpc("question_pending", {
        threadId,
      })) as { id: string };
      let result: unknown;
      if (route === "restart") {
        const image = w.bb.storage.database().serialize();
        await w.harness.lifecycle.dispose();
        expect(w.sent).toHaveLength(1);
        w = await fakeWorld({
          beforeActivate(host) {
            const db = host.bb.storage.database();
            const path = db.name;
            db.close();
            writeFileSync(path, image);
          },
        });
        w.addThread(threadId);
        expect(
          await w.harness.behavior.callRpc("question_pending", { threadId }),
        ).toMatchObject({ id, recoverable: true });
        await w.harness.behavior.callRpc("question_recover", {
          threadId,
          id,
          value: answer,
          dismiss: false,
        });
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        result = deliveredPrReviewResult(input!.text);
      } else {
        if (route === "queue") {
          w.harness.sdk.stub("threads.interactions.list", async () => [
            {
              id: final.id,
              status: "pending",
              origin: {
                kind: "plugin",
                pluginId: "workstreams",
                rendererId: PR_REVIEW_RENDERER_ID,
              },
              payload: { kind: "plugin", data: { durableId: id } },
            },
          ]);
          w.harness.sdk.stub(
            "threads.interactions.respond",
            async ({ interactionId, value }) => {
              w.harness.submitInteraction(interactionId, value);
              return {};
            },
          );
          await w.harness.behavior.callRpc("question_answer", {
            threadId,
            id,
            value: answer,
          });
        } else w.harness.submitInteraction(final.id, answer);
        await vi.waitFor(() => expect(w.sent).toHaveLength(2));
        const [input] = w.sent.at(-1)!.input as { text: string }[];
        result = deliveredPrReviewResult(input!.text);
      }
      const approved = prReviewToolResultSchema.parse(result);
      expect(approved.github?.createReview?.body).toEqual({
        body: "Final summary",
        event: "COMMENT",
        commit_id: "abcdef1",
        comments: [
          { path: "widget.ts", line: 3, side: "RIGHT", body: edited.body },
        ],
      });
      expect(approved.findings[0]?.original).toEqual(finding("a").comment);
      const history = new QuestionStore(w.bb.storage.database(), w.bb);
      expect(await history.history(threadId)).toMatchObject([
        {
          status: "submitted",
          findings: [
            { id: "a", originalBody: "Keep a" },
            { id: "b", reply: "Only on retry." },
          ],
        },
        {
          status: "discuss",
          findings: [
            { id: "a" },
            {
              id: "b",
              commentBody: "Keep b",
              feedback: "Is the value already saved?",
            },
          ],
        },
      ]);
      expect(
        await w.harness.behavior.callRpc("question_at", {
          threadId,
          interactionId: final.id,
        }),
      ).toMatchObject({ status: "submitted", session });
      expect(
        await w.harness.behavior.callRpc("pr_review_session", key),
      ).toMatchObject({ status: "submitted" });
      expect(
        await w.harness.behavior.callRpc("pr_review_active", { threadId }),
      ).toBeNull();
      expect(
        await w.harness.behavior.callRpc("question_pending", { threadId }),
      ).toBeNull();
    } finally {
      await w.harness.lifecycle.dispose();
    }
  },
);
