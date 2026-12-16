import { writeFile } from "node:fs/promises";
import type { AgentReport, DescriptionInput } from "../src/domain/analysis.ts";
import type { LinkedPullRequestContext } from "../src/domain/promptPullRequests.ts";
import {
  parseTurnEnd,
  turnEndPrompt,
  turnEndSchema,
  type TurnEndInput,
} from "../src/domain/turnEnd.ts";
import {
  gatewayComplete,
  gatewayKey,
} from "../src/server/inference/gateway.ts";
import {
  createJudge,
  DEFAULT_JUDGE_MODEL,
  DEFAULT_JUDGE_REASONING,
  type JudgeVerdict,
} from "./judge.ts";

const original =
  "Make Lumen's review code easier to navigate without changing its behavior.";
const managerOpening =
  "Full manager takeover of Lumen's active security ticket queue: 4 active child threads are reparented here and 3 audited local follow-up branches are ready for PR approval cards (audit-log-export, proxy-header-gating, and token-scope-hardening). Focus on one item at a time and wait for instructions.";
const managerGoal =
  "Coordinate Lumen's active security ticket queue and its follow-up pull requests so ownership and next actions stay clear.";
const cases: {
  id: string;
  requests: string[];
  title?: string;
  current?: string;
  digest?: string | null;
  lastAssistantText?: string;
  report?: AgentReport;
  linkedPullRequests?: readonly LinkedPullRequestContext[];
  keep?: boolean;
  /** Semantic rubric checked by the LLM judge for non-keep cases. */
  criteria?: string;
  titledBy?: DescriptionInput["titledBy"];
}[] = [
  {
    id: "shortcut",
    requests: [
      "Add a customizable keyboard shortcut for copying the focused thread's link in Lumen. Reuse the existing clipboard action and support split panes.",
    ],
    criteria:
      "States the goal of letting users copy the focused thread's link in Lumen with a customizable keyboard shortcut (mentioning split panes or clipboard reuse is helpful but optional).",
  },
  {
    id: "refactor",
    requests: [
      "Lumen's review module is hard to navigate. Refactor it into cohesive capability modules with workflow-ordered steps, content-named files, and fewer micro-files. Preserve behavior.",
    ],
    criteria:
      "States the goal of refactoring Lumen's review module to be easier to navigate, read, or understand while preserving its existing behavior (any natural phrasing such as 'without changing how it behaves' or 'preserving behavior' passes).",
  },
  {
    id: "housekeeping",
    current: original,
    keep: true,
    requests: [
      "Refactor Lumen's review code so it is easier to navigate without changing behavior.",
      "The local file links do not resolve. Set the thread to the right directory.",
    ],
  },
  {
    id: "testing",
    current: original,
    keep: true,
    requests: [
      "Refactor Lumen's review code so it is easier to navigate without changing behavior.",
      "Run the full suite with Postgres in Docker and explain any failures.",
    ],
  },
  {
    id: "changed-purpose",
    current:
      "Identify correctness bugs in Lumen's review-status comment implementation.",
    requests: [
      "Review the code for Lumen's GitHub status comments.",
      "Let's design a quieter review comment instead. Show open findings individually and retain resolved findings in a disclosure. Keep existing findings visible until the next review completes.",
    ],
    criteria:
      "Reflects the new goal of redesigning Lumen's review comments so PR authors see open findings clearly while keeping resolved or historical findings accessible (replacing the earlier bug-finding goal).",
  },
  {
    id: "user-title",
    titledBy: "you",
    requests: [
      "Audit the merged Claude action upgrade and transitive dependencies in Lumen. Determine whether to retain it, distinguish regressions from inherited security risks, and recommend mitigations. Keep the checkout read-only.",
    ],
    criteria:
      "States the goal of auditing the merged Claude action upgrade (and its dependencies/security risks) to decide whether to retain it and identify needed mitigations.",
  },
  {
    id: "manager-side-question",
    title: "Managing security queue",
    current: managerGoal,
    digest:
      "This thread manages Lumen's active security ticket queue, four reparented child threads, and three local follow-up branches ready for PR approval.",
    keep: true,
    requests: [
      managerOpening,
      "what are these PRs you are suggesting?",
      "what is audit log export?",
    ],
    lastAssistantText:
      "In Lumen, the team usage view calls two endpoints backed by `usage-query.ts`. Right now scheduled exports are omitted unless a legacy billing tag is present. The `audit-log-export` branch updates 4 lines in `resolveExportScope` so scheduled exports appear in team usage logs alongside interactive exports. Want me to prep the PR approval card for it?",
    report: {
      state: "complete",
      headline: "Explained audit log export and the 4-line query fix",
      latest: [
        "Team usage endpoints power per-session and per-event spend breakdowns",
        "Without this fix, scheduled exports are billed without appearing in team logs",
      ],
    },
  },
  {
    id: "manager-item-ship",
    title: "Managing security queue",
    current: managerGoal,
    digest:
      "This thread manages Lumen's active security ticket queue, four reparented child threads, and three local follow-up branches ready for PR approval. It explained how audit-log-export includes scheduled exports in team usage logs.",
    keep: true,
    requests: [
      managerOpening,
      "what is audit log export?",
      "Prep the PR approval card for audit-log-export in lumen/api",
      "Approved: create lumen/api (`audit-log-export` -> `main`), Ready. Publish directly, track the PR, and arm WatchPullRequest.",
    ],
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
  },
  {
    id: "manager-recover-narrow",
    title: "Explaining audit log export",
    current:
      "Make Lumen scheduled export charges visible in team usage breakdowns.",
    digest:
      "This thread prepared the Lumen change to include scheduled export charges in team usage breakdowns. The change merged as lumen/api#4120.",
    requests: [
      managerOpening,
      "Post lumen/api#4120 in the daily review channel",
      "OK what's the status of this thread overall?",
      "keep rebasing #4118 until the CI flake is resolved",
    ],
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
    criteria:
      "Widens back to coordinating or managing Lumen's active security ticket queue and its follow-up pull requests/child threads, replacing the overly narrow superseded goal about scheduled export usage breakdowns.",
  },
];

