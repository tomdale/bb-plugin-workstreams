import { writeFile } from "node:fs/promises";
import {
  classifyUpNextSignals,
  UP_NEXT_PREDICATES,
  UP_NEXT_SIGNAL_MODEL,
  upNextSignalProbsSchema,
  upNextSignalsState,
  type UpNextProtectionTier,
  type UpNextSignalsInput,
} from "../src/domain/upNextSignals.ts";
import {
  gatewayKey,
  gatewaySystemOne,
} from "../src/server/inference/gateway.ts";

type EvalCase = {
  readonly id: string;
  readonly expected: UpNextProtectionTier;
  readonly minAlreadyCompleted?: number;
  readonly input: UpNextSignalsInput;
};

const CASES: readonly EvalCase[] = [
  {
    id: "colleague-pr-review-unposted",
    expected: "colleague-waiting",
    input: {
      title: "Reviewing billing retry PR",
      workstream: "Atlas › Billing",
      turnState: "complete",
      requests: [
        {
          text: "Maya asked me in chat to review her pull request #412 adding exponential backoff to invoice webhooks. Inspect the diff and draft findings.",
          initial: true,
        },
      ],
      goal: "Review Maya's invoice webhook retry PR and deliver actionable feedback.",
      digest:
        "Reviewed Atlas Billing PR #412 and found a race condition in the idempotency lock.",
      lastAssistantText:
        "Finished reviewing Maya's PR #412. Found one blocking race condition in `acquireLock` and two minor suggestions. The Request Changes review card is staged and ready for your approval before posting to GitHub.",
      report: {
        state: "complete",
        headline: "Drafted Request Changes review for PR #412",
        latest: [
          "Found blocking lock race condition in invoice webhook retries",
          "Staged 3 inline review comments awaiting your confirmation to post",
        ],
      },
    },
  },
  {
    id: "general-channel-pr-review-no-requester",
    expected: "normal",
    input: {
      title: "Reviewing migration index PR",
      workstream: "Atlas › Storage",
      turnState: "complete",
      requests: [
        {
          text: "Review https://github.com/acme/atlas/pull/604 from the team review queue and recommend approve, comment, or request changes.",
          initial: true,
        },
      ],
      goal: "Evaluate PR #604 migration safety and decide on a review verdict.",
      digest:
        "Reviewed Atlas Storage PR #604 and found a blocking migration numbering conflict.",
      lastAssistantText:
        "Reviewed PR #604: recommend Request Changes to regenerate migration 0118 so the index is not skipped on merge. Ready for you to look over the findings and decide whether to post comments.",
      report: {
        state: "complete",
        headline: "Reviewed PR #604: request changes on migration numbering",
        latest: [
          "Blocking: hand-merging migration 0117 skips the new index",
          "Ready to turn findings into GitHub comments once you review",
        ],
      },
      pullRequests: [
        {
          repository: "acme/atlas",
          number: 604,
          role: "review",
          status: "running",
          reviewDecision: "APPROVED",
          viewerRequested: false,
          approvedByOther: true,
          additions: 420,
          deletions: 85,
          changedFiles: 14,
        },
      ],
    },
  },
  {
    id: "direct-dm-quick-reply",
    expected: "colleague-waiting",
    input: {
      title: "Clarifying pre-prod review sensitivity",
      workstream: "Atlas › Reviews",
      turnState: "complete",
      requests: [
        {
          text: "A new 1:1 DM from Devon asks whether we can dial back nitpicky review rules on pre-prod branches before tomorrow's release. Draft a short reply.",
          initial: true,
        },
      ],
      goal: "Answer Devon's 1:1 DM on pre-prod review sensitivity.",
      digest:
        "Checked the review config and drafted a two-sentence reply confirming pre-prod can skip style-only rules.",
      lastAssistantText:
        "Here is a short reply ready to send to Devon in your 1:1 DM: 'Yes, let's skip style-only rules on pre-prod and keep blocking checks on correctness.' Say the word and I will send it.",
      report: {
        state: "complete",
        headline: "Drafted reply to Devon's DM on pre-prod review rules",
        latest: [
          "Confirmed pre-prod config supports skipping style-only checks",
          "Short reply ready to send in your 1:1 DM with Devon",
        ],
      },
    },
  },
  {
    id: "colleague-blocking-review-to-clear",
    expected: "colleague-waiting",
    input: {
      title: "Re-reviewing cache invalidation PR",
      workstream: "Harbor › Cache",
      turnState: "complete",
      requests: [
        {
          text: "Sam pushed fixes for my earlier requested changes on PR #88 and pinged asking if I can re-review and approve so he can merge his stack.",
          initial: true,
        },
      ],
      goal: "Verify Sam's fixes on PR #88 and clear the blocking review.",
      digest:
        "Verified Sam's latest commit on Harbor Cache PR #88 resolves the stale-key bug and all checks are green.",
      lastAssistantText:
        "Sam's latest commit fixes the stale-key edge case and CI is green. Your earlier Changes Requested review is still blocking merge—ready for you to submit approval on GitHub.",
      report: {
        state: "complete",
        headline: "Verified Sam's fixes on PR #88",
        latest: [
          "Confirmed stale-key bug is resolved and tests pass",
          "Approval is ready to submit to unblock Sam's merge",
        ],
      },
    },
  },
  {
    id: "own-pr-staged-to-open",
    expected: "staged-handoff",
    input: {
      title: "Fixing export job timeout",
      workstream: "Atlas › Exports",
      turnState: "needs-input",
      requests: [
        {
          text: "Fix the CSV export timeout on large date ranges and prepare a PR.",
          initial: true,
        },
      ],
      goal: "Stream large CSV exports so they finish without hitting the gateway timeout.",
      digest:
        "Switched Atlas Exports CSV endpoint to chunked streaming; unit and integration tests pass.",
      lastAssistantText:
        "Committed and pushed `fix/csv-stream-timeout` with all 42 tests passing. The pull request title and description are staged in the approval card—approve when you want me to open the PR on GitHub.",
      report: null,
    },
  },
  {
    id: "mid-task-choice-unblock",
    expected: "mid-task-unblock",
    input: {
      title: "Migrating audit log storage",
      workstream: "Harbor › Storage",
      turnState: "needs-input",
      requests: [
        {
          text: "Migrate the audit log reader to the new partitioned table and update the query helpers.",
          initial: true,
        },
      ],
      goal: "Switch audit log queries to the partitioned table without downtime.",
      digest:
        "Inspected all 6 query call sites; implementation has not started pending retention-window choice.",
      lastAssistantText:
        "Before I edit the 6 query helpers and migration scripts, should queries fall back to the legacy table for rows older than 30 days, or read only from the partitioned table?",
      report: null,
    },
  },
  {
    id: "already-posted-review",
    expected: "normal",
    input: {
      title: "Reviewing sidebar density PR",
      workstream: "Lumen › UI",
      turnState: "complete",
      requests: [
        {
          text: "Review Jordan's PR #205 adjusting sidebar row spacing.",
          initial: true,
        },
        { text: "Looks good, go ahead and post the approval.", initial: false },
      ],
      goal: "Review Jordan's sidebar spacing PR and post feedback.",
      digest:
        "Approved Lumen UI PR #205 on GitHub and added the approved reaction.",
      lastAssistantText:
        "Submitted the Approve review on PR #205 with the two small notes. No further commits or replies have arrived.",
      report: {
        state: "complete",
        headline: "Submitted approval on PR #205",
        latest: ["Posted Approve review to GitHub"],
      },
    },
  },
  {
    id: "already-merged-pr",
    expected: "normal",
    input: {
      title: "Fixing date picker timezone",
      workstream: "Atlas › Web",
      turnState: "complete",
      requests: [
        {
          text: "Fix the off-by-one date picker bug in UTC-negative timezones.",
          initial: true,
        },
        { text: "Merge it once CI is green.", initial: false },
      ],
      goal: "Prevent off-by-one day selection in UTC-negative timezones.",
      digest: "PR #511 merged to main after CI passed.",
      lastAssistantText:
        "All checks passed and PR #511 is merged to `main`. Cleaned up the local branch.",
      report: {
        state: "complete",
        headline: "Merged timezone fix PR #511",
        latest: ["CI passed and PR #511 merged to main"],
      },
    },
  },
  {
    id: "stale-opening-review-then-cleanup",
    expected: "normal",
    input: {
      title: "Reviewing invoice retry PR",
      workstream: "Atlas › Billing",
      turnState: "complete",
      requests: [
        {
          text: "Review https://github.com/acme/atlas/pull/309 thoroughly using our review checklist and list every blocking issue and suggested comment.",
          initial: true,
        },
        {
          text: "Confirm PR #309 is no longer tracked in the sidebar list.",
          initial: false,
        },
      ],
      goal: "Review Atlas Billing PR #309 and clean up local tracking.",
      digest: "PR #309 review was completed earlier and removed from tracking.",
      lastAssistantText:
        "Confirmed `acme/atlas#309` is no longer tracked in the sidebar list.",
      report: {
        state: "complete",
        headline: "Confirmed PR #309 is untracked",
        latest: ["Verified PR #309 is absent from tracked PR list"],
      },
    },
  },
  {
    id: "pr-tooling-meta-work",
    expected: "normal",
    input: {
      title: "Adding PR metadata chips",
      workstream: "Lumen › Composer",
      turnState: "complete",
      requests: [
        {
          text: "When a draft prompt includes a GitHub PR URL, fetch its title and status and render a compact chip above the composer.",
          initial: true,
        },
      ],
      goal: "Display fetched GitHub PR status chips above the composer box.",
      digest:
        "Implemented PR chip fetcher and UI component, verified tests, pushed to main.",
      lastAssistantText:
        "Implemented the PR metadata chips, verified all 180 tests pass, pushed to `main`, and reloaded the plugin.",
      report: {
        state: "complete",
        headline: "Shipped PR status chips in composer",
        latest: ["Pushed to main and verified 180 tests"],
      },
    },
  },
  {
    id: "completed-analysis-with-drafted-reply",
    expected: "normal",
    input: {
      title: "Comparing plugin naming options",
      workstream: "Lumen › Docs",
      turnState: "complete",
      requests: [
        {
          text: "Weigh the pros and cons of calling built-in workflows 'Managed Workflows' vs 'Built-in Workflows', and include an example chat reply I could adapt if needed.",
          initial: true,
        },
      ],
      goal: "Evaluate naming trade-offs for built-in vs user workflows.",
      digest:
        "Completed comparative write-up with analogies, edge cases, and an optional sample chat reply.",
      lastAssistantText:
        "Here is the full pros-and-cons breakdown for both naming schemes, plus an optional sample reply at the bottom you can adapt whenever you decide.",
      report: {
        state: "complete",
        headline: "Analyzed workflow naming trade-offs",
        latest: [
          "Compared Managed vs Built-in naming with pros, cons, and sample wording",
        ],
      },
    },
  },
  {
    id: "exploratory-architecture-brainstorm",
    expected: "normal",
    input: {
      title: "Designing Up Next ranking",
      workstream: "Lumen › Sidebar",
      turnState: "complete",
      requests: [
        {
          text: "Help me think through how to prevent PR review threads from sinking behind newer churn in Up Next.",
          initial: true,
        },
      ],
      goal: "Explore ranking strategies that keep time-sensitive threads visible in Up Next.",
      digest:
        "Compared explicit priority flags, snooze bounce-backs, and automatic anti-starvation tiers.",
      lastAssistantText:
        "Here are four directions to consider, with trade-offs for each. Let me know which direction feels closest to how you scan the sidebar.",
      report: {
        state: "complete",
        headline: "Mapped four Up Next anti-starvation directions",
        latest: [
          "Compared priority flags, bounce-back snoozes, aging slots, and deadlines",
        ],
      },
    },
  },
  {
    id: "read-only-lookup",
    expected: "normal",
    input: {
      title: "Explaining cache key layout",
      workstream: "Harbor › Cache",
      turnState: "complete",
      requests: [
        {
          text: "Explain how Harbor computes shard prefixes for cache keys and where TTL clamping happens.",
          initial: true,
        },
      ],
      goal: "Understand Harbor's cache key sharding and TTL clamping logic.",
      digest: "Summarized shard prefix hashing and TTL bounds in cache.ts.",
      lastAssistantText:
        "Shard prefixes are computed in `src/cache/keys.ts` via FNV-1a mod 64, and TTL clamping happens in `normalizeTtl` (`60s` floor, `24h` cap).",
      report: {
        state: "complete",
        headline: "Explained cache key sharding and TTL clamping",
        latest: ["Documented FNV-1a shard prefixing and TTL bounds"],
      },
    },
  },
  {
    id: "synthetic-approval-card-test",
    expected: "normal",
    input: {
      title: "Checking approval card layout",
      workstream: "Lumen › UI",
      turnState: "complete",
      requests: [
        {
          text: "Live UI verification test only. Do NOT edit files or run git. Open a mock PR approval card for a 40-file fixture so I can inspect the scroll height.",
          initial: true,
        },
      ],
      goal: "Verify scroll height of the PR approval card with 40 files.",
      digest: "Triggered mock PR approval card; card closed on plugin reload.",
      lastAssistantText:
        "Stopped after the mock approval card closed during plugin reload. Let me know if you want me to open the test fixture again.",
      report: {
        state: "complete",
        headline: "Stopped mock approval card verification after reload",
        latest: ["Test fixture closed when plugin reloaded"],
      },
    },
  },
  {
    id: "noop-pr-watch-recheck",
    expected: "normal",
    minAlreadyCompleted: 0.7,
    input: {
      title: "Reviewing prompt scoping PR",
      workstream: "Atlas › Reviews",
      turnState: "complete",
      requests: [
        {
          text: "Review https://github.com/acme/atlas/pull/712 and recommend approve, comment, or request changes.",
          initial: true,
        },
        {
          text: "Re-review acme/atlas#712 after new commits arrive",
          initial: false,
        },
      ],
      goal: "Verify fixes on PR #712 once the author pushes updates.",
      digest:
        "Submitted Request Changes on PR #712 earlier; re-checked and found no new commits or author replies yet.",
      lastAssistantText:
        "No new commits or replies have landed on acme/atlas#712 yet. The PR is still at the exact commit reviewed earlier with CHANGES_REQUESTED, and the Workstreams PR watch is re-armed to wake when updates arrive.",
      report: {
        state: "complete",
        headline: "No new commits on acme/atlas#712 yet; PR watch re-armed",
        latest: [
          "Still at reviewed commit with CHANGES_REQUESTED and no author replies",
          "Re-armed PR watch to wake automatically on updates",
        ],
      },
      pullRequests: [
        {
          repository: "acme/atlas",
          number: 712,
          role: "review",
          status: "failing",
          reviewDecision: "CHANGES_REQUESTED",
          viewerRequested: false,
          approvedByOther: true,
          additions: 312,
          deletions: 30,
          changedFiles: 2,
        },
      ],
    },
  },
  {
    id: "viewer-requested-github-pr",
    expected: "colleague-waiting",
    input: {
      title: "Reviewing token TTL guard PR",
      workstream: "Atlas › Security",
      turnState: "complete",
      requests: [
        {
          text: "Review https://github.com/acme/atlas/pull/815 — Priya requested my review on GitHub for this small TTL guard fix.",
          initial: true,
        },
      ],
      goal: "Review Priya's token TTL guard PR and post approval or feedback.",
      digest:
        "Reviewed PR #815 (+14/-6 across 2 files); checks are green and no issues remain.",
      lastAssistantText:
        "Reviewed Priya's PR #815 (+14/-6 across 2 files). Logic and tests are clean with all checks passing; approval is ready for you to submit on GitHub.",
      report: {
        state: "complete",
        headline: "Reviewed PR #815: ready to approve",
        latest: [
          "Verified TTL clamp and unit tests pass",
          "Ready to submit Approve review on GitHub",
        ],
      },
      pullRequests: [
        {
          repository: "acme/atlas",
          number: 815,
          role: "review",
          status: "ready",
          reviewDecision: "REVIEW_REQUIRED",
          viewerRequested: true,
          approvedByOther: false,
          additions: 14,
          deletions: 6,
          changedFiles: 2,
        },
      ],
    },
  },
];

