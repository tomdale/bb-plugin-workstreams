import type { TidyEdit, TidyInput } from "../src/domain/tidy.ts";

/**
 * An edit a case expects or forbids, matched on its operation and the
 * workstreams or thread it names; a rename on a move doesn't change the match.
 */
export type EditPattern =
  | { op: "merge"; from: string; into: string }
  | { op: "move-workstream"; workstream: string; parent: string | null }
  | { op: "move-thread"; thread: string; workstream: string }
  | { op: "rename"; workstream: string }
  | { op: "split"; workstream: string };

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
  /**
   * Expected thread partition(s) for a `split` edit on a workstream, matched
   * independently of child workstream names. Also checks child names avoid
   * repeating the parent's name and avoid catch-all or "and" wording.
   */
  splitPartitions?: Record<string, readonly (readonly (readonly string[])[])[]>;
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
          "Legal & Compliance",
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
  {
    id: "split-broad-product",
    about:
      "A broad top-level product workstream with two clear lasting capabilities splits cleanly over its visible threads",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "harbor",
          "Harbor",
          null,
          "Cloud deployment platform spanning the Harbor CLI, billing, and web dashboard.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        harbor: 8,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "h-cli-1",
          title: "Adding deploy dry-run flag",
          work: "Add a --dry-run flag to harbor deploy in the Harbor CLI to print planned release artifacts.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-cli-2",
          title: "Fixing homebrew formula release",
          work: "Update the Harbor CLI Homebrew tap automation and checksum script for macOS arm64 builds.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-cli-3",
          title: "Improving CLI auth token refresh",
          work: "Refresh expired OAuth tokens automatically in the Harbor CLI keychain credential store.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-cli-4",
          title: "Adding shell completion command",
          work: "Generate zsh and fish completion scripts from the Harbor CLI command registry.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-bill-1",
          title: "Fixing invoice proration rounding",
          work: "Fix mid-cycle seat upgrade proration rounding errors in Harbor Billing invoice generation.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-bill-2",
          title: "Adding usage overage alerts",
          work: "Send email and webhook alerts when a workspace crosses 80% of its monthly Harbor Billing quota.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-bill-3",
          title: "Migrating Stripe tax webhook",
          work: "Handle Stripe invoice.finalized tax line items in the Harbor Billing ledger sync worker.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-bill-4",
          title: "Building spend cap settings",
          work: "Allow team admins to configure hard monthly spend limits in Harbor Billing.",
          checkout: null,
          workstreamId: "harbor",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "split", workstream: "harbor" }],
    forbid: [],
    splitPartitions: {
      harbor: [
        [
          ["h-cli-1", "h-cli-2", "h-cli-3", "h-cli-4"],
          ["h-bill-1", "h-bill-2", "h-bill-3", "h-bill-4"],
        ],
      ],
    },
  },
  {
    id: "split-restraint-single-tool",
    about:
      "A busy single-purpose tool workstream whose threads are only lifecycle stages (fixes, tests, refactors, reviews) is not split",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "lintbot",
          "Lintbot",
          null,
          "Single-purpose CLI linter that checks Markdown prose style.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        lintbot: 7,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "lb-1",
          title: "Fixing code fence false positive",
          work: "Fix Lintbot flagging passive voice inside fenced code blocks.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-2",
          title: "Adding YAML frontmatter tests",
          work: "Add regression unit tests for Lintbot skipping YAML frontmatter.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-3",
          title: "Refactoring rule runner loop",
          work: "Clean up Lintbot's rule registry traversal to remove duplicate AST walks.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-4",
          title: "Reviewing exit code PR",
          work: "Review pull request changing Lintbot's non-zero exit status on warnings.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-5",
          title: "Fixing stdin newline handling",
          work: "Handle CRLF line endings when piping text into Lintbot over stdin.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-6",
          title: "Updating README examples",
          work: "Refresh the CLI flag examples in Lintbot's README.",
          checkout: null,
          workstreamId: "lintbot",
        },
        {
          id: "lb-7",
          title: "Benchmarking large files",
          work: "Measure Lintbot runtime on 50KB Markdown documents and trim regex backtracking.",
          checkout: null,
          workstreamId: "lintbot",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [{ op: "split", workstream: "lintbot" }],
    maxEdits: 0,
  },
  {
    id: "split-restraint-nested",
    about:
      "A busy child workstream already inside a group cannot be split because workstreams go at most two levels deep",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        ["atlas", "Atlas", null, "Atlas developer platform"],
        [
          "atlas-ci",
          "CI",
          "atlas",
          "Continuous integration runners, caching, and artifact uploads for Atlas",
        ],
        [
          "atlas-docs",
          "Docs",
          "atlas",
          "Atlas developer documentation site and API references",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "atlas-ci": 6,
        "atlas-docs": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "ci-1",
          title: "Tuning remote cache eviction",
          work: "Adjust LRU cache eviction TTLs on Atlas CI remote build caches.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "ci-2",
          title: "Fixing cache key hash drift",
          work: "Fix lockfile hash computation for Atlas CI build cache lookups.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "ci-3",
          title: "Adding cache hit telemetry",
          work: "Emit cache hit rate histograms from Atlas CI build cache clients.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "ci-4",
          title: "Scaling Linux arm64 runners",
          work: "Increase autoscaling pool ceiling for Atlas CI Linux arm64 build runners.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "ci-5",
          title: "Isolating runner network egress",
          work: "Restrict outbound firewall rules on Atlas CI build runner VMs.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "ci-6",
          title: "Fixing runner shutdown drain",
          work: "Wait for active jobs to finish before terminating spot Atlas CI runners.",
          checkout: null,
          workstreamId: "atlas-ci",
        },
        {
          id: "docs-1",
          title: "Updating SDK quickstart",
          work: "Refresh the Atlas Docs quickstart code samples for v4.",
          checkout: null,
          workstreamId: "atlas-docs",
        },
        {
          id: "docs-2",
          title: "Fixing search index build",
          work: "Fix broken anchor links in the Atlas Docs search index.",
          checkout: null,
          workstreamId: "atlas-docs",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [{ op: "split", workstream: "atlas-ci" }],
    maxEdits: 0,
  },
  {
    id: "split-with-hint",
    about:
      "A split hint on a top-level workstream whose visible threads genuinely span two lasting areas produces a clean split",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "lumen",
          "Lumen",
          null,
          "Lumen media studio app covering audio narration and video editing.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        lumen: 6,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "lu-a1",
          title: "Tuning TTS voice pacing",
          work: "Adjust speech rate and pause insertion for Lumen audio narration clips.",
          checkout: null,
          workstreamId: "lumen",
        },
        {
          id: "lu-a2",
          title: "Adding pronunciation glossary",
          work: "Support custom phonetic pronunciation overrides in Lumen audio narration.",
          checkout: null,
          workstreamId: "lumen",
        },
        {
          id: "lu-a3",
          title: "Exporting podcast MP3 chapters",
          work: "Embed ID3 chapter markers in Lumen audio narration exports.",
          checkout: null,
          workstreamId: "lumen",
        },
        {
          id: "lu-v1",
          title: "Building timeline keyframe scrubbing",
          work: "Add smooth frame-accurate scrubbing to the Lumen video timeline editor.",
          checkout: null,
          workstreamId: "lumen",
        },
        {
          id: "lu-v2",
          title: "Fixing WebCodecs H264 export",
          work: "Fix color-space shift when encoding 4K MP4 files in Lumen video rendering.",
          checkout: null,
          workstreamId: "lumen",
        },
        {
          id: "lu-v3",
          title: "Adding subtitle burn-in layer",
          work: "Render styled caption tracks directly onto exported Lumen video frames.",
          checkout: null,
          workstreamId: "lumen",
        },
      ],
      splitHints: [
        {
          workstreamId: "lumen",
          name: "Audio Narration",
          description:
            "TTS voice synthesis, pronunciation overrides, and audio exports in Lumen.",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "split", workstream: "lumen" }],
    forbid: [],
    splitPartitions: {
      lumen: [
        [
          ["lu-a1", "lu-a2", "lu-a3"],
          ["lu-v1", "lu-v2", "lu-v3"],
        ],
      ],
    },
  },
  {
    id: "split-reject-unsupported-hint",
    about:
      "A noisy stage-only split hint on a single-purpose tool does not cause a split",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "chronicle",
          "Chronicle",
          null,
          "Small CLI utility that generates release changelogs from git tags.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        chronicle: 4,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "ch-1",
          title: "Fixing annotated tag sort",
          work: "Fix semver sorting of annotated git tags in Chronicle.",
          checkout: null,
          workstreamId: "chronicle",
        },
        {
          id: "ch-2",
          title: "Adding PR link formatter",
          work: "Format GitHub pull request references as links in Chronicle output.",
          checkout: null,
          workstreamId: "chronicle",
        },
        {
          id: "ch-3",
          title: "Fixing empty range crash",
          work: "Handle repositories with zero commits between tags in Chronicle.",
          checkout: null,
          workstreamId: "chronicle",
        },
        {
          id: "ch-4",
          title: "Writing release CLI tests",
          work: "Add integration tests for Chronicle's --since flag.",
          checkout: null,
          workstreamId: "chronicle",
        },
      ],
      splitHints: [
        {
          workstreamId: "chronicle",
          name: "Bug Fixes",
          description: "Fixing crashes and sorting bugs in Chronicle.",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [{ op: "split", workstream: "chronicle" }],
    maxEdits: 0,
  },
  {
    id: "split-with-archived-history",
    about:
      "A top-level workstream with hundreds of historical archived threads splits only its visible threads while using archived lines as read-only context",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "meridian",
          "Meridian",
          null,
          "Internal observability suite covering log ingestion and on-call paging.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        meridian: 540,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "m-log-1",
          title: "Tuning Kafka log batching",
          work: "Increase batch flush thresholds in Meridian's high-throughput log ingestion pipeline.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-log-2",
          title: "Adding JSON schema log parser",
          work: "Parse structured JSON fields on ingest in Meridian log collectors.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-log-3",
          title: "Fixing S3 cold log compaction",
          work: "Repair Parquet compaction jobs for archived Meridian log buckets.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-page-1",
          title: "Adding escalation policy overrides",
          work: "Let managers configure holiday on-call overrides in Meridian Paging.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-page-2",
          title: "Fixing SMS fallback delivery",
          work: "Retry Twilio SMS pages when push notifications time out in Meridian Paging.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-page-3",
          title: "Building Slack ack buttons",
          work: "Add one-click Acknowledge and Resolve actions to Meridian on-call Slack alerts.",
          checkout: null,
          workstreamId: "meridian",
        },
        {
          id: "m-arch-1",
          title: "Migrating syslog collectors",
          work: "Replaced legacy syslog forwarders with Meridian log ingestion agents.",
          checkout: null,
          workstreamId: "meridian",
          archived: true,
        },
        {
          id: "m-arch-2",
          title: "Setting up weekend rotation",
          work: "Configured primary and secondary schedules in Meridian Paging.",
          checkout: null,
          workstreamId: "meridian",
          archived: true,
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "split", workstream: "meridian" }],
    forbid: [],
    splitPartitions: {
      meridian: [
        [
          ["m-log-1", "m-log-2", "m-log-3"],
          ["m-page-1", "m-page-2", "m-page-3"],
        ],
      ],
    },
  },
  {
    id: "split-combined-with-tidy",
    about:
      "A single unified pass proposes both a workstream split and an unrelated move-workstream edit together",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        ["beacon", "Beacon", null, "Investigation assistant product at work"],
        [
          "auto-alerts",
          "Alert Investigations",
          "beacon",
          "Automations that investigate alerts",
        ],
        [
          "review",
          "Beacon Code Review",
          null,
          "Beacon's pull request review feature",
        ],
        [
          "foundry",
          "Foundry",
          null,
          "Foundry suite spanning the desktop IDE and cloud sandbox fleet.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "auto-alerts": 2,
        review: 2,
        foundry: 6,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "aa-1",
          title: "Rebasing alert investigation PR",
          work: "Rebase alert investigation workflow PR.",
          checkout: null,
          workstreamId: "auto-alerts",
        },
        {
          id: "aa-2",
          title: "Verifying alert staging run",
          work: "Verify alert investigation trigger in staging.",
          checkout: null,
          workstreamId: "auto-alerts",
        },
        {
          id: "rev-1",
          title: "Gating auto-approval flag",
          work: "Gate Beacon Code Review auto-approval behind feature flag.",
          checkout: null,
          workstreamId: "review",
        },
        {
          id: "rev-2",
          title: "Shipping inline summaries",
          work: "Ship inline review summaries in Beacon Code Review.",
          checkout: null,
          workstreamId: "review",
        },
        {
          id: "f-ide-1",
          title: "Fixing Electron window restore",
          work: "Restore split pane geometry on restart in the Foundry desktop IDE.",
          checkout: null,
          workstreamId: "foundry",
        },
        {
          id: "f-ide-2",
          title: "Adding command palette fuzzy match",
          work: "Improve fuzzy ranking in the Foundry desktop IDE command palette.",
          checkout: null,
          workstreamId: "foundry",
        },
        {
          id: "f-ide-3",
          title: "Updating sidebar keyboard nav",
          work: "Support vim j/k navigation in the Foundry desktop IDE sidebar.",
          checkout: null,
          workstreamId: "foundry",
        },
        {
          id: "f-sb-1",
          title: "Warming Firecracker VM pool",
          work: "Pre-boot warm Firecracker snapshots for Foundry cloud sandboxes.",
          checkout: null,
          workstreamId: "foundry",
        },
        {
          id: "f-sb-2",
          title: "Capping sandbox egress bandwidth",
          work: "Enforce per-tenant network egress limits on Foundry cloud sandboxes.",
          checkout: null,
          workstreamId: "foundry",
        },
        {
          id: "f-sb-3",
          title: "Pruning idle sandbox snapshots",
          work: "Garbage-collect expired rootfs snapshots in Foundry cloud sandboxes.",
          checkout: null,
          workstreamId: "foundry",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [
      { op: "move-workstream", workstream: "review", parent: "beacon" },
      { op: "split", workstream: "foundry" },
    ],
    forbid: [],
    names: { review: "Code Review" },
    splitPartitions: {
      foundry: [
        [
          ["f-ide-1", "f-ide-2", "f-ide-3"],
          ["f-sb-1", "f-sb-2", "f-sb-3"],
        ],
      ],
    },
  },
  {
    id: "split-repair-group-threads",
    about:
      "A group holding stray visible threads beside its child workstreams moves them into the matching child workstreams",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        ["harbor", "Harbor", null, "Cloud deployment platform"],
        ["harbor-cli", "CLI", "harbor", "Harbor command-line interface"],
        [
          "harbor-billing",
          "Billing",
          "harbor",
          "Invoices, quotas, and Stripe integration",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        harbor: 2,
        "harbor-cli": 2,
        "harbor-billing": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "h-stray-cli",
          title: "Fixing CLI login browser callback",
          work: "Fix localhost callback timeout during `harbor login` in the Harbor CLI.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "h-stray-bill",
          title: "Adding annual invoice PDF export",
          work: "Generate downloadable PDF receipts for annual Harbor Billing subscriptions.",
          checkout: null,
          workstreamId: "harbor",
        },
        {
          id: "hc-1",
          title: "Adding deploy dry-run flag",
          work: "Add --dry-run to harbor deploy.",
          checkout: null,
          workstreamId: "harbor-cli",
        },
        {
          id: "hc-2",
          title: "Updating Homebrew formula",
          work: "Update Harbor CLI Homebrew formula.",
          checkout: null,
          workstreamId: "harbor-cli",
        },
        {
          id: "hb-1",
          title: "Fixing proration rounding",
          work: "Fix invoice proration rounding in Harbor Billing.",
          checkout: null,
          workstreamId: "harbor-billing",
        },
        {
          id: "hb-2",
          title: "Adding overage alerts",
          work: "Send quota overage alerts in Harbor Billing.",
          checkout: null,
          workstreamId: "harbor-billing",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [
      [
        { op: "split", workstream: "harbor" },
        { op: "move-thread", thread: "h-stray-cli", workstream: "harbor-cli" },
      ],
      [
        { op: "split", workstream: "harbor" },
        {
          op: "move-thread",
          thread: "h-stray-bill",
          workstream: "harbor-billing",
        },
      ],
    ],
    forbid: [],
  },
  {
    id: "file-unassigned-clear-owner",
    about:
      "An unassigned thread whose work summary clearly names a plugin component moves into that plugin workstream while an ambiguous unassigned thread stays unfiled",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "loom",
          "Loom Plugin",
          null,
          "Harbor plugin that organizes threads, sticky goal headers, and recaps.",
          "user",
        ],
        [
          "beacon",
          "Beacon",
          null,
          "Assistant product covering alerts and code review.",
        ],
        [
          "beacon-auto",
          "Automations",
          "beacon",
          "Scheduled assistant workflows and triggers.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        loom: 2,
        "beacon-auto": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "loom-1",
          title: "Fixing sidebar focus order",
          work: "Keep focused workstreams pinned at the top of the Loom Plugin sidebar.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "loom-2",
          title: "Adding recap keyboard shortcut",
          work: "Bind Cmd+Enter to accept the top recap action in Loom Plugin.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "ba-1",
          title: "Tuning webhook retries",
          work: "Add exponential backoff to Beacon Automations webhook delivery.",
          checkout: null,
          workstreamId: "beacon-auto",
        },
        {
          id: "ba-2",
          title: "Validating cron schedules",
          work: "Reject invalid timezone offsets in Beacon Automations cron triggers.",
          checkout: null,
          workstreamId: "beacon-auto",
        },
        {
          id: "other-loom",
          title: "Investigating mobile title background",
          work: "Diagnose missing mobile background color in the Loom Plugin StickyGoalHeader component.",
          checkout: null,
          workstreamId: null,
        },
        {
          id: "other-ambig",
          title: "Clarifying quarterly milestones",
          work: "Discuss high-level Q3 roadmap milestones across an upcoming multi-team initiative with no dedicated workstream yet.",
          checkout: null,
          workstreamId: null,
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "move-thread", thread: "other-loom", workstream: "loom" }],
    forbid: [
      { op: "move-thread", thread: "other-ambig", workstream: "loom" },
      { op: "move-thread", thread: "other-ambig", workstream: "beacon-auto" },
    ],
  },
  {
    id: "rename-and-to-ampersand",
    about:
      "Existing nested workstreams using 'and' instead of '&' get normalized to '&' without touching unrelated entries",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "fieldnotes",
          "Fieldnotes",
          null,
          "Technical book series and publishing workflow.",
        ],
        [
          "fn-legal",
          "Legal and Compliance",
          "fieldnotes",
          "Legal review, licensing, and compliance checks for Fieldnotes.",
        ],
        [
          "fn-site",
          "Reader Site and Publishing",
          "fieldnotes",
          "Web reader site, deployment, and audio narration publishing for Fieldnotes.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "fn-legal": 2,
        "fn-site": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "fnl-1",
          title: "Reviewing contributor license terms",
          work: "Check contributor licensing and compliance terms for Fieldnotes.",
          checkout: null,
          workstreamId: "fn-legal",
        },
        {
          id: "fnl-2",
          title: "Auditing trademark attributions",
          work: "Verify legal trademark notices across Fieldnotes chapters.",
          checkout: null,
          workstreamId: "fn-legal",
        },
        {
          id: "fns-1",
          title: "Fixing chapter audio player",
          work: "Keep audio scrub position synced with active paragraph on the Fieldnotes reader site.",
          checkout: null,
          workstreamId: "fn-site",
        },
        {
          id: "fns-2",
          title: "Adding print stylesheet",
          work: "Format page breaks and footnotes for Fieldnotes PDF publishing.",
          checkout: null,
          workstreamId: "fn-site",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [
      { op: "rename", workstream: "fn-legal" },
      { op: "rename", workstream: "fn-site" },
    ],
    forbid: [
      { op: "merge", from: "fn-legal", into: "fn-site" },
      { op: "merge", from: "fn-site", into: "fn-legal" },
    ],
    names: {
      "fn-legal": "Legal & Compliance",
      "fn-site": "Reader Site & Publishing",
    },
  },
  {
    id: "editorial-docs-about-feature",
    about:
      "A thread authoring book chapters and diagrams about a product feature moves from the engineering feature workstream into Books & Editorial",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        ["beacon", "Beacon", null, "Developer assistant product"],
        [
          "beacon-review",
          "Code Review",
          "beacon",
          "Engineering implementation of Beacon's automated pull request reviewer.",
        ],
        [
          "beacon-sec",
          "Security",
          "beacon",
          "Sandbox isolation, egress controls, and vulnerability scanning for Beacon.",
        ],
        [
          "fieldnotes",
          "Fieldnotes",
          null,
          "Technical book series explaining internal engineering systems.",
        ],
        [
          "fn-books",
          "Books & Editorial",
          "fieldnotes",
          "Authoring chapters, architectural essays, and diagrams for the Fieldnotes book series.",
        ],
        [
          "fn-site",
          "Reader Site & Publishing",
          "fieldnotes",
          "Reader web app and publishing pipeline for Fieldnotes.",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        "beacon-review": 3,
        "beacon-sec": 2,
        "fn-books": 2,
        "fn-site": 2,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "br-1",
          title: "Fixing diff hunk anchor offset",
          work: "Fix line-number drift when Beacon Code Review posts inline PR comments.",
          checkout: null,
          workstreamId: "beacon-review",
        },
        {
          id: "br-2",
          title: "Skipping generated lockfile diffs",
          work: "Filter lockfiles before sending diffs to the Beacon Code Review pipeline.",
          checkout: null,
          workstreamId: "beacon-review",
        },
        {
          id: "br-book",
          title: "Designing Code Review diagrams",
          work: "Author the Fieldnotes book chapter and data-flow diagrams explaining how Beacon Code Review works for external readers.",
          checkout: null,
          workstreamId: "beacon-review",
        },
        {
          id: "bs-1",
          title: "Hardening sandbox egress policy",
          work: "Restrict outbound network domains for Beacon sandbox containers.",
          checkout: null,
          workstreamId: "beacon-sec",
        },
        {
          id: "bs-2",
          title: "Auditing token redaction",
          work: "Verify secrets are stripped from Beacon Security audit logs.",
          checkout: null,
          workstreamId: "beacon-sec",
        },
        {
          id: "fnb-1",
          title: "Editing chapter 1 prose",
          work: "Tighten the opening chapter draft of Fieldnotes.",
          checkout: null,
          workstreamId: "fn-books",
        },
        {
          id: "fnb-2",
          title: "Reviewing glossary definitions",
          work: "Check consistency of technical terms across Fieldnotes volumes.",
          checkout: null,
          workstreamId: "fn-books",
        },
        {
          id: "fns-1",
          title: "Improving mobile reader typography",
          work: "Refine font scale on the Fieldnotes reader site.",
          checkout: null,
          workstreamId: "fn-site",
        },
        {
          id: "fns-2",
          title: "Fixing RSS feed links",
          work: "Use canonical chapter URLs in the Fieldnotes RSS feed.",
          checkout: null,
          workstreamId: "fn-site",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [{ op: "move-thread", thread: "br-book", workstream: "fn-books" }],
    forbid: [
      { op: "move-thread", thread: "br-1", workstream: "fn-books" },
      { op: "move-thread", thread: "br-2", workstream: "fn-books" },
      { op: "merge", from: "fn-books", into: "beacon-review" },
    ],
  },
  {
    id: "split-restraint-busy-plugin",
    about:
      "A busy single-plugin workstream with 16 visible threads across UI, routing, recaps, and shortcuts stays one workstream because categories handle temporary volume",
    input: {
      workstreams: workstreams([
        ...BACKDROP,
        [
          "loom",
          "Loom Plugin",
          null,
          "Single Harbor plugin that organizes threads in the sidebar, keeps titles/goals current, and renders recap and review cards.",
          "user",
        ],
      ]),
      held: {
        "kit-shell": 2,
        "kit-sync": 2,
        garden: 2,
        loom: 16,
      },
      threads: [
        ...threads(BACKDROP_THREADS),
        {
          id: "lm-1",
          title: "Snapping sidebar mount animation",
          work: "Avoid flashing collapsed workstreams on initial mount in Loom Plugin.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-2",
          title: "Rotating disclosure chevrons",
          work: "Sync closing chevron rotation with collapsible transition in Loom Plugin.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-3",
          title: "Styling context card header",
          work: "Left-align header and accent workstream icon in Loom Plugin context cards.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-4",
          title: "Standardizing overlay chips",
          work: "Use shared chip and popover tokens across Loom Plugin dialogs.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-5",
          title: "Explaining Up Next ranking",
          work: "Show plain-English placement reasons in Loom Plugin's Up Next inspector.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-6",
          title: "Fixing snooze wake banner",
          work: "Clear stale wake badge after unsnoozing a thread in Loom Plugin.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-7",
          title: "Pruning unused CSS tokens",
          work: "Remove retired custom CSS variables from Loom Plugin styles.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-8",
          title: "Bounding debug brief length",
          work: "Truncate oversized trace prompts in Loom Plugin debug thread briefs.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-9",
          title: "Adding PR badge tooltip",
          work: "Display failing check names on hover over Loom Plugin PR badges.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-10",
          title: "Fixing review comment scroll",
          work: "Keep the active finding anchored while stepping through Loom Plugin review cards.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-11",
          title: "Auditing legacy compatibility shims",
          work: "Remove retired migration helpers in Loom Plugin.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-12",
          title: "Fixing mobile header background",
          work: "Restore translucent backdrop behind Loom Plugin's mobile sticky header.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-13",
          title: "Speeding up thread search",
          work: "Cache normalized search tokens in Loom Plugin's search dialog.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-14",
          title: "Fixing keyboard shortcut focus",
          work: "Ignore single-key triage shortcuts while typing in Loom Plugin inputs.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-15",
          title: "Validating recap link targets",
          work: "Ensure workspace-relative file links resolve cleanly in Loom Plugin recaps.",
          checkout: null,
          workstreamId: "loom",
        },
        {
          id: "lm-16",
          title: "Updating plugin README guide",
          work: "Refresh settings screenshots and quick-start steps in Loom Plugin docs.",
          checkout: null,
          workstreamId: "loom",
        },
      ],
      coordination: [],
      decisions: [],
      declined: [],
    },
    expect: [],
    forbid: [{ op: "split", workstream: "loom" }],
    maxEdits: 0,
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
    case "split":
      return edit.op === "split" && edit.workstream === pattern.workstream;
  }
}
