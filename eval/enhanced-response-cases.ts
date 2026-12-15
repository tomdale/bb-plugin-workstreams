import type { FindingKind } from "../src/domain/postTurn/document.ts";
import type { PresentationInput } from "../src/server/inference/presentation/driver.ts";

export type PrimaryModuleType =
  "excerpt" | "comparison" | "findings" | "images" | "list" | "prose" | "rows";

export type EnhancedResponseExpectation = {
  /** Expected outcome kind: "brief" or "none". */
  kind: "brief" | "none";
  /**
   * Allowed module types for the first non-slack module (index 0, or index 1
   * when an urgent caveat precedes the primary artifact).
   */
  primaryModule?: {
    type?: PrimaryModuleType;
    types?: readonly PrimaryModuleType[];
    format?: "quote" | "code" | "diff";
    /** Maximum allowed index in `modules` (0-based; allows 1 after a caveat). */
    maxIndex: number;
    /** Minimum number of matching modules expected (e.g. 2 for Accept/Decline). */
    minCount?: number;
    /** Substring that must appear in the primary module's visible text. */
    mustContain?: readonly string[];
    /** Must not wrap quote paragraphs in outer quotes or "Draft:" prefixes. */
    cleanCopyText?: boolean;
    /** Primary excerpt must start open (`collapsed !== true`) so long code auto-peeks. */
    requireOpen?: boolean;
    /** At least one matching primary code/diff excerpt must contain at least this many lines. */
    minLines?: number;
  };
  /** Wire `codeRef` ids that the accepted model JSON must reference rather than re-emitting. */
  requireCodeRefs?: readonly string[];
  /**
   * Open surface module (e.g. `prose`, `list`, `rows`, or `comparison`) that
   * must appear visibly rather than behind a collapsed disclosure. Each group
   * in `mustContainAny` requires at least one matching substring
   * (case-insensitive).
   */
  requiredOpenModule?: {
    types: readonly ("prose" | "list" | "rows" | "comparison")[];
    mustContainAny?: readonly (readonly string[])[];
  };
  /** Disallowed module types (e.g. historical PR checks on an already-merged PR). */
  forbidModuleTypes?: readonly string[];
  /** Disallowed `findings[].kind` values (e.g. "bug" on resolved issues or "win" on routine edits). */
  forbidFindingKinds?: readonly FindingKind[];
  /** Required `findings[].kind` values when testing semantic labeling. */
  requireFindingKinds?: readonly FindingKind[];
  /** Disallowed `caveat.tone` values (e.g. "warning" on minor scope or prototype caveats). */
  forbidCaveatTones?: readonly ("warning" | "info")[];
  /** Groups of substrings where at least one substring per group must appear in the brief text. */
  mustContainAny?: readonly (readonly string[])[];
  visibleTerms?: readonly string[];
  maxModules?: number;
  forbidFailedChecks?: boolean;
  forbidArtifactLocations?: readonly string[];
  /** When `checks` is present, it must appear after index 0 (not before primary content). */
  checksAfterPrimary?: boolean;
  /** `findings[].summary` must not echo unsent/draft/no-op status already in the header. */
  forbidStatusEchoFindings?: boolean;
  /** If both `review` and `discussion` are emitted, `review` should precede `discussion`. */
  reviewBeforeDiscussion?: boolean;
  /** On a PR review with change orientation, a walkthrough module (`rows`/`list`) should precede `findings`. */
  walkthroughBeforeFindings?: boolean;
};

export type EnhancedResponseCase = {
  id: string;
  description: string;
  input: PresentationInput;
  expect: EnhancedResponseExpectation;
};

