/*
 * Unified model contract for reviewed changes to workstreams and groups —
 * including splitting a top-level workstream into lasting child workstreams
 * (over its visible threads; historical archived threads stay on the group).
 * Validation keeps visible threads in leaf workstreams and resulting paths
 * within two levels. Contextual category inference uses categories.ts and
 * separate collection state. Prompt IDs map back through their input, so
 * unsupported IDs never move work.
 */
import { z } from "zod";
import { HEADER, redact, stripFence, tagged } from "./analysis.ts";
import { promptIds } from "./workstreamChoice.ts";
import {
  formatWorkstreamName,
  takesThreads,
  workstreamAncestors,
} from "./workstreams.ts";
import { PATH_MARK } from "./workstream-path.ts";

const TIDY_EDITS_MAX = 8;
/** Default visible-thread cap per top-level workstream (split-eligible). */
const TIDY_THREADS_TOP_LEVEL = 24;
/** Default visible-thread cap per nested workstream and No workstream. */
const TIDY_THREADS_NESTED = 12;
/**
 * Ceiling well below hostContract.complete's 320_000-character input limit so
 * an organizing prompt can never fail host RPC validation at any workspace size.
 */
export const TIDY_PROMPT_MAX_CHARS = 240_000;

type TidyWorkstream = {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly parentId: string | null;
  readonly aliases: readonly string[];
  readonly origin?: "user" | "discovered";
};

/** A thread as organizing suggestions see it. */
export type SuggestThread = {
  readonly id: string;
  readonly title: string;
  readonly checkout: string | null;
  readonly work?: string;
  /** Its workstream; null for Other. */
  readonly workstreamId: string | null;
  /** Archived context sample shown to understand a workstream, never moved. */
  readonly archived?: boolean;
};

/** One proposed child workstream inside a `split` edit. */
export type SplitWorkstream = {
  readonly name: string;
  readonly description: string;
  readonly threadIds: readonly string[];
};

/** A proposed sub-area recorded by thread routing for the organizing pass to assess. */
export type SplitHint = {
  readonly workstreamId: string;
  readonly name: string;
  readonly description: string;
};

/** A workstream created earlier in the same pass, referenced by name. */
type NewRef = `new:${string}`;
type WorkstreamRef = string;

export type Split = {
  readonly op: "split";
  readonly workstream: string;
  readonly threadTitles?: Readonly<Record<string, string>>;
  /** Moves visible threads a group holds of its own into its workstreams. */
  readonly repair?: boolean;
  readonly workstreams: readonly SplitWorkstream[];
};

export type TidyEdit =
  | { op: "merge"; from: WorkstreamRef; into: WorkstreamRef }
  | {
      op: "move-workstream";
      workstream: WorkstreamRef;
      parent: WorkstreamRef | null;
      /** Its name under the new parent, when that changes too. */
      name?: string;
    }
  | { op: "rename"; workstream: WorkstreamRef; name: string }
  | {
      op: "group";
      name: string;
      description: string;
      parent: WorkstreamRef | null;
      children: WorkstreamRef[];
    }
  | { op: "move-thread"; thread: string; workstream: WorkstreamRef }
  | Split;

const isNew = (ref: string | null): ref is NewRef =>
  typeof ref === "string" && ref.startsWith("new:");

const line = (value: string, max: number) =>
  redact(value).replace(/\s+/g, " ").trim().slice(0, max);

const validName = (name: string) => {
  const clean = name.trim();
  return clean.length > 0 && clean.length <= 80 && !clean.includes(PATH_MARK);
};

/** Thread counts per workstream (visible threads on groups; stored threads on leaves). */
export type Held = Readonly<Record<string, number>>;

function treeBlock(
  workstreams: readonly TidyWorkstream[],
  held: Held,
  ids: Map<string, string>,
  descriptionMax = 200,
): string {
  const byId = new Map(
    workstreams.map((workstream) => [workstream.id, workstream]),
  );
  const depth = (id: string) => {
    let n = 0;
    for (
      let at = byId.get(id)?.parentId ?? null;
      at && byId.has(at) && n < 20;
      at = byId.get(at)!.parentId
    )
      n++;
    return n;
  };
  const parents = new Set(workstreams.map((workstream) => workstream.parentId));
  const rows = [...ids].map(([id, short]) => {
    const workstream = byId.get(id)!;
    const description =
      descriptionMax > 0
        ? line(workstream.description ?? "", descriptionMax)
        : "";
    const count = held[id] ?? 0;
    const facts = [
      parents.has(id)
        ? count > 0
          ? `group, with ${count} ${count === 1 ? "thread" : "threads"} of its own beside its workstreams`
          : "group"
        : `${count} ${count === 1 ? "thread" : "threads"}`,
      workstream.origin === "user" ? "user-created" : null,
      workstream.aliases.length
        ? `aliases: ${workstream.aliases.map((a) => line(a, 60)).join(", ")}`
        : null,
    ].filter(Boolean);
    return `${"  ".repeat(depth(id))}- [${short}] ${line(workstream.name, 80)}${description ? ` — ${description}` : ""} (${facts.join("; ")})`;
  });
  return rows.length ? rows.join("\n") : "(no workstreams yet)";
}

