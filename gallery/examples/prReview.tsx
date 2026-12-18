import { useEffect, useRef, useState } from "react";
import {
  CardActionFooter,
  ReviewModalHeader,
  ReviewModalNavButtons,
  ReviewModalSidebar,
} from "../../src/app/kits/cards/index";
import { INLINE_REVIEW_CARD_CLASS } from "../../src/app/prReview/PrReviewCard";
import {
  PrReviewForm,
  type PrReviewFormLayout,
} from "../../src/app/prReview/PrReviewForm";
import { PrReviewHistoryCard } from "../../src/app/prReview/PrReviewHistory";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";
import type { TrackedPullRequest } from "../../src/domain/pullRequests";
import type {
  PrReviewCode,
  PrReviewSession,
  PrReviewStoredFinding,
} from "../../src/server/prReview/contracts";
import type { PrReviewHistory } from "../../src/server/prReview/history";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  ToolbarButton,
  ToolbarRow,
  Variant,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const PATH = "src/router/resolve.ts";
const SOURCE = [
  'import { LRUCache } from "./lru";',
  'import type { EvaluationContext, FlagRule } from "./types";',
  "",
  "const cache = new LRUCache<string, boolean>({ max: 5_000, ttl: 0 });",
  "",
  "export function resolveFlag(",
  "  flag: string,",
  "  rules: readonly FlagRule[],",
  "  context: EvaluationContext,",
  "): boolean {",
  "  const key = `${flag}:${context.userId}`;",
  "  const hit = cache.get(key);",
  "  if (hit !== undefined) return hit;",
  "  const rule = rules.find((candidate) => matches(candidate, context));",
  "  const value = rule ? Math.random() * 100 < rule.rollout : false;",
  "  cache.set(key, value);",
  "  return value;",
  "}",
].join("\n");
const OLD = SOURCE.replace(
  "  const key = `${flag}:${context.userId}`;\n",
  "  const key = `${context.tenantId}:${flag}:${context.userId}`;\n",
);
const PATCH = `@@ -9,7 +9,7 @@ export function resolveFlag(
   context: EvaluationContext,
 ): boolean {
-  const key = \`\${context.tenantId}:\${flag}:\${context.userId}\`;
+  const key = \`\${flag}:\${context.userId}\`;
   const hit = cache.get(key);
   if (hit !== undefined) return hit;
   const rule = rules.find((candidate) => matches(candidate, context));`;

function makeFinding(
  id: string,
  overrides: Partial<PrReviewStoredFinding>,
): PrReviewStoredFinding {
  return {
    id,
    title: "",
    disposition: "blocking",
    origin: "introduced",
    orientation: {
      path: PATH,
      side: "RIGHT",
      line: 11,
      symbol: "resolveFlag",
      context: "",
    },
    explanation: { steps: [] },
    assessment: {
      impact: "",
      verification: { method: "static", finderModel: "claude-opus-4" },
    },
    comment: {
      target: { kind: "line", path: PATH, side: "RIGHT", line: 11 },
      body: "",
    },
    addedAt: 1,
    revision: 1,
    ...overrides,
  };
}