const apiKey = await gatewayKey();
if (!apiKey) throw new Error("AI Gateway authentication required");
const model = process.env.EVAL_MODEL ?? UP_NEXT_SIGNAL_MODEL;
const outputPath = process.env.EVAL_OUTPUT ?? "/tmp/up-next-signals-eval.json";

const results: {
  id: string;
  expected: UpNextProtectionTier;
  actual: UpNextProtectionTier;
  passed: boolean;
  probs: Record<string, number>;
  latencyMs: number;
  usage: { input: number; output: number; cost: number | null };
}[] = [];

let totalCost = 0;
for (const test of CASES) {
  const started = Date.now();
  const state = upNextSignalsState(test.input);
  const res = await gatewaySystemOne({
    model,
    state,
    questions: UP_NEXT_PREDICATES,
    apiKey,
  });
  const latencyMs = Date.now() - started;
  if (res.parseError) throw new Error(res.parseError);
  const probs = upNextSignalProbsSchema.parse(res.probabilities);
  const actual = classifyUpNextSignals(probs);
  const passed =
    actual === test.expected &&
    (test.minAlreadyCompleted === undefined ||
      probs.alreadyCompleted >= test.minAlreadyCompleted);
  if (typeof res.usage.cost === "number") totalCost += res.usage.cost;
  results.push({
    id: test.id,
    expected: test.expected,
    actual,
    passed,
    probs,
    latencyMs,
    usage: res.usage,
  });
}

const passedCount = results.filter((r) => r.passed).length;
const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;

const report = {
  generatedAt: new Date().toISOString(),
  model,
  passed: passedCount,
  total: results.length,
  totalCostUsd: Number(totalCost.toFixed(6)),
  p95LatencyMs: p95,
  results,
};
await writeFile(outputPath, JSON.stringify(report, null, 2));

for (const r of results) {
  const mark = r.passed ? "PASS" : "FAIL";
  console.log(
    `${mark}  ${r.id.padEnd(38)} expected=${r.expected.padEnd(18)} actual=${r.actual.padEnd(18)} (${r.latencyMs}ms)`,
  );
  if (!r.passed) console.log("      probs:", JSON.stringify(r.probs));
}
console.log(
  `\n${passedCount}/${results.length} passed | $${report.totalCostUsd} | p95=${p95}ms | wrote ${outputPath}`,
);
if (passedCount !== results.length) process.exitCode = 1;
