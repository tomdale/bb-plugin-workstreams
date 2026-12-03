import { writeFile } from "node:fs/promises";
import type { DescriptionInput } from "../src/domain/analysis.ts";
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
const cases: {
  id: string;
  requests: string[];
  current?: string;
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
        title: "Reviewing code",
        titledBy: test.titledBy ?? "workstreams",
        goal: test.current ?? null,
        requests: test.requests.map((text, index) => ({
          text,
          initial: index === 0,
        })),
        lastAssistantText: "The thread now points at the right directory.",
        report: {
          state: "complete",
          headline: "Changed directories",
          latest: ["Local links work"],
        },
        mode: "full",
      };
      const turnEnd: TurnEndInput = {
        ...input,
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
