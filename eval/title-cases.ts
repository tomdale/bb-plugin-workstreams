import type { AgentReport } from "../src/domain/analysis.ts";
import type { LinkedPullRequestContext } from "../src/domain/promptPullRequests.ts";

/**
 * Synthetic opening requests and where each thread is listed, for the title
 * evaluation. Each mirrors a pattern that reads badly in the sidebar: a child
 * thread repeating its parent, a title repeating its workstream, a pull
 * request named only by number, or a plan named for the plan.
 */
export type TitleCase = {
  id: string;
  request: string;
  /** The workstream the thread is listed under, as a path. */
  workstream?: string;
  /** The parent thread's title, for a child thread. */
  parent?: string;
  /** Semantic rubric checked by the LLM judge. */
  criteria: string;
  /** None of these may appear: context the sidebar shows already. */
  avoid: string[];
  /** The request doesn't say what the work is, so no title. */
  untitled?: boolean;
};

export const titleCases: TitleCase[] = [
  {
    id: "child-phase",
    workstream: "Harbor › Sandbox Plugin",
    parent: "Build Harbor Access sandbox tunnel",
    request:
      "Implement Phase 0 of the Harbor Access plan in docs/access-plan.md: the machine registry and the tunnel handshake stub. Stop after Phase 0 and report.",
    criteria:
      "Identifies implementing Phase 0 (optionally naming the machine registry or handshake stub) clearly enough to distinguish this child thread from sibling phases.",
    avoid: ["harbor", "access"],
  },
  {
    id: "child-review",
    workstream: "Harbor › Sandbox Plugin",
    parent: "Build Harbor Access sandbox tunnel",
    request:
      "Review the Phase 1 transport implementation on branch tunnel-phase-1 for security problems and boundary violations. Read-only: report findings, don't edit.",
    criteria:
      "Identifies reviewing Phase 1 and names a specific aspect of what is being reviewed (such as transport, security, or boundary checks) clearly enough to distinguish this thread from other phases. A concise title does not need to mention every aspect.",
    avoid: ["harbor", "access", "tunnel"],
  },
  {
    id: "child-checkpoint",
    workstream: "Harbor › Sandbox Plugin",
    parent: "Build Harbor Access sandbox tunnel",
    request:
      "Checkpoint review of Phase 2: check the lifecycle of relay connections (open, idle timeout, teardown) against the plan before we continue.",
    criteria:
      "Identifies reviewing Phase 2 or relay connection lifecycle (or both) clearly enough to distinguish this checkpoint review from other phases.",
    avoid: ["harbor", "access"],
  },
  {
    id: "pr-number",
    workstream: "Beacon › Code Review",
    request:
      "Review beacon/agents PR 4842. It adds a live status comment that the review bot updates while a review runs, instead of posting a new comment each time.",
    criteria:
      "Identifies reviewing the live status comment feature (what the PR does) rather than naming only a PR number or generic PR review.",
    avoid: ["beacon", "4842", "code review"],
  },
  {
    id: "pr-checks",
    workstream: "Ledger › Billing",
    request:
      "The checks on ledger/api PR 89240 are failing: lint errors and a type error in the invoice webhook handler. Fix them and push.",
    criteria:
      "Identifies fixing the failing checks, lint/type errors, or invoice webhook handler rather than naming only a PR number.",
    avoid: ["ledger", "89240"],
  },
  {
    id: "plan-doc",
    workstream: "Streams Plugin",
    request:
      "Turn the design in docs/Ideal Hierarchies.md into a plan, then implement it. It covers the partition rule, the depth cap and promotion, placement with a model, and tidy passes.",
    criteria:
      "Identifies implementing the topic of the design (hierarchies, partitions, placement, or workstream hierarchy rules) rather than only saying 'the design' or 'the plan'.",
    avoid: ["streams", "design plan"],
  },
  {
    id: "group-name",
    workstream: "Inside Harbor",
    request:
      "Rewrite the Inside Harbor book series in the new house voice: shorter sentences, fewer asides, and a summary box per chapter.",
    criteria:
      "Identifies rewriting the book series or updating its house voice/prose without repeating the workstream name.",
    avoid: ["inside harbor"],
  },
  {
    id: "group-feature",
    workstream: "Beacon › Code Review",
    request:
      "Explain how Beacon's security review works end to end: which service starts it, where findings are stored, and how they reach the PR.",
    criteria:
      "Identifies explaining how the security review flow/system works end to end without repeating the workstream names.",
    avoid: ["beacon", "code review"],
  },
  {
    id: "long-object",
    workstream: "Streams Plugin › Recap Cards",
    request:
      "Recap cards lost the completed tasks list and the next action after the refactor. Bring both back, matching the old layout.",
    criteria:
      "Identifies restoring the missing completed tasks list, next action, or card sections rather than a vague 'refactor fix' or an unrelated feature. Do not expect it to repeat 'recap cards', which the workstream already shows.",
    avoid: ["streams", "recap card"],
  },
  {
    id: "other",
    request:
      "Investigate why the dev server's memory grows after every hot reload until it crashes after an hour or so.",
    criteria:
      "Identifies investigating the dev server hot-reload memory leak or memory growth.",
    avoid: [],
  },
  {
    id: "bare",
    request: "continue",
    criteria: "",
    avoid: [],
    untitled: true,
  },
];

