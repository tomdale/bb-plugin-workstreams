import { afterEach, describe, expect, it, vi } from "vitest";

const gatewayCompleteMock = vi.fn();
const gatewayKeyMock = vi.fn(async () => "test-key" as string | null);

vi.mock("../../../src/server/inference/gateway.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../src/server/inference/gateway.ts")
    >();
  return {
    ...actual,
    gatewayKey: () => gatewayKeyMock(),
    gatewayComplete: (...args: unknown[]) => gatewayCompleteMock(...args),
  };
});

import { presentOnHost } from "../../../src/server/inference/presentation/host.ts";

const input = {
  response: "Updated `src/app.ts` and ran tests.",
  title: "Single-shot presentation check",
  workstream: null,
};

afterEach(() => {
  gatewayCompleteMock.mockReset();
  gatewayKeyMock.mockReset();
  gatewayKeyMock.mockResolvedValue("test-key");
});

describe("presentOnHost", () => {
  it("fails cleanly with zero model calls when no AI Gateway key is present", async () => {
    gatewayKeyMock.mockResolvedValueOnce(null);
    const outcome = await presentOnHost({
      input,
      model: "openai/gpt-6-luna",
      signal: new AbortController().signal,
    });
    expect(outcome).toEqual({
      kind: "failed",
      reason: "No AI Gateway key on this machine.",
      modelCalls: 0,
      usage: { input: 0, output: 0, cost: null },
      attempts: [],
    });
    expect(gatewayCompleteMock).not.toHaveBeenCalled();
  });

  it("composes a validated document in one gatewayComplete call", async () => {
    gatewayCompleteMock.mockResolvedValueOnce({
      text: JSON.stringify({
        kind: "brief",
        plan: null,
        brief: {
          verdictLabel: "Done",
          verdictHeadline: "Updated `src/app.ts`",
          lead: "Edited [app.ts](src/app.ts) and ran tests.",
          modules: [
            {
              type: "list",
              title: "Changes",
              items: ["Edited [app.ts](src/app.ts) and ran tests."],
            },
          ],
        },
      }),
      reasoning: null,
      stopReason: "stop",
      usage: { input: 420, output: 95, cost: 0.0004 },
    });

    const outcome = await presentOnHost({
      input,
      model: "openai/gpt-6-luna",
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "document",
      modelCalls: 1,
      usage: { input: 420, output: 95, cost: 0.0004 },
    });
    expect(gatewayCompleteMock).toHaveBeenCalledTimes(1);
    expect(gatewayCompleteMock.mock.calls[0]![0]).toMatchObject({
      model: "openai/gpt-6-luna",
      schemaName: "enhanced_document",
      maxTokens: 16_000,
    });
  });

  it("returns none in one call when the model declines to add a document", async () => {
    gatewayCompleteMock.mockResolvedValueOnce({
      text: JSON.stringify({ kind: "none", blocks: [], plan: null }),
      reasoning: null,
      stopReason: "stop",
      usage: { input: 300, output: 12, cost: 0.0001 },
    });

    const outcome = await presentOnHost({
      input,
      model: "openai/gpt-6-luna",
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "none",
      modelCalls: 1,
    });
  });
});
