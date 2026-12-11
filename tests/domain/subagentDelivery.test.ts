import { expect, it } from "vitest";
import {
  isSubagentDelivery,
  subagentBatchEnvelope,
  subagentEnvelope,
} from "../../src/domain/subagentDelivery.ts";

const id = "12345678-1234-1234-1234-123456789abc";
const body = "The controls fit the app.";
const wrap = (output: string, title = "Review") =>
  `Subagent ${JSON.stringify(title)} (${id}) completed. \n${output}\nFull transcript: @thread:thr_worker`;

it("reads Subagents' exact completion format and escaped titles", () => {
  const title = 'Review "controls" \\ layout';
  const envelope = subagentEnvelope(wrap(body, title));
  expect(envelope).toEqual({
    runId: id,
    threadId: "thr_worker",
    title,
    status: "completed",
    error: "",
    output: body,
  });
});

it("keeps failure details and returned-control results", () => {
  expect(
    subagentEnvelope(
      wrap(body).replace("completed. ", "timed-out. Time limit exceeded."),
    ),
  ).toMatchObject({ status: "timed-out", error: "Time limit exceeded." });
  expect(
    subagentEnvelope(
      `The user returned control of subagent "Review" (${id}).\n${body}\nFull transcript: @thread:thr_worker`,
    ),
  ).toMatchObject({ status: "returned", error: "" });
});

it("rejects malformed envelopes without throwing", () => {
  expect(
    subagentEnvelope(wrap(body).replace('"Review"', '"bad\\q"')),
  ).toBeNull();
  expect(subagentEnvelope(wrap(body).replace("thr_worker", "null"))).toBeNull();
});

it("parses killed and failed envelopes with a trailing subagent_resume hint", () => {
  const killedWithBlank = `Subagent "Draft comments" (${id}) killed. Stalled without progress Warning: The worker ended with an empty reply.\n\nFull transcript: @thread:thr_worker\nResume it with subagent_resume({ id: "${id}", message? }) to continue with its context.`;
  expect(subagentEnvelope(killedWithBlank)).toEqual({
    title: "Draft comments",
    runId: id,
    status: "killed",
    error:
      "Stalled without progress Warning: The worker ended with an empty reply.",
    threadId: "thr_worker",
    output: "",
  });

  const killedSingleNewline = `Subagent "Draft comments" (${id}) killed. Timed out.\nFull transcript: @thread:thr_worker\nResume it with subagent_resume({ id: "${id}", message? }) to continue with its context.`;
  expect(subagentEnvelope(killedSingleNewline)).toEqual({
    title: "Draft comments",
    runId: id,
    status: "killed",
    error: "Timed out.",
    threadId: "thr_worker",
    output: "",
  });
});

it("parses Subagents batch envelopes including detached members and threadless failures", () => {
  const batchId = "0b9c1111-2222-3333-4444-555566667777";
  const m1 = "1a2b1111-2222-3333-4444-555566667777";
  const m2 = "3c4d1111-2222-3333-4444-555566667777";
  const m3 = "5e6f1111-2222-3333-4444-555566667777";
  const batchText = [
    `Subagent batch "PR \\"review\\" panel" (${batchId}) settled: 1 completed, 1 failed, 1 detached.`,
    `Read a member's full stored output with subagent_status({ id }); subagent_resume({ id, message? }) continues one, and it then reports on its own.`,
    "",
    `[subagent batch ${batchId} member 1/3]`,
    `Subagent "Security" (${m1}) completed. `,
    "No vulnerabilities found.",
    "Full transcript: @thread:thr_sec",
    "",
    `[subagent batch ${batchId} member 2/3]`,
    `Subagent "Perf" (${m2}) failed. Spawn failed.`,
    "",
    "Full transcript: none",
    "",
    `[subagent batch ${batchId} member 3/3]`,
    `Subagent "API" (${m3}) detached. The user took it over as child thread @thread:thr_api; it no longer reports here.`,
    "",
    "Full transcript: @thread:thr_api",
  ].join("\n");

  expect(subagentEnvelope(batchText)).toBeNull();
  expect(isSubagentDelivery(batchText)).toBe(true);
  expect(subagentBatchEnvelope(batchText)).toEqual({
    batchId,
    title: 'PR "review" panel',
    summary: "1 completed, 1 failed, 1 detached",
    members: [
      {
        runId: m1,
        threadId: "thr_sec",
        title: "Security",
        status: "completed",
        error: "",
        output: "No vulnerabilities found.",
      },
      {
        runId: m2,
        threadId: null,
        title: "Perf",
        status: "failed",
        error: "Spawn failed.",
        output: "",
      },
      {
        runId: m3,
        threadId: "thr_api",
        title: "API",
        status: "detached",
        error:
          "The user took it over as child thread @thread:thr_api; it no longer reports here.",
        output: "",
      },
    ],
  });

  // Out-of-order or wrong-count markers fail closed
  expect(
    subagentBatchEnvelope(batchText.replace("member 2/3", "member 3/3")),
  ).toBeNull();
  expect(isSubagentDelivery("Plain user message")).toBe(false);
});