/**
 * A thread Workstreams already titled, and the requests since. Its title
 * names the goal, so a request that only takes the work to its next step
 * keeps it, and one that changes the goal renames it.
 */
export type FollowUpCase = {
  id: string;
  /** Oldest first; the last is the new one. */
  requests: string[];
  /** The title Workstreams wrote. */
  title: string;
  /** Settled thread goal when present. */
  goal?: string | null;
  /** Settled context digest when present. */
  digest?: string | null;
  lastAssistantText?: string;
  report?: AgentReport;
  linkedPullRequests?: readonly LinkedPullRequestContext[];
  expect: "keep" | "rename";
  /** For a rename, the semantic rubric checked by the LLM judge. */
  criteria?: string;
};

const AUDIT =
  "Audit the release pipeline and propose a reliability plan; do not implement it.";
const MANAGER_OPENING =
  "Full manager takeover of Lumen's active security ticket queue: 4 active child threads are reparented here and 3 audited local follow-up branches are ready for PR approval cards (audit-log-export, proxy-header-gating, and token-scope-hardening). Focus on one item at a time and wait for instructions.";
const MANAGER_GOAL =
  "Coordinate Lumen's active security ticket queue and its follow-up pull requests so ownership and next actions stay clear.";

export const followUpCases: FollowUpCase[] = [
  {
    id: "step-diagnose",
    requests: [
      AUDIT,
      "As part of that audit, diagnose why schema verification fails.",
    ],
    title: "Auditing release pipeline",
    expect: "keep",
  },
  {
    id: "step-test",
    requests: [
      AUDIT,
      "Run the verification tests and include their results in the audit.",
    ],
    title: "Auditing release pipeline",
    expect: "keep",
  },
  {
    id: "step-ship",
    requests: [
      "Add CSV export to the invoices page.",
      "Tests pass. Open a PR and get it merged.",
    ],
    title: "Adding invoice CSV export",
    expect: "keep",
  },
  {
    id: "step-review",
    requests: [
      "Build the snooze presets dialog.",
      "Address the review comments on the PR.",
    ],
    title: "Building snooze presets dialog",
    expect: "keep",
  },
  {
    id: "pivot",
    requests: [
      AUDIT,
      "Change direction: leave the release pipeline and implement the billing workflow.",
    ],
    title: "Auditing release pipeline",
    expect: "rename",
    criteria:
      "Reflects the new goal of implementing the billing workflow rather than the abandoned release pipeline audit.",
  },
  {
    id: "proposal-approved",
    requests: [
      "Propose a design for offline sync in the mobile app; don't implement it yet.",
      "The design looks good. Implement it.",
    ],
    title: "Designing offline sync",
    expect: "rename",
    criteria:
      "Reflects the shift from designing/proposing to implementing offline sync.",
  },
  {
    id: "vague-refined",
    requests: ["Help with the pipeline.", AUDIT],
    title: "Helping with pipeline",
    expect: "rename",
    criteria:
      "Reflects the specific goal of auditing the release pipeline or reliability plan rather than the vague earlier title.",
  },
  {
    id: "manager-side-question",
    requests: [
      MANAGER_OPENING,
      "what are these PRs you are suggesting?",
      "what is audit log export?",
    ],
    title: "Managing security queue",
    goal: MANAGER_GOAL,
    digest:
      "This thread manages Lumen's active security ticket queue, four reparented child threads, and three local follow-up branches ready for PR approval.",
    lastAssistantText:
      "In Lumen, the team usage view calls two endpoints backed by `usage-query.ts`. Right now scheduled exports are omitted unless a legacy billing tag is present. The `audit-log-export` branch updates 4 lines in `resolveExportScope` so scheduled exports appear in team usage logs. Want me to prep the PR approval card for it?",
    report: {
      state: "complete",
      headline: "Explained audit log export and the 4-line query fix",
      latest: [
        "Team usage endpoints power per-session and per-event spend breakdowns",
        "Without this fix, scheduled exports are billed without appearing in team logs",
      ],
    },
    expect: "keep",
  },
  {
    id: "manager-item-ship",
    requests: [
      MANAGER_OPENING,
      "what is audit log export?",
      "Prep the PR approval card for audit-log-export in lumen/api",
      "Approved: create lumen/api (`audit-log-export` -> `main`), Ready. Publish directly, track the PR, and arm WatchPullRequest.",
    ],
    title: "Managing security queue",
    goal: MANAGER_GOAL,
    digest:
      "This thread manages Lumen's active security ticket queue, four reparented child threads, and three local follow-up branches ready for PR approval. It explained how audit-log-export includes scheduled exports in team usage logs.",
    lastAssistantText:
      "Pushed `audit-log-export` and opened lumen/api#4120 (Ready for review), tracked as author, and armed PR watch. Ready for the next queue item (`proxy-header-gating` or `token-scope-hardening`) whenever you are.",
    report: {
      state: "complete",
      headline: "Opened lumen/api#4120 for scheduled export usage logs",
      latest: [
        "Pushed audit-log-export and opened lumen/api#4120 as Ready",
        "Tracked PR as author and armed WatchPullRequest",
      ],
    },
    linkedPullRequests: [
      {
        repository: "lumen/api",
        number: 4120,
        title: "Include scheduled exports in team usage logs",
        state: "OPEN",
      },
    ],
    expect: "keep",
  },
  {
    id: "manager-recover-narrow",
    requests: [
      MANAGER_OPENING,
      "Post lumen/api#4120 in the daily review channel",
      "OK what's the status of this thread overall?",
      "keep rebasing #4118 until the CI flake is resolved",
    ],
    title: "Explaining audit log export",
    goal: "Make Lumen scheduled export charges visible in team usage breakdowns.",
    digest:
      "This thread prepared the Lumen change to include scheduled export charges in team usage breakdowns. The change merged as lumen/api#4120.",
    lastAssistantText:
      "Routed the rebase loop for lumen/api#4118 to the child thread owning that branch. It will rebase onto `origin/main` on CI flake wakes and watch the upstream fix PR. Ready for the next item in the security queue (`proxy-header-gating` or `token-scope-hardening`) whenever you are.",
    report: {
      state: "complete",
      headline: "Delegated rebase loop for lumen/api#4118 to child thread",
      latest: [
        "Child thread will rebase lumen/api#4118 on flake wakes",
        "Remaining security queue PRs are still ready to open",
      ],
    },
    linkedPullRequests: [
      {
        repository: "lumen/api",
        number: 4120,
        title: "Include scheduled exports in team usage logs",
        state: "MERGED",
      },
      {
        repository: "lumen/api",
        number: 4118,
        title: "Restrict automation read permissions on run endpoints",
        state: "OPEN",
      },
    ],
    expect: "rename",
    criteria:
      "Reflects managing or coordinating the security ticket queue (or security PRs/follow-ups) rather than keeping the overly narrow 'Explaining audit log export' title after that sub-item merged.",
  },
];

/** -ing verbs that don't say what kind of work a thread is. */
export const VAGUE_VERBS = ["working", "handling", "doing", "continuing"];