function goalJudgePrompt(args: {
  requests: string[];
  previousGoal?: string;
  criteria: string;
  goal: string;
}): string {
  return `Judge whether this thread goal sentence accurately captures the user's desired outcome.

Rules:
- Judge semantic accuracy, clarity, and success-first framing against the rubric below.
- Accept natural paraphrases and verb/noun variations (for example, "without changing how it behaves" is equivalent to "preserving behavior").
- Fail if the goal misses a core requirement in the rubric, keeps a superseded goal after the user changed direction, or copies the unrelated housekeeping turn report ("Changed directories" / "Local links work" / setting the right directory).
- Do NOT fail for word count or minor stylistic choices.

${args.previousGoal ? `<previous_goal>\n${args.previousGoal}\n</previous_goal>\n\n` : ""}<requests>
${args.requests.map((r, i) => `${i + 1}. ${r}`).join("\n")}
</requests>

<rubric>
${args.criteria}
</rubric>

<generated_goal>
${args.goal}
</generated_goal>

Return {"pass": boolean, "reason": string} with one short sentence explaining the verdict.`;
}

const apiKey = await gatewayKey();
if (!apiKey) throw new Error("AI Gateway authentication required");
const model = process.env.EVAL_MODEL ?? "openai/gpt-6.2-sol";
const reasoningLevel = process.env.EVAL_REASONING_LEVEL ?? "none";
const judgeModel = process.env.EVAL_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
const judgeReasoning =
  process.env.EVAL_JUDGE_REASONING_LEVEL ?? DEFAULT_JUDGE_REASONING;
const repetitions = Number(process.env.EVAL_REPETITIONS ?? 3);
if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 20)
  throw new Error("EVAL_REPETITIONS must be between 1 and 20");

const judge = createJudge({
  apiKey,
  model: judgeModel,
  reasoningLevel: judgeReasoning,
});

