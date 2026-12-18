// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, within } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { TraceInspector } from "../../src/app/debug/Inspector.tsx";

afterEach(cleanup);

it("discloses truncated thread history without reporting the slice as a total", async () => {
  const traces = Array.from({ length: 201 }, (_, i) => ({
    id: `trace-${i}`,
    at: i,
    kind: "start",
    status: "ok",
    label: `Call ${i}`,
    model: "test/model",
    durationMs: 1,
    replayOf: null,
    usage: null,
    error: null,
    summary: null,
    threads: [],
  }));
  const slot = renderSlot(
    { component: TraceInspector },
    {
      open: true,
      onOpenChange: () => {},
      target: { link: { kind: "thread" as const, ref: "t1" } },
      title: "Thread calls",
    },
    {
      rpc: {
        traces: () => ({ traces }),
        trace: () => ({ trace: null }),
      } as never,
    },
  );
  const body = within(document.body);
  expect(
    await body.findByText(
      "200 model traces shown · history truncated; browse Activity for more",
    ),
  ).toBeTruthy();
  expect(body.queryByRole("button", { name: /Call 200/ })).toBeNull();
  expect(
    slot.inspection.rpcCalls.find((call) => call.method === "traces")?.input,
  ).toEqual({ link: { kind: "thread", ref: "t1" }, limit: 201 });
});

it("renders role=alert errors when trace detail or replay fetches fail", async () => {
  const baseTrace = {
    id: "trace-main",
    at: 1_700_000_000_000,
    kind: "start",
    status: "ok",
    label: "Start call",
    model: "test/model",
    durationMs: 120,
    replayOf: null,
    usage: null,
    error: null,
    summary: null,
    threads: [],
  };
  renderSlot(
    { component: TraceInspector },
    {
      open: true,
      onOpenChange: () => {},
      target: { link: { kind: "thread" as const, ref: "t1" } },
      title: "Thread calls",
    },
    {
      rpc: {
        traces: () => ({ traces: [baseTrace] }),
        trace: ({ id }: { id: string }) => {
          if (id === "replay-1") throw new Error("replay fetch failed");
          return {
            trace: {
              ...baseTrace,
              links: [],
              outcome: null,
              parsed: { ok: true },
              reasoning: null,
              response: null,
              prompt: "system + user prompt",
              replays: [
                { ...baseTrace, id: "replay-1", replayOf: "trace-main" },
              ],
            },
          };
        },
      } as never,
    },
  );

  const body = within(document.body);
  const replayAlert = await body.findByRole("alert");
  expect(replayAlert.textContent).toContain("replay fetch failed");
});
