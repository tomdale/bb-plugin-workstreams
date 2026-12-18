import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { resolveAutomationName } from "../../src/server/automationOrigin.ts";

type Sdk = BbPluginApi["sdk"];
type RpcCall = Parameters<Sdk["plugins"]["callRpc"]>[0];

const threadId = "thr_arrival";
const projectId = "project-example";
const automation = {
  id: "automation-example",
  projectId,
  name: "  Weekly report  ",
  enabled: true,
  lastRunAt: 20,
  lastRunThreadId: "thr_newer",
  execution: { mode: "agent" },
};

function mockSdk(reply: (call: RpcCall) => unknown) {
  const callRpc = vi.fn(async (call: RpcCall) =>
    call.outputSchema.parse(await reply(call)),
  );
  return { sdk: { plugins: { callRpc } } as unknown as Sdk, callRpc };
}

const listCall = {
  pluginId: "automations",
  method: "automations_list",
  input: { projectId },
  signal: expect.any(AbortSignal),
};
const overviewCall = {
  pluginId: "automations",
  method: "automations_overview",
  input: null,
  signal: expect.any(AbortSignal),
};
const runsCall = {
  pluginId: "automations",
  method: "automations_runs",
  input: { projectId, automationId: automation.id, limit: 10 },
  signal: expect.any(AbortSignal),
};

function overview(...automations: unknown[]) {
  return {
    automations: automations.map((automation) => ({
      automation,
      project: { id: projectId, name: "Example project" },
    })),
  };
}

const matchingRuns = {
  runs: [{ threadId: null }, { threadId }],
  nextCursor: null,
};

describe("resolveAutomationName", () => {
  it("matches the last run in the project without looking up history", async () => {
    const { sdk, callRpc } = mockSdk(() => [
      {
        ...automation,
        id: "automation-blank",
        name: "  ",
        lastRunThreadId: threadId,
      },
      { ...automation, lastRunThreadId: threadId },
    ]);

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(listCall),
    );
  });

  it("matches the configured target thread without looking up history", async () => {
    const { sdk, callRpc } = mockSdk(() => [
      { ...automation, execution: { mode: "agent", targetThreadId: threadId } },
    ]);

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(listCall),
    );
  });

  it("looks up run history after the last run points to a newer thread", async () => {
    const { sdk, callRpc } = mockSdk(({ method }) =>
      method === "automations_list" ? [automation] : matchingRuns,
    );

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledTimes(2);
    expect(callRpc).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining(listCall),
    );
    expect(callRpc).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining(runsCall),
    );
  });

  it("prefers recent history and limits the search to ten automations", async () => {
    const older = Array.from({ length: 12 }, (_, index) => ({
      ...automation,
      id: `automation-older-${index}`,
      lastRunAt: index,
    }));
    const { sdk, callRpc } = mockSdk(({ method, input }) => {
      if (method === "automations_list")
        return [...older, { ...automation, enabled: false }];
      if (
        input &&
        typeof input === "object" &&
        "automationId" in input &&
        input.automationId === automation.id
      )
        return matchingRuns;
      return { runs: [], nextCursor: null };
    });

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledTimes(11);
    expect(callRpc).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining(runsCall),
    );
  });

  it("matches an overview entry when the project is omitted", async () => {
    const { sdk, callRpc } = mockSdk(() =>
      overview({ ...automation, lastRunThreadId: threadId }),
    );

    await expect(resolveAutomationName(sdk, { threadId })).resolves.toBe(
      "Weekly report",
    );
    expect(callRpc).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(overviewCall),
    );
  });

  it("uses an overview entry's project for run history when the project is null", async () => {
    const { sdk, callRpc } = mockSdk(({ method }) =>
      method === "automations_overview" ? overview(automation) : matchingRuns,
    );

    await expect(
      resolveAutomationName(sdk, { threadId, projectId: null }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledTimes(2);
    expect(callRpc).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining(overviewCall),
    );
    expect(callRpc).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining(runsCall),
    );
  });

  it("skips malformed rows and invalid stored-data entries in the same list", async () => {
    const { sdk, callRpc } = mockSdk(() => [
      {
        id: "automation-corrupt",
        projectId,
        name: "Daily report",
        problem: "invalid-stored-data",
      },
      { ...automation, execution: "invalid" },
      { ...automation, lastRunThreadId: threadId },
    ]);

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBe("Weekly report");
    expect(callRpc).toHaveBeenCalledOnce();
  });

  it("returns null when the Automations plugin is unavailable", async () => {
    const { sdk } = mockSdk(() => {
      throw new Error("Plugin unavailable");
    });

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBeNull();
  });

  it("returns null when the run history request times out", async () => {
    const { sdk, callRpc } = mockSdk(({ method }) => {
      if (method === "automations_list") return [automation];
      return Promise.reject(
        new DOMException("Request timed out", "TimeoutError"),
      );
    });

    await expect(
      resolveAutomationName(sdk, { threadId, projectId }),
    ).resolves.toBeNull();
    expect(callRpc).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining(runsCall),
    );
  });
});
