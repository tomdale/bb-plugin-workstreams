import { vi } from "vitest";
import { createTestPluginHost } from "../test-host.ts";
import { openDatabase } from "../../../src/server/db.ts";
import { PrReviewSessionStore } from "../../../src/server/prReview/session-store.ts";
import type { PrReviewFindingInput } from "../../../src/server/prReview/contracts.ts";
export const pullRequest = {
  repository: "example/widgets",
  number: 7,
  headSha: "abcdef1",
};
export const threadId = "review";
export function finding(id: string): PrReviewFindingInput {
  return {
    id,
    title: `Check ${id}`,
    disposition: "blocking",
    origin: "introduced",
    orientation: {
      path: "widget.ts",
      side: "RIGHT",
      line: 3,
      context: "Loads widgets.",
    },
    explanation: { steps: [{ text: "Read the saved widget." }] },
    assessment: {
      impact: "Drops the widget.",
      verification: { method: "static", finderModel: "reviewer" },
    },
    comment: {
      body: `Keep ${id}`,
      target: { kind: "line", path: "widget.ts", line: 3, side: "RIGHT" },
    },
  };
}
export function setup() {
  const host = createTestPluginHost({ pluginId: "workstreams" });
  const db = openDatabase(host.bb);
  const publish = vi.fn();
  const sessions = new PrReviewSessionStore(db, publish);
  return { host, db, publish, sessions };
}
