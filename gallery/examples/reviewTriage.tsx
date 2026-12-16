import { useState } from "react";
import { INLINE_REVIEW_CARD_CLASS } from "../../src/app/prReview/PrReviewCard";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";
import {
  ReviewTriageForm,
  type ReviewTriageFormLayout,
} from "../../src/app/reviewTriage/ReviewTriageForm";
import { ReviewTriageHistoryCard } from "../../src/app/reviewTriage/ReviewTriageHistory";
import type { PrReviewCode } from "../../src/server/prReview/contracts";
import type {
  ReviewTriageResponse,
  ReviewTriageSession,
} from "../../src/server/reviewTriage/contracts";
import type { ReviewTriageHistory } from "../../src/server/reviewTriage/history";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  ToolbarRow,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import { samplePrChangesRequested } from "./fixtures";

const CACHE_CODE: PrReviewCode = {
  path: "src/cache/keys.ts",
  patch: [
    "@@ -12,7 +12,7 @@ export function buildCacheKey(tenantId: string, flag: string) {",
    "   const normalized = flag.trim().toLowerCase();",
    "-  return `${tenantId}:${normalized.slice(0, 12)}`;",
    "+  return `${tenantId}:${normalized}`;",
    " }",
  ].join("\n"),
  files: {
    old: "export function buildCacheKey(tenantId: string, flag: string) {\n  const normalized = flag.trim().toLowerCase();\n  return `${tenantId}:${normalized.slice(0, 12)}`;\n}\n",
    new: "export function buildCacheKey(tenantId: string, flag: string) {\n  const normalized = flag.trim().toLowerCase();\n  return `${tenantId}:${normalized}`;\n}\n",
  },
  commentable: { LEFT: [12, 13, 14, 15], RIGHT: [12, 13, 14, 15] },
  threads: [],
  anchor: { status: "current" },
};

const POLL_CODE: PrReviewCode = {
  path: "src/sync/poll.ts",
  patch: [
    "@@ -40,6 +40,8 @@ export async function reconnectLoop(client: Client) {",
    "   while (!client.closed) {",
    "     try {",
    "       await client.connect();",
    "+    } catch {",
    "+      await sleep(1_000);",
    "     }",
    "   }",
    " }",
  ].join("\n"),
  files: {
    old: "export async function reconnectLoop(client: Client) {\n  while (!client.closed) {\n    await client.connect();\n  }\n}\n",
    new: "export async function reconnectLoop(client: Client) {\n  while (!client.closed) {\n    try {\n      await client.connect();\n    } catch {\n      await sleep(1_000);\n    }\n  }\n}\n",
  },
  commentable: { LEFT: [40, 41, 42, 43], RIGHT: [40, 41, 42, 43, 44, 45, 46] },
  threads: [],
  anchor: { status: "current" },
};

const prReplySession: ReviewTriageSession = {
  session: "gallery-triage-pr",
  threadId: "thr_gallery",
  title: "Respond to Sam's review comments",
  summary: "Two threads fixed in 9a8b7c6d and one deferred as a follow-up PR.",
  pullRequest: {
    repository: "kestrel-dev/flag-router",
    number: 42,
    headSha: "9a8b7c6d",
    url: "https://github.com/kestrel-dev/flag-router/pull/42",
    title: "Keep full normalized flag names in cache keys",
  },
  status: "awaiting_review",
  items: [
    {
      id: "cache-key-collision",
      title: "Preserve full flag name instead of slicing to 12 chars",
      severity: "blocking",
      source: {
        author: "sam",
        body: "Two flags with the same 12-character prefix (`checkout-v2-a`, `checkout-v2-b`) collide in the cache key. Drop `.slice(0, 12)` here.",
        threadId: "PRRT_kwDOExample1",
        url: "https://github.com/kestrel-dev/flag-router/pull/42#discussion_r101",
      },
      location: {
        path: "src/cache/keys.ts",
        line: 13,
        side: "RIGHT",
        symbol: "buildCacheKey",
      },
      assessment: {
        summary:
          "Removed the 12-character truncation so normalized flag names stay unique per tenant.",
        rationale:
          "`hashCacheKey` already caps keys longer than 200 characters, so the truncation protected nothing.",
        fixedInCommit: "9a8b7c6d",
      },
      recommendedAction: "reply",
      reply: {
        body: "Good catch. Removed `.slice(0, 12)` in `9a8b7c6` and added a collision regression test.",
        resolveThread: true,
      },
      addedAt: 1,
      revision: 1,
    },
    {
      id: "poll-backoff",
      title: "Add capped exponential backoff on reconnect",
      severity: "non_blocking",
      source: {
        author: "sam",
        body: "A fixed 1s sleep can hammer the edge gateway during an outage. Worth switching to capped exponential backoff with jitter.",
        threadId: "PRRT_kwDOExample2",
        url: "https://github.com/kestrel-dev/flag-router/pull/42#discussion_r102",
      },
      location: {
        path: "src/sync/poll.ts",
        line: 44,
        side: "RIGHT",
        symbol: "reconnectLoop",
      },
      assessment: {
        summary: "Valid reliability improvement for reconnect storms.",
        rationale:
          "Touches timer cancellation and retry tests; cleaner as a focused follow-up PR.",
        effort: "Medium (reconnect loop + timer tests)",
      },
      recommendedAction: "reply",
      reply: {
        body: "Makes sense. I will track adding capped backoff with jitter in a follow-up PR to keep this fix focused.",
        resolveThread: false,
      },
      addedAt: 2,
      revision: 1,
    },
  ],
  decisions: {},
  hidden: false,
  updatedAt: 100,
};