const threadLine = (short: string, thread: SuggestThread, workMax: number) =>
  `- [${short}] ${line(thread.title, 90)}${workMax > 0 && thread.work ? ` — ${line(thread.work, workMax)}` : ""}${thread.checkout ? ` (checkout ${line(thread.checkout, 80)})` : ""}`;

const archivedThreadLine = (thread: SuggestThread, workMax: number) =>
  `- [archived] ${line(thread.title, 90)}${workMax > 0 && thread.work ? ` — ${line(thread.work, Math.min(300, workMax))}` : ""}${thread.checkout ? ` (checkout ${line(thread.checkout, 80)})` : ""}`;

const memoryBlocks = (
  decisions: readonly string[],
  declined: readonly string[],
) =>
  [
    decisions.length
      ? `Decisions the user made by hand; keep them and build on them:\n${tagged("decisions", decisions.map((d) => `- ${line(d, 200)}`).join("\n"))}`
      : null,
    declined.length
      ? `Suggestions the user declined; don't propose them again or undo the decisions above:\n${tagged("declined", declined.map((d) => `- ${line(d, 200)}`).join("\n"))}`
      : null,
  ].filter(Boolean);

const threadIds = (threads: readonly { id: string }[]) =>
  new Map(threads.map((thread, i) => [thread.id, `r${i + 1}`]));

// Tidy (unified organizing pass) ------------------------------------------

export type TidyInput = {
  readonly workstreams: readonly TidyWorkstream[];
  readonly held: Held;
  readonly threads: readonly SuggestThread[];
  /** Checkouts that coordinate work in other repositories. */
  readonly coordination: readonly string[];
  readonly decisions: readonly string[];
  readonly declined: readonly string[];
  /** Newly proposed lasting areas inside populated top-level workstreams to assess. */
  readonly splitHints?: readonly SplitHint[];
};

const TIDY_RULES = `You maintain the workstreams and groups that organize someone's agent threads in a sidebar. A workstream holds threads; a group holds workstreams. Propose at most ${TIDY_EDITS_MAX} edits that make them a clean, stable map of their work, or none when they are already clean. Prefer returning {"edits": []} over speculative or low-value changes: each edit is shown to the user with your reason, so make each one clearly worth a click.

Good organization: a group holds either a product's features or a category's products (a category is an employer, a personal toolbox, or personal life); create one once there is clear evidence for at least two workstreams in it and loose top-level entries genuinely need grouping. A workstream needs no group. Groups don't nest, so a capability of a product that is itself a workstream sits beside that product in its group, never below it. Names are areas, never tasks, questions, pull requests, or bugs. One workstream per area: merge true duplicates and near-duplicates, but never merge two distinct products, repositories, or tools merely because each has one or two threads, shares an employer or ecosystem, or has a vaguely similar description—read each workstream's threads (including [archived] context samples) before proposing a merge. A workstream that belongs to a larger product goes into it, unless its description or the group's description explicitly keeps it separate. Respect explicit scope boundaries in workstream descriptions and treat user-created workstreams conservatively: do not move or merge them unless they are clear duplicates or contradict their own stated scope. Workstreams side by side that are parts of one larger product or area can get a new group: create it, listing them as its children. Move threads only when the thread's work summary clearly proves it sits under the wrong product; never move a thread from a bare title or shared checkout alone. Lines marked [archived] are read-only context and cannot be moved. A repository or workspace used to route or coordinate work is not a product. Name workstreams and groups in Title Case, keeping product names' own spelling, using "&" instead of "and".

Prefer concise, meaningful names in context: avoid repeating information already conveyed by the group an entry is in. Preserve established names of products and tools even when they repeat context, and retain distinctions between workstreams. Suggest renames when they improve clarity without changing an entry's scope or group. When sibling workstreams are distinct products or variants that share a base name (such as a bare name for a specific variant beside a qualified sibling, like "Atlas" for a hosted web app next to "Atlas Plugin"), rename the ambiguous one with a short distinguishing qualifier from its description or threads (such as "Hosted Atlas") without merging them. Leave groups and bare names that cover the broader platform alone.

A workstream holds visible threads and a group holds workstreams, never both: never move an entry into a workstream that holds visible threads, never move a thread into a group, and never merge a workstream that holds visible threads with a group. A workstream that holds threads can still move into a group: to give it one home with a group, move it into that group, renamed for its area. Workstreams go at most two levels deep, counting top-level entries. Move an entry into another only when everything in it fits within that limit.

Splitting a top-level workstream: when a top-level workstream's visible threads clearly divide into two or more lasting products, capabilities, or maintained areas, propose a \`split\` edit to turn it into a group with those child workstreams. Each child scope must be independently assignable to a future thread without comparing it with neighbors, named in Title Case using "&" instead of "and", omitting the parent's name (e.g. "CLI" and "Billing" inside "Acme", not "Acme CLI"), and never named General or Other. Never split a single-purpose tool (fixes, refactors, tests, and reviews are stages, not lasting areas), never split merely because a workstream is busy (categories handle temporary volume), and never split a workstream already inside a group. Every visible (non-[archived]) thread shown under that workstream must appear in \`split\` exactly once; [archived] lines are read-only context and stay on the group, so never include them. If a group holds visible threads of its own beside its workstreams, move those visible threads into its existing workstreams (using their exact names, or a new child workstream when none fits) with \`move-thread\` or \`split\`.

Edits:
- merge {from, into}: move every thread and workstream of \`from\` into \`into\` and delete \`from\`
- move-workstream {workstream, parent, name}: move a workstream into a group, or a workstream or group to the top level with parent null. name is its new name, or null to keep it. When its name repeats the new parent's, drop redundant words without changing an established product or tool name: "Beacon Code Review" in "Beacon" becomes "Code Review".
- rename {workstream, name}
- group {name, description, parent, children}: a new top-level group (parent null, since groups don't nest), adopting existing workstreams as its children
- move-thread {thread, workstream}: move one thread into a workstream
- split {workstream, split}: split a top-level workstream into two or more lasting child workstreams (or move a group's own stray visible threads into its workstreams). \`split\` is [{"name": string, "description": string, "threads": [string]}], assigning every visible thread ID shown under \`workstream\` exactly once.
Refer to workstreams, groups, and threads by the IDs inside the square brackets, without the brackets: [settings] is "settings" and [r12] is "r12". A group created earlier in the same list can be referenced as "new:<name>".`;

