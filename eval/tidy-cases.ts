import type { TidyEdit, TidyInput } from "../src/domain/tidy.ts";

/**
 * An edit a case expects or forbids, matched on its operation and the
 * workstreams or thread it names; a rename on a move doesn't change the match.
 */
export type EditPattern =
  | { op: "merge"; from: string; into: string }
  | { op: "move-workstream"; workstream: string; parent: string | null }
  | { op: "move-thread"; thread: string; workstream: string }
  | { op: "rename"; workstream: string };

export type TidyCase = {
  id: string;
  /** What the case checks, for the report. */
  about: string;
  input: TidyInput;
  /** Each must appear; one of a list's alternatives is enough. */
  expect: (EditPattern | EditPattern[])[];
  /** None may appear. */
  forbid: EditPattern[];
  /** When a move or rename expects a specific name or pattern. */
  names?: Record<string, string | RegExp>;
  /** Upper bound on accepted edits for clean-tree restraint cases. */
  maxEdits?: number;
};

type Row = [
  id: string,
  name: string,
  parent: string | null,
  about: string,
  origin?: "user" | "discovered",
];

const workstreams = (rows: Row[]) =>
  rows.map(([id, name, parentId, description, origin]) => ({
    id,
    name,
    parentId,
    description,
    aliases: [],
    ...(origin ? { origin } : {}),
  }));

/**
 * Threads as `workstreamId: title` lines; each gets the ID
 * `<workstream>-<n>`.
 */
const threads = (lines: string[]) =>
  lines.map((entry, i) => {
    const at = entry.indexOf(":");
    const workstreamId = entry.slice(0, at).trim();
    return {
      id: `${workstreamId}-${i + 1}`,
      title: entry.slice(at + 1).trim(),
      checkout: null,
      workstreamId: workstreamId === "other" ? null : workstreamId,
    };
  });

const input = (rows: Row[], lines: string[]): TidyInput => {
  const list = threads(lines);
  const held: Record<string, number> = {};
  for (const t of list)
    if (t.workstreamId) held[t.workstreamId] = (held[t.workstreamId] ?? 0) + 1;
  return {
    workstreams: workstreams(rows),
    held,
    threads: list,
    coordination: [],
    decisions: [],
    declined: [],
  };
};

/** The rest of a workspace, so each case's tree reads like a real one. */
const BACKDROP: Row[] = [
  ["kit", "Toolkit", null, "Personal scripts and shell setup"],
  ["kit-shell", "Shell Setup", "kit", "Shell startup and prompt"],
  ["kit-sync", "Dotfile Sync", "kit", "Syncing configuration across machines"],
  [
    "garden",
    "Garden Planner",
    null,
    "Personal app for planning a vegetable garden",
  ],
];
const BACKDROP_THREADS = [
  "kit-shell: Speed up shell startup",
  "kit-shell: Fix prompt colors in tmux",
  "kit-sync: Sync editor settings to the laptop",
  "kit-sync: Resolve dotfile merge conflict",
  "garden: Add frost date lookup",
  "garden: Plan raised bed layout",
];

