import { writeFile } from "node:fs/promises";
import { TITLE_MAX, type DescriptionInput } from "../src/domain/analysis.ts";
import {
  gatewayComplete,
  gatewayKey,
} from "../src/server/inference/gateway.ts";
import type { WorkstreamChoiceInput } from "../src/domain/workstreamChoice.ts";
import {
  parseStart,
  startPrompt,
  startSchema,
  type StartInput,
} from "../src/domain/start.ts";
import {
  parseTurnEnd,
  turnEndPrompt,
  turnEndSchema,
  type TurnEndInput,
} from "../src/domain/turnEnd.ts";
import { VAGUE_VERBS, followUpCases, titleCases } from "./title-cases.ts";
import { pathNames } from "../src/domain/workstream-path.ts";
import {
  createJudge,
  DEFAULT_JUDGE_MODEL,
  DEFAULT_JUDGE_REASONING,
  type JudgeVerdict,
} from "./judge.ts";

/**
 * Paid evaluation of the titles Workstreams writes, through the production
 * prompts, schemas, and parsers; it never applies results to the plugin.
 *
 * - `EVAL_KIND=start` (default): a thread's start names it from its opening
 *   request and, for a thread with no parent, chooses its workstream; the
 *   case's listed workstream becomes its tree.
 * - `EVAL_KIND=turn-end`: the turn-end call names it after its first turn,
 *   with that workstream already chosen.
 * - `EVAL_KIND=turn-end-follow`: the turn-end call sees a title Workstreams
 *   wrote and a later request, and keeps the title or renames it.
 *
 * Structural rules (untitled requests, -ing verb, non-vague verb, avoiding
 * already-shown sidebar context, hard `TITLE_MAX` cap, keep vs. rename) are
 * checked deterministically; titles over `EVAL_VISIBLE` (default 34 chars) up
 * to `TITLE_MAX` (48) are recorded as advisory notes; semantic subject
 * coverage is scored by an LLM judge.
 */
const apiKey = await gatewayKey();
if (!apiKey) throw new Error("AI Gateway authentication required");
const kind = process.env.EVAL_KIND ?? "start";
const KINDS = ["start", "turn-end", "turn-end-follow"];
if (!KINDS.includes(kind))
  throw new Error(`EVAL_KIND must be one of ${KINDS.join(", ")}`);
const model = process.env.EVAL_MODEL ?? "openai/gpt-6.2-sol";
const reasoningLevel = process.env.EVAL_REASONING_LEVEL ?? "none";
const judgeModel = process.env.EVAL_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
const judgeReasoning =
  process.env.EVAL_JUDGE_REASONING_LEVEL ?? DEFAULT_JUDGE_REASONING;
const repetitions = Number(process.env.EVAL_REPETITIONS ?? 3);
if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 20)
  throw new Error("EVAL_REPETITIONS must be between 1 and 20");
/** Advisory sidebar target width before truncation; hard cap is `TITLE_MAX` (48). */
const VISIBLE = Number(process.env.EVAL_VISIBLE ?? 34);
const MAX_LENGTH = Number(process.env.EVAL_MAX_LENGTH ?? TITLE_MAX);

const judge = createJudge({
  apiKey,
  model: judgeModel,
  reasoningLevel: judgeReasoning,
});

type Job = {
  id: string;
  prompt: string;
  schema: Record<string, unknown>;
  parse: (text: string) => string | null;
  check: (title: string | null) => Promise<{
    problems: string[];
    notes: string[];
    judge: JudgeVerdict | null;
  }>;
};

