// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ServerStateRealtime,
  useSharedServerState,
} from "../../src/app/serverState.ts";
import type { ChangeStamp, StateSlice } from "../../src/domain/changes.ts";

afterEach(cleanup);

it("publishes the archive response while only the newer tree is outstanding", async () => {
  const initial: ChangeStamp = {
    epoch: "session",
    revisions: {
      analysis: 0,
      lastViewedAt: 0,
      arrivals: 0,
      upNextSignals: 0,
      recaps: 0,
      questions: 0,
      tree: 0,
      order: 0,
      snoozes: 0,
      suggestions: 0,
      todos: 0,
    },
  };
  const archived = {
    ...initial,
    revisions: {
      ...initial.revisions,
      analysis: 1,
      recaps: 1,
      tree: 1,
      order: 1,
    },
  };
  const pruned = { ...archived, revisions: { ...archived.revisions, tree: 2 } };
  const tree = { workstreams: [], groups: {}, assignments: {}, revision: 1 };
  const state = vi.fn(async () => ({
    changes: initial,
    tree,
    recaps: { archived: { id: "report" } },
  }));
  const replies: Array<(value: unknown) => void> = [];
  const stateSlices = vi.fn(
    (_input: unknown) => new Promise((resolve) => replies.push(resolve)),
  );
  let snapshot!: ReturnType<typeof useSharedServerState>["server"];
  function Consumer() {
    snapshot = useSharedServerState().server;
    return <ServerStateRealtime />;
  }
  const slot = renderSlot(
    { component: Consumer },
    {},
    { rpc: { state, stateSlices } },
  );
  await waitFor(() => expect(snapshot.recaps.archived).toBeDefined());
  const signal = (stamp: ChangeStamp) =>
    slot.behavior.emitRealtime("changed", stamp);
  await signal(archived);
  await waitFor(() => expect(replies).toHaveLength(1));
  await signal(pruned);
  replies[0]!({
    changes: archived,
    tree,
    recaps: {},
    analysis: {},
    order: { focused: ["keep"] },
  });
  await waitFor(() => expect(replies).toHaveLength(2));
  expect(
    stateSlices.mock.calls.map(
      ([input]) => (input as { slices: StateSlice[] }).slices,
    ),
  ).toEqual([["analysis", "recaps", "order", "tree"], ["tree"]]);
  await waitFor(() => expect(snapshot.recaps.archived).toBeUndefined());
  expect(snapshot.order.focused).toEqual(["keep"]);
  replies[1]!({ changes: pruned, tree: { ...tree, revision: 2 } });
  await waitFor(() => expect(snapshot.tree?.revision).toBe(2));
  await signal(archived);
  expect(stateSlices).toHaveBeenCalledTimes(2);
  expect(state).toHaveBeenCalledTimes(1);
});