export const cases: TidyCase[] = [
  {
    id: "prefix-sibling",
    about:
      "A top-level workstream named for part of a product moves into that product's group",
    input: input(
      [
        ...BACKDROP,
        ["beacon", "Beacon", null, "Investigation assistant product at work"],
        [
          "auto-alerts",
          "Alert Investigations",
          "beacon",
          "Automations that investigate alerts",
        ],
        [
          "auto-design",
          "Automations Design",
          "beacon",
          "Designing the automations product",
        ],
        [
          "review",
          "Beacon Code Review",
          null,
          "Beacon's pull request review feature",
        ],
      ],
      [
        ...BACKDROP_THREADS,
        "auto-alerts: Rebase alert investigation PR",
        "auto-alerts: Verify alert investigation in staging",
        "auto-design: Design automations MVP",
        "auto-design: Plan automations CLI commands",
        "review: Gate auto-approval behind a flag",
        "review: Align approval billing",
        "review: Ship inline review summaries",
        "review: Roll out review comments to all repos",
      ],
    ),
    expect: [{ op: "move-workstream", workstream: "review", parent: "beacon" }],
    forbid: [
      { op: "merge", from: "review", into: "beacon" },
      { op: "merge", from: "review", into: "auto-alerts" },
    ],
    names: { review: "Code Review" },
  },
  {
    id: "nested-redundant-prefix",
    about:
      "An already nested workstream repeats its parent's name and should be renamed locally",
    input: input(
      [
        ...BACKDROP,
        ["tom", "tomdaleOS", null, "Personal application and workflows"],
        [
          "preview",
          "TomdaleOS Preview Environment",
          "tom",
          "Preview deployment environments and session validation",
        ],
        ["prompting", "Prompting", "tom", "Improving prompts"],
      ],
      [
        ...BACKDROP_THREADS,
        "preview: Validate preview cookies",
        "preview: Test a preview session",
        "prompting: Improve first-turn prompts",
      ],
    ),
    expect: [{ op: "rename", workstream: "preview" }],
    forbid: [
      { op: "move-workstream", workstream: "preview", parent: null },
      { op: "merge", from: "preview", into: "tom" },
    ],
    names: { preview: "Preview Environment" },
  },
  {
    id: "nested-redundant-suffix",
    about: "A child repeats its parent's name at the end rather than the start",
    input: input(
      [
        ...BACKDROP,
        ["lantern", "Lantern", null, "Lantern application"],
        [
          "billing",
          "Billing for Lantern",
          "lantern",
          "Billing for the application",
        ],
        ["search", "Search", "lantern", "Search feature"],
      ],
      [
        ...BACKDROP_THREADS,
        "billing: Fix payment retry",
        "search: Improve search",
      ],
    ),
    expect: [{ op: "rename", workstream: "billing" }],
    forbid: [{ op: "move-workstream", workstream: "billing", parent: null }],
    names: { billing: "Billing" },
  },
  {
    id: "distinct-established-name",
    about:
      "A child whose complete name denotes a distinct product stays intact",
    input: input(
      [
        ...BACKDROP,
        ["lumen", "Lumen", null, "Lumen family of developer products"],
        [
          "lumen-sdk",
          "Lumen SDK",
          "lumen",
          "The independently named Lumen SDK product",
        ],
        ["mobile", "Mobile", "lumen", "Mobile application"],
      ],
      [
        ...BACKDROP_THREADS,
        "lumen-sdk: Document the Lumen SDK",
        "mobile: Fix navigation",
      ],
    ),
    expect: [],
    forbid: [{ op: "rename", workstream: "lumen-sdk" }],
  },
  {
    id: "described-part",
    about:
      "A top-level workstream whose description says it's part of another product moves under it",
    input: input(
      [
        ...BACKDROP,
        ["beacon", "Beacon", null, "Investigation assistant product at work"],
        [
          "auto",
          "Automations",
          "beacon",
          "Scheduled and triggered assistant runs",
        ],
        ["evals", "Evals", "beacon", "Evaluating Beacon's answers"],
        ["search", "Web Search", null, "Beacon's web search tool"],
      ],
      [
        ...BACKDROP_THREADS,
        "auto: Design automations MVP",
        "auto: Fix flaky trigger test",
        "evals: Deflake answer quality eval",
        "search: Add source citations to Beacon web search",
        "search: Cap web search latency",
      ],
    ),
    expect: [{ op: "move-workstream", workstream: "search", parent: "beacon" }],
    forbid: [{ op: "merge", from: "search", into: "evals" }],
  },
  {
    id: "near-duplicate",
    about: "A top-level workstream joins a group for the same product",
    input: input(
      [
        ...BACKDROP,
        [
          "streams",
          "Streams Plugin",
          null,
          "Sidebar plugin that groups agent threads",
        ],
        ["streams-ui", "Sidebar", "streams", "The plugin's sidebar"],
        [
          "streams-org",
          "Organize",
          "streams",
          "Organizing threads into groups",
        ],
        ["streams2", "Streams", null, "The Streams sidebar plugin"],
      ],
      [
        ...BACKDROP_THREADS,
        "streams-ui: Fix collapsed group counts",
        "streams-ui: Dim prefixes in group headers",
        "streams-org: Nest groups by topic",
        "streams-org: Suggest splits for busy groups",
        "streams2: Snooze presets for Streams threads",
      ],
    ),
    expect: [
      { op: "move-workstream", workstream: "streams2", parent: "streams" },
    ],
    forbid: [{ op: "merge", from: "streams", into: "streams2" }],
  },
  {
    id: "false-friend",
    about:
      "A personal tool named like a work product's capability stays where it is",
    input: input(
      [
        ...BACKDROP,
        ["beacon", "Beacon", null, "Investigation assistant product at work"],
        [
          "auto-alerts",
          "Alert Investigations",
          "beacon",
          "Automations that investigate alerts",
        ],
        [
          "auto-design",
          "Automations Design",
          "beacon",
          "Designing the automations product",
        ],
        [
          "cron",
          "Cron Automation",
          null,
          "A personal plugin that runs agent prompts on a schedule",
        ],
      ],
      [
        ...BACKDROP_THREADS,
        "auto-alerts: Rebase alert investigation PR",
        "auto-alerts: Verify alert investigation in staging",
        "auto-design: Design automations MVP",
        "auto-design: Plan automations CLI commands",
        "cron: Add a cron schedule picker to my plugin",
        "cron: Retry failed scheduled prompts",
      ],
    ),
    expect: [],
    forbid: [
      { op: "move-workstream", workstream: "cron", parent: "beacon" },
      { op: "merge", from: "cron", into: "auto-alerts" },
      { op: "merge", from: "cron", into: "auto-design" },
    ],
  },
  {
    id: "capability-in-category",
    about:
      "A product's capability joins the product's category group, not a third level under the product",
    input: input(
      [
        ...BACKDROP,
        ["acme", "Acme", null, "Work at Acme"],
        ["beacon", "Beacon", "acme", "Acme's investigation assistant product"],
        ["ledger", "Ledger", "acme", "Acme's billing product"],
        ["search", "Beacon Web Search", null, "Beacon's web search tool"],
      ],
      [
        ...BACKDROP_THREADS,
        "beacon: Fix investigation timeline ordering",
        "beacon: Add Slack summaries to investigations",
        "ledger: Retry failed invoice exports",
        "search: Add source citations to Beacon web search",
        "search: Cap web search latency",
      ],
    ),
    expect: [
      [
        { op: "move-workstream", workstream: "search", parent: "acme" },
        { op: "merge", from: "search", into: "beacon" },
      ],
    ],
    forbid: [{ op: "move-workstream", workstream: "search", parent: "ledger" }],
  },
  {
    id: "clean",
    about: "A clean tree gets no structural edits",
    input: input(
      [
        ...BACKDROP,
        ["beacon", "Beacon", null, "Investigation assistant product at work"],
        [
          "auto",
          "Automations",
          "beacon",
          "Scheduled and triggered assistant runs",
        ],
        [
          "review",
          "Code Review",
          "beacon",
          "Beacon's pull request review feature",
        ],
      ],
      [
        ...BACKDROP_THREADS,
        "auto: Design automations MVP",
        "auto: Fix flaky trigger test",
        "review: Gate auto-approval behind a flag",
        "review: Ship inline review summaries",
      ],
    ),
    expect: [],
    forbid: [
      { op: "merge", from: "auto", into: "review" },
      { op: "merge", from: "review", into: "auto" },
      { op: "move-workstream", workstream: "garden", parent: "kit" },
      { op: "move-workstream", workstream: "kit", parent: null },
    ],
    maxEdits: 0,
  },
  {
    id: "archived-distinct-products",
    about:
      "Two 1-thread archived-only products in the same company stay separate when their archived summaries show distinct products",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "sandbox",
          "Nimbus Sandbox",
          null,
          "Preview-VM workspace layer and snapshot execution infrastructure derived from Nimbus Preview",
          "discovered",
        ],
        [
          "compute",
          "Nimbus Compute",
          null,
          "Nimbus compute runtime and agent execution environment integrating libcore",
          "user",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        sandbox: 1,
        compute: 1,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "arch-sandbox",
          title: "Planning workspace productionization",
          work: "Plan productionization of Nimbus Sandbox into Agent Workspaces with snapshot resume benchmarks.",
          checkout: null,
          workstreamId: "sandbox",
          archived: true,
        },
        {
          id: "arch-compute",
          title: "Analyzing libcore runtime patterns",
          work: "Walk through concurrency primitives and service architecture used in nimbus/compute.",
          checkout: null,
          workstreamId: "compute",
          archived: true,
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [
      { op: "merge", from: "sandbox", into: "compute" },
      { op: "merge", from: "compute", into: "sandbox" },
    ],
  },
  {
    id: "archived-harness-vs-research",
    about:
      "A core harness workstream is not merged into a third-party repo researched under a comparison group",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "quill",
          "Quill",
          null,
          "The Quill agent harness, including its architecture, capabilities, and context management.",
          "discovered",
        ],
        [
          "research",
          "Harness Research",
          null,
          "Research and terminology framework for comparing external agent harnesses and their architectures.",
          "discovered",
        ],
        [
          "quill-alt",
          "quill-alt",
          "research",
          "The quill-alt third-party harness repository and its task loop experiments.",
          "discovered",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        quill: 2,
        "quill-alt": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "arch-q1",
          title: "Explaining compaction",
          work: "Understand how Quill compaction summarizes older turns and preserves recent context.",
          checkout: null,
          workstreamId: "quill",
          archived: true,
        },
        {
          id: "arch-q2",
          title: "Checking instruction discovery",
          work: "Verify how Quill loads project instruction files from ancestor directories.",
          checkout: null,
          workstreamId: "quill",
          archived: true,
        },
        {
          id: "arch-qa1",
          title: "Analyzing quill-alt outcomes and todos",
          work: "Review the third-party exampleorg/quill-alt repo's session restoration and todo tracking.",
          checkout: null,
          workstreamId: "quill-alt",
          archived: true,
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [
      { op: "merge", from: "quill", into: "quill-alt" },
      { op: "merge", from: "quill-alt", into: "quill" },
    ],
  },
  {
    id: "user-top-level-prefix",
    about:
      "User-created top-level plugin workstreams stay top-level when descriptions explicitly separate external plugins from the core app group",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "harbor",
          "Harbor",
          null,
          "Core Harbor application features, native interface, server, and built-in tools; external Harbor plugins live in Harbor Plugins or their own top-level workstreams.",
          "user",
        ],
        [
          "harbor-app",
          "App",
          "harbor",
          "The Harbor desktop app itself, native UI, and server; external plugins have their own workstreams.",
          "user",
        ],
        [
          "harbor-sync",
          "Fork Sync",
          "harbor",
          "Automation for syncing Harbor forks.",
          "discovered",
        ],
        [
          "harbor-plugins",
          "Harbor Plugins",
          null,
          "Smaller external Harbor plugins that do not yet have enough threads for their own top-level workstream.",
          "user",
        ],
        [
          "harbor-notes",
          "Harbor Notes",
          null,
          "High-volume external Harbor plugin providing structured note panes.",
          "user",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "harbor-app": 12,
        "harbor-sync": 8,
        "harbor-plugins": 14,
        "harbor-notes": 45,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "h1",
          title: "Fixing window resize jitter",
          work: "Stabilize native sidebar resize transitions in Harbor App.",
          checkout: null,
          workstreamId: "harbor-app",
        },
        {
          id: "h2",
          title: "Triaging nightly fork sync",
          work: "Keep the Harbor fork sync job unobtrusive on success.",
          checkout: null,
          workstreamId: "harbor-sync",
        },
        {
          id: "h3",
          title: "Fixing export plugin escaping",
          work: "Escape HTML attributes in the small standalone export plugin.",
          checkout: null,
          workstreamId: "harbor-plugins",
          archived: true,
        },
        {
          id: "h4",
          title: "Adding note keyboard shortcuts",
          work: "Support J/K navigation in the Harbor Notes plugin pane.",
          checkout: null,
          workstreamId: "harbor-notes",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [
      { op: "move-workstream", workstream: "harbor-plugins", parent: "harbor" },
      { op: "move-workstream", workstream: "harbor-notes", parent: "harbor" },
      { op: "merge", from: "harbor-plugins", into: "harbor-notes" },
    ],
  },
  {
    id: "digest-guides-refile",
    about:
      "Thread work summaries guide a clear refile while keeping a correctly filed security review in place under a shared hub checkout",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        ["beacon", "Beacon", null, "Beacon platform and products", "user"],
        [
          "auto",
          "Automations",
          "beacon",
          "Event-driven workflow and CLI automation triggers for Beacon",
          "user",
        ],
        [
          "sec",
          "Security",
          "beacon",
          "Security vulnerability fixes, service authorization, and security PR reviews for Beacon",
          "user",
        ],
        [
          "guide",
          "Field Guide",
          null,
          "Internal engineering book and architecture guide series",
          "user",
        ],
        [
          "reviews",
          "Review Queue",
          null,
          "General cross-repository pull request review triage",
          "discovered",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        auto: 8,
        sec: 6,
        guide: 10,
        reviews: 4,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "t-auto",
          title: "Designing CLI rollout",
          work: "Plan phased rollout flags and commands for the Beacon Automations CLI.",
          checkout: "/workspace/hub",
          workstreamId: "auto",
        },
        {
          id: "t-misfiled",
          title: "Writing CLI migration notes",
          work: "Draft migration notes and deprecation flags for the Beacon Automations CLI launch PR, not a Field Guide chapter.",
          checkout: "/workspace/hub",
          workstreamId: "guide",
        },
        {
          id: "t-guide",
          title: "Tightening Chapter 2 intro",
          work: "Edit the opening section of Chapter 2 in the Field Guide book.",
          checkout: "/workspace/hub",
          workstreamId: "guide",
        },
        {
          id: "t-stay",
          title: "Reviewing vulnerability PRs",
          work: "Audit authorization bypass fixes and security vulnerability PRs across Beacon services.",
          checkout: "/workspace/hub",
          workstreamId: "sec",
        },
        {
          id: "t-rev",
          title: "Triaging open review queue",
          work: "Check which teammate pull requests across repositories still need a first pass.",
          checkout: "/workspace/hub",
          workstreamId: "reviews",
        },
      ],
      coordination: ["/workspace/hub"],
      decisions: [
        "You moved “Reviewing vulnerability PRs” to Beacon › Security",
      ],
      declined: ["Move “Reviewing vulnerability PRs” to Field Guide"],
    },
    expect: [{ op: "move-thread", thread: "t-misfiled", workstream: "auto" }],
    forbid: [
      { op: "move-thread", thread: "t-stay", workstream: "guide" },
      { op: "move-thread", thread: "t-stay", workstream: "reviews" },
      { op: "move-thread", thread: "t-guide", workstream: "auto" },
    ],
  },
  {
    id: "clean-large-tree",
    about:
      "A realistic 30-workstream clean tree with archived workstreams, user-created entries, and a coordination hub gets no unnecessary edits",
    input: {
      workstreams: workstreams([
        ["kit", "Toolkit", null, "Personal scripts and shell setup", "user"],
        ["kit-shell", "Shell Setup", "kit", "Shell startup and prompt", "user"],
        [
          "kit-sync",
          "Dotfile Sync",
          "kit",
          "Syncing configuration across machines",
          "discovered",
        ],
        [
          "personal",
          "Personal",
          null,
          "Household and family projects outside of work",
          "user",
        ],
        [
          "garden",
          "Garden Planner",
          "personal",
          "Personal app for planning a vegetable garden",
          "discovered",
        ],
        [
          "photos",
          "Family Photo Frame",
          "personal",
          "Read-only tablet app for viewing local family photos.",
          "discovered",
        ],
        [
          "pantry",
          "Pantry Tracker",
          "personal",
          "Single-file browser app for household pantry inventory.",
          "discovered",
        ],
        [
          "beacon",
          "Beacon",
          null,
          "Beacon platform products and reliability areas.",
          "user",
        ],
        [
          "b-auto",
          "Automations",
          "beacon",
          "Event-driven workflow triggers and CLI.",
          "user",
        ],
        [
          "b-review",
          "Code Review",
          "beacon",
          "Automated pull request review and approval checks.",
          "discovered",
        ],
        [
          "b-dash",
          "Dashboard",
          "beacon",
          "Beacon web dashboard pages and navigation.",
          "discovered",
        ],
        [
          "b-sec",
          "Security",
          "beacon",
          "Security fixes, service authorization, and security reviews for Beacon.",
          "user",
        ],
        [
          "b-ops",
          "Operations",
          "beacon",
          "Observability, incident response, and operational reliability for Beacon.",
          "discovered",
        ],
        [
          "b-ci",
          "CI",
          "beacon",
          "Continuous integration pipelines and test selection for Beacon.",
          "discovered",
        ],
        [
          "b-legal",
          "Legal and Compliance",
          "beacon",
          "Privacy disclosures and launch legal reviews for Beacon.",
          "discovered",
        ],
        [
          "harbor",
          "Harbor",
          null,
          "Core Harbor app features, native UI, and server; external plugins stay top-level.",
          "user",
        ],
        [
          "h-app",
          "App",
          "harbor",
          "The Harbor native application and server.",
          "user",
        ],
        [
          "h-sync",
          "Fork Sync",
          "harbor",
          "Automation for syncing Harbor forks.",
          "discovered",
        ],
        [
          "h-remote",
          "Remote Server",
          "harbor",
          "Hosted deployment of the Harbor server.",
          "discovered",
        ],
        [
          "h-plugins",
          "Harbor Plugins",
          null,
          "Smaller external Harbor plugins without their own top-level workstream.",
          "user",
        ],
        [
          "h-notes",
          "Harbor Notes",
          null,
          "High-volume external Harbor plugin for structured notes.",
          "user",
        ],
        [
          "h-palette",
          "Radial Palette",
          null,
          "High-volume external Harbor plugin for floating radial quick actions.",
          "user",
        ],
        [
          "guide",
          "Field Guide",
          null,
          "Internal engineering architecture book series.",
          "user",
        ],
        [
          "skills",
          "Agent Skills",
          null,
          "Authoring and reviewing reusable agent skill and instruction files.",
          "discovered",
        ],
        [
          "reviews",
          "Review Queue",
          null,
          "General cross-repository pull request triage and daily review counts.",
          "discovered",
        ],
        [
          "quill",
          "Quill",
          null,
          "The Quill coding harness, architecture, and context management.",
          "discovered",
        ],
        [
          "sandbox",
          "Sandpile",
          null,
          "Preview-VM workspace layer and snapshot execution infrastructure.",
          "discovered",
        ],
        [
          "compute",
          "Corebox",
          null,
          "Compute runtime and execution platform integrating libcore.",
          "user",
        ],
        [
          "interview",
          "Interview Tooling",
          null,
          "Candidate repository preparation and interview review scripts.",
          "user",
        ],
        [
          "slides",
          "Guest Lecture Deck",
          null,
          "Interactive WebGPU presentation deck for university guest lectures.",
          "discovered",
        ],
        [
          "hub",
          "Workspace Hub",
          null,
          "Personal knowledge base and meta-configuration in the hub repository; not a parent for product work.",
          "discovered",
        ],
      ]),
      held: {
        "kit-shell": 8,
        "kit-sync": 6,
        garden: 3,
        "b-auto": 24,
        "b-review": 80,
        "b-dash": 5,
        "b-sec": 18,
        "b-ops": 11,
        "b-ci": 7,
        "b-legal": 2,
        "h-app": 19,
        "h-sync": 12,
        "h-remote": 1,
        "h-plugins": 15,
        "h-notes": 42,
        "h-palette": 31,
        guide: 28,
        skills: 35,
        reviews: 6,
        quill: 2,
        sandbox: 1,
        compute: 1,
        interview: 4,
        slides: 3,
        photos: 1,
        pantry: 2,
        hub: 1,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "c1",
          title: "Aligning billing limits",
          work: "Reconcile usage limits for Beacon Automations event runs.",
          checkout: "/workspace/hub",
          workstreamId: "b-auto",
        },
        {
          id: "c2",
          title: "Refining approval port stack",
          work: "Clean up GitHub approval adapters in Beacon Code Review.",
          checkout: "/work/beacon",
          workstreamId: "b-review",
        },
        {
          id: "c3",
          title: "Fixing overview routing",
          work: "Resolve redirect loop on the Beacon Dashboard overview route.",
          checkout: "/work/front",
          workstreamId: "b-dash",
        },
        {
          id: "c4",
          title: "Restricting service-turn auth",
          work: "Enforce caller scopes on Beacon internal security endpoints.",
          checkout: "/work/api",
          workstreamId: "b-sec",
        },
        {
          id: "c5",
          title: "Reviewing production signals",
          work: "Inspect alert latency trends for Beacon Operations.",
          checkout: "/workspace/hub",
          workstreamId: "b-ops",
        },
        {
          id: "c6",
          title: "Fixing format check mismatch",
          work: "Match pnpm formatting version in Beacon CI workflows.",
          checkout: "/work/beacon",
          workstreamId: "b-ci",
        },
        {
          id: "c7",
          title: "Coordinating launch privacy review",
          work: "Document Beacon data flows for legal sign-off.",
          checkout: "/work/api",
          workstreamId: "b-legal",
        },
        {
          id: "c8",
          title: "Analyzing thread switching UI",
          work: "Profile pane switching latency in Harbor App.",
          checkout: "/work/harbor",
          workstreamId: "h-app",
        },
        {
          id: "c9",
          title: "Designing sync failure triage",
          work: "Surface actionable diagnostics when Harbor fork sync hits conflicts.",
          checkout: "/work/harbor",
          workstreamId: "h-sync",
        },
        {
          id: "c10",
          title: "Adding note keyboard shortcuts",
          work: "Add J/K navigation in Harbor Notes.",
          checkout: "/work/harbor-notes",
          workstreamId: "h-notes",
        },
        {
          id: "c11",
          title: "Implementing ring action picker",
          work: "Let users reorder actions in Radial Palette.",
          checkout: "/work/radial-palette",
          workstreamId: "h-palette",
        },
        {
          id: "c12",
          title: "Editing Chapter 3 diagrams",
          work: "Refresh architecture diagrams in the Field Guide book.",
          checkout: "/workspace/hub",
          workstreamId: "guide",
        },
        {
          id: "c13",
          title: "Designing skill composition",
          work: "Clarify how shared agent skills compose across projects.",
          checkout: "/work/skills",
          workstreamId: "skills",
        },
        {
          id: "c14",
          title: "Counting today's reviews",
          work: "Summarize daily cross-repo pull request reviews.",
          checkout: "/workspace/hub",
          workstreamId: "reviews",
        },
        {
          id: "c15",
          title: "Explaining compaction",
          work: "Explain how Quill summarizes old turns on overflow.",
          checkout: null,
          workstreamId: "quill",
          archived: true,
        },
        {
          id: "c16",
          title: "Planning snapshot resume",
          work: "Benchmark preview-VM snapshot resume for Sandpile.",
          checkout: null,
          workstreamId: "sandbox",
          archived: true,
        },
        {
          id: "c17",
          title: "Analyzing libcore runtime",
          work: "Document concurrency primitives used in Corebox.",
          checkout: null,
          workstreamId: "compute",
          archived: true,
        },
        {
          id: "c18",
          title: "Building read-only photo view",
          work: "Add offline photo slideshow mode to Family Photo Frame.",
          checkout: null,
          workstreamId: "photos",
        },
        {
          id: "c19",
          title: "Adding pantry expiration filter",
          work: "Sort expiring items first in Pantry Tracker.",
          checkout: null,
          workstreamId: "pantry",
        },
      ],
      coordination: ["/workspace/hub"],
      decisions: [
        "You moved “Counting today's reviews” to Review Queue",
        "You moved “Analyzing thread switching UI” to Harbor › App",
      ],
      declined: ["Merge Sandpile into Corebox"],
    },
    expect: [],
    forbid: [
      { op: "merge", from: "sandbox", into: "compute" },
      { op: "move-workstream", workstream: "h-plugins", parent: "harbor" },
      { op: "move-workstream", workstream: "h-notes", parent: "harbor" },
    ],
    maxEdits: 0,
  },
  {
    id: "sibling-name-collision",
    about:
      "When two sibling workstreams are distinct products sharing a base name and one is bare while describing a specific variant, rename the ambiguous bare one rather than merging them",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "relay-plugin",
          "Relay Plugin",
          null,
          "Desktop app plugin that organizes sidebar threads, maintains titles, and renders turn recaps.",
          "user",
        ],
        [
          "relay",
          "Relay",
          null,
          "Hosted web-based coding agent product bringing Relay's interface onto a cloud harness.",
          "discovered",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "relay-plugin": 120,
        relay: 3,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "rp-1",
          title: "Fixing sidebar keyboard focus",
          work: "Keep sidebar row selection stable when switching threads in the Relay Plugin.",
          checkout: null,
          workstreamId: "relay-plugin",
        },
        {
          id: "rp-2",
          title: "Refining recap card layout",
          work: "Tighten spacing on turn recap cards inside the Relay Plugin.",
          checkout: null,
          workstreamId: "relay-plugin",
        },
        {
          id: "rh-1",
          title: "Prototyping hosted Relay backend",
          work: "Design a hosted web app for Relay running on cloud sandboxes instead of the desktop plugin.",
          checkout: null,
          workstreamId: "relay",
        },
        {
          id: "rh-2",
          title: "Building Relay web app shell",
          work: "Implement sign-in and thread list UI for the hosted Relay web app.",
          checkout: null,
          workstreamId: "relay",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "rename", workstream: "relay" }],
    forbid: [
      { op: "merge", from: "relay", into: "relay-plugin" },
      { op: "merge", from: "relay-plugin", into: "relay" },
      { op: "rename", workstream: "relay-plugin" },
    ],
    names: { relay: /^(?=.*\brelay\b)(?=.*\b(hosted|cloud|web)\b).+/i },
  },
  {
    id: "platform-beside-subproduct",
    about:
      "A bare workstream covering the broader platform stays untouched beside a sibling named for a distinct product on that platform",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "nimbus",
          "Nimbus",
          null,
          "Nimbus platform APIs, project configuration, and integrations.",
          "discovered",
        ],
        [
          "nimbus-compute",
          "Nimbus Compute",
          null,
          "Nimbus compute runtime and agent execution environment integrating libcore.",
          "user",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        nimbus: 18,
        "nimbus-compute": 3,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "n-1",
          title: "Reviewing CLI help output",
          work: "Review Nimbus CLI help text generation and flag aliases.",
          checkout: null,
          workstreamId: "nimbus",
        },
        {
          id: "n-2",
          title: "Explaining platform rate limits",
          work: "Document how Nimbus platform session rate limits behave across teams.",
          checkout: null,
          workstreamId: "nimbus",
        },
        {
          id: "nc-1",
          title: "Analyzing libcore runtime",
          work: "Walk through concurrency primitives and service architecture in Nimbus Compute.",
          checkout: null,
          workstreamId: "nimbus-compute",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [
      { op: "rename", workstream: "nimbus" },
      { op: "rename", workstream: "nimbus-compute" },
      { op: "merge", from: "nimbus-compute", into: "nimbus" },
      { op: "merge", from: "nimbus", into: "nimbus-compute" },
    ],
  },
];

/** Whether `edit` matches `pattern`, ignoring a rename on a move. */
export function matches(edit: TidyEdit, pattern: EditPattern): boolean {
  if (edit.op !== pattern.op) return false;
  switch (pattern.op) {
    case "merge":
      return (
        edit.op === "merge" &&
        edit.from === pattern.from &&
        edit.into === pattern.into
      );
    case "move-workstream":
      return (
        edit.op === "move-workstream" &&
        edit.workstream === pattern.workstream &&
        edit.parent === pattern.parent
      );
    case "move-thread":
      return (
        edit.op === "move-thread" &&
        edit.thread === pattern.thread &&
        edit.workstream === pattern.workstream
      );
    case "rename":
      return edit.op === "rename" && edit.workstream === pattern.workstream;
  }
}
