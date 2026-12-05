// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import { emptyState } from "./fixtures.ts";
import { chooseOption } from "./select.ts";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

const summary = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  at: Date.now() - 60_000,
  kind: "turn-end",
  status: "ok",
  label: "Alpha parser",
  model: "google/gemini-3.1-flash-lite",
  durationMs: 3200,
  replayOf: null,
  usage: { input: 900, output: 120, cost: 0.0012 },
  error: null,
  summary: "review · Alpha",
  threads: ["t1"],
  ...overrides,
});

it("opens Activity for debug links and shows debug controls only in Debug mode", async () => {
  const page = (
    advanced: boolean | { debug: boolean; debugActivity?: boolean },
  ) =>
    renderSlot(
      { component: WorkstreamsPage },
      { subPath: "debug" },
      {
        settings: {},
        rpc: {
          prefs: () => ({
            prefs: {
              sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
              threads: {
                autoTitle: true,
                analysisModel: { kind: "gateway", model: "m" },
              },
              newWork: {
                organizeAsYouWrite: true,
                suggestionsModel: { kind: "gateway", model: "m" },
              },
              organize: { model: { kind: "gateway", model: "m" } },
              advanced:
                typeof advanced === "boolean"
                  ? { hostId: "", debugUi: advanced }
                  : { hostId: "", ...advanced },
            },
          }),
          state: () => emptyState(),
          journal: () => ({ entries: [] }),
          traces: () => ({
            traces: [summary("tr1", { status: "invalid", error: "bad JSON" })],
          }),
        } as never,
      },
    );
  const off = page(false);
  expect(off.queryByRole("tab", { name: "Traces" })).toBeNull();
  expect(off.queryByRole("tab", { name: "Gallery" })).toBeNull();
  expect(off.getByRole("heading", { name: "Activity" })).toBeTruthy();
  expect(off.queryByRole("checkbox", { name: "Failures only" })).toBeNull();
  expect(
    off.queryByRole("button", { name: "Delete model traces…" }),
  ).toBeNull();
  await off.findByText("No activity yet.");
  expect(off.inspection.rpcCalls.some((call) => call.method === "traces")).toBe(
    false,
  );
  off.unmount();
  const on = page(true);
  expect(
    (await on.findByRole("tab", { name: "Traces" })).getAttribute(
      "aria-selected",
    ),
  ).toBe("true");
  expect(on.getByRole("tab", { name: "Gallery" })).toBeTruthy();
  expect(on.getByRole("heading", { name: "Traces" })).toBeTruthy();
  expect(await on.findByText("Response not usable")).toBeTruthy();
  expect(on.getByRole("checkbox", { name: "Failures only" })).toBeTruthy();
  expect(on.queryByText("No activity yet.")).toBeNull();
});

it("keeps recorded calls out of Activity when their own switch is off", async () => {
  const slot = renderSlot(
    { component: WorkstreamsPage },
    { subPath: "debug" },
    {
      settings: {},
      rpc: {
        prefs: () => ({
          prefs: {
            sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
            threads: { autoTitle: true },
            newWork: { organizeAsYouWrite: true },
            advanced: { hostId: "", debugUi: true, debugActivity: false },
          },
        }),
        state: () => emptyState(),
        journal: () => ({ entries: [] }),
        traces: () => ({ traces: [summary("tr1")] }),
      } as never,
    },
  );
  await slot.findByText("No activity yet.");
  // Debug mode is on, but nothing here lists or fetches recorded calls.
  expect(slot.queryByRole("checkbox", { name: "Failures only" })).toBeNull();
  expect(
    slot.queryByRole("button", { name: "Delete model traces…" }),
  ).toBeNull();
  expect(
    slot.inspection.rpcCalls.some((call) => call.method === "traces"),
  ).toBe(false);
});

it("lists model calls in the Activity log in Debug mode", async () => {
  const now = Date.now();
  const entry = {
    id: "e1",
    at: now - 120_000,
    action: "thread-moved",
    source: "you",
    status: "applied",
    rationale: "Moved from Other to Beta",
    threads: [{ id: "t1", name: "Alpha parser" }],
    workstreams: [{ id: "sec_b", name: "Beta" }],
    undo: null,
    detail: null,
    traceIds: [],
  };
  const page = (debug: boolean) =>
    renderSlot(
      { component: WorkstreamsPage },
      { subPath: "debug" },
      {
        settings: {},
        rpc: {
          prefs: () => ({
            prefs: {
              sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
              threads: {
                autoTitle: true,
                analysisModel: { kind: "gateway", model: "m" },
              },
              newWork: {
                organizeAsYouWrite: true,
                suggestionsModel: { kind: "gateway", model: "m" },
              },
              organize: { model: { kind: "gateway", model: "m" } },
              advanced: { hostId: "", debugUi: debug },
            },
          }),
          state: () => emptyState(),
          journal: () => ({ entries: [entry] }),
          traces: () => ({
            traces: [
              summary("tr1", {
                at: now - 60_000,
                summary: "review · goal “Alpha parser tabs” · Alpha",
              }),
              summary("tr2", {
                at: now - 180_000,
                kind: "start",
                label: "Fix the parser",
                status: "invalid",
                error: "Unexpected token",
              }),
            ],
          }),
        } as never,
      },
    );
  const off = page(false);
  expect(await off.findByText("Moved from Other to Beta")).toBeTruthy();
  expect(off.queryByText("Ready for review")).toBeNull();
  off.unmount();

  const on = page(true);
  const summaryLine = await on.findByText("Ready for review");
  // Newest first: the analysis, the move, then the failed routing call.
  const rows = on.getAllByRole("listitem").map((li) => li.textContent ?? "");
  const order = ["Alpha parser tabs", "Moved from Other", "Fix the parser"].map(
    (text) => rows.findIndex((row) => row.includes(text)),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(on.getByText("Unexpected token")).toBeTruthy();
  fireEvent.click(
    within(summaryLine.closest("li")!).getByText("Technical details"),
  );
  expect(
    within(summaryLine.closest("li")!).getByRole("button", {
      name: "Inspect trace",
    }),
  ).toBeTruthy();

  // "Model traces" in the action filter shows only calls.
  chooseOption(
    on.getByRole("combobox", { name: "Filter by action" }),
    "Model traces",
  );
  await waitFor(() =>
    expect(on.queryByText("Moved from Other to Beta")).toBeNull(),
  );
  expect(on.getByText("Fix the parser")).toBeTruthy();
});
