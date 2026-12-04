import { describe, expect, it, vi } from "vitest";
import { isBriefDocument } from "../../../src/domain/postTurn/document.ts";
import type { Usage } from "../../../src/domain/trace.ts";
import {
  runPresentation,
  type PresentationModel,
} from "../../../src/server/inference/presentation/driver.ts";
import { presentationOutputSchema } from "../../../src/server/inference/presentation/prompt.ts";

const input = {
  response: "Updated `src/app.ts` and ran tests.",
  title: "Presentation driver check",
  workstream: null,
};

const outputSchema = presentationOutputSchema("openai/gpt-6-luna");

const VALID_ENVELOPE = {
  kind: "blocks",
  plan: null,
  blocks: [
    {
      type: "section",
      title: "Updated `src/app.ts`",
      blocks: [
        {
          type: "paragraph",
          text: "Edited [app.ts](src/app.ts#L4) and verified tests.",
        },
      ],
    },
  ],
};

function scripted(
  replies: { text: string; stopReason?: string | null; usage?: Usage }[],
): { model: PresentationModel; calls: Parameters<PresentationModel>[0][] } {
  const calls: Parameters<PresentationModel>[0][] = [];
  const model: PresentationModel = async (request) => {
    calls.push(request);
    const next = replies.shift();
    if (!next) throw new Error("Ran out of scripted replies.");
    return {
      text: next.text,
      stopReason: next.stopReason ?? "stop",
      usage: next.usage ?? { input: 500, output: 120, cost: 0.0005 },
    };
  };
  return { model, calls };
}