const localAuditSession: ReviewTriageSession = {
  session: "gallery-triage-local",
  threadId: "thr_gallery",
  title: "Pre-ship audit findings",
  summary: "Three findings from the pre-ship check on the working checkout.",
  status: "awaiting_review",
  items: [
    {
      id: "empty-tenant",
      title: "Reject blank tenant IDs before building cache keys",
      severity: "blocking",
      location: {
        path: "src/cache/keys.ts",
        line: 12,
        side: "RIGHT",
        symbol: "buildCacheKey",
      },
      assessment: {
        summary:
          "An empty tenant ID produces `:flag`, sharing entries across misconfigured callers.",
        rationale: "Two-line guard prevents cross-tenant cache pollution.",
        effort: "2 lines + 1 test",
        proposedFix: "Throw when `tenantId.trim()` is empty.",
      },
      recommendedAction: "fix",
      addedAt: 1,
      revision: 1,
    },
    {
      id: "jitter-followup",
      title: "Add reconnect backoff with jitter",
      severity: "non_blocking",
      location: {
        path: "src/sync/poll.ts",
        line: 44,
        side: "RIGHT",
        symbol: "reconnectLoop",
      },
      assessment: {
        summary: "Fixed retry interval can synchronize retries across workers.",
        rationale: "Safe to defer into the reconnect hardening task.",
      },
      recommendedAction: "defer",
      addedAt: 2,
      revision: 1,
    },
  ],
  decisions: {},
  hidden: false,
  updatedAt: 100,
};

const historyRecord: ReviewTriageHistory = {
  kind: "review-triage",
  status: "confirmed",
  session: "gallery-triage-pr",
  title: "Respond to Sam's review comments",
  pullRequest: prReplySession.pullRequest,
  counts: { fix: 0, reply: 2, resolve: 1, defer: 0, skip: 0, discuss: 0 },
  items: [
    {
      id: "cache-key-collision",
      title: "Preserve full flag name instead of slicing to 12 chars",
      severity: "blocking",
      decision: "reply",
      edited: true,
      author: "sam",
      path: "src/cache/keys.ts",
      line: 14,
      replyBody:
        "Good catch. Dropped `.slice(0, 12)` in `9a8b7c6d` and added a collision test.",
      originalReplyBody:
        "Good catch. Removed `.slice(0, 12)` in `9a8b7c6d` and added a collision regression test.",
      resolveThread: true,
    },
    {
      id: "poll-backoff",
      title: "Add capped exponential backoff on reconnect",
      severity: "non_blocking",
      decision: "reply",
      edited: false,
      author: "sam",
      path: "src/sync/poll.ts",
      line: 44,
      replyBody:
        "Makes sense. I will track adding capped backoff with jitter in a follow-up PR to keep this fix focused.",
      resolveThread: false,
    },
  ],
};

function ReviewTriageGallery() {
  const [mode, setMode] = useState<"pr" | "local">("pr");
  const [layout, setLayout] = useState<ReviewTriageFormLayout>("docked");
  const [log, setLog] = useState<string[]>([]);
  const record = (response: ReviewTriageResponse) => {
    setLog((prev) => [
      `${response.outcome}: ${response.items.map((i) => `${i.id}=${i.decision}`).join(", ")}`,
      ...prev.slice(0, 4),
    ]);
  };
  const session = mode === "pr" ? prReplySession : localAuditSession;

  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          label="Review and comment triage"
          sources={[
            "src/app/reviewTriage/ReviewTriageForm.tsx",
            "src/app/reviewTriage/TriageItemStep.tsx",
            "src/app/reviewTriage/TriageConfirmStep.tsx",
          ]}
          controls={
            <ToolbarRow>
              <Segmented
                showLabel
                label="Triage mode"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "pr", label: "PR comments" },
                  { value: "local", label: "Local audit" },
                ]}
              />
              <Segmented
                showLabel
                label="Layout"
                value={layout}
                onChange={setLayout}
                options={[
                  { value: "docked", label: "Docked" },
                  { value: "inline", label: "Inline" },
                ]}
              />
            </ToolbarRow>
          }
        >
          <div className="gallery-trim w-full">
            <div
              className={
                layout === "inline"
                  ? INLINE_REVIEW_CARD_CLASS
                  : QUESTION_CARD_CLASS
              }
            >
              <ReviewTriageForm
                key={`${session.session}-${layout}`}
                session={session}
                submittable
                layout={layout}
                trackedPullRequest={
                  mode === "pr" ? samplePrChangesRequested : null
                }
                loadCode={async (itemId) =>
                  itemId.includes("poll") || itemId.includes("jitter")
                    ? POLL_CODE
                    : CACHE_CODE
                }
                saveDraft={async () => undefined}
                onSubmit={record}
                onDismiss={() =>
                  setLog((prev) => ["dismissed", ...prev.slice(0, 4)])
                }
                busy={false}
              />
            </div>
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>
      <Section
        title="History"
        description="The record left in the thread once review triage is confirmed."
      >
        <Stage
          label="Timeline receipt"
          sources={["src/app/reviewTriage/ReviewTriageHistory.tsx"]}
        >
          <ReviewTriageHistoryCard record={historyRecord} />
        </Stage>
      </Section>
    </>
  );
}

export const reviewTriageExample: GalleryExample = {
  id: "review-triage",
  title: "Review triage",
  group: "Components",
  description:
    "Step through incoming pull request review comments or local audit findings with code diffs, editable replies, and per-thread resolution.",
  fullWidth: true,
  render: () => <ReviewTriageGallery />,
};
