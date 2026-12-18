import type { Workstream } from "../src/domain/classify.ts";
import type { WorkstreamChoiceInput } from "../src/domain/workstreamChoice.ts";

/** One classification case's evidence, as the turn-end analysis sees it. */
export type ClassifyInput = {
  /** The thread's title and summary, standing in for its latest reply. */
  prompt: string;
  workstreams: Workstream[];
  project?: string | null;
  requests?: string[];
  choice?: Pick<
    WorkstreamChoiceInput,
    "title" | "checkout" | "hints" | "current" | "digest"
  >;
};
export const workstreams = [
  {
    id: "platform",
    name: "Harbor",
    description: "Application platform",
    parentId: null,
    aliases: [],
  },
  {
    id: "shared",
    name: "Automations",
    description: "Shared automation-run infrastructure consumed by tools",
    parentId: "platform",
    aliases: [],
  },
  {
    id: "agent",
    name: "Beacon",
    description: "Investigation assistant product",
    parentId: null,
    aliases: [],
  },
  {
    id: "jobs",
    name: "Automations",
    description: "Scheduled assistant actions",
    parentId: "agent",
    aliases: [],
  },
  {
    id: "investigate",
    name: "Investigations",
    description: "Manual and automated investigation of alerts",
    parentId: "agent",
    aliases: [],
  },
  {
    id: "work",
    name: "Loom",
    description: "Agent work organization plugin",
    parentId: null,
    aliases: [],
  },
  {
    id: "recap",
    name: "Recaps",
    description: "Task summaries, waiting countdowns, and async status checks",
    parentId: "work",
    aliases: [],
  },
  {
    id: "questions",
    name: "Questions",
    description: "Interactive questions and answers",
    parentId: "work",
    aliases: [],
  },
  {
    id: "providers",
    name: "Providers",
    description: "Agent provider selection and routing",
    parentId: "platform",
    aliases: [],
  },
  {
    id: "sdk",
    name: "SDK",
    description: "Plugin interfaces and shared rich message-block contracts",
    parentId: "platform",
    aliases: [],
  },
  {
    id: "todo",
    name: "Checklist",
    description: "Todo plugin",
    parentId: null,
    aliases: [],
  },
  {
    id: "gutter",
    name: "Gutter mode",
    description: "Floating todo presentation beside the conversation",
    parentId: "todo",
    aliases: [],
  },
  {
    id: "tool",
    name: "Prism CLI",
    description: "Code review execution tool",
    parentId: null,
    aliases: [],
  },
];
type Case = {
  id: string;
  input: ClassifyInput;
  expected: string | null;
  /**
   * No existing workstream fits: the answer is a new workstream, not within
   * the subtree of `outside` when that is set, and beneath `inside` when that
   * is set.
   */
  expectNew?: { outside?: string; inside?: string };
  /** The case tests the tree it carries, so it has no cold form. */
  warmOnly?: boolean;
  scopeShift?: boolean;
};
const base: Case[] = [
  [
    "review-tool",
    "Review via Prism CLI",
    "Review Beacon scheduled actions using Prism CLI; the change fixes action scheduling.",
    "jobs",
  ],
  [
    "repository-owner",
    "Backend API changes",
    "In the harbor/api repository, implement Beacon automation scheduling.",
    "jobs",
  ],
  [
    "cron-mechanism",
    "Cron failures",
    "Diagnosed failed Beacon scheduled actions: the cron trigger stops invoking them. Fix the trigger.",
    "jobs",
  ],
  [
    "sibling-capability",
    "Automation investigation",
    "Fix manual alert investigation in Beacon. Automations can trigger investigations too, but this is the investigation capability.",
    "investigate",
  ],
  [
    "misleading-title",
    "Fix recap renderer",
    "Delivered question answers in Loom should render as a Q&A card, not raw tool JSON.",
    "questions",
  ],
  [
    "waiting-schema",
    "Schema compatibility",
    "Fix Loom waiting recap schema for countdowns and async status checks.",
    "recap",
  ],
  [
    "symptom-owner",
    "Worker plugin failures",
    "Errors appear in worker plugins. Diagnosis: Harbor core provider routing sends the wrong provider ID; fix core routing.",
    "providers",
  ],
  [
    "followup-build",
    "New Personal build",
    "Finish the issue submission and build for the diagnosed Harbor provider-ID routing defect.",
    "providers",
  ],
  [
    "component-mode",
    "Contextual Checklist UI",
    "Fix Checklist's floating gutter display; keep composer-attached display unchanged.",
    "gutter",
  ],
  [
    "shared-primary",
    "Loom output design",
    "Primary deliverable: Harbor SDK message-block contract. Update Loom as the first consumer.",
    "sdk",
  ],
  [
    "shared-consumer",
    "Beacon automation artifacts",
    "Review Harbor's general automation-run artifacts. Beacon is one consumer; the shared platform contract is the deliverable.",
    "shared",
  ],
  [
    "tool-itself",
    "Prism CLI",
    "Fix Prism CLI's review command argument parsing.",
    "tool",
  ],
  [
    "holdout-question",
    "Summary pipeline bug",
    "The Loom question-and-answer card is the deliverable. Fix answers rendering as plain text; recap summaries are unaffected.",
    "questions",
  ],
  [
    "holdout-sdk",
    "Beacon rendering",
    "Implement Harbor's SDK Message blocks contract; Beacon consumes it but the reusable SDK interface is the primary change.",
    "sdk",
  ],
  [
    "holdout-waiting",
    "Timer schema",
    "Loom Recaps has a Waiting feature. Update its async countdown schema, not another product's timers.",
    "recap",
  ],
  [
    "ambiguous",
    "Review 482",
    "Review change 482 using Prism. No product or change scope is available.",
    null,
  ],
  [
    "tool-method-triage",
    "Checking open threads",
    "Check existing Harbor threads and list what I still owe replies on before Friday's planning meeting.",
    null,
  ],
].map(([id, title, request, expected]) => ({
  id: id!,
  expected: expected ?? null,
  input: {
    prompt: title!,
    project: "Coordination",
    requests: [request!],
    workstreams,
  },
}));