type PromptBudget = {
  readonly workMax: number;
  readonly topLevelLimit: number;
  readonly nestedLimit: number;
  readonly descriptionMax: number;
};

const BUDGET_STEPS: readonly PromptBudget[] = [
  {
    workMax: 1200,
    topLevelLimit: TIDY_THREADS_TOP_LEVEL,
    nestedLimit: TIDY_THREADS_NESTED,
    descriptionMax: 200,
  },
  {
    workMax: 260,
    topLevelLimit: TIDY_THREADS_TOP_LEVEL,
    nestedLimit: TIDY_THREADS_NESTED,
    descriptionMax: 200,
  },
  {
    workMax: 120,
    topLevelLimit: 16,
    nestedLimit: 8,
    descriptionMax: 140,
  },
  {
    workMax: 0,
    topLevelLimit: 12,
    nestedLimit: 6,
    descriptionMax: 100,
  },
  {
    workMax: 0,
    topLevelLimit: 6,
    nestedLimit: 3,
    descriptionMax: 60,
  },
  {
    workMax: 0,
    topLevelLimit: 3,
    nestedLimit: 2,
    descriptionMax: 0,
  },
];

/** The displayed evidence bounds which threads an answer may move or split. */
function tidyThreadGroups(
  input: Pick<TidyInput, "workstreams" | "threads">,
  topLevelLimit = TIDY_THREADS_TOP_LEVEL,
  nestedLimit = TIDY_THREADS_NESTED,
) {
  const byId = new Map(
    input.workstreams.map((workstream) => [workstream.id, workstream]),
  );
  const workstreams = new Set(promptIds(input.workstreams).keys());
  const groups = new Map<
    string | null,
    { shown: SuggestThread[]; archived: SuggestThread[]; total: number }
  >();
  for (const thread of input.threads) {
    if (thread.workstreamId !== null && !workstreams.has(thread.workstreamId))
      continue;
    if (thread.archived) {
      if (thread.workstreamId === null) continue;
      const group = groups.get(thread.workstreamId) ?? {
        shown: [],
        archived: [],
        total: 0,
      };
      group.archived.push(thread);
      groups.set(thread.workstreamId, group);
      continue;
    }
    const group = groups.get(thread.workstreamId) ?? {
      shown: [],
      archived: [],
      total: 0,
    };
    group.total++;
    const limit =
      thread.workstreamId !== null &&
      byId.get(thread.workstreamId)?.parentId === null
        ? topLevelLimit
        : nestedLimit;
    if (group.shown.length < limit) group.shown.push(thread);
    groups.set(thread.workstreamId, group);
  }
  return groups;
}

