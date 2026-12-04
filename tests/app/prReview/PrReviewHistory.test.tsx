// @vitest-environment jsdom
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  PrReviewHistoryCard,
  prReviewRecordFrom,
} from "../../../src/app/prReview/PrReviewHistory.tsx";
import type { PrReviewHistory } from "../../../src/server/prReview/history.ts";
import { session } from "./fixtures.ts";

beforeEach(installTestPluginRuntime);
afterEach(cleanup);

const record: PrReviewHistory = {
  kind: "pull-request-review",
  status: "submitted",
  session: "s1",
  pullRequest: session([]).pullRequest,
  review: {
    event: "REQUEST_CHANGES",
    body: "Two issues.",
    commitId: "3f9c2e1aa0",
  },
  findings: [
    {
      id: "a",
      title: "Cache key omits the tenant",
      disposition: "blocking",
      decision: "post",
      edited: true,
      path: "src/router/resolve.ts",
      line: 6,
      targetKind: "line",
      commentBody: "Include the tenant.",
      originalBody: "The cache key needs the tenant.",
    },
    {
      id: "b",
      title: "Rename helper",
      disposition: "non_blocking",
      decision: "skip",
      edited: false,
    },
  ],
};

it("renders a collapsed receipt and expands into posted and skipped findings", () => {
  const view = renderSlot({ component: PrReviewHistoryCard }, { record });
  expect(
    view.getByText("Review comments for kestrel-dev/flag-router#42"),
  ).toBeTruthy();
  expect(view.getByText("Requested changes")).toBeTruthy();
  expect(
    view.getByText("1 comment posted at 3f9c2e1. 1 finding skipped."),
  ).toBeTruthy();
  fireEvent.click(view.getByRole("button", { expanded: false }));
  expect(view.getByText("src/router/resolve.ts:6")).toBeTruthy();
  expect(view.getByText("Rename helper")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Show edits" }));
  expect(view.getByRole("button", { name: "Show final" })).toBeTruthy();
});

it("reads a stored record from a timeline payload", () => {
  expect(prReviewRecordFrom(record)?.status).toBe("submitted");
  expect(prReviewRecordFrom({ nope: true })).toBeNull();
});