const findings: PrReviewStoredFinding[] = [
  makeFinding("tenant-key", {
    title:
      "Cache key drops the tenant, so one tenant's flag value serves another",
    originCommit: "3f9c2e1",
    orientation: {
      path: PATH,
      side: "RIGHT",
      line: 11,
      symbol: "resolveFlag",
      context:
        "`resolveFlag` memoizes each evaluation in a process-wide LRU. This pull request shortened the cache key.",
    },
    explanation: {
      steps: [
        {
          text: "Tenant `north` resolves `beta-search` for user 7 and caches `true`.",
          line: 11,
        },
        {
          text: "Tenant `south` resolves the same flag for its user 7.",
          line: 12,
        },
        {
          text: "The lookup hits the `north` entry and returns `true`.",
          line: 13,
        },
      ],
    },
    assessment: {
      impact: "Flags leak across tenants, including kill switches.",
      verification: {
        method: "executed",
        command: "npm test -- resolve.test.ts",
        result: "1 failing: returns another tenant's cached value",
        finderModel: "claude-opus-4",
        verifierModel: "gpt-5",
        verifierOutcome: "confirmed",
      },
      fix: "Restore `context.tenantId` as the key's first segment.",
    },
    comment: {
      target: { kind: "line", path: PATH, side: "RIGHT", line: 11 },
      body: "This key no longer includes `context.tenantId`, so two tenants with the same user ID share a cached result.",
    },
  }),
  makeFinding("random-rollout", {
    title:
      "Percentage rollout uses Math.random, so a user's bucket changes per process",
    disposition: "non_blocking",
    origin: "inherited",
    orientation: {
      path: PATH,
      side: "RIGHT",
      line: 15,
      symbol: "resolveFlag",
      context: "Rollout picks a random number on each cache miss.",
    },
    explanation: {
      steps: [
        { text: "Two servers miss the cache for the same user.", line: 15 },
        { text: "Each draws a different number.", line: 15 },
      ],
    },
    assessment: {
      impact: "Users flip between variants when they hit different servers.",
      verification: { method: "static", finderModel: "claude-opus-4" },
      fix: "Hash `flag` and `userId` into a stable bucket.",
    },
    comment: {
      target: { kind: "line", path: PATH, side: "RIGHT", line: 15 },
      body: "Consider a stable hash bucket here.",
    },
  }),
  makeFinding("ttl-zero", {
    title: "Does a ttl of 0 mean entries never expire?",
    disposition: "question",
    origin: "unknown",
    orientation: {
      path: PATH,
      side: "RIGHT",
      line: 4,
      context: "The cache is created with `ttl: 0`.",
    },
    explanation: {
      steps: [{ text: "The LRU treats `0` as no expiry.", line: 4 }],
    },
    assessment: {
      impact: "Rule edits would never reach running servers.",
      verification: { method: "static", finderModel: "claude-opus-4" },
    },
    comment: {
      target: { kind: "line", path: PATH, side: "RIGHT", line: 4 },
      body: "Is `ttl: 0` meant to disable expiry?",
    },
  }),
  makeFinding("empty-rules", {
    title: "No test covers an empty rule list",
    disposition: "non_blocking",
    orientation: {
      path: PATH,
      side: "RIGHT",
      line: 14,
      context: "An empty list takes the `false` branch.",
    },
    explanation: {
      steps: [{ text: "`rules.find` returns undefined.", line: 14 }],
    },
    assessment: {
      impact: "A regression here would ship silently.",
      verification: { method: "static", finderModel: "claude-opus-4" },
    },
    comment: {
      target: { kind: "file", path: PATH },
      body: "Add a test for an empty rule list.",
    },
  }),
];

const baseSession: PrReviewSession = {
  session: "gallery",
  threadId: "gallery-thread",
  pullRequest: {
    repository: "kestrel-dev/flag-router",
    number: 214,
    headSha: "9b41d07c2e",
    title: "Shorten flag cache keys",
  },
  status: "awaiting_review",
  expectedCount: 4,
  findings,
  decisions: {},
  summary: "Thanks for the cleanup. One blocking issue with cache keys.",
  proposedEvent: "REQUEST_CHANGES",
  envelope: {
    event: "REQUEST_CHANGES",
    summary: "Thanks for the cleanup. One blocking issue with cache keys.",
  },
  hidden: false,
  updatedAt: 1,
};

function codeFor(id: string, moved = false): PrReviewCode {
  return {
    path: PATH,
    patch: PATCH,
    files: { old: OLD, new: SOURCE },
    commentable: { LEFT: [9, 10, 11, 12], RIGHT: [9, 10, 11, 12, 13, 14, 15] },
    threads:
      id === "tenant-key"
        ? [
            {
              id: "t1",
              author: "lee",
              body: "Was dropping the tenant intentional?",
              createdAt: "2024-05-01",
              line: 11,
              side: "RIGHT",
            },
          ]
        : [],
    anchor: moved ? { status: "moved", movedTo: 13 } : { status: "current" },
  };
}

const io = (moved = false) => ({
  loadCode: async (id: string) => codeFor(id, moved),
  saveDraft: async () => undefined,
});

