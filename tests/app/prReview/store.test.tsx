// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import {
  usePrReviewSession,
  usePublishPrReviewSession,
} from "../../../src/app/prReview/store.ts";
import type { PrReviewSession } from "../../../src/server/prReview/contracts.ts";
import { finding, session } from "./fixtures.ts";

afterEach(cleanup);

it("drops a read or echo older than the session it already shows", async () => {
  const current = session([finding("a")], { updatedAt: 10, summary: "Ten" });
  let publish: (value: PrReviewSession) => void = () => {};
  function Consumer() {
    const value = usePrReviewSession("t1");
    publish = usePublishPrReviewSession();
    return <output data-testid="summary">{value?.summary ?? "none"}</output>;
  }
  const slot = renderSlot(
    { component: Consumer },
    {},
    { rpc: { pr_review_active: async () => current } },
  );
  await waitFor(() =>
    expect(slot.getByTestId("summary").textContent).toBe("Ten"),
  );
  act(() => publish({ ...current, updatedAt: 5, summary: "Five" }));
  expect(slot.getByTestId("summary").textContent).toBe("Ten");
  act(() => publish({ ...current, updatedAt: 20, summary: "Twenty" }));
  expect(slot.getByTestId("summary").textContent).toBe("Twenty");
});
