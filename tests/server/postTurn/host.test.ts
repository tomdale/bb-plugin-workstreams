import { afterEach, describe, expect, it, vi } from "vitest";
import { CORRECTION } from "../../fixtures/postTurn.ts";

vi.mock("../../../src/server/inference/gateway.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../src/server/inference/gateway.ts")
    >();
  return { ...actual, gatewayKey: vi.fn(async () => "test-key") };
});

vi.mock(
  "../../../src/server/inference/presentation/chrome.ts",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../src/server/inference/presentation/chrome.ts")
      >();
    return { ...actual, findChrome: vi.fn(() => "/mock/chrome") };
  },
);

vi.mock("../../../src/server/inference/presentation/styles.ts", () => ({
  PREVIEW_STYLES: "",
}));

const openMock = vi.fn();
vi.mock("../../../src/server/inference/presentation/preview.ts", () => ({
  PreviewHost: { open: (...args: unknown[]) => openMock(...args) },
}));

const toolModelMock = vi.fn();
vi.mock("../../../src/server/inference/presentation/gatewayModel.ts", () => ({
  gatewayToolModel: () => toolModelMock,
}));

import { presentOnHost } from "../../../src/server/inference/presentation/host.ts";
import { PREVIEW_TOOL } from "../../../src/server/inference/presentation/prompt.ts";

const input = {
  response: "Updated `src/app.ts` and ran tests.",
  title: "Lazy Chrome check",
  workstream: null,
};

afterEach(() => {
  openMock.mockReset();
  toolModelMock.mockReset();
});

describe("presentOnHost", () => {
  it("never opens Chrome when the model returns null on the first call", async () => {
    toolModelMock.mockResolvedValueOnce({
      content: [{ type: "text", text: "null" }],
      stopReason: "end_turn",
      usage: { input: 100, output: 2, cost: 0.0001 },
    });
    const outcome = await presentOnHost({
      input,
      model: "openai/gpt-6-luna",
      theme: "dark",
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({ kind: "none", previews: 0, modelCalls: 1 });
    expect(openMock).not.toHaveBeenCalled();
  });

  it("opens Chrome once on the first valid preview and closes it when done", async () => {
    const close = vi.fn(async () => {});
    const render = vi.fn(async () => ({
      captures: [
        {
          viewport: "desktop" as const,
          width: 720,
          height: 300,
          truncated: false,
          png: "iVBORw0KGgo=",
        },
      ],
      diagnostics: [],
      folded: [],
    }));
    openMock.mockResolvedValueOnce({ render, close });
    toolModelMock
      .mockResolvedValueOnce({
        content: [
          {
            type: "tool_use",
            id: "c1",
            name: PREVIEW_TOOL,
            input: { document: CORRECTION },
          },
        ],
        stopReason: "tool_use",
        usage: { input: 200, output: 100, cost: 0.0002 },
      })
      .mockResolvedValueOnce({
        content: [
          {
            type: "tool_use",
            id: "c2",
            name: PREVIEW_TOOL,
            input: { document: CORRECTION },
          },
        ],
        stopReason: "tool_use",
        usage: { input: 300, output: 100, cost: 0.0002 },
      })
      .mockResolvedValueOnce({
        content: [{ type: "text", text: '{"accept":true}' }],
        stopReason: "end_turn",
        usage: { input: 400, output: 5, cost: 0.0001 },
      });

    const outcome = await presentOnHost({
      input,
      model: "openai/gpt-6-luna",
      theme: "dark",
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "document",
      document: CORRECTION,
      previews: 2,
      modelCalls: 3,
    });
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