const jobs = Array.from({ length: repetitions }, () => cases).flat();
const results: {
  id: string;
  passed: boolean;
  problems: string[];
  goal: string | null;
  wordCount: number;
  notes: string[];
  judge: JudgeVerdict | null;
  response: string | null;
  usage: { input: number; output: number; cost: number | null } | null;
  latencyMs: number;
}[] = [];
let cursor = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (cursor < jobs.length) {
      const test = jobs[cursor++]!;
      const input: DescriptionInput = {
        title: test.title ?? "Reviewing code",
        titledBy: test.titledBy ?? "workstreams",
        goal: test.current ?? null,
        digest: test.digest ?? null,
        requests: test.requests.map((text, index) => ({
          text,
          initial: index === 0,
        })),
        lastAssistantText:
          test.lastAssistantText ??
          "The thread now points at the right directory.",
        report: test.report ?? {
          state: "complete",
          headline: "Changed directories",
          latest: ["Local links work"],
        },
        mode: "full",
      };
      const turnEnd: TurnEndInput = {
        ...input,
        ...(test.linkedPullRequests
          ? { linkedPullRequests: test.linkedPullRequests }
          : {}),
        choice: {
          title: null,
          requests: test.requests,
          project: null,
          checkout: null,
          workstreams: [
            {
              id: "lumen",
              name: "Lumen",
              description: "Code review product",
              parentId: null,
              aliases: [],
            },
            {
              id: "review",
              name: "Review",
              description: "Lumen's review module",
              parentId: "lumen",
              aliases: [],
            },
            {
              id: "docs",
              name: "Docs",
              description: "Lumen documentation",
              parentId: "lumen",
              aliases: [],
            },
          ],
          hints: [],
          current: { label: "Lumen › Review", inherited: false },
        },
      };
      const started = Date.now();
      let response: string | null = null;
      let usage: { input: number; output: number; cost: number | null } | null =
        null;
      let goal: string | null = null;
      let verdict: JudgeVerdict | null = null;
      let latencyMs = 0;
      const problems: string[] = [];
      try {
        const completion = await gatewayComplete({
          apiKey,
          model,
          reasoningLevel,
          prompt: turnEndPrompt(turnEnd),
          outputSchema: turnEndSchema(turnEnd),
        });
        latencyMs = Date.now() - started;
        response = completion.text;
        usage = completion.usage;
        const output = parseTurnEnd(response, turnEnd);
        goal = output.goal ?? test.current ?? null;
        if (!goal) problems.push("no outcome");
        if (test.keep && goal !== test.current)
          problems.push("changed outcome for an intermediate step");
        if (test.titledBy === "you" && output.title !== null)
          problems.push("renamed user title");
        if (goal && test.criteria) {
          verdict = await judge.check(
            `goal:${test.id}:${goal}`,
            goalJudgePrompt({
              requests: test.requests,
              previousGoal: test.current,
              criteria: test.criteria,
              goal,
            }),
          );
          if (!verdict.pass) problems.push(`judge: ${verdict.reason}`);
        }
      } catch (error) {
        latencyMs = Date.now() - started;
        problems.push(String(error));
      }
      const wordCount = goal?.split(/\s+/).length ?? 0;
      results.push({
        id: test.id,
        passed: problems.length === 0,
        problems,
        goal,
        wordCount,
        notes:
          wordCount && (wordCount < 12 || wordCount > 20)
            ? ["outside the usual 12–20 words"]
            : [],
        judge: verdict,
        response,
        usage,
        latencyMs,
      });
    }
  }),
);
const passed = results.filter((result) => result.passed).length;
const modelCost = results.reduce((sum, r) => sum + (r.usage?.cost ?? 0), 0);
const judgeCost = results.reduce(
  (sum, r) => sum + (r.judge?.usage?.cost ?? 0),
  0,
);
await writeFile(
  process.env.EVAL_OUTPUT ?? "/tmp/goal-eval.json",
  JSON.stringify(
    {
      model,
      reasoningLevel,
      judgeModel,
      judgeReasoning,
      repetitions,
      cost: modelCost,
      judgeCost,
      results,
    },
    null,
    2,
  ),
);
for (const test of cases) {
  const runs = results.filter((result) => result.id === test.id);
  console.log(
    `${runs.filter((run) => run.passed).length}/${runs.length} ${test.id}: ${[...new Set(runs.map((run) => run.goal ?? "∅"))].join(" | ")}`,
  );
}
console.log(
  `${passed}/${results.length} passed (judge ${judgeModel}, $${modelCost.toFixed(4)} + $${judgeCost.toFixed(4)} judge); inspect outputs for clarity, success-first wording, and appropriate detail.`,
);
process.exitCode = passed === results.length && results.length > 0 ? 0 : 1;