function renderTidyPrompt(
  input: TidyInput,
  ids: Map<string, string>,
  rIds: Map<string, string>,
  budget: PromptBudget,
) {
  const byWorkstream = tidyThreadGroups(
    input,
    budget.topLevelLimit,
    budget.nestedLimit,
  );
  const listed = [...ids]
    .filter(([id]) => byWorkstream.has(id))
    .map(([id, short]) => {
      const { shown, archived, total } = byWorkstream.get(id)!;
      const lines = [
        ...shown.map((t) => threadLine(rIds.get(t.id)!, t, budget.workMax)),
        ...(total > shown.length ? [`(+${total - shown.length} more)`] : []),
        ...archived.map((t) => archivedThreadLine(t, budget.workMax)),
      ];
      return `[${short}] ${line(input.workstreams.find((t) => t.id === id)!.name, 80)}:\n${lines.join("\n")}`;
    });
  const other = byWorkstream.get(null)?.shown ?? [];
  if (other.length)
    listed.push(
      `No workstream:\n${other
        .map((t) => threadLine(rIds.get(t.id)!, t, budget.workMax))
        .join("\n")}`,
    );
  const hints = (input.splitHints ?? []).filter((hint) =>
    ids.has(hint.workstreamId),
  );
  const sections = [
    `The workstreams and groups, where indentation shows the group an entry is in:\n${tagged("workstream_tree", treeBlock(input.workstreams, input.held, ids, budget.descriptionMax))}`,
    `Threads by workstream:\n${tagged("threads", listed.join("\n\n") || "(none)")}`,
    hints.length
      ? `Newly proposed areas inside existing top-level workstreams to assess (not established splits; propose a split only if the workstream's visible threads clearly support two or more lasting areas):\n${tagged(
          "split_hints",
          hints
            .map(
              (hint) =>
                `- [${ids.get(hint.workstreamId)!}] proposed child "${line(hint.name, 80)}" — ${line(hint.description, 240)}`,
            )
            .join("\n"),
        )}`
      : null,
    input.coordination.length
      ? `These checkouts coordinate work in other repositories, so a workstream named after one isn't an area:\n${tagged("coordination", input.coordination.map((c) => `- ${line(c, 120)}`).join("\n"))}`
      : null,
    ...memoryBlocks(input.decisions, input.declined),
  ].filter(Boolean);
  const prompt = `${HEADER}

${TIDY_RULES}

${sections.join("\n\n")}

Return {"edits": [...]} where each edit is {"op", "from", "into", "workstream", "parent", "name", "description", "children", "thread", "split", "reason"} and unused fields are null. reason is one sentence the user reads before accepting, about this edit's own workstreams and threads only.`;
  return { prompt, byWorkstream };
}

/**
 * Picks the richest prompt budget whose rendered prompt stays within
 * `TIDY_PROMPT_MAX_CHARS`. Shared by `tidyPrompt` and `parseTidy` so the shown
 * threads checked during parsing always match what the model saw.
 */
function tidyPromptLayout(input: TidyInput) {
  const ids = promptIds(input.workstreams);
  const rIds = threadIds(input.threads.filter((thread) => !thread.archived));
  let rendered = renderTidyPrompt(input, ids, rIds, BUDGET_STEPS[0]!);
  for (let i = 1; i < BUDGET_STEPS.length; i++) {
    if (rendered.prompt.length <= TIDY_PROMPT_MAX_CHARS) break;
    rendered = renderTidyPrompt(input, ids, rIds, BUDGET_STEPS[i]!);
  }
  return { ids, rIds, ...rendered };
}

export function tidyPrompt(input: TidyInput): string {
  return tidyPromptLayout(input).prompt;
}

const OPS = [
  "merge",
  "move-workstream",
  "rename",
  "group",
  "move-thread",
  "split",
] as const;

export function tidySchema(): Record<string, unknown> {
  const ref = { type: ["string", "null"] };
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      edits: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          // The reason comes last, so it's written about the edit already
          // chosen rather than steering which workstreams the edit names.
          properties: {
            op: { type: "string", enum: [...OPS] },
            from: ref,
            into: ref,
            workstream: ref,
            parent: ref,
            name: ref,
            description: ref,
            children: { type: ["array", "null"], items: { type: "string" } },
            thread: ref,
            split: {
              type: ["array", "null"],
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  name: { type: "string" },
                  description: { type: "string" },
                  threads: { type: "array", items: { type: "string" } },
                },
                required: ["name", "description", "threads"],
              },
            },
            reason: { type: "string" },
          },
          required: [
            "op",
            "from",
            "into",
            "workstream",
            "parent",
            "name",
            "description",
            "children",
            "thread",
            "split",
            "reason",
          ],
        },
      },
    },
    required: ["edits"],
  };
}

const rawSplitChild = z.object({
  name: z.string().trim(),
  description: z.string().trim().max(300).catch(""),
  threads: z.array(z.string()),
});