const trackedPullRequest: TrackedPullRequest = {
  id: "pr-gallery-214",
  url: "https://github.com/kestrel-dev/flag-router/pull/214",
  hostname: "github.com",
  repository: "kestrel-dev/flag-router",
  number: 214,
  title: "Shorten flag cache keys",
  body: "Shortens the LRU cache key in `resolveFlag`.",
  hostId: "local",
  status: "failing",
  isDraft: false,
  reason: "1 check failing",
  checks: [
    {
      id: "c1",
      name: "unit-tests",
      state: "failed",
      url: "https://github.com/kestrel-dev/flag-router/checks/1",
      startedAt: null,
      completedAt: null,
    },
    {
      id: "c2",
      name: "typecheck",
      state: "passed",
      url: null,
      startedAt: null,
      completedAt: null,
    },
  ],
  headRefName: "fix/shorten-flag-cache-keys",
  baseRefName: "main",
  additions: 14,
  deletions: 6,
  changedFiles: 2,
  lastSuccessAt: Date.now() - 60_000,
  error: null,
  expiresAt: null,
  closedAt: null,
  mergedAt: null,
  author: "lee",
  viewerLogin: "tomdale",
  updatedAt: null,
  headRefOid: "9b41d07c2e",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "REVIEW_REQUIRED",
  autoMerge: null,
  commitsCount: 2,
  latestCommitAt: null,
  reviews: [],
  recentReviews: [],
  reviewsTotal: 0,
  reviewRequests: ["tomdale"],
  reviewThreadsTotal: 1,
  unresolvedReviewThreads: 1,
  reviewThreads: [],
  commentsTotal: 0,
  comments: [],
  unavailable: [],
  links: [],
};

function Card({
  session,
  streaming = false,
  moved = false,
  layout = "inline",
  onResult,
}: {
  session: PrReviewSession;
  streaming?: boolean;
  moved?: boolean;
  layout?: PrReviewFormLayout;
  onResult: (text: string) => void;
}) {
  return (
    <div className="gallery-trim w-full">
      <div
        className={
          layout === "inline" ? INLINE_REVIEW_CARD_CLASS : QUESTION_CARD_CLASS
        }
      >
        <PrReviewForm
          session={session}
          streaming={streaming}
          submittable={!streaming}
          trackedPullRequest={trackedPullRequest}
          layout={layout}
          {...io(moved)}
          onSubmit={(response) =>
            onResult(
              `${response.outcome}: ${response.findings.filter((f) => f.decision === "post").length} comments`,
            )
          }
          onDismiss={() => onResult("Dismissed")}
          busy={false}
        />
      </div>
    </div>
  );
}

/** Adds one finding every 1.5 seconds until the session holds them all. */
function useStreamedCount() {
  const [count, setCount] = useState(1);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearInterval(timer.current);
    },
    [],
  );
  const start = () => {
    setCount(1);
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      setCount((value) => {
        if (value >= findings.length && timer.current)
          window.clearInterval(timer.current);
        return Math.min(findings.length, value + 1);
      });
    }, 1500);
  };
  return [count, start] as const;
}

/** The agent's message above the card, as it reads in BB's timeline. */
function AgentMessage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-2 text-[14px] leading-relaxed text-foreground">
      <p className="m-0">
        Reviewed <code>kestrel-dev/flag-router#214</code> against the checkout
        at <code>9b41d07</code>. One blocking bug stands out: shortening the LRU
        key drops <code>context.tenantId</code>, allowing cached flag values to
        cross tenant boundaries.
      </p>
      <p className="m-0 text-muted-foreground">
        I also noted two non-blocking follow-ups and one question on cache
        expiry below.
      </p>
    </div>
  );
}

const revised: PrReviewSession = {
  ...baseSession,
  findings: [
    {
      ...findings[2]!,
      revision: 2,
      lastUserNote: "Check the LRU docs. I think 0 disables expiry.",
      reply:
        "Confirmed: `ttl: 0` disables expiry in this LRU. I rewrote the comment as a request.",
      previousBody: "Is `ttl: 0` meant to disable expiry?",
      comment: {
        ...findings[2]!.comment,
        body: "`ttl: 0` disables expiry, so rule edits never reach running servers. Set a TTL such as `60_000`.",
      },
    },
  ],
  expectedCount: 1,
};

const submitSession: PrReviewSession = {
  ...baseSession,
  decisions: {
    "tenant-key": { findingId: "tenant-key", decision: "post", updatedAt: 2 },
    "random-rollout": {
      findingId: "random-rollout",
      decision: "post",
      updatedAt: 2,
    },
    "ttl-zero": { findingId: "ttl-zero", decision: "skip", updatedAt: 2 },
    "empty-rules": { findingId: "empty-rules", decision: "post", updatedAt: 2 },
  },
  findings: findings.map((f) =>
    f.id === "random-rollout" ? { ...f, disposition: "blocking" } : f,
  ),
};