/**
 * A pane workstream under an unrelated app. Its description fits the request;
 * its owner does not, and the request names the owner. With the platform's own
 * plugin workstream present, that workstream is the answer. Without it, the
 * answer is a new workstream outside the app, not the pane.
 */
const lookalike = (spec: {
  id: string;
  title: string;
  request: string;
  app: [name: string, description: string];
  pane: [name: string, description: string];
  plugin?: [name: string, description: string];
}): Case => {
  const tree: Workstream[] = [
    ...workstreams,
    {
      id: "app",
      name: spec.app[0],
      description: spec.app[1],
      parentId: null,
      aliases: [],
    },
    {
      id: "pane",
      name: spec.pane[0],
      description: spec.pane[1],
      parentId: "app",
      aliases: [],
    },
    ...(spec.plugin
      ? [
          {
            id: "plugin",
            name: spec.plugin[0],
            description: spec.plugin[1],
            parentId: "platform",
            aliases: [],
          },
        ]
      : []),
  ];
  return {
    id: spec.id,
    warmOnly: true,
    expected: spec.plugin ? "plugin" : null,
    ...(spec.plugin ? {} : { expectNew: { outside: "app" } }),
    input: {
      prompt: spec.title,
      project: "Coordination",
      requests: [spec.request],
      workstreams: tree,
    },
  };
};
const guide = {
  title: "Guide pop-out button",
  request:
    "Harbor guide plugin: add a button to pop the guide out into a new window.",
  app: ["Pennant", "Desktop GUI application for working with agents"] as [
    string,
    string,
  ],
  pane: [
    "Guide pane",
    "UI pane that displays interactive guides and opens automatically when invoked by agent tools",
  ] as [string, string],
  plugin: [
    "Guide plugin",
    "Harbor plugin providing guide pane display, routing, and navigation",
  ] as [string, string],
};
const preview = {
  title: "Detach preview window",
  request:
    "Harbor preview plugin: add a shortcut to detach the preview into its own window.",
  app: ["Atlas", "Desktop workspace app for agent sessions"] as [
    string,
    string,
  ],
  pane: [
    "Preview pane",
    "Pane that renders live previews and opens automatically when invoked by agent tools",
  ] as [string, string],
  plugin: [
    "Preview plugin",
    "Harbor plugin rendering previews in a pane, with its routes and navigation",
  ] as [string, string],
};
/**
 * Work on one capability of a broad workstream. With no workstream for that
 * capability, the answer is a new workstream beneath the broad one; work on the
 * whole, or on a task that names no capability, stays with the broad one.
 */
const specific = (
  id: string,
  title: string,
  request: string,
  expected: { workstream: string } | { inside: string },
): Case => ({
  id,
  ...("workstream" in expected
    ? { expected: expected.workstream }
    : {
        expected: null,
        expectNew: { inside: expected.inside },
        warmOnly: true,
      }),
  input: {
    prompt: title,
    project: "Coordination",
    requests: [request],
    workstreams,
  },
});

const broadProduct: Workstream[] = [
  {
    id: "broad",
    name: "Harbor",
    description:
      "Multi-capability application platform with billing, access control, and deployments",
    parentId: null,
    aliases: [],
  },
];