describe("runPresentation", () => {
  it("returns a validated document in one model call when output is valid", async () => {
    const { model, calls } = scripted([
      { text: JSON.stringify(VALID_ENVELOPE) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.usage).toEqual({ input: 500, output: 120, cost: 0.0005 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.messages[0]!.role).toBe("system");
    expect(calls[0]!.messages[1]!.role).toBe("user");
    expect(calls[0]!.outputSchema).toBe(outputSchema);
  });

  it("returns none when the model chooses kind='none'", async () => {
    const { model } = scripted([
      {
        text: JSON.stringify({ kind: "none", blocks: [], plan: null }),
        usage: { input: 300, output: 10, cost: null },
      },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toEqual({
      kind: "none",
      reason: "The model chose to add no document.",
      modelCalls: 1,
      usage: { input: 300, output: 10, cost: null },
    });
  });

  it("retries once with exact field issues when validation fails, then succeeds", async () => {
    const badEnvelope = {
      kind: "blocks",
      plan: null,
      blocks: [
        {
          type: "paragraph",
          text: "Raw <subagent-id> angle brackets outside code.",
        },
      ],
    };
    const { model, calls } = scripted([
      {
        text: JSON.stringify(badEnvelope),
        usage: { input: 500, output: 100, cost: 0.0004 },
      },
      {
        text: JSON.stringify(VALID_ENVELOPE),
        usage: { input: 700, output: 110, cost: 0.0006 },
      },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    expect(outcome.usage).toEqual({
      input: 1200,
      output: 210,
      cost: 0.001,
    });
    expect(calls).toHaveLength(2);
    // Retry message quotes the offending HTML match so the model can fix it.
    expect(calls[1]!.messages.at(-1)!.content).toContain("<subagent-id>");
  });

  it("marks the outcome invalid after exhausting the retry budget", async () => {
    const badEnvelope = {
      kind: "blocks",
      plan: null,
      blocks: [
        {
          type: "paragraph",
          text: "See [bad](javascript:alert(1)).",
        },
      ],
    };
    const { model } = scripted([
      { text: JSON.stringify(badEnvelope) },
      { text: JSON.stringify(badEnvelope) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      invalid: true,
      modelCalls: 2,
    });
  });

  it("stops immediately without retrying when truncated at max_tokens / length", async () => {
    const { model, calls } = scripted([
      { text: '{"kind":"blocks","blocks":[', stopReason: "length" },
      { text: JSON.stringify(VALID_ENVELOPE) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      invalid: true,
      modelCalls: 1,
      reason: "The model's answer was cut off at its token limit.",
    });
    expect(calls).toHaveLength(1);
  });

  it("returns Cancelled when the caller aborts", async () => {
    const controller = new AbortController();
    const model: PresentationModel = vi.fn(async ({ signal }) => {
      controller.abort();
      await new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
      throw new Error("unreachable");
    });
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: controller.signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      reason: "Cancelled.",
      modelCalls: 1,
    });
    expect("invalid" in outcome && outcome.invalid).toBeFalsy();
  });

  it("normalizes kind='brief', carries threadGoal, preserves review steps & artifacts, and strips duplicate recap links", async () => {
    const recap = {
      state: "review" as const,
      headline: "Fixed retry ordering",
      latest: ["Moved clear() ahead of resume"],
      review: ["Confirm reconnect behavior"],
      unblock: [],
      links: [
        { title: "Report", location: "/tmp/report.md" },
        { title: "PR", location: "https://github.com/org/repo/pull/5" },
      ],
      next: ["Merge PR"],
    };
    const briefEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline:
          "Reconnect now clears stale cache entries before resolving",
        lead: "To explain stale reads after fast reconnects, the agent audited the sync client and moved cache clearing ahead of resume.",
        modules: [
          {
            type: "beforeAfter",
            title: "",
            beforeLabel: "",
            afterLabel: "",
            before:
              "Fast reconnects returned stale rows for up to five seconds.",
            after: "Every reconnect clears stale entries before resolving.",
          },
          {
            type: "findings",
            title: "Root causes",
            items: [
              {
                kind: "bug",
                summary: "Socket resume bypassed cache reset",
                glance: "Fast reconnects resolved before clearing cached state",
                detail: "Affected reconnects under 500ms in `src/client.ts`.",
                action: "Call `clear()` before resolving.",
                sources: [
                  {
                    file: "src/client.ts",
                    line: 42,
                    endLine: 48,
                    url: "",
                    label: "client.ts:42-48",
                  },
                ],
              },
            ],
          },
          {
            type: "links",
            title: "Artifacts",
            items: [
              {
                label: "Duplicate report",
                file: "/tmp/report.md",
                line: 0,
                endLine: 0,
                url: "",
              },
              {
                label: "Extra screenshot",
                file: "/tmp/extra.png",
                line: 0,
                endLine: 0,
                url: "",
              },
            ],
          },
          {
            type: "discussion",
            title: "",
            paragraphs: [
              "Multi-tab offline recovery was outside the scope of this change.",
            ],
          },
        ],
      },
    };
    const { model, calls } = scripted([
      { text: JSON.stringify(briefEnvelope) },
    ]);
    const outcome = await runPresentation({
      input: {
        ...input,
        goal: "Keep reconnect state consistent across short network drops.",
        userPrompt: "Why did reconnect keep stale entries?",
        recap,
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (outcome.kind !== "document") throw new Error("expected document");
    expect(outcome.document).toMatchObject({
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Reconnect now clears stale cache entries before resolving",
      },
      lead: "To explain stale reads after fast reconnects, the agent audited the sync client and moved cache clearing ahead of resume.",
      artifacts: [
        { label: "Report", file: "/tmp/report.md" },
        { label: "PR", url: "https://github.com/org/repo/pull/5" },
      ],
    });
    if (!isBriefDocument(outcome.document)) throw new Error("expected brief");
    // Missing review steps from recap.review are inserted right before Discussion.
    expect(outcome.document.modules.map((m) => m.type)).toEqual([
      "beforeAfter",
      "findings",
      "links",
      "review",
      "discussion",
    ]);
    expect(outcome.document.modules[2]).toEqual({
      type: "links",
      title: "Artifacts",
      items: [{ label: "Extra screenshot", file: "/tmp/extra.png" }],
    });
    expect(outcome.document.modules[3]).toEqual({
      type: "review",
      items: ["Confirm reconnect behavior"],
    });
    const userMsg = calls[0]!.messages[1]!.content as string;
    expect(userMsg).toContain(
      "Keep reconnect state consistent across short network drops.",
    );
    expect(userMsg).toContain("Why did reconnect keep stale entries?");
    expect(userMsg).toContain("Fixed retry ordering");
  });
});