const pendingSubmitSession: PrReviewSession = {
  ...submitSession,
  session: "gallery-submit-pending",
  existingPendingReview: {
    id: 4,
    nodeId: "PRR_gallery",
    commentCount: 2,
    url: "https://github.com/kestrel-dev/flag-router/pull/214#pullrequestreview-4",
    body: "Started this pass yesterday; the rollout math still needs a look.",
    comments: [
      {
        id: "PRRC_1",
        path: PATH,
        body: findings[0]!.comment.body,
        subjectType: "LINE",
        side: "RIGHT",
        line: (findings[0]!.comment.target as { line: number }).line,
        startLine: null,
      },
      {
        id: "PRRC_2",
        path: "src/router/rules.ts",
        body: "Nit: rename `r` to `rule`.\n\nIt reads as a route elsewhere.",
        subjectType: "LINE",
        side: "RIGHT",
        line: 12,
        startLine: null,
      },
    ],
  },
};

const historySubmitted: PrReviewHistory = {
  kind: "pull-request-review",
  status: "submitted",
  session: "gallery",
  pullRequest: baseSession.pullRequest,
  review: {
    event: "REQUEST_CHANGES",
    body: baseSession.summary,
    commitId: "9b41d07c2e",
  },
  findings: [
    {
      id: "tenant-key",
      title: findings[0]!.title,
      disposition: "blocking",
      decision: "post",
      edited: true,
      path: PATH,
      line: 11,
      targetKind: "line",
      commentBody: "Restore `context.tenantId` in this key.",
      originalBody: findings[0]!.comment.body,
    },
    {
      id: "random-rollout",
      title: findings[1]!.title,
      disposition: "non_blocking",
      decision: "skip",
      edited: false,
    },
  ],
};

const historyDiscuss: PrReviewHistory = {
  kind: "pull-request-review",
  status: "discuss",
  session: "gallery",
  pullRequest: baseSession.pullRequest,
  findings: [
    {
      id: "ttl-zero",
      title: findings[2]!.title,
      disposition: "question",
      decision: "discuss",
      edited: false,
      feedback: "Check the LRU docs.",
      reply: "Confirmed: 0 disables expiry.",
    },
    {
      id: "tenant-key",
      title: findings[0]!.title,
      disposition: "blocking",
      decision: "post",
      edited: false,
    },
  ],
};

type Step = "stream" | "active" | "revised" | "moved" | "submit" | "pending";

const steps = [
  { value: "stream", label: "Streaming" },
  { value: "active", label: "Finding" },
  { value: "revised", label: "Revised" },
  { value: "moved", label: "Moved head" },
  { value: "submit", label: "Submit" },
  { value: "pending", label: "Pending review" },
] as const satisfies readonly { value: Step; label: string }[];

const prReviewSource = `import { PrReviewForm } from "../../src/app/prReview/PrReviewForm";

<PrReviewForm
  session={session}
  streaming={session.status === "streaming"}
  submittable
  loadCode={loadCode}
  saveDraft={saveDraft}
  onSubmit={submit}
  onDismiss={dismiss}
  busy={false}
/>`;