const rawEdit = z.object({
  op: z.enum(OPS),
  // A reason is prose; anything from a brace or tag on is the model writing
  // past it.
  reason: z
    .string()
    .transform((r) =>
      r
        .split(/[{}<]/)[0]!
        .replace(/[\s'",]+$/, "")
        .trim()
        .slice(0, 300),
    )
    .catch(""),
  from: z.string().nullish(),
  into: z.string().nullish(),
  workstream: z.string().nullish(),
  parent: z.string().nullish(),
  name: z.string().trim().nullish(),
  description: z.string().trim().max(300).nullish(),
  children: z.array(z.string()).nullish(),
  thread: z.string().nullish(),
  split: z.array(rawSplitChild).nullish(),
});

export type ProposedEdit = { edit: TidyEdit; reason: string };

function resolveTidyId(
  value: string,
  known: ReadonlyMap<string, string>,
): string | undefined {
  const exact = known.get(value);
  if (exact !== undefined) return exact;
  if (value.startsWith("[") && value.endsWith("]"))
    return known.get(value.slice(1, -1));
  return undefined;
}

function parseSplitEdit(
  workstreamId: string,
  branches: readonly z.infer<typeof rawSplitChild>[],
  input: TidyInput,
  shown: readonly SuggestThread[],
  threadOf: ReadonlyMap<string, string>,
): Split | null {
  const parent = input.workstreams.find((w) => w.id === workstreamId);
  if (!parent || parent.parentId !== null) return null;
  const repair = input.workstreams.some((w) => w.parentId === workstreamId);
  if (shown.length < (repair ? 1 : 2)) return null;
  const shownIds = new Set(shown.map((t) => t.id));
  const existing = input.workstreams
    .filter(
      (w) =>
        w.parentId === workstreamId && takesThreads(w.id, input.workstreams),
    )
    .map((w) => w.name);
  const existingByKey = new Map(
    existing.map((name) => [name.toLowerCase(), name]),
  );
  const names = new Map<string, { name: string; description: string }>();
  const members = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const branch of branches) {
    const existingName = existingByKey.get(branch.name.toLowerCase());
    const name = existingName ?? formatWorkstreamName(branch.name);
    if (!validName(name) || /^(general|other)$/i.test(name)) return null;
    const key = name.toLowerCase();
    if (!names.has(key))
      names.set(key, { name, description: branch.description });
    for (const rawThread of branch.threads) {
      const threadId = resolveTidyId(rawThread, threadOf);
      if (!threadId || !shownIds.has(threadId) || seen.has(threadId))
        return null;
      seen.add(threadId);
      members.set(key, [...(members.get(key) ?? []), threadId]);
    }
  }
  if (seen.size !== shown.length) return null;
  const workstreams = [...members]
    .filter(([, ids]) => ids.length > 0)
    .map(([key, ids]) => ({
      name: names.get(key)!.name,
      description: names.get(key)!.description,
      threadIds: ids,
    }));
  if (!repair && workstreams.length < 2) return null;
  if (repair && workstreams.length < 1) return null;
  return {
    op: "split",
    workstream: workstreamId,
    ...(repair ? { repair: true } : {}),
    workstreams,
    threadTitles: Object.fromEntries(shown.map((t) => [t.id, t.title])),
  };
}

/**
 * Maps an organizing answer back to workstream and thread IDs, keeping each
 * edit that names what it needs and dropping the rest; at most `TIDY_EDITS_MAX`.
 */
export function parseTidy(text: string, input: TidyInput): ProposedEdit[] {
  const parsed = z
    .object({ edits: z.array(z.unknown()) })
    .parse(JSON.parse(stripFence(text)));
  const { ids, rIds, byWorkstream } = tidyPromptLayout(input);
  const workstreamOf = new Map([...ids].map(([id, short]) => [short, id]));
  const shown = new Set(
    [...byWorkstream.values()].flatMap((group) =>
      group.shown.map((thread) => thread.id),
    ),
  );
  const threadOf = new Map(
    [...rIds].filter(([id]) => shown.has(id)).map(([id, short]) => [short, id]),
  );
  const created = new Map<string, string>();
  /** A workstream: a short ID, or a workstream created earlier in this answer. */
  const ref = (value: string | null | undefined): string | null | undefined => {
    if (value === null || value === undefined) return value;
    if (isNew(value)) {
      const raw = value.slice(4).trim();
      const name =
        created.get(raw.toLowerCase()) ??
        created.get(formatWorkstreamName(raw).toLowerCase());
      return name ? `new:${name}` : undefined;
    }
    return resolveTidyId(value, workstreamOf);
  };
  const out: ProposedEdit[] = [];
  for (const item of parsed.edits) {
    const result = rawEdit.safeParse(item);
    if (!result.success) continue;
    const e = result.data;
    let edit: TidyEdit | null = null;
    if (e.op === "merge") {
      const from = ref(e.from);
      const into = ref(e.into);
      if (from && into && from !== into) edit = { op: "merge", from, into };
    } else if (e.op === "move-workstream") {
      const workstream = ref(e.workstream);
      const parent =
        e.parent === null || e.parent === undefined ? null : ref(e.parent);
      // A rename to the name it has is no rename.
      const current = input.workstreams.find((t) => t.id === workstream)?.name;
      const formatted = e.name ? formatWorkstreamName(e.name) : undefined;
      const name =
        e.name &&
        formatted &&
        validName(formatted) &&
        e.name.toLowerCase() !== current?.toLowerCase() &&
        formatted.toLowerCase() !== current?.toLowerCase()
          ? formatted
          : undefined;
      const stays =
        input.workstreams.find((t) => t.id === workstream)?.parentId === parent;
      // A move to where the workstream already is only renames it.
      if (workstream && stays && name)
        edit = { op: "rename", workstream, name };
      else if (workstream && parent !== undefined && workstream !== parent)
        edit = {
          op: "move-workstream",
          workstream,
          parent,
          ...(name ? { name } : {}),
        };
    } else if (e.op === "rename") {
      const workstream = ref(e.workstream);
      const name = e.name ? formatWorkstreamName(e.name) : undefined;
      if (workstream && name && validName(name))
        edit = { op: "rename", workstream, name };
    } else if (e.op === "group") {
      const parent =
        e.parent === null || e.parent === undefined ? null : ref(e.parent);
      const children = (e.children ?? []).map(ref);
      const name = e.name ? formatWorkstreamName(e.name) : undefined;
      if (
        e.name &&
        name &&
        validName(name) &&
        parent !== undefined &&
        children.every((child): child is string => typeof child === "string")
      ) {
        created.set(e.name.toLowerCase(), name);
        created.set(name.toLowerCase(), name);
        edit = {
          op: "group",
          name,
          description: e.description ?? "",
          parent,
          children: children as string[],
        };
      }
    } else if (e.op === "split") {
      const workstream =
        e.workstream && !isNew(e.workstream)
          ? resolveTidyId(e.workstream, workstreamOf)
          : undefined;
      if (workstream && e.split?.length) {
        const groupShown = byWorkstream.get(workstream)?.shown ?? [];
        edit = parseSplitEdit(workstream, e.split, input, groupShown, threadOf);
      }
    } else {
      const thread = e.thread ? resolveTidyId(e.thread, threadOf) : undefined;
      const workstream = ref(e.workstream);
      if (thread && workstream)
        edit = { op: "move-thread", thread, workstream };
    }
    if (edit) out.push({ edit, reason: e.reason });
    if (out.length === TIDY_EDITS_MAX) break;
  }
  return out;
}

// Guards ------------------------------------------------------------------

/** The tree an edit is checked against. */
export type TreeState = {
  readonly workstreams: readonly {
    id: string;
    name: string;
    parentId: string | null;
  }[];
  readonly held: Held;
  /** Each thread's workstream, archived ones included. */
  readonly threadWorkstream: Readonly<Record<string, string | null>>;
  /**
   * Visible (non-archived, non-hidden) top-level thread IDs. When present,
   * `move-thread`, `split`, and leaf-thread guards operate on visible threads
   * only; historical archived threads may remain on a group.
   */
  readonly visibleThreads?: ReadonlySet<string>;
};

/**
 * Why an edit would change nothing, now or ever: something it names is gone,
 * or the tree already has it. Workstreams created earlier in the pass (`new:`
 * references) can't be checked until they exist.
 */
export function mootEdit(edit: TidyEdit, state: TreeState): string | null {
  const byId = new Map(state.workstreams.map((t) => [t.id, t]));
  const exists = (ref: string | null) =>
    ref === null || isNew(ref) || byId.has(ref);
  switch (edit.op) {
    case "split": {
      const now = splitNow(edit, state);
      return now.moot ? now.problem : null;
    }
    case "move-thread":
      if (!(edit.thread in state.threadWorkstream))
        return "That thread is gone.";
      if (state.visibleThreads && !state.visibleThreads.has(edit.thread))
        return "That thread is no longer open.";
      if (!exists(edit.workstream)) return "That workstream is gone.";
      if (state.threadWorkstream[edit.thread] === edit.workstream)
        return "The thread is already there.";
      return null;
    case "group":
      if (!exists(edit.parent)) return "Its parent is gone.";
      if (edit.children.length && !edit.children.some(exists))
        return "The workstreams it would hold are gone.";
      return null;
    case "move-workstream":
      if (!exists(edit.workstream) || !exists(edit.parent))
        return "A workstream it names is gone.";
      if (
        !isNew(edit.workstream) &&
        byId.get(edit.workstream)?.parentId === edit.parent &&
        (edit.name === undefined ||
          byId.get(edit.workstream)?.name === edit.name)
      )
        return "The workstream is already there.";
      return null;
    case "merge":
      if (!exists(edit.from) || !exists(edit.into))
        return "A workstream it names is gone.";
      return null;
    case "rename":
      if (!exists(edit.workstream)) return "That workstream is gone.";
      if (
        !isNew(edit.workstream) &&
        byId.get(edit.workstream)?.name === edit.name.trim()
      )
        return "It already has that name.";
      return null;
  }
}

/**
 * Why an edit can't apply to `state`, or null when it can: it would change
 * nothing (`mootEdit`), or it would break a rule of the tree. Workstreams created
 * earlier in the pass (`new:` references) can't be checked until they exist.
 */
export function refusal(edit: TidyEdit, state: TreeState): string | null {
  const moot = mootEdit(edit, state);
  if (moot) return moot;
  const byId = new Map(state.workstreams.map((t) => [t.id, t]));
  const exists = (ref: string | null) =>
    ref === null || isNew(ref) || byId.has(ref);
  const hasKids = (id: string) =>
    state.workstreams.some((t) => t.parentId === id);
  const holds = (id: string | null) => {
    if (id === null || isNew(id)) return false;
    if (state.visibleThreads) {
      return Object.entries(state.threadWorkstream).some(
        ([threadId, ws]) => ws === id && state.visibleThreads!.has(threadId),
      );
    }
    return (state.held[id] ?? 0) > 0;
  };
  const within = (id: string, ancestor: string) =>
    !isNew(id) &&
    !isNew(ancestor) &&
    workstreamAncestors(id, state.workstreams).includes(ancestor);
  const depth = (id: string | null) =>
    id === null
      ? 0
      : byId.has(id)
        ? workstreamAncestors(id, state.workstreams).length
        : null;
  const height = (id: string) => {
    const base = depth(id);
    if (base === null) return 1;
    return Math.max(
      1,
      ...state.workstreams
        .filter((workstream) =>
          workstreamAncestors(workstream.id, state.workstreams).includes(id),
        )
        .map(
          (workstream) =>
            workstreamAncestors(workstream.id, state.workstreams).length -
            base +
            1,
        ),
    );
  };
  const tooDeep = (parent: string | null, subtreeHeight: number) => {
    const parentDepth = depth(parent);
    return parentDepth !== null && parentDepth + subtreeHeight > 2;
  };
  switch (edit.op) {
    case "split": {
      const target = byId.get(edit.workstream);
      if (target && target.parentId !== null)
        return "Only a top-level workstream can be split.";
      return splitNow(edit, state).problem;
    }
    case "move-thread":
      if (!isNew(edit.workstream) && hasKids(edit.workstream))
        return "That is a group, so it can't hold threads.";
      return null;
    case "group":
      if (!edit.children.every(exists)) return "A workstream it names is gone.";
      if (
        tooDeep(
          edit.parent,
          1 +
            (edit.children.length ? Math.max(...edit.children.map(height)) : 0),
        )
      )
        return "Workstreams go at most two levels deep.";
      if (holds(edit.parent))
        return "Its parent holds threads, so it can't hold workstreams.";
      if (
        edit.parent &&
        edit.children.some(
          (child) => child === edit.parent || within(edit.parent!, child),
        )
      )
        return "It would put a workstream inside itself.";
      return null;
    case "move-workstream":
      if (tooDeep(edit.parent, height(edit.workstream)))
        return "Workstreams go at most two levels deep.";
      if (holds(edit.parent))
        return "The new parent holds threads, so it can't hold workstreams.";
      if (
        edit.parent &&
        (edit.parent === edit.workstream ||
          within(edit.parent, edit.workstream))
      )
        return "It would put a workstream inside itself.";
      if (
        edit.name !== undefined &&
        state.workstreams.some(
          (t) =>
            t.parentId === edit.parent &&
            t.id !== edit.workstream &&
            t.name.toLowerCase() === edit.name!.trim().toLowerCase(),
        )
      )
        return `A workstream there is already named ${edit.name}.`;
      return null;
    case "merge": {
      const threads = (holds(edit.from) ? 1 : 0) + (holds(edit.into) ? 1 : 0);
      // `from` itself leaves `into`'s workstreams when it merges into its group.
      const kids =
        (!isNew(edit.from) && hasKids(edit.from)) ||
        (!isNew(edit.into) &&
          state.workstreams.some(
            (t) => t.parentId === edit.into && t.id !== edit.from,
          ));
      if (threads > 0 && kids)
        return "It would put threads beside workstreams.";
      const finalDepth = within(edit.into, edit.from)
        ? depth(edit.from)
        : depth(edit.into);
      if (kids && finalDepth !== null && finalDepth >= 2)
        return "Workstreams go at most two levels deep.";
      return null;
    }
    case "rename":
      return null;
  }
}

/** A stable identity for an edit, so a declined one isn't proposed again. */
export function editKey(edit: TidyEdit): string {
  switch (edit.op) {
    case "split":
      return JSON.stringify([
        "split",
        edit.workstream,
        [...edit.workstreams]
          .map((g) => [g.name.toLowerCase(), [...g.threadIds].sort()])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ]);
    case "merge":
      return JSON.stringify([edit.op, edit.from, edit.into]);
    // A move is the same suggestion whatever it renames the workstream to.
    case "move-workstream":
      return JSON.stringify([edit.op, edit.workstream, edit.parent]);
    case "rename":
      return JSON.stringify([
        edit.op,
        edit.workstream,
        edit.name.toLowerCase(),
      ]);
    case "group":
      return JSON.stringify([
        edit.op,
        edit.name.toLowerCase(),
        edit.parent,
        [...edit.children].sort(),
      ]);
    case "move-thread":
      return JSON.stringify([edit.op, edit.thread, edit.workstream]);
  }
}

/** A one-line description of an edit, for review and for tidy's memory. */
export function describeEdit(
  edit: TidyEdit,
  names: {
    workstream: (ref: string | null) => string;
    thread: (id: string) => string;
  },
): string {
  switch (edit.op) {
    case "split":
      return edit.repair
        ? `Move ${names.workstream(edit.workstream)}'s own threads into ${edit.workstreams.map((g) => g.name).join(", ")}`
        : `Split ${names.workstream(edit.workstream)} into ${edit.workstreams.map((g) => g.name).join(", ")}`;
    case "merge":
      return `Merge ${names.workstream(edit.from)} into ${names.workstream(edit.into)}`;
    case "move-workstream":
      return `${
        edit.parent
          ? `Move ${names.workstream(edit.workstream)} into ${names.workstream(edit.parent)}`
          : `Move ${names.workstream(edit.workstream)} out of its group`
      }${edit.name === undefined ? "" : ` as ${edit.name}`}`;
    case "rename":
      return `Rename ${names.workstream(edit.workstream)} to ${edit.name}`;
    case "group":
      return `Group ${edit.children.map(names.workstream).join(", ")} under a new group, ${edit.name}${edit.parent ? `, in ${names.workstream(edit.parent)}` : ""}`;
    case "move-thread":
      return `Move “${names.thread(edit.thread)}” to ${names.workstream(edit.workstream)}`;
  }
}

/** A split as it would apply to the tree now. */
export type SplitNow = {
  /**
   * The split without threads that left the group or closed since, and
   * without new workstreams that left it empty.
   */
  readonly split: Split;
  /** Visible threads that joined the group since, which accepting must also move. */
  readonly arrivals: readonly string[];
  /** Why it no longer makes sense or can't apply; null when it can. */
  readonly problem: string | null;
  /** It would change nothing, now or ever: its group or visible threads are gone. */
  readonly moot: boolean;
};

/**
 * Fits a split to the workstream's current visible threads. Threads moving or
 * archiving since don't stop it: the remaining visible ones move as proposed,
 * and visible threads that arrived since are routed when accepted. Historical
 * archived threads stay on the parent group and never block or join a split.
 */
export function splitNow(split: Split, state: TreeState): SplitNow {
  const group = state.workstreams.find((t) => t.id === split.workstream);
  const stop = (problem: string): SplitNow => ({
    split,
    arrivals: [],
    problem,
    moot: true,
  });
  if (!group) return stop("Its group is gone.");
  if (group.parentId !== null)
    return stop("Only a top-level workstream can be split.");
  const inGroup = new Set(
    Object.entries(state.threadWorkstream)
      .filter(
        ([id, workstream]) =>
          workstream === split.workstream &&
          (!state.visibleThreads || state.visibleThreads.has(id)),
      )
      .map(([id]) => id),
  );
  const existing = new Set(
    state.workstreams
      .filter((t) => t.parentId === split.workstream)
      .map((t) => t.name.trim().toLowerCase()),
  );
  const workstreams = split.workstreams
    .map((g) => ({
      ...g,
      threadIds: g.threadIds.filter((id) => inGroup.has(id)),
    }))
    .filter(
      (g) =>
        g.threadIds.length > 0 || existing.has(g.name.trim().toLowerCase()),
    );
  const kept = workstreams.reduce((n, g) => n + g.threadIds.length, 0);
  const listed = new Set(split.workstreams.flatMap((g) => g.threadIds));
  const arrivals = [...inGroup].filter((id) => !listed.has(id));
  const now: Split = { ...split, workstreams };
  if (kept === 0)
    return stop(
      split.repair && inGroup.size === 0
        ? `${group.name} no longer holds threads beside its workstreams.`
        : `None of its threads are in ${group.name} anymore.`,
    );
  if (arrivals.length > kept)
    return {
      split: now,
      arrivals,
      problem: `${arrivals.length} threads joined ${group.name} since; ask again to include them.`,
      moot: true,
    };
  if (
    !split.repair &&
    workstreams.filter((g) => g.threadIds.length > 0).length < 2
  )
    return {
      split: now,
      arrivals,
      problem: "Only one of its workstreams still has threads.",
      moot: true,
    };
  return { split: now, arrivals, problem: null, moot: false };
}