function titleJudgePrompt(args: {
  requests: string[];
  previousTitle?: string;
  workstream?: string;
  parent?: string;
  criteria: string;
  title: string;
}): string {
  const context = [
    args.workstream ? `Workstream: ${args.workstream}` : null,
    args.parent ? `Parent thread: ${args.parent}` : null,
    args.previousTitle ? `Previous title: ${args.previousTitle}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return `Judge whether this short sidebar thread title accurately and usefully identifies the user's work.

Rules:
- Judge ONLY semantic coverage against the rubric below.
- Accept concise phrasing, reasonable synonyms, and natural paraphrases. A sidebar title is ~34 characters and does not need to mention every detail from the request (for example, "Reviewing Phase 1 transport" is a good concise title for reviewing a Phase 1 transport implementation for security and boundary issues).
- The title is displayed beside the Workstream and Parent thread in <context>; do NOT penalize it for omitting words already shown there.
- Do NOT fail a title for character length, capitalization, punctuation, or repeated sidebar words; those are checked separately.
- Fail a title that is vague/generic, describes the wrong goal or subject, names only a PR number or document instead of its subject, or drops an identifier needed to distinguish sibling work.

${context ? `<context>\n${context}\n</context>\n\n` : ""}<requests>
${args.requests.map((r, i) => `${i + 1}. ${r}`).join("\n")}
</requests>

<rubric>
${args.criteria}
</rubric>

<generated_title>
${args.title}
</generated_title>

Return {"pass": boolean, "reason": string} with one short sentence explaining the verdict.`;
}

/** Deterministic checks plus semantic LLM judge for a new title. */
async function checkNewTitle(
  id: string,
  title: string | null,
  test: {
    requests: string[];
    previousTitle?: string;
    workstream?: string;
    parent?: string;
    criteria: string;
    avoid?: string[];
    untitled?: boolean;
  },
): Promise<{
  problems: string[];
  notes: string[];
  judge: JudgeVerdict | null;
}> {
  if (test.untitled) {
    return {
      problems: title ? ["titled a request that says nothing"] : [],
      notes: [],
      judge: null,
    };
  }
  if (!title) return { problems: ["no title"], notes: [], judge: null };
  const lower = title.toLowerCase();
  const problems: string[] = [];
  const notes: string[] = [];
  for (const word of test.avoid ?? [])
    if (lower.includes(word)) problems.push(`repeats "${word}"`);
  if (title.length > MAX_LENGTH)
    problems.push(`${title.length} characters (max ${MAX_LENGTH})`);
  else if (title.length > VISIBLE)
    notes.push(
      `${title.length} characters (over ${VISIBLE}-char sidebar target)`,
    );
  const verb = lower.split(/\s+/)[0] ?? "";
  if (!verb.endsWith("ing")) problems.push("doesn't start with an -ing verb");
  else if (VAGUE_VERBS.includes(verb)) problems.push(`vague verb "${verb}"`);

  const verdict = await judge.check(
    `title:${kind}:${id}:${title}`,
    titleJudgePrompt({ ...test, title }),
  );
  if (!verdict.pass) problems.push(`judge: ${verdict.reason}`);
  return { problems, notes, judge: verdict };
}

/**
 * A tree holding a case's listed workstream ("Atlas › Billing" is a product
 * and its capability), with the last name as the workstream to choose.
 */
function choiceFor(
  path: string | null,
): Omit<WorkstreamChoiceInput, "requests" | "title"> {
  const names = pathNames(path ?? "");
  const workstreams = names.filter(Boolean).map((name, i) => ({
    id: `t${i}`,
    name,
    description: null,
    parentId: i === 0 ? null : `t${i - 1}`,
    aliases: [],
  }));
  return {
    workstreams,
    project: null,
    checkout: null,
    hints: [],
    current: path ? { label: path, inherited: false } : null,
  };
}

const jobs: Job[] = [];
if (kind === "turn-end-follow")
  for (const test of followUpCases) {
    const input: DescriptionInput = {
      title: test.title,
      titledBy: "workstreams",
      goal: test.goal ?? null,
      digest: test.digest ?? null,
      requests: test.requests.map((text, i) => ({ text, initial: i === 0 })),
      lastAssistantText:
        test.lastAssistantText ?? "Working on the requested step.",
      report: test.report ?? {
        state: "waiting",
        headline: "Working",
        latest: [],
      },
      mode: "full",
    };
    const turnEnd: TurnEndInput = {
      ...input,
      ...(test.linkedPullRequests
        ? { linkedPullRequests: test.linkedPullRequests }
        : {}),
      choice: { ...choiceFor(null), title: null, requests: [] },
    };
    jobs.push({
      id: test.id,
      prompt: turnEndPrompt(turnEnd),
      schema: turnEndSchema(turnEnd),
      parse: (text: string) => parseTurnEnd(text, turnEnd).title,
      check: async (title) =>
        test.expect === "keep"
          ? {
              problems:
                title && title !== test.title
                  ? ["renamed a title whose goal didn't change"]
                  : [],
              notes: [],
              judge: null,
            }
          : !title || title === test.title
            ? {
                problems: ["kept a title whose goal changed"],
                notes: [],
                judge: null,
              }
            : checkNewTitle(test.id, title, {
                requests: test.requests,
                previousTitle: test.title,
                criteria: test.criteria ?? "",
              }),
    });
  }
else
  for (const test of titleCases) {
    const listing = {
      workstream: test.workstream ?? null,
      parent: test.parent ?? null,
    };
    // A child thread is only named; a thread with no parent chooses its
    // listed workstream.
    const choice = test.parent ? null : choiceFor(test.workstream ?? null);
    if (kind === "start") {
      const input: StartInput = {
        request: test.request,
        project: null,
        choice: choice && { ...choice, current: null },
        listing,
      };
      jobs.push({
        id: test.id,
        prompt: startPrompt(input),
        schema: startSchema(input),
        parse: (text) => parseStart(text, input).title,
        check: (title) =>
          checkNewTitle(test.id, title, {
            requests: [test.request],
            workstream: test.workstream,
            parent: test.parent,
            criteria: test.criteria,
            avoid: test.avoid,
            untitled: test.untitled,
          }),
      });
    } else {
      const input: TurnEndInput = {
        title: test.request.slice(0, 60),
        titledBy: "none",
        requests: [{ text: test.request, initial: true }],
        lastAssistantText: null,
        mode: "full",
        listing,
        choice: choice && {
          ...choice,
          title: null,
          requests: [test.request],
        },
      };
      jobs.push({
        id: test.id,
        prompt: turnEndPrompt(input),
        schema: turnEndSchema(input),
        parse: (text) => parseTurnEnd(text, input).title,
        check: (title) =>
          checkNewTitle(test.id, title, {
            requests: [test.request],
            workstream: test.workstream,
            parent: test.parent,
            criteria: test.criteria,
            avoid: test.avoid,
            untitled: test.untitled,
          }),
      });
    }
  }

const queue = Array.from({ length: repetitions }, () => jobs).flat();
const results: {
  id: string;
  title: string | null;
  passed: boolean;
  problems: string[];
  notes: string[];
  judge: JudgeVerdict | null;
  usage: { input: number; output: number; cost: number | null } | null;
  latencyMs: number;
}[] = [];
let cursor = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (cursor < queue.length) {
      const job = queue[cursor++]!;
      const begun = Date.now();
      let title: string | null = null;
      let problems: string[];
      let notes: string[] = [];
      let verdict: JudgeVerdict | null = null;
      let usage: { input: number; output: number; cost: number | null } | null =
        null;
      let latencyMs = 0;
      try {
        const completion = await gatewayComplete({
          apiKey,
          model,
          prompt: job.prompt,
          reasoningLevel,
          outputSchema: job.schema,
        });
        latencyMs = Date.now() - begun;
        usage = completion.usage;
        title = job.parse(completion.text);
        const checked = await job.check(title);
        problems = checked.problems;
        notes = checked.notes;
        verdict = checked.judge;
      } catch (e) {
        latencyMs = Date.now() - begun;
        problems = [String(e)];
      }
      results.push({
        id: job.id,
        title,
        passed: problems.length === 0,
        problems,
        notes,
        judge: verdict,
        usage,
        latencyMs,
      });
    }
  }),
);

const lines = jobs.map((job) => {
  const runs = results.filter((r) => r.id === job.id);
  const pass = runs.filter((r) => r.passed).length;
  const titles = [...new Set(runs.map((r) => r.title ?? "∅"))].join(" | ");
  return `${pass}/${runs.length} ${job.id}: ${titles}`;
});
const passed = results.filter((r) => r.passed).length;
const titled = results.filter((r) => r.title) as { title: string }[];
const lengths = titled.map((r) => r.title.length).sort((a, b) => a - b);
const overVisible = titled.filter((r) => r.title.length > VISIBLE).length;
const modelCost = results.reduce((sum, r) => sum + (r.usage?.cost ?? 0), 0);
const judgeCost = results.reduce(
  (sum, r) => sum + (r.judge?.usage?.cost ?? 0),
  0,
);
await writeFile(
  process.env.EVAL_OUTPUT ?? "/tmp/title-eval.json",
  JSON.stringify(
    {
      kind,
      model,
      reasoningLevel,
      judgeModel,
      judgeReasoning,
      visibleTarget: VISIBLE,
      maxLength: MAX_LENGTH,
      cost: modelCost,
      judgeCost,
      results,
    },
    null,
    2,
  ),
);
console.log(lines.join("\n"));
console.log(
  `${passed}/${results.length} ${kind} titles ${model} (judge ${judgeModel}): median ${lengths[Math.floor(lengths.length / 2)] ?? 0} chars, ${overVisible} over ${VISIBLE}, ${titled.length} titled, $${modelCost.toFixed(4)} + $${judgeCost.toFixed(4)} judge`,
);
process.exitCode = passed === results.length ? 0 : 1;