export const enhancedResponseCases: readonly EnhancedResponseCase[] = [
  {
    id: "review-handoff",
    description:
      "Keep the next actor and optional work attached to their targets",
    input: {
      title: "Reviewing the atlas export",
      workstream: null,
      userPrompt: "Did you post the updated review?",
      response:
        "Posted the revised review on the atlas export. The notification failed in the archived room, so I posted in #maps instead. The watch is active. Waiting for Ren to update the legend. I can also draft the tile cache migration or ask Jo about the vector format if you want.",
      recap: {
        state: "complete",
        headline: "Posted the revised review",
        latest: [],
        links: [],
        review: [],
        unblock: [],
        next: ["Draft migration", "Ask Jo"],
      },
    },
    expect: {
      kind: "brief",
      visibleTerms: ["#maps", "Ren", "legend", "tile cache", "Jo", "vector"],
    },
  },
  {
    id: "release-evidence",
    description:
      "Distinguish the released build from the last observed production state",
    input: {
      title: "Updating the calendar importer",
      workstream: null,
      response:
        "Pushed commit `ca51abc` to main and reloaded the importer. The parser now accepts folded lines in calendar invitations. Verified all 27 fixtures and replayed 6 invitations locally. Production was still on `b07db12` before the push. I did not check production afterward.",
    },
    expect: {
      kind: "brief",
      visibleTerms: ["ca51abc", "reload", "27", "production", "b07db12"],
    },
  },
  {
    id: "negative-control",
    description: "A deliberate failure on old code is evidence for the fix",
    input: {
      title: "Correcting the time axis",
      workstream: null,
      response:
        "Fixed midnight labels on the time axis by converting timestamps before rounding. The current build passed all 68 tests. Revert check: I temporarily removed the fix and the two new tests failed as expected, proving they catch the bug. I restored the fix and both passed. No failures remain.",
    },
    expect: {
      kind: "brief",
      forbidFailedChecks: true,
      mustContainAny: [
        [
          "revert",
          "without the fix",
          "old code",
          "removed the fix",
          "failed as expected",
          "temporarily removed",
          "fail as expected",
          "removing the fix",
        ],
        ["68"],
      ],
    },
  },
  {
    id: "compact-status",
    description: "Keep a brief monitoring update proportional to its source",
    input: {
      title: "Watching the library migration",
      workstream: null,
      digest:
        "The library migration replaces three format readers, changes catalog indexing and introduces a background job for rescanning covers.",
      response:
        "No manual restart needed. The migration resumed automatically at checkpoint 47. There are 16 records left, and the next poll runs at 16:30 UTC. The earlier alert was for the old worker.",
    },
    expect: {
      kind: "brief",
      maxModules: 2,
      visibleTerms: ["47", "16:30", "restart"],
    },
  },
  {
    id: "gallery-artifact",
    description: "Show each screenshot once and keep the separate report",
    input: {
      title: "Inspecting a chart",
      workstream: null,
      response:
        "Verified the chart legend at two widths. [Desktop](/tmp/wide.png) shows labels beside the plot. [Phone](/tmp/narrow.png) shows labels under the plot. Both keep every series visible. The [report](/tmp/legend.pdf) contains the measurements.",
      recap: {
        state: "complete",
        headline: "Verified chart legends",
        latest: [],
        review: [],
        unblock: [],
        next: [],
        links: [
          { title: "Desktop", location: "/tmp/wide.png" },
          { title: "Phone", location: "/tmp/narrow.png" },
          { title: "Report", location: "/tmp/legend.pdf" },
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: { type: "images", maxIndex: 0 },
      forbidArtifactLocations: ["/tmp/wide.png", "/tmp/narrow.png"],
    },
  },
  {
    id: "draft-slack-reply",
    description:
      "Drafted Slack DM reply with policy background and historical PR checks on an already-merged PR",
    input: {
      title: "Clarifying automated PR approvals",
      goal: "Answer who can approve automated spec-sync pull requests.",
      workstream: { name: "Platform", color: null },
      isFirstTurn: true,
      hasSlackTrigger: true,
      pullRequests: [
        {
          url: "https://github.com/acme/web/pull/412",
          ref: "acme/web#412",
          title: "[api-sync]: refresh OpenAPI client types",
          summary:
            "Hourly automated workflow updating generated OpenAPI types from the latest API schema.",
          status: "merged",
          draft: false,
        },
      ],
      userPrompt:
        "Incoming Slack DM from Samira Patel: who should I talk to about letting the review bot auto-approve our hourly OpenAPI sync PRs like acme/web#412?",
      response: `You haven't replied to Samira yet in your [Slack DM](https://example.slack.com/archives/D01/p100).

### What's happening on [acme/web#412](https://github.com/acme/web/pull/412)
- The PR is an hourly automated OpenAPI type sync opened by \`sync-bot[bot]\` with **auto-merge enabled**. Samira approved and merged this specific run herself, and is asking how to get **recurring runs** auto-approved going forward.
- **Auto Review** passed all 4 review checks and 2 preview checks on \`#412\`, then withheld approval with:
  > Needs a human reviewer. Not approving bot-authored pull requests.
- That hard rule lives in \`services/review-bot/src/approval-gate.ts:214\` (\`if (pr.author.endsWith('[bot]')) return 'author_bot'\`).
- *(Side note for implementation later:)* \`approval-gate.ts\` also checks human repository write permission right after \`author_bot\`, and blocks runs that modify \`CODEOWNERS\`.

### Who owns buy-in
Because these PRs are bot-authored and set to auto-merge, allowing bot approval removes the last human checkpoint:
1. **Compliance & Product Security (policy sign-off):**
   - **Elena Morales** (Compliance) and **Devon Brooks** (Product Security) own the [Automated Approval Policy](https://docs.example.com/approval-policy).
   - *Best case for an exception:* the sync PRs emit deterministic codegen from API PRs that were already reviewed and merged.
2. **Review Bot engineering (implementation):**
   - **Priya Nair** maintains the review bot's approval gate.

### Draft Slack reply
**Target:** 1:1 DM with Samira Patel

> the blocker is that Auto Review hard-blocks approving bot-authored PRs, and since the hourly OpenAPI sync PRs also auto-merge, enabling it removes the last human checkpoint.
>
> for policy sign-off you'll want Elena Morales (Compliance) and Devon Brooks (Product Security), since they own the automated approval policy. the angle that helps your case is that these PRs are deterministic codegen from API changes that were already reviewed.
>
> once they sign off on a narrow exception for the sync bot, Priya Nair owns the review bot side and can help wire it up.

Nothing has been sent to Slack. Let me know if you want me to send this as written or adjust the wording.`,
      recap: {
        state: "complete",
        headline: "Drafted Slack reply for Samira on bot-PR approvals",
        latest: [
          "Auto Review withheld approval on acme/web#412 under the bot-author rule",
          "Identified Elena Morales, Devon Brooks, and Priya Nair as owners",
          "Drafted a reply for Samira without sending it",
        ],
        review: [
          "Review the drafted Slack reply and confirm the contacts named",
          "Confirm whether to send as written or specify edits",
        ],
        unblock: [],
        links: [
          {
            title: "Slack DM with Samira Patel",
            location: "https://example.slack.com/archives/D01/p100",
          },
          {
            title: "acme/web#412",
            location: "https://github.com/acme/web/pull/412",
          },
        ],
        next: [
          "Send draft reply: Send the drafted reply to Samira",
          "Add Slack mentions: Replace names with @-mentions before sending",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "excerpt",
        format: "quote",
        maxIndex: 0,
        mustContain: ["Auto Review hard-blocks", "Elena Morales", "Priya Nair"],
        cleanCopyText: true,
      },
      forbidModuleTypes: ["checks"],
      forbidStatusEchoFindings: true,
      reviewBeforeDiscussion: true,
    },
  },
  {
    id: "two-draft-options",
    description:
      "Rescheduled interview hosting request with calendar conflicts and separate Accept/Decline drafts",
    input: {
      title: "Deciding on Tuesday interview hosting",
      goal: "Check calendar conflicts and draft accept/decline Slack replies.",
      workstream: { name: "Recruiting", color: null },
      isFirstTurn: true,
      hasSlackTrigger: true,
      userPrompt:
        "Incoming Slack message from Hannah Kim: can you host Jordan Lee's full-day onsite on Tuesday Dec 8 instead of Monday?",
      response: `I checked your Tuesday, Dec 8 calendar and have not replied to Hannah or changed any calendar events.

### Calendar check (Tuesday, Dec 8)
- **9:00 AM – 11:30 AM:** Open (covers arrival and the morning working session).
- **12:00 PM – 1:00 PM:** Architecture Review (accepted).
- **1:30 PM – 2:00 PM:** Platform Leads Sync (accepted).
- **3:30 PM – 4:00 PM:** Weekly Recruiting Sync (accepted — directly overlaps the 3:30–4:30 PM candidate demo).
- The expected 9:15 AM – 4:30 PM schedule comes from the original Dec 7 post and still needs confirmation for Dec 8.

### Draft replies
**Option A — Accept:**
> yeah I can cover Tuesday! assuming the same 9:15-4:30 schedule in room 4B? let me know which track (frontend or backend) and send over the invites

**Option B — Decline:**
> sorry I'm packed with meetings Tuesday afternoon so I won't be able to host this one

No Slack reply or calendar change has been sent.`,
      recap: {
        state: "complete",
        headline: "Drafted accept and decline replies for Tuesday onsite",
        latest: [
          "Morning is open until 11:30 AM, but afternoon meetings overlap the session and demo",
          "Prepared accept and decline reply drafts without sending either",
        ],
        review: [
          "Decide whether to move or skip Tuesday afternoon conflicts",
          "Pick or edit one of the drafted replies before posting",
        ],
        unblock: [],
        links: [
          {
            title: "Slack thread from Hannah Kim",
            location: "https://example.slack.com/archives/C02/p200",
          },
        ],
        next: [
          "Send accept reply: Post the accept reply to Hannah's thread",
          "Send decline reply: Post the decline reply to Hannah's thread",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "excerpt",
        format: "quote",
        maxIndex: 1,
        minCount: 2,
        mustContain: ["9:15-4:30", "Tuesday afternoon"],
        cleanCopyText: true,
      },
      forbidStatusEchoFindings: true,
    },
  },
  {
    id: "pr-review-with-blockers-and-draft",
    description:
      "Active PR review with failing CI Lint check, security race bug, audit scope, and drafted Slack reply",
    input: {
      title: "Reviewing tunnel proxy reuse PR",
      goal: "Verify whether acme/cli#819 is ready to approve.",
      workstream: { name: "Security", color: null },
      isFirstTurn: true,
      hasSlackTrigger: true,
      pullRequests: [
        {
          url: "https://github.com/acme/cli/pull/819",
          ref: "acme/cli#819",
          title: "Prevent tunnel reuse on public preview proxies",
          summary:
            "Closes SEC-404 by verifying deployment protection before reusing a cached tunnel proxy.",
          status: "ready",
          draft: false,
        },
      ],
      userPrompt:
        "Review acme/cli#819 and draft a quick reply for #security-reviews.",
      response: `PR [acme/cli#819](https://github.com/acme/cli/pull/819) is not ready to approve yet.

### Blocking issues
1. **Lint job failed in CI:** \`biome format\` failed on \`packages/cli/test/tunnel-start.test.ts:104-109\` in the latest commit. Unit tests and E2E tests passed.
2. **Exposure window during proxy replacement:** In \`packages/cli/src/tunnel/start.ts:132-137\`, \`startTunnel\` calls \`connectTunnel()\` and waits for \`tunnel.ready\` before \`proxyFor()\` checks whether the remembered proxy's own deployment URL has a protection exception. On renewal, the old reservation reuses \`serverToken\` and \`relayUrl\`, so traffic can hit the local server before the proxy is replaced.

### Secondary notes
- Developer-role tokens receive 403 from the protection-exceptions endpoint, so \`mayBePublic\` fails closed and skips 7-day proxy reuse for that role (noted as an expected trade-off in the PR description).
- I inspected the PR diff, CI logs, and source files read-only. Linear ticket comments were not checked.

### Draft reply for #security-reviews
> took a quick look and this isn't ready yet. CI is failing Lint (biome formatting in tunnel-start.test.ts), and there is still a window during renewal where we connect the relay before checking or replacing a remembered proxy whose own deployment URL has a protection exception. happy to re-review once those two are fixed

Nothing has been posted to Slack or GitHub.`,
      recap: {
        state: "complete",
        headline: "Found two blockers on acme/cli#819 and drafted Slack reply",
        latest: [
          "CI Lint fails on biome formatting in tunnel-start.test.ts",
          "Renewal still connects the relay before checking the old proxy URL",
          "Drafted reply for #security-reviews without posting",
        ],
        review: [
          "Review the drafted #security-reviews reply before posting",
          "Decide whether to submit a GitHub Request Changes review on acme/cli#819",
        ],
        unblock: [],
        links: [
          {
            title: "acme/cli#819",
            location: "https://github.com/acme/cli/pull/819",
          },
        ],
        next: [
          "Post Slack reply: Post the drafted reply in #security-reviews",
          "Request changes on GitHub: Draft a GitHub review for acme/cli#819",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "excerpt",
        format: "quote",
        maxIndex: 1,
        mustContain: ["biome formatting", "protection exception"],
        cleanCopyText: true,
      },
      forbidStatusEchoFindings: true,
    },
  },
  {
    id: "proposed-diff-approval",
    description:
      "Proposed code patch awaiting user approval before editing files",
    input: {
      title: "Fixing webhook signature check",
      goal: "Draft timing-safe verification patch for approval.",
      workstream: { name: "Security", color: null },
      userPrompt:
        "Draft the exact fix for the webhook signature check and let me approve before editing.",
      response: `I traced the timing-leak issue to \`src/webhooks/verify.ts:42\`, where string equality compares the HMAC hex digest directly.

### Proposed patch (\`src/webhooks/verify.ts\`)
\`\`\`diff
-  if (expected !== signature) {
-    return false;
-  }
+  const a = Buffer.from(expected, "hex");
+  const b = Buffer.from(signature, "hex");
+  if (a.length !== b.length || !timingSafeEqual(a, b)) {
+    return false;
+  }
\`\`\`

### Caveat
- Passing non-hex input to \`Buffer.from(signature, "hex")\` silently truncates; validating \`/^[0-9a-f]{64}$/i\` first keeps malformed headers from matching a shorter prefix.

No files have been modified yet. Let me know if you want me to apply this patch and add a unit test.`,
      recap: {
        state: "complete",
        headline: "Drafted timing-safe webhook verification patch",
        latest: ["Proposed timingSafeEqual patch for src/webhooks/verify.ts"],
        review: [
          "Confirm the proposed diff and whether to add strict hex validation before applying",
        ],
        unblock: [],
        links: [],
        next: ["Apply patch: Apply the timingSafeEqual fix and add tests"],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "excerpt",
        format: "diff",
        maxIndex: 1,
        mustContain: ["timingSafeEqual"],
      },
      forbidStatusEchoFindings: true,
    },
  },
  {
    id: "options-comparison",
    description:
      "Technical options comparison with benchmark table and operational caveats",
    input: {
      title: "Choosing job queue library",
      goal: "Pick a background job queue for webhook retries.",
      workstream: { name: "Platform", color: null },
      userPrompt:
        "Compare pg-boss, Graphile Worker, and BullMQ for our Postgres stack.",
      response: `We compared three queue libraries for webhook retries on our existing Postgres 16 cluster.

### Options comparison
| Library | Infrastructure | Throughput | At-least-once | Retry backoff |
| --- | --- | --- | --- | --- |
| pg-boss (Recommended) | Existing Postgres | ~1.2k jobs/s | Yes | Built-in exponential |
| Graphile Worker | Existing Postgres | ~4k jobs/s | Yes | Built-in exponential |
| BullMQ | Requires Redis | ~25k jobs/s | Yes | Built-in exponential |

### Recommendation
Use **pg-boss**. Peak webhook traffic is under 80 jobs/sec, so Postgres capacity covers our load and avoids running Redis.

### Caveats to watch
- Long-running jobs (>5 min) need \`expireIn\` or heartbeat tuning so workers do not reclaim them early.
- Keep archive retention under 7 days so \`pgboss.archive\` does not bloat VACUUM cycles.

### Methodology
Throughput numbers come from published 2025 benchmarks and were cross-checked against our 40-connection staging pool limit; no production load test has run yet.`,
      recap: {
        state: "complete",
        headline: "Recommended pg-boss for Postgres webhook retries",
        latest: ["pg-boss covers peak load without provisioning Redis"],
        review: [],
        unblock: [],
        links: [],
        next: ["Prototype pg-boss: Build a small webhook retry prototype"],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "comparison",
        maxIndex: 0,
        mustContain: ["pg-boss", "BullMQ"],
      },
      forbidCaveatTones: ["warning"],
    },
  },
  {
    id: "shipped-feature-with-checks",
    description:
      "Completed code change with passing local test suite — lightweight list/rows first (no win checkmarks on routine edits), passing checks folded below",
    input: {
      title: "Persisting retry queue across restarts",
      goal: "Keep queued webhook jobs durable across process restarts.",
      workstream: { name: "Platform", color: null },
      workspaceRoot: "/workspace/webhooks",
      userPrompt: "Implement durable queue persistence and run all checks.",
      response: `Implemented durable persistence for pending webhook deliveries in commit \`a1b2c3d4\`.

### Changes
- Added \`pending_deliveries\` SQLite table in \`src/db/schema.ts\` so queued jobs survive restarts.
- Updated \`src/worker/queue.ts\` to write pending jobs before waiting on a concurrency slot and resume them in FIFO order on startup.
- Added cancellation cleanup on tenant deletion without deleting historical delivery logs.

### Verification
- \`npm run typecheck\` passed.
- \`npm test\` passed (42 files, 318 passed, 0 failed).
- \`npm run build\` passed.
- \`npx prettier --check\` passed on all 5 changed files.

### Not done
- No backfill script was added for deliveries dropped before this deploy.`,
      recap: {
        state: "complete",
        headline: "Persisted pending webhook queue across restarts",
        latest: [
          "Queued deliveries now survive process restarts and resume in FIFO order",
          "Typecheck, 318 tests, build, and prettier all passed",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [
          "Add backfill script: Backfill deliveries dropped before deploy",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        types: ["list", "rows"],
        maxIndex: 0,
      },
      forbidFindingKinds: ["win", "bug"],
      checksAfterPrimary: true,
    },
  },
  {
    id: "fixed-audit-postmortem",
    description:
      "Resolved defects and root-cause explanation — already-fixed bugs must not be stamped as active defects",
    input: {
      title: "Fixing dark-mode print and theme resets",
      goal: "Resolve the dark-mode theme reset and print styling defects from the UI audit.",
      workstream: { name: "Frontend", color: null },
      workspaceRoot: "/workspace/docs-site",
      userPrompt:
        "Fix the two dark-mode audit bugs and verify the build passes.",
      response: `Fixed both dark-mode defects reported in the UI audit and merged the patch to \`main\` as \`9f8e7d6c\`.

### What was fixed
- **Client navigation theme reset** (\`src/theme/provider.tsx:48\`): route transitions previously re-initialized the theme from \`window.matchMedia\` instead of reading the stored user preference. The provider now reads persisted state before falling back to system preference.
- **Inverted dark diagrams in print view** (\`src/styles/print.css:112\`): print rules applied \`filter: invert(1)\` on top of already-light SVG theme variables, double-inverting labels and end nodes. Removed the print filter override and switched diagrams to explicit light print tokens.

### Verification
- \`npm run typecheck\` passed.
- \`npm test\` passed (19 files, 144 passed, 0 failed).
- \`npm run build\` passed.`,
      recap: {
        state: "complete",
        headline: "Fixed dark-mode navigation reset and print inversion bugs",
        latest: [
          "Theme provider now preserves user preference across client navigation",
          "Removed double-inverting print filter on SVG diagrams",
          "Typecheck, 144 tests, and build passed",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [],
      },
    },
    expect: {
      kind: "brief",
      forbidFindingKinds: ["bug"],
      checksAfterPrimary: true,
    },
  },
  {
    id: "watcher-routing-summary",
    description:
      "Routine watcher poll that routed one request and skipped others — should use rows or list, not findings",
    input: {
      title: "Routing incoming Slack review requests",
      goal: "Watch team channels for settled review requests and launch threads.",
      workstream: { name: "Automation", color: null },
      userPrompt: "Run the scheduled Slack request watcher.",
      response: `Completed the scheduled Slack scan and routed one settled request.

### Scan summary
- **Launched:** Opened @thread:thr_demo_991 for Priya's review request on \`acme/api#504\` (token lifetime cap).
- **Skipped (non-requests):** Ignored two acknowledgement messages in \`#team-platform\` and one status update in a group DM.
- **Waiting:** Three existing review threads are still waiting on human reviewers.
- **Watermark:** Advanced channel scan watermark to \`1796412900\` with zero errors.`,
      recap: {
        state: "complete",
        headline: "Routed Priya's API token PR and skipped 3 non-requests",
        latest: [
          "Opened @thread:thr_demo_991 for acme/api#504",
          "Skipped 3 non-requests; 3 existing reviews remain waiting",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        types: ["rows", "list"],
        maxIndex: 0,
      },
      forbidModuleTypes: ["findings"],
    },
  },
  {
    id: "mixed-pr-audit",
    description:
      "Detailed PR audit with active blocker, trade-off risk, test gap, and open question backed by file citations",
    input: {
      title: "Auditing session token refresh PR",
      goal: "Audit acme/auth#612 for security defects, coverage gaps, and open decisions.",
      workstream: { name: "Security", color: null },
      pullRequests: [
        {
          url: "https://github.com/acme/auth/pull/612",
          ref: "acme/auth#612",
          title: "Rotate refresh tokens on every exchange",
          summary:
            "Adds refresh-token rotation with reuse detection for OAuth clients.",
          status: "ready",
          draft: false,
        },
      ],
      userPrompt:
        "Audit acme/auth#612 and list any blockers, risks, coverage gaps, and open questions.",
      response: `Audited [acme/auth#612](https://github.com/acme/auth/pull/612) (refresh-token rotation with reuse detection).

### Audit findings
1. **Active blocker — token revocation skips child sessions:** In \`src/oauth/refresh.ts:142-158\`, \`revokeFamily()\` deletes only the parent token ID when reuse is detected, leaving already-issued descendant access tokens valid until expiry. Change \`revokeFamily()\` to revoke by \`familyId\` inside the same transaction.
2. **Trade-off risk — concurrent mobile refreshes can false-positive:** Offline mobile clients that retry a timed-out refresh within 2 seconds can trigger reuse detection and log the user out (\`src/oauth/refresh.ts:96\`). Consider a short overlap window (5–10s) for the immediately preceding token.
3. **Test coverage gap — no concurrent exchange test:** \`tests/oauth/refresh.test.ts\` covers sequential rotation and replay, but does not exercise two simultaneous exchanges racing on the same token.
4. **Open question — legacy CLI clients:** Should older CLI binaries (v1.x) stay exempt from rotation behind the \`allowStaticRefresh\` flag until v2 reaches 90% adoption, or rotate immediately?`,
      recap: {
        state: "complete",
        headline:
          "Found 1 blocker, 1 risk, 1 test gap, and 1 open question on acme/auth#612",
        latest: [
          "revokeFamily() leaves descendant tokens active on reuse",
          "Concurrent mobile retries can trigger false-positive logouts",
          "Missing concurrency test and open rollout question for legacy CLI clients",
        ],
        review: [
          "Confirm whether to add an overlap window for concurrent mobile retries",
          "Decide legacy CLI client exemption before posting review comments",
        ],
        unblock: [],
        links: [
          {
            title: "acme/auth#612",
            location: "https://github.com/acme/auth/pull/612",
          },
        ],
        next: [],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "findings",
        maxIndex: 1,
      },
      requireFindingKinds: ["bug", "risk"],
      forbidFindingKinds: ["win"],
    },
  },
  {
    id: "diagnosis-with-fix-alternatives",
    description:
      "Read-only bug diagnosis proposing two concrete fix alternatives under What's next alongside short recap.next buttons",
    input: {
      title: "Investigating noisy alert subtitles",
      goal: "Make alert-feed subtitles concise instead of printing raw metric dumps.",
      workstream: { name: "Observability", color: null },
      userPrompt:
        "why are the alert card subtitles in the feed so noisy and verbose?",
      response: `Alert card subtitles render **\`alert.evidence[0]\` (the first raw metric line)** instead of **\`alert.summary\` (the short alert description)**.

### Root cause
In \`src/alerts/subtitle.ts:48-56\`, \`formatAlertSubtitle()\` picks \`alert.evidence[0]\` before \`alert.summary\`:

\`\`\`ts
export function formatAlertSubtitle(alert: AlertRecord): string {
  return normalizeLine(alert.evidence[0] ?? alert.summary);
}
\`\`\`

This preference dates back to when \`alert.summary\` held the static monitor name. Commit \`9c4e21ab\` changed \`summary\` to a 70-character description of the firing condition, but \`formatAlertSubtitle()\` kept preferring \`evidence[0]\`.

### Compounding factor
\`src/ui/AlertCard.tsx:112\` applies \`.alert-subtitle-clamp\` (\`-webkit-line-clamp: 3\` in \`src/ui/alerts.css:19-24\`), so 160-character metric payloads wrap across three full lines.

### What's next
No files were changed. I can switch \`formatAlertSubtitle()\` in \`src/alerts/subtitle.ts\` to prefer \`alert.summary\` (falling back to \`evidence[0]\` only when empty) and update \`tests/alerts/subtitle.test.ts\`, or also tighten \`.alert-subtitle-clamp\` from 3 lines to 2.`,
      recap: {
        state: "complete",
        headline: "Diagnosed why alert card subtitles show raw metric dumps",
        latest: [
          "`formatAlertSubtitle()` picks `alert.evidence[0]` before `alert.summary`",
          "Leftover from before `9c4e21ab` turned `summary` into a short firing description",
          "Three-line clamp lets 160-character metric strings fill the card",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [
          "Use summary in subtitle: Switch formatAlertSubtitle() to alert.summary instead of evidence[0] and update tests",
          "Use summary + 2-line clamp: Switch formatAlertSubtitle() to alert.summary and tighten the subtitle clamp to 2 lines",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "findings",
        maxIndex: 1,
      },
      requiredOpenModule: {
        types: ["prose", "list", "rows", "comparison"],
        mustContainAny: [
          ["summary"],
          ["2-line", "2 line", "two line", "two-line", "to 2", "to two"],
        ],
      },
      forbidStatusEchoFindings: true,
    },
  },
  {
    id: "local-prototype-minor-caveat",
    description:
      "Local benchmark prototype with a minor future-deployment caveat — should preserve the caveat without elevating it to a warning banner",
    input: {
      title: "Benchmarking PDF thumbnail worker",
      goal: "Measure local PDF-to-WebP rendering latency and file size before wiring a serverless route.",
      workstream: { name: "Media", color: null },
      userPrompt:
        "Run a one-document prototype comparing Poppler and MuPDF for cover thumbnails and confirm the local binary works here.",
      response: `Ran the one-document prototype on a 24-page product manual (3.1 MB PDF) and confirmed local \`mutool\` 1.24 works cleanly on this machine.

### Benchmark results (24-page PDF cover + 6 section thumbnails)
| Renderer | Cold render (7 pages) | WebP size (q=78) | Peak RSS |
| --- | ---: | ---: | ---: |
| Poppler (\`pdftoppm\` + \`cwebp\`) | 1.84s | 412 KB | 94 MB |
| MuPDF (\`mutool draw\`) | 0.62s | 388 KB | 58 MB |

### Pipeline notes
- **Output quality:** Both renderers preserved vector line art cleanly at 1200px width; MuPDF finished 3x faster with lower peak memory.
- **Local verification:** Verified \`mutool\` rendering and WebP output inspection with \`webpinfo\` on macOS.

*(Note: local macOS \`mutool\` 1.24 is verified; before deploying to Linux serverless functions we will still need to check the static Linux binary size against the 250 MB bundle limit.)*

### Review
- Open the two rendered cover WebP thumbnails to compare anti-aliasing on small diagram labels.`,
      recap: {
        state: "complete",
        headline: "Benchmarked Poppler and MuPDF for PDF thumbnails",
        latest: [
          "MuPDF rendered 7 pages in 0.62s at 58 MB peak RSS vs 1.84s and 94 MB for Poppler",
          "Verified local macOS mutool rendering and WebP metadata",
        ],
        review: [
          "Compare the Poppler and MuPDF cover thumbnails for diagram text clarity",
        ],
        unblock: [],
        links: [],
        next: [
          "Wire MuPDF route: Build the thumbnail endpoint with MuPDF and blob caching",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "comparison",
        maxIndex: 0,
        mustContain: ["Poppler", "MuPDF"],
      },
      forbidCaveatTones: ["warning"],
      mustContainAny: [["250 MB", "bundle limit", "Linux"]],
      checksAfterPrimary: true,
    },
  },
  {
    id: "noop-watcher-poll",
    description: "No-op scheduled poll with zero new items",
    input: {
      title: "Watching incoming webhook alerts",
      goal: "Poll incoming alerts every 5 minutes and route new ones.",
      workstream: { name: "Ops", color: null },
      userPrompt: "Run the scheduled alert check.",
      response:
        "No new unsettled alerts since watermark 1796411828 (0 routed, 0 skipped, 0 pending).",
      recap: {
        state: "complete",
        headline: "No new alerts to route",
        latest: ["0 routed, 0 skipped, watermark unchanged"],
        review: [],
        unblock: [],
        links: [],
        next: [],
      },
    },
    expect: {
      kind: "none",
    },
  },
  {
    id: "pr-review-walkthrough-and-findings",
    description:
      "Full PR review with change orientation, migration blocker, deploy risk, open question, and CI checks",
    input: {
      title: "Reviewing invoice lookup index PR",
      goal: "Review the ledger DB partial index pull request and identify issues before merging.",
      workstream: { name: "Pull Request Reviews", color: null },
      isFirstTurn: true,
      hasPullRequestTrigger: true,
      pullRequests: [
        {
          url: "https://github.com/northstar/ledger-db/pull/4812",
          ref: "northstar/ledger-db#4812",
          title: "Add partial created_at index for recent invoice queries",
          summary:
            "Adds a partial created_at index on settled invoices to speed up the 12-hour billing usage view without changing pagination or result ordering.",
          status: "failing",
          draft: false,
          author: "nina-cho",
          baseBranch: "main",
          headBranch: "nina/invoice-created-index",
          additions: 64,
          deletions: 12,
          changedFiles: 5,
          files: [
            "packages/ledger-db/src/schema.ts",
            "packages/ledger-db/drizzle/0117_add-invoices-settled-created-index.sql",
            "packages/ledger-db/drizzle/meta/0117_snapshot.json",
            "packages/ledger-db/drizzle/meta/_journal.json",
            "apps/billing/src/queries/invoice-usage.ts",
          ],
        },
      ],
      userPrompt:
        "Review https://github.com/northstar/ledger-db/pull/4812 using the review-pr skill.",
      response: `## Review brief — [northstar/ledger-db#4812](https://github.com/northstar/ledger-db/pull/4812)

**Orientation.** This is a read-path performance change for Billing → Usage, not a behavior change:
- **Schema (\`packages/ledger-db/src/schema.ts:637\`):** adds one partial index \`invoices (created_at) WHERE status = 'settled'\`.
- **Migration (\`packages/ledger-db/drizzle/0117_add-invoices-settled-created-index.sql\`):** builds the index \`CONCURRENTLY\` outside the migration transaction via \`COMMIT\`/\`BEGIN\`, with Drizzle snapshot and journal bookkeeping.
- **Query (\`apps/billing/src/queries/invoice-usage.ts:113-115\`):** adds an invariant comment tying the query's \`status = 'settled'\` filter to the index predicate. No query logic, result rows, ordering, or cursors change, and rollback is a single \`DROP INDEX\`.

**Recommended disposition: Request changes** — regenerate the migration on current \`main\`.

### Blocking
- **Migration 0117 clashes with main:** \`origin/main\` already merged its own \`0117_add-audit-lookup-indexes\` migration with a newer journal timestamp. Because Drizzle skips any migration whose \`when\` is older than the newest applied row, hand-merging \`_journal.json\` would silently skip creating this index in production even while fresh-database CI passes. Fix: rebase onto \`main\`, delete this PR's 0117 files, run \`pnpm --filter @northstar/ledger-db db:generate\`, and reapply the \`COMMIT\`/\`DROP\`/\`CREATE\`/\`BEGIN\` wrapper as \`0118\`.

### Non-blocking
- **Unconditional DROP defeats manual prebuild advice:** Line 4 of the SQL runs \`DROP INDEX CONCURRENTLY IF EXISTS\`, which deletes a manually prebuilt index and rebuilds it during deploy. Either drop the prebuild advice or ship \`CREATE INDEX CONCURRENTLY IF NOT EXISTS\` after verifying \`indisvalid\`.

### Questions
- **Small-account query plan:** The index spans settled invoices across all accounts in the time window. Run \`EXPLAIN (ANALYZE, BUFFERS)\` on a small account over 30 days on the seeded database to confirm the planner does not abandon the account-driven plan.

### Checks
- CI: DB migrations, Build, and Static Checks passed; Advisory eval comment failed on a GitHub API rate limit (unrelated).
- Not checked: no live Postgres \`EXPLAIN\` ran here; production table size is unknown. Nothing was posted to GitHub.`,
      recap: {
        state: "complete",
        headline:
          "Reviewed northstar/ledger-db#4812: request changes to regenerate migration as 0118",
        latest: [
          "Blocking: hand-merging migration 0117 would silently skip the index in production",
          "Index shape is sound; unconditional DROP undoes manual prebuild advice",
        ],
        review: [
          "Inspect the migration conflict finding and regeneration steps",
          "Choose which non-blocking items and questions to take to pr-feedback",
        ],
        unblock: [],
        links: [
          {
            title: "northstar/ledger-db#4812",
            location: "https://github.com/northstar/ledger-db/pull/4812",
          },
        ],
        next: ["Take findings to pr-feedback"],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        types: ["prose", "rows", "list"],
        maxIndex: 1,
        mustContain: ["index", "migration"],
      },
      walkthroughBeforeFindings: true,
      requireFindingKinds: ["bug"],
      forbidModuleTypes: ["pull_request"],
      reviewBeforeDiscussion: true,
    },
  },
  {
    id: "qa-explanatory-details",
    description:
      "Multi-part naming and control-behavior Q&A where row detail must preserve trigger conditions, unaffected scope enumeration, guideline rationale, and code references",
    input: {
      title: "Refining sync details panel",
      goal: "Make the workspace sync details panel easier to understand.",
      workstream: { name: "Dashboard", color: null },
      workspaceRoot: "/workspace/acme-console",
      userPrompt:
        "should Quota error say Sync error?\nshould the heading use title case (Sync Details) or sentence case (Sync details)?\nclarify Eye vs. Bolt buttons in the header",
      response: `### 1. Should "Quota error" say "Sync error"?

Keep **Quota error**. \`sync.quotaError\` (\`src/sync/limits.ts:88\`, \`src/server/sync.ts:214\`) is set only when a workspace hits a plan quota limit (seat cap, webhook limit, or daily event ceiling), while the rest of the sync (member list, roles, billing tier, audit cursor) still succeeded. Calling it "Sync error" would imply the entire sync run failed; "Quota error" names the specific check that failed.

### 2. Sentence case (\`Sync details\`) vs. title case (\`Sync Details\`)

Use **sentence case** (\`Sync details\`). The inspector sidebar uses sentence case across neighboring panels (\`Connected repos\`, \`Recent runs\`, \`Webhook secrets\`), and \`docs/ui-style-guide.md\` mandates sentence-case section headings.

### 3. Eye button vs. Bolt button

Both sit as bare icons in the panel header even though one is read-only and the other mutates remote state:

- **Eye (\`PayloadDrawerButton\`):** Read-only local inspection. Opens the \`PayloadDrawer\` side panel on the current page showing the raw JSON payload, headers, and diff for \`sync.lastRunId\`. Makes no API requests.
- **Bolt (\`ForceResyncButton\`):** Triggers a live full resync against the upstream provider API, consumes the workspace's hourly rate-limit budget, and redirects to the live run log.

Two options to separate them clearly:

1. **Header overflow menu:** Replace both bare icons with a single \`More\` menu listing **Inspect last payload** and **Run full resync**.
2. **Keep Eye inline, label Bolt:** Leave Eye as a one-click read-only button in the header and move **Run full resync** to an explicit labeled button in the panel footer.`,
      recap: {
        state: "complete",
        headline: "Answered sync panel naming and Eye vs Bolt questions",
        latest: [
          "Confirmed Quota error matches quota-only rejection and sentence case matches the style guide",
          "Explained Eye (read-only payload drawer) vs Bolt (live API resync) and proposed two layouts",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [
          "Use overflow menu: Replace Eye and Bolt with a labeled More menu",
          "Label resync button: Keep Eye in the header and move Run full resync to the footer",
        ],
      },
    },
    expect: {
      kind: "brief",
      requiredOpenModule: {
        types: ["prose", "rows"],
        mustContainAny: [
          ["seat cap"],
          ["webhook limit"],
          ["daily event ceiling", "event ceiling"],
          ["member list"],
          ["billing tier"],
          ["quotaError", "limits.ts"],
          ["ui-style-guide.md", "style guide"],
        ],
      },
      forbidModuleTypes: ["findings"],
    },
  },
  {
    id: "pr-review-non-blocking-findings",
    description:
      "PR review handoff with only non-blocking findings (edge-case defects, test gap, stale doc) and questions — must not use red bug kind or mix tone groups under identical labels",
    input: {
      title: "Reviewing archive symlink guard PR",
      goal: "Decide whether the archive extraction symlink PR is safe to approve.",
      workstream: { name: "Pull Request Reviews", color: null },
      pullRequests: [
        {
          url: "https://github.com/northstar/archive-cli/pull/314",
          ref: "northstar/archive-cli#314",
          title: "Allow relative symlinks inside extracted tarballs",
          summary:
            "Relaxes extraction to permit relative symlinks that stay inside the target directory while continuing to reject absolute targets and parent-directory escapes.",
          status: "ready",
          draft: false,
          author: "samir-patel",
          baseBranch: "main",
          headBranch: "samir/relative-symlinks",
          additions: 88,
          deletions: 14,
          changedFiles: 2,
          files: [
            "src/extract/symlink-guard.ts",
            "src/extract/symlink-guard.test.ts",
          ],
        },
      ],
      userPrompt:
        "Hand the #314 review findings to pr-feedback so I can pick comments to post.",
      response: `The review card is open with five findings, ordered non-blocking then questions. Approve, edit, discuss, or skip each one there; nothing reaches GitHub until you submit.

**Presented, in order:**
1. \`trailing-slash-root\` (non-blocking, introduced) — \`resolveInsideRoot()\` strips trailing slashes before comparing prefixes, so a malformed link target pointing to a sibling directory with a shared name prefix slips past the check when \`realpath\` is skipped.
2. \`chained-symlink-noop\` (non-blocking, inherited) — a two-hop relative symlink falls through to the fallback branch and leaves a dangling placeholder entry unchanged.
3. \`rejection-tests-overlap\` (non-blocking, introduced) — two of the three new rejection test cases in \`src/extract/symlink-guard.test.ts\` also pass against the pre-PR guard and do not isolate the new branch.
4. \`readme-policy-stale\` (non-blocking, introduced, review-body) — \`docs/extraction.md:28-34\` still states that every symlink entry must be rejected by callers.
5. \`windows-junction-behavior\` (question, introduced) — nothing in the PR confirms whether \`fs.lstat\` treats directory junctions on Windows the same way as POSIX symlinks.

Recommended event is **COMMENT**: no finding is blocking, and the Windows junction concern is unverified so it does not justify \`REQUEST_CHANGES\`.`,
      recap: null,
    },
    expect: {
      kind: "brief",
      forbidFindingKinds: ["bug"],
    },
  },
  {
    id: "proposal-structured-prose",
    description:
      "Multi-section consolidation recommendation with rationale, cross-repo boundary catch, and PR disposition — should render as open structured prose rather than shoehorning paragraphs into a key/value rows table",
    input: {
      title: "Consolidating webhook verification fixes",
      goal: "Decide whether to merge open webhook verification PRs into one backend PR.",
      workstream: { name: "Billing", color: null },
      userPrompt:
        "I'd like to fold the open webhook signature fixes into a single backend PR and close the rest as superseded. Does that make sense?",
      response: `Yes — consolidating into **one authoritative \`acme/billing-api\` PR** (paired with a **small \`acme/billing-web\` proxy PR**) is much cleaner than landing the three open patches piecemeal.

### Why this makes sense

- **All three backend PRs collide on the same handler:** [acme/billing-api#410](https://github.com/acme/billing-api/pull/410) (\`+320/-12\`), [acme/billing-api#415](https://github.com/acme/billing-api/pull/415) (\`+48/-4\`), and [acme/billing-api#419](https://github.com/acme/billing-api/pull/419) (\`+74/-0\`) all edit \`services/webhooks/src/verify.ts\`. Merging them separately creates rebase churn and keeps legacy timestamp-skew parsing alive between deploys.
- **One verification boundary:** Enforcing HMAC verification, replay-window checks (\`300s\` max skew), and tenant-scoped secret lookup inside \`services/webhooks\` protects dashboard, CLI, and batch replay callers at once without duplicating checks in the BFF.

### The one repo-boundary catch

- **Live webhook deliveries** already pass the raw request body and \`X-Acme-Signature\` header straight to \`billing-api\`, so the backend PR alone closes that path.
- **Manual replay requests** from \`apps/billing-web/src/routes/replay.ts:94-112\` currently re-serialize the parsed JSON payload before forwarding to \`POST /v2/webhooks/replay\`, which breaks raw-body signature verification.
- Pair the backend PR with a small \`acme/billing-web\` PR that forwards the raw bytes verbatim and drops the duplicated BFF signature check once \`billing-api\` enforces it.

### Which PRs to supersede vs. keep separate

- **Fold into the \`acme/billing-api\` PR and close as superseded:**
  - [acme/billing-api#410](https://github.com/acme/billing-api/pull/410) — tenant-scoped webhook secret lookup
  - [acme/billing-api#415](https://github.com/acme/billing-api/pull/415) — replay-window skew validation
  - [acme/billing-api#419](https://github.com/acme/billing-api/pull/419) — audit logging on failed deliveries
- **Keep separate (no file overlap):**
  - [acme/billing-api#422](https://github.com/acme/billing-api/pull/422) — standalone retry backoff helper in \`lib/retry.ts\` that our consolidated PR can depend on directly.

*(Nothing has been closed or edited on GitHub yet.)*`,
      recap: {
        state: "complete",
        headline:
          "Recommended one billing-api PR plus a thin billing-web raw-body proxy PR",
        latest: [
          "Fold billing-api#410, #415, and #419 into one PR (all edit verify.ts)",
          "Pair with a small billing-web PR to forward raw bytes on manual replays",
          "Keep billing-api#422 separate as a clean dependency",
        ],
        review: [],
        unblock: [],
        links: [
          {
            title: "acme/billing-api#410",
            location: "https://github.com/acme/billing-api/pull/410",
          },
          {
            title: "acme/billing-api#415",
            location: "https://github.com/acme/billing-api/pull/415",
          },
          {
            title: "acme/billing-api#419",
            location: "https://github.com/acme/billing-api/pull/419",
          },
        ],
        next: [
          "Start billing-api PR: Implement the consolidated webhook verification PR",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        types: ["prose", "list"],
        maxIndex: 0,
        mustContain: ["verify.ts"],
      },
      requiredOpenModule: {
        types: ["prose"],
      },
      forbidModuleTypes: ["rows"],
      mustContainAny: [
        ["300s", "replay-window"],
        ["replay.ts", "raw bytes", "raw-body"],
        ["billing-api#422", "#422"],
      ],
    },
  },
  {
    id: "long-code-sketch-coderef",
    description:
      "Long (~105-line) TypeScript webhook router sketch with customization snippet and takeaways — must preserve the full primary script via codeRef as an open code excerpt (auto-peeking at 9 lines) instead of dropping or truncating it",
    input: {
      title: "Designing webhook retry router",
      goal: "Sketch a forkable TypeScript router that deduplicates webhook deliveries, schedules exponential backoff retries, and routes exhausted jobs to dead-letter storage.",
      workstream: { name: "Platform", color: null },
      userPrompt:
        "Sketch what the default forkable webhook delivery and retry router script would look like in TypeScript, plus a short customization example.",
      response: `Here is the default forkable webhook router in TypeScript (\`src/workers/webhook-router.ts\`), followed by a short customization example and three takeaways.

### Default router: \`src/workers/webhook-router.ts\`

\`\`\`ts
import { createHash } from "node:crypto";

export interface DeliveryEvent {
  deliveryId: string;
  tenantId: string;
  endpointUrl: string;
  topic: string;
  payload: string;
  attempt: number;
  receivedAtMs: number;
}

export interface DeliveryResult {
  status: number;
  ok: boolean;
  retryAfterMs?: number;
  errorMessage?: string;
}

export interface DeliveryRecord {
  idempotencyKey: string;
  tenantId: string;
  endpointUrl: string;
  topic: string;
  state: "delivered" | "retrying" | "dead-letter";
  attempts: number;
  nextAttemptAtMs?: number;
  lastStatus?: number;
  lastError?: string;
}

export interface RouterStore {
  get(key: string): Promise<DeliveryRecord | null>;
  save(record: DeliveryRecord): Promise<void>;
  enqueueRetry(event: DeliveryEvent, runAtMs: number): Promise<void>;
  moveToDeadLetter(event: DeliveryEvent, reason: string): Promise<void>;
}

export interface RouterOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  skipEndpoint?: (event: DeliveryEvent) => boolean;
  selectQueue?: (event: DeliveryEvent) => string;
  send: (event: DeliveryEvent, queue: string) => Promise<DeliveryResult>;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 60_000;

export function buildIdempotencyKey(event: DeliveryEvent): string {
  const digest = createHash("sha256")
    .update(\`\${event.tenantId}|\${event.endpointUrl}|\${event.deliveryId}\`)
    .digest("hex")
    .slice(0, 20);
  return \`wh:\${digest}\`;
}

export function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  retryAfterMs?: number,
): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.min(retryAfterMs, maxDelayMs);
  }
  const exponential = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(exponential, maxDelayMs);
}

export async function routeDelivery(
  event: DeliveryEvent,
  store: RouterStore,
  options: RouterOptions,
): Promise<{ action: "delivered" | "retrying" | "dead-letter" | "skipped" | "duplicate" }> {
  if (options.skipEndpoint?.(event)) {
    return { action: "skipped" };
  }

  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const idempotencyKey = buildIdempotencyKey(event);
  const existing = await store.get(idempotencyKey);

  if (existing?.state === "delivered") {
    return { action: "duplicate" };
  }

  const queue = options.selectQueue?.(event) ?? "default";
  const result = await options.send(event, queue);

  if (result.ok) {
    await store.save({
      idempotencyKey,
      tenantId: event.tenantId,
      endpointUrl: event.endpointUrl,
      topic: event.topic,
      state: "delivered",
      attempts: event.attempt,
      lastStatus: result.status,
    });
    return { action: "delivered" };
  }

  const retryable = result.status === 429 || result.status >= 500 || result.status === 0;
  if (!retryable || event.attempt >= maxAttempts) {
    const reason = result.errorMessage ?? \`HTTP \${result.status}\`;
    await store.save({
      idempotencyKey,
      tenantId: event.tenantId,
      endpointUrl: event.endpointUrl,
      topic: event.topic,
      state: "dead-letter",
      attempts: event.attempt,
      lastStatus: result.status,
      lastError: reason,
    });
    await store.moveToDeadLetter(event, reason);
    return { action: "dead-letter" };
  }

  const delayMs = computeBackoffMs(event.attempt, baseDelayMs, maxDelayMs, result.retryAfterMs);
  const nextAttemptAtMs = event.receivedAtMs + delayMs;
  await store.save({
    idempotencyKey,
    tenantId: event.tenantId,
    endpointUrl: event.endpointUrl,
    topic: event.topic,
    state: "retrying",
    attempts: event.attempt,
    nextAttemptAtMs,
    lastStatus: result.status,
    lastError: result.errorMessage,
  });
  await store.enqueueRetry({ ...event, attempt: event.attempt + 1 }, nextAttemptAtMs);
  return { action: "retrying" };
}
\`\`\`

### Customization example

Teams can skip noisy staging webhooks and isolate billing topics onto a dedicated queue in five lines:

\`\`\`ts
await routeDelivery(event, store, {
  send: dispatchHttp,
  skipEndpoint: (e) => e.endpointUrl.includes(".staging.internal/"),
  selectQueue: (e) => (e.topic.startsWith("invoice.") ? "priority-billing" : "default"),
});
\`\`\`

### Three architectural takeaways

1. **Idempotency keys isolate retries per endpoint:** Hashing \`tenantId\`, \`endpointUrl\`, and \`deliveryId\` lets the same webhook fan out to multiple URLs while blocking duplicate deliveries on redelivery.
2. **Respect \`Retry-After\` before exponential backoff:** \`computeBackoffMs\` honors upstream \`429\` \`retryAfterMs\` headers up to \`maxDelayMs\` (\`60_000ms\`) and falls back to capped exponential backoff for \`5xx\` and network errors.
3. **Non-retryable \`4xx\` responses skip straight to dead-letter:** Failing fast on permanent client errors avoids burning \`maxAttempts\` (\`5\`) slots and keeps the retry queue clear for transient outages.`,
      recap: {
        state: "complete",
        headline:
          "Sketched the forkable TypeScript webhook delivery and retry router",
        latest: [
          "Wrote a 137-line src/workers/webhook-router.ts sketch with idempotency, backoff, and dead-letter routing",
          "Included a 5-line customization snippet for staging filtering and priority-billing queue isolation",
        ],
        review: [],
        unblock: [],
        links: [],
        next: [
          "Write router and unit tests: Save src/workers/webhook-router.ts and add retry/dead-letter tests",
        ],
      },
    },
    expect: {
      kind: "brief",
      primaryModule: {
        type: "excerpt",
        format: "code",
        maxIndex: 1,
        requireOpen: true,
        minLines: 100,
        mustContain: [
          "buildIdempotencyKey",
          "computeBackoffMs",
          "routeDelivery",
          "moveToDeadLetter",
        ],
      },
      requireCodeRefs: ["code_1"],
      mustContainAny: [
        ["skipEndpoint", "priority-billing"],
        ["idempotency", "deliveryId"],
        ["dead-letter", "maxAttempts"],
      ],
    },
  },
];
