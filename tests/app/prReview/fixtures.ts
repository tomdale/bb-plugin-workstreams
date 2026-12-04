import type {
  PrReviewCode,
  PrReviewSession,
  PrReviewStoredFinding,
} from "../../../src/server/prReview/contracts.ts";

export const FILE = [
  'import { LRUCache } from "./lru";',
  "",
  "const cache = new LRUCache<string, boolean>({ max: 5_000 });",
  "",
  "export function resolveFlag(flag: string, context: Context): boolean {",
  "  const key = `${flag}:${context.userId}`;",
  "  const hit = cache.get(key);",
  "  if (hit !== undefined) return hit;",
  "  const value = evaluate(flag, context);",
  "  cache.set(key, value);",
  "  return value;",
  "}",
].join("\n");

export function finding(
  id: string,
  overrides: Partial<PrReviewStoredFinding> = {},
): PrReviewStoredFinding {
  return {
    id,
    title: `Cache key omits the tenant (${id})`,
    disposition: "blocking",
    origin: "introduced",
    originCommit: "3f9c2e1aa",
    orientation: {
      path: "src/router/resolve.ts",
      side: "RIGHT",
      line: 6,
      symbol: "resolveFlag",
      context: "Resolves a flag and caches the result per user.",
    },
    explanation: {
      steps: [
        { text: "Tenant A resolves `beta` for user 7.", line: 6 },
        { text: "Tenant B reads the cached value.", line: 7 },
      ],
    },
    assessment: {
      impact: "Flags leak across tenants.",
      verification: {
        method: "executed",
        command: "npm test -- resolve",
        result: "1 failing",
        finderModel: "claude-opus-4",
        verifierModel: "gpt-5",
        verifierOutcome: "confirmed",
      },
      fix: "Include `context.tenantId` in the key.",
    },
    comment: {
      target: {
        kind: "line",
        path: "src/router/resolve.ts",
        side: "RIGHT",
        line: 6,
      },
      body: "The cache key needs the tenant.",
    },
    addedAt: 1000,
    revision: 1,
    ...overrides,
  };
}

export function session(
  findings: PrReviewStoredFinding[],
  overrides: Partial<PrReviewSession> = {},
): PrReviewSession {
  return {
    session: "s1",
    threadId: "t1",
    pullRequest: {
      repository: "kestrel-dev/flag-router",
      number: 42,
      headSha: "3f9c2e1aa0",
    },
    status: "awaiting_review",
    expectedCount: findings.length,
    findings,
    decisions: {},
    summary: "Two issues.",
    proposedEvent: "COMMENT",
    envelope: { event: "COMMENT", summary: "" },
    hidden: false,
    updatedAt: 1,
    ...overrides,
  };
}

export const CODE: PrReviewCode = {
  path: "src/router/resolve.ts",
  patch:
    "@@ -5,3 +5,4 @@\n export function resolveFlag() {\n+  const key = `${flag}:${context.userId}`;\n   const hit = cache.get(key);\n   if (hit !== undefined) return hit;",
  files: { old: FILE, new: FILE },
  commentable: { LEFT: [], RIGHT: [5, 6, 7, 8] },
  threads: [
    {
      id: "c1",
      author: "lee",
      body: "Same question here.",
      createdAt: "2024-01-01",
      line: 6,
      side: "RIGHT",
    },
  ],
  anchor: { status: "current" },
};