function PrReviewExample() {
  const [step, setStep] = useState<Step>("stream");
  const [layout, setLayout] = useState<PrReviewFormLayout>("inline");
  const [count, stream] = useStreamedCount();
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));
  const streaming = count < findings.length;
  const card = (() => {
    switch (step) {
      case "stream":
        return (
          <Card
            session={{
              ...baseSession,
              status: streaming ? "streaming" : "awaiting_review",
              findings: findings.slice(0, count),
            }}
            streaming={streaming}
            layout={layout}
            onResult={record}
          />
        );
      case "active":
        return <Card session={baseSession} layout={layout} onResult={record} />;
      case "revised":
        return <Card session={revised} layout={layout} onResult={record} />;
      case "moved":
        return (
          <Card
            session={{
              ...baseSession,
              session: "gallery-moved",
              currentHeadSha: "c41e9a0f3b",
            }}
            moved
            layout={layout}
            onResult={record}
          />
        );
      case "submit":
        return (
          <Card
            session={{ ...submitSession, session: "gallery-submit" }}
            layout={layout}
            onResult={record}
          />
        );
      case "pending":
        return (
          <Card
            session={pendingSubmitSession}
            layout={layout}
            onResult={record}
          />
        );
    }
  })();
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          label="Pull request review comments"
          sources={[
            "src/app/prReview/PrReviewForm.tsx",
            "src/app/prReview/FindingStep.tsx",
            "src/app/prReview/SubmitStep.tsx",
          ]}
          source={prReviewSource}
          controls={
            <>
              <ToolbarRow
                end={
                  <ToolbarButton
                    onClick={() => {
                      setStep("stream");
                      stream();
                    }}
                  >
                    Stream findings
                  </ToolbarButton>
                }
              >
                <Segmented
                  showLabel
                  label="Step"
                  value={step}
                  onChange={setStep}
                  options={steps}
                />
              </ToolbarRow>
              <ToolbarRow>
                <Segmented
                  showLabel
                  label="Layout"
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { value: "inline", label: "Inline" },
                    { value: "docked", label: "Docked" },
                  ]}
                />
              </ToolbarRow>
            </>
          }
        >
          <div className="space-y-3">
            {layout === "inline" ? <AgentMessage /> : null}
            <div key={`${step}-${layout}`}>{card}</div>
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section
        title="History"
        description="The record left in the thread after a submission or a discuss round."
      >
        <Stage flush sources={["src/app/prReview/PrReviewHistory.tsx"]}>
          <Variants minWidth="18rem">
            <Variant label="Submitted">
              <PrReviewHistoryCard record={historySubmitted} />
            </Variant>
            <Variant label="Discuss round">
              <PrReviewHistoryCard record={historyDiscuss} />
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section
        title="Shared modal chrome"
        description="Recessed header, grouped step sidebar, and footer navigation shared across PR review, review triage, and PR approval modals."
      >
        <Stage sources={["src/app/kits/cards/ReviewModalChrome.tsx"]}>
          <div className="overflow-hidden rounded-lg border border-border bg-background">
            <ReviewModalHeader
              title="Shorten flag cache keys"
              meta={<span>kestrel-dev/flag-router#214</span>}
              trailing={
                <span className="text-xs font-medium tabular-nums text-muted-foreground">
                  1 of 2 decided
                </span>
              }
              onClose={() => record("Closed preview")}
            />
            <div className="flex h-56 min-h-0">
              <ReviewModalSidebar
                ariaLabel="Preview findings"
                stepDataAttr="data-ws-preview-step"
                groups={[
                  {
                    key: "blocking",
                    heading: "Blocking",
                    items: [
                      {
                        id: "tenant-key",
                        title: "Cache key drops the tenant",
                        ariaLabel: "Cache key drops the tenant, approved",
                        tone: "complete",
                        mark: "post",
                        active: true,
                        detail: "Approved",
                        detailTone: "complete",
                        onSelect: () => record("Selected tenant-key"),
                      },
                      {
                        id: "rollout",
                        title: "Percentage rollout uses Math.random",
                        ariaLabel:
                          "Percentage rollout uses Math.random, skipped",
                        tone: "skip",
                        mark: "skip",
                        active: false,
                        dimmed: true,
                        detail: "Skipped",
                        detailTone: "muted",
                        onSelect: () => record("Selected rollout"),
                      },
                    ],
                  },
                ]}
                terminal={{
                  label: "Submit review",
                  active: false,
                  count: 1,
                  shortcut: "G",
                  onSelect: () => record("Selected submit"),
                }}
              />
              <div className="flex min-w-0 flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                Step content renders here.
              </div>
            </div>
            <CardActionFooter
              variant="modal"
              left={
                <ReviewModalNavButtons
                  onPrev={() => record("Prev")}
                  onNext={() => record("Next")}
                  prevDisabled
                  nextDisabled={false}
                />
              }
            />
          </div>
        </Stage>
      </Section>
    </>
  );
}

export const prReviewExample: GalleryExample = {
  id: "pr-review",
  title: "Pull request review comments",
  group: "Components",
  description:
    "Streaming review stepper for drafting, discussing, and submitting GitHub review comments.",
  render: () => <PrReviewExample />,
};