const organizerWorkstreams: Workstream[] = [
  ...workstreams,
  {
    id: "organizer",
    name: "Workstream Organizer",
    description:
      "Harbor plugin that organizes threads by topic, maintains goal-based titles and turn status, and provides recaps and question cards.",
    parentId: null,
    aliases: [
      "Harbor: Workstream Organizer: Organize",
      "Harbor: Workstream Organizer: New Work",
    ],
  },
];

export const cases: Case[] = [
  ...base,
  {
    id: "multi-topic-triage",
    warmOnly: true,
    expected: null,
    input: {
      prompt: "Daily priorities",
      project: null,
      workstreams: organizerWorkstreams,
      requests: [
        "priorities: send Jordan (counsel) the requested contract docs, list blockers to unblock Sam's quarterly audit prep, check existing Harbor threads",
      ],
    },
  },
  {
    id: "holdout-multi-topic-triage",
    warmOnly: true,
    expected: null,
    input: {
      prompt: "Morning priorities",
      project: null,
      workstreams: organizerWorkstreams,
      requests: [
        "Today's priorities: finish vendor security questionnaire for Priya, draft onboarding notes for Ben, and review my open Harbor threads.",
      ],
    },
  },
  {
    id: "scope-first-child",
    warmOnly: true,
    expected: null,
    expectNew: { inside: "broad" },
    input: {
      prompt: "Enterprise sign-in",
      workstreams: broadProduct,
      requests: [
        "Implement single sign-on for Harbor's access control capability. This is the access control area, not work across the platform.",
      ],
    },
  },
  {
    id: "scope-whole-product",
    warmOnly: true,
    expected: "broad",
    input: {
      prompt: "Platform roadmap",
      workstreams: broadProduct,
      requests: [
        "Plan Harbor's overall roadmap across billing, access control, and deployments. The deliverable is the direction of the product as a whole.",
      ],
    },
  },
  {
    id: "scope-single-purpose",
    warmOnly: true,
    expected: "relay",
    input: {
      prompt: "Fixing routing cache",
      workstreams: [
        {
          id: "relay",
          name: "Relay",
          description: "Single-purpose tool for provider routing",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        "Fix the provider routing cache in Relay and review the routing change.",
      ],
    },
  },
  {
    id: "scope-single-feature",
    warmOnly: true,
    expected: "guide",
    input: {
      prompt: "Adding read aloud feature",
      workstreams: [
        ...workstreams,
        {
          id: "guide",
          name: "Harbor Guide",
          description: "Book and documentation series analyzing Harbor",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        'For Harbor Guide, add a "read aloud" feature using a similar UI to my Loom audio plugin.',
      ],
    },
  },
  {
    id: "holdout-scope-single-feature",
    warmOnly: true,
    expected: "gallery",
    input: {
      prompt: "Adding slideshow mode",
      workstreams: [
        ...workstreams,
        {
          id: "gallery",
          name: "Photo Gallery",
          description: "Read-only tablet app for viewing family photo albums",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        "For Photo Gallery, add a slideshow mode with a similar toolbar to my Harbor media viewer.",
      ],
    },
  },
  {
    id: "owner-shift-over-hints",
    expected: "questions",
    scopeShift: true,
    input: {
      prompt: "Building provider routing",
      workstreams,
      project: "Harbor",
      requests: [
        "Fix Loom question answers rendering as raw JSON. The question card is the deliverable, not Harbor provider routing.",
      ],
      choice: {
        title: "Building provider routing",
        checkout: "/work/harbor/providers",
        hints: ["Continues work filed under Harbor: Providers."],
        current: { label: "Harbor › Providers", inherited: true },
      },
    },
  },
  {
    id: "diagnosed-owner-through-shipping",
    expected: "providers",
    scopeShift: false,
    input: {
      prompt: "Shipping plugin build",
      workstreams,
      requests: [
        "Diagnosis: Harbor core provider routing sends the wrong provider ID. Fix core routing.",
        "Build and submit the follow-up issue for the diagnosed defect; the affected Loom plugin is a consumer.",
      ],
      choice: {
        title: "Shipping Loom plugin",
        checkout: "/work/loom",
        hints: ["Checkout normally contains Loom Recaps work."],
        current: { label: "Harbor › Providers", inherited: true },
      },
    },
  },
  {
    // The digest anchors ownership when the latest request is a sub-step
    // naming no product and the checkout belongs to a different one.
    id: "digest-anchors-owner",
    expected: "recap",
    scopeShift: false,
    input: {
      prompt: "Evaluating recap rename guidance",
      workstreams,
      project: "Harbor",
      requests: [
        "Evaluate and improve the recap rename suggestions across models using realistic test cases.",
        "Compare the Terra and Sol suggestions and assess which changes are genuinely useful.",
      ],
      choice: {
        title: "Evaluating recap rename guidance",
        checkout: "/work/harbor",
        hints: [],
        current: { label: "Loom › Recaps", inherited: false },
        digest:
          "The thread evaluates the Loom plugin's recap title and rename suggestions, comparing model outputs against realistic thread catalogs.",
      },
    },
  },
  specific(
    "specific-new",
    "Automation run history",
    "Add a run history view to Beacon automations where users browse past runs, what triggered them, and their results.",
    { workstream: "jobs" },
  ),
  specific(
    "specific-whole",
    "Automations MVP",
    "Write the MVP design for Beacon automations: which triggers, actions, and limits ship first.",
    { workstream: "jobs" },
  ),
  specific(
    "specific-task",
    "Fix PR 482 checks",
    "Fix the failing lint check on Beacon automations PR 482.",
    { workstream: "jobs" },
  ),
  specific(
    "specific-product-new",
    "Enterprise sign-in",
    "Add single sign-on to Beacon so enterprise workspaces sign in through their identity provider.",
    { inside: "agent" },
  ),
  specific(
    "holdout-specific-new",
    "Settings audit log",
    "Add an audit log to Beacon where admins review who changed assistant settings and when.",
    { inside: "agent" },
  ),
  lookalike({ id: "lookalike-missing", ...guide, plugin: undefined }),
  lookalike({ id: "lookalike-present", ...guide }),
  lookalike({ id: "holdout-lookalike-missing", ...preview, plugin: undefined }),
  lookalike({ id: "holdout-lookalike-present", ...preview }),
  {
    id: "chat-wrapper-product-question",
    warmOnly: true,
    expected: "jobs",
    input: {
      prompt: "Chat DM about Beacon Automations CLI testing",
      project: null,
      workstreams: [
        ...workstreams,
        {
          id: "chat-ops",
          name: "Chat Integrations",
          description: "Slack bot transport and DM routing scripts",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        "A new chat 1:1 DM arrived from Alex. Question: Is the Beacon Automations CLI ready for external testing, and which trigger commands should we demo first?",
      ],
    },
  },
  {
    id: "bare-chat-link-unassigned",
    warmOnly: true,
    expected: null,
    input: {
      prompt: "Helping Sam on a chat thread",
      project: null,
      workstreams: [
        ...workstreams,
        {
          id: "chat-ops",
          name: "Chat Integrations",
          description: "Slack bot transport and DM routing scripts",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        "help me help Sam on this https://chat.example.com/archives/C01234567/p1797445565091469",
      ],
    },
  },
  {
    id: "slash-skill-prefixed-audit",
    warmOnly: true,
    expected: "organizer",
    input: {
      prompt: "Auditing Workstream Organizer codebase",
      project: "workstream-organizer",
      workstreams: [
        ...organizerWorkstreams,
        {
          id: "skills",
          name: "Agent Skills",
          description:
            "Reusable coding agent skills and slash-command templates",
          parentId: null,
          aliases: [],
        },
      ],
      requests: [
        "/skill:cruft use subagents to perform a deep audit of the Workstream Organizer codebase for stale compatibility shims.",
      ],
    },
  },
  {
    // Excluded-group prefix trap: Workhub Plugin is a group whose children
    // don't cover spend alerts, sitting next to an unrelated top-level leaf
    // (Workfarm) that shares the leading "work" token prefix.
    id: "excluded-group-prefix-trap",
    warmOnly: true,
    expected: null,
    expectNew: { inside: "workhub" },
    input: {
      prompt: "Investigating repeated prompt alert",
      project: null,
      workstreams: [
        ...workstreams,
        {
          id: "workfarm",
          name: "Workfarm",
          description:
            "Workspace checkout manager plugin for switching local checkouts and task trees.",
          parentId: null,
          aliases: [],
        },
        {
          id: "workhub",
          name: "Workhub Plugin",
          description:
            "Plugin that organizes threads by topic, maintains goal-based titles, and provides recaps.",
          parentId: null,
          aliases: [],
        },
        {
          id: "workhub-artifacts",
          name: "Artifacts & Reports",
          description:
            "Owns artifact previews, inline editing, and report presentation.",
          parentId: "workhub",
          aliases: [],
        },
        {
          id: "workhub-sidebar",
          name: "Sidebar & Organization",
          description:
            "Maintains sidebar layout, categorization, and organization suggestions.",
          parentId: "workhub",
          aliases: [],
        },
      ],
      requests: [
        "Investigate why the repeated-prompt spend alert fired 10 times in 10 minutes in Workhub Plugin.",
      ],
    },
  },
];
