import { useMemo, useState } from "react";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { CompactViewportOverrideProvider } from "../../components/ui/hooks/use-compact-viewport";
import { SuggestionsReview } from "../../src/app/sidebar/SuggestionsReview";
import type { SidebarView } from "../../src/app/sidebar/suggestionMiniatures";
import type {
  Feed,
  Rpc,
  Suggestion,
} from "../../src/app/sidebar/useSuggestionFeed";
import {
  changeDelta,
  changeHeadline,
  suggestionChange,
  type ChangeContext,
} from "../../src/domain/suggestion-change";
import { projectWorkstreams } from "../../src/domain/project";
import type { TidyEdit } from "../../src/domain/tidy";
import type { SuggestionsStateWire } from "../../src/server/contract";
import {
  GalleryNotes,
  Section,
  Stage,
  ToolbarButton,
  ToolbarRow,
  Variant,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

/**
 * The sidebar the specimens draw: groups and workstreams, each with a color,
 * and the threads in each workstream.
 * The product, its areas and thread titles are invented for the gallery.
 */
const rows = [
  ["billing", "Billing", null],
  ["invoices", "Invoices", "billing"],
  ["payments", "Payments", "billing"],
  ["support", "Support Tools", null],
  ["docs", "Docs", null],
  ["notes", "Release Notes", null],
  ["tools", "Build Tools", null],
  ["infra", "Infra", null],
  ["research", "User Research", null],
  ["dx", "Developer Experience", null],
  ["tooling", "Developer Tooling", "dx"],
  ["observability", "Observability", null],
  ["incidents", "Incident Response", null],
  ["audits", "Component Audits", null],
  ["systems", "Design Systems", null],
  ["updates", "Product Updates", null],
  ["partners", "Partner Portal", null],
  ["admin", "Admin Console", null],
  ["mobile", "Mobile App", null],
  ["quality", "Quality Checks", null],
  ["web", "Web", null],
  ["onboarding", "Onboarding", null],
  ["legacy", "Legacy Tools", null],
] as const;
/**
 * Threads filed in Legacy Tools that are archived: neither the sidebar nor a
 * suggestion's delta lists them, and a drawing only counts them.
 */
const ARCHIVED = ["legacy-0", "legacy-1", "legacy-2", "legacy-3", "legacy-4"];
const titles: Record<string, string[]> = {
  invoices: ["Fixing invoice totals", "Adding invoice export"],
  payments: ["Retrying failed payments", "Reviewing refund rules"],
  support: [
    "Sorting the triage queue",
    "Labeling incoming tickets",
    "Routing urgent tickets",
    "Auditing triage rules",
    "Tuning the priority score",
    "Reviewing ticket templates",
    "Drafting canned replies",
    "Testing reply shortcuts",
    "Cleaning up old macros",
    "Sharing macros across teams",
    "Building the weekly report",
    "Charting response times",
    "Exporting ticket counts",
    "Reviewing report filters",
    "Comparing team workloads",
    "Handing a ticket to a lead",
    "Escalating stuck tickets",
    "Writing the escalation policy",
    "Linking tickets to incidents",
    "Updating the help center",
    "Reviewing article drafts",
    "Fixing broken help links",
    "Tagging articles by product",
  ],
  docs: ["Rewriting the quick start", "Checking API examples"],
  notes: [
    "Writing release notes",
    "Drafting the launch post",
    "Editing changelog entries",
  ],
  tools: ["Refining build commands", "Speeding up cold builds"],
  infra: ["Caching test runs"],
  research: ["Comparing survey methods", "Coding interview notes"],
  tooling: ["Improving editor setup", "Shortening first-run setup"],
  observability: [
    "Reviewing tracing coverage",
    "Adding span attributes",
    "Tuning log sampling",
  ],
  incidents: ["Reviewing incident follow-up", "Writing the paging runbook"],
  audits: [
    "Auditing shared components",
    "Auditing button variants",
    "Checking focus rings",
  ],
  systems: [
    "Reviewing component tokens",
    "Naming color tokens",
    "Documenting spacing scale",
    "Updating type ramp",
  ],
  updates: ["Writing product updates", "Collecting shipped changes"],
  partners: ["Reviewing sign-in permissions", "Checking invite emails"],
  admin: [
    "Designing the roles page",
    "Auditing admin actions",
    "Designing role improvements",
  ],
  mobile: [
    "Checking push notification copy",
    "Aligning tab bar icons",
    "Designing offline mode",
    "Redesigning the settings screen",
  ],
  quality: ["Scoring search results", "Measuring autocomplete accuracy"],
  web: ["Checking the checkout flow"],
  onboarding: ["Orchestrating the sign-up fixes", "Reviewing the welcome tour"],
};
const colors: Record<string, { hue: number; level: -1 | 0 | 1 }> = {
  billing: { hue: 210, level: 0 },
  invoices: { hue: 215, level: 0 },
  payments: { hue: 240, level: 1 },
  support: { hue: 345, level: 0 },
  docs: { hue: 150, level: 0 },
  notes: { hue: 20, level: 0 },
  tools: { hue: 85, level: 0 },
  infra: { hue: 180, level: 0 },
  research: { hue: 280, level: 0 },
  dx: { hue: 120, level: 0 },
  tooling: { hue: 130, level: 0 },
  observability: { hue: 95, level: 0 },
  incidents: { hue: 30, level: 0 },
  audits: { hue: 260, level: 0 },
  systems: { hue: 200, level: 0 },
  updates: { hue: 60, level: 0 },
  partners: { hue: 50, level: 0 },
  admin: { hue: 225, level: 0 },
  mobile: { hue: 250, level: 0 },
  quality: { hue: 170, level: 0 },
  web: { hue: 330, level: 0 },
  onboarding: { hue: 270, level: 0 },
};

const NOW = Date.UTC(2026, 0, 15);
const threadList = Object.entries(titles).flatMap(([workstream, names], at) =>
  names.map((title, index) => ({
    id: `${workstream}-${index}`,
    workstream,
    title,
    activeAt: NOW - (at * 7 + index) * 3_600_000,
  })),
);
const archivedFiling = Object.fromEntries(ARCHIVED.map((id) => [id, "legacy"]));
/** A thread the sidebar does not list because it is snoozed. */
const SNOOZED = new Set(["mobile-3"]);
const workstreams = rows.map(([id, name, parentId]) => ({
  id,
  name,
  parentId,
}));
const filing = {
  ...Object.fromEntries(threadList.map((t) => [t.id, t.workstream])),
  ...archivedFiling,
};

const sidebar: SidebarView = (() => {
  const sections = Object.keys(titles).map((workstream) => ({
    id: `sec_${workstream}`,
    name: workstreams.find((e) => e.id === workstream)!.name,
  }));
  const projection = projectWorkstreams(
    threadList
      .filter((t) => !SNOOZED.has(t.id))
      .map((t) => ({
        id: t.id,
        title: t.title,
        parentThreadId: null,
        sectionId: `sec_${t.workstream}`,
        isHidden: false,
        isArchived: false,
        isPinned: false,
        hasPendingInteraction: false,
        latestAttentionAt: t.activeAt,
        createdAt: t.activeAt,
      })),
    sections,
    { now: NOW },
  );
  return {
    projection,
    tree: {
      workstreams,
      groups: Object.fromEntries(
        Object.keys(titles).map((workstream) => [
          `sec_${workstream}`,
          workstream,
        ]),
      ),
      assignments: Object.fromEntries(
        threadList.map((t) => [t.id, { workstreamId: t.workstream }]),
      ),
      colors,
    },
    sort: "alphabetical",
    manualOrder: [],
    sections,
    now: NOW,
  };
})();

const context: ChangeContext = {
  workstreams: workstreams,
  threadWorkstream: filing,
  title: (id) => threadList.find((t) => t.id === id)?.title ?? id,
  visible: (id) => !ARCHIVED.includes(id),
};

/** A suggestion as the server would send it: the change, its delta, its sentence. */
function suggest(id: string, body: TidyEdit, reason: string): Suggestion {
  const change = suggestionChange(body, context)!;
  return {
    id,
    kind: "edit",
    summary: changeHeadline(change),
    reason,
    status: "pending",
    at: 0,
    decidedAt: null,
    problem: null,
    change,
    delta: changeDelta(body, context),
    headline: changeHeadline(change),
    traceId: null,
    arrivals: [],
  };
}

const supportThreads = (from: number, to: number) =>
  threadList
    .filter((t) => t.workstream === "support")
    .slice(from, to)
    .map((t) => t.id);
const split = suggest(
  "split",
  {
    op: "split",
    workstream: "support",
    workstreams: [
      { name: "Triage", description: "", threadIds: supportThreads(0, 6) },
      { name: "Macros", description: "", threadIds: supportThreads(6, 10) },
      {
        name: "Reporting",
        description: "",
        threadIds: supportThreads(10, 15),
      },
      {
        name: "Escalations",
        description: "",
        threadIds: supportThreads(15, 19),
      },
      {
        name: "Knowledge Base",
        description: "",
        threadIds: supportThreads(19, 23),
      },
    ],
  },
  "Support holds five distinct workflows: triage, macros, reporting, escalations, and knowledge base.",
);
const refile = suggest(
  "move-thread",
  {
    op: "move-thread",
    thread: "infra-0",
    workstream: "tools",
  },
  "This thread updates shared developer scripts rather than production infrastructure.",
);
const merge = suggest(
  "merge",
  { op: "merge", from: "notes", into: "docs" },
  "Notes holds release and architecture drafts that duplicate the Docs workstream.",
);
const signIn = suggest(
  "sign-in",
  {
    op: "move-thread",
    thread: "onboarding-0",
    workstream: "partners",
  },
  "This SSO rollout is for an external integration partner rather than general onboarding.",
);
const rename = suggest(
  "rename",
  {
    op: "rename",
    workstream: "research",
    name: "Customer Research",
  },
  "Naming the workstream Customer Research separates interview notes from technical spikes.",
);
const reparent = suggest(
  "move-workstream",
  {
    op: "move-workstream",
    workstream: "tools",
    parent: "dx",
  },
  "Tools covers local CLI and build utilities that belong under Developer Experience.",
);
const mobile = suggest(
  "mobile",
  {
    op: "rename",
    workstream: "mobile",
    name: "Mobile",
  },
  "Using the plain Mobile name matches the capitalization of neighboring workstreams.",
);
const retire = suggest(
  "retire",
  {
    op: "rename",
    workstream: "legacy",
    name: "Retired Tools",
  },
  "Retired Tools clarifies that these archived utilities are no longer maintained.",
);
const group = suggest(
  "group",
  {
    op: "group",
    name: "Reliability",
    description: "",
    parent: null,
    children: ["observability", "incidents"],
  },
  "Observability and Incident Response track the same operational reliability area.",
);

const splitWithArrivals: Suggestion = {
  ...split,
  id: "split-arrivals",
  delta: null,
  arrivals: [
    { id: "arrival-1", title: "Investigate webhook retry backlog" },
    { id: "arrival-2", title: "Draft quarterly escalation summary" },
  ],
};
const dependentMove: Suggestion = {
  id: "dependent-move",
  kind: "edit",
  summary: "Move Docs into Platform",
  reason:
    "Docs belongs inside the new Platform group once it is created by the earlier suggestion.",
  status: "pending",
  at: 0,
  decidedAt: null,
  problem: null,
  change: {
    op: "move-workstream",
    moves: [
      {
        from: [{ name: "Docs", created: false }],
        to: [
          { name: "Platform", created: true },
          { name: "Docs", created: false },
        ],
        threads: [],
        carried: 4,
      },
    ],
  },
  delta: null,
  headline: "Move Docs into Platform",
  traceId: null,
  arrivals: [],
};

const outdatedEdit: Suggestion = {
  ...rename,
  id: "outdated-edit",
  problem: "That workstream now holds threads beside its group.",
  delta: null,
};

/** A feed and RPC that decide like the server: a decision changes the state. */
function useFakeFeed(initial: Suggestion[]): { feed: Feed; rpc: Rpc } {
  const [state, setState] = useState<SuggestionsStateWire>({
    suggestions: initial,
    running: false,
    lastRunAt: null,
    error: null,
  });
  return useMemo(() => {
    let current = state;
    const set = (status: Suggestion["status"], ids: readonly string[]) => {
      current = {
        ...current,
        suggestions: current.suggestions.map((s) =>
          ids.includes(s.id) ? { ...s, status } : s,
        ),
      };
      setState(current);
      return current;
    };
    const rpc = {
      call: async (method: string, input: unknown) => {
        if (method === "suggestions") return { state: current };
        if (method === "suggestionsDecide") {
          const { ids, decision } = input as {
            ids: string[];
            decision: "accept" | "decline";
          };
          return {
            applied: ids,
            failed: [],
            entries: Object.fromEntries(ids.map((id) => [id, `entry-${id}`])),
            state: set(decision === "accept" ? "accepted" : "declined", ids),
          };
        }
        if (method === "suggestionsReopen")
          return { state: set("pending", [(input as { id: string }).id]) };
        if (method === "suggestionsReviewing") return {};
        throw new Error(`The gallery has no ${method}`);
      },
    } as unknown as Rpc;
    const feed: Feed = {
      state: current,
      setState: (next) => {
        current =
          (typeof next === "function" ? next(current) : next) ?? current;
        setState(current);
      },
      loadError: false,
      read: async () => {},
      refresh: () => {},
    };
    return { feed, rpc };
    // The fake server keeps its own state; the view follows it.
  }, [state]);
}

/**
 * The modal's frame at rest in the page, since the real one is portaled. The
 * desktop layout needs about 860px, the narrowest window that shows it beside
 * BB's sidebar, so a narrower stage scrolls it sideways rather than squeezing
 * the detail pane.
 */
function Frame({
  suggestions,
  compact = false,
}: {
  suggestions: Suggestion[];
  compact?: boolean;
}) {
  const { feed, rpc } = useFakeFeed(suggestions);
  const modal = (
    <div
      style={
        compact
          ? { height: 640, width: 390, maxWidth: "100%" }
          : { height: 640, width: "100%", minWidth: 860, maxWidth: 1040 }
      }
      className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-sm"
    >
      <SuggestionsReview
        rpc={rpc}
        feed={feed}
        sidebar={sidebar}
        focusInitial={{ current: () => {} }}
        onClose={() => {}}
        onOpenOrganize={() => {}}
      />
    </div>
  );
  return (
    <CompactViewportOverrideProvider isCompactViewport={compact}>
      <Dialog open onOpenChange={() => {}}>
        {compact ? modal : <div className="overflow-x-auto pb-1">{modal}</div>}
      </Dialog>
    </CompactViewportOverrideProvider>
  );
}

const SOURCES = [
  "src/app/sidebar/SuggestionsReview.tsx",
  "src/app/sidebar/SuggestionMiniatures.tsx",
  "src/app/sidebar/suggestionMiniatures.ts",
];

const suggestionsSource = `import { SuggestionsReview } from "../src/app/sidebar/SuggestionsReview";

<Dialog open onOpenChange={close}>
  <SuggestionsReview
    rpc={rpc}
    feed={feed}
    sidebar={sidebar}
    focusInitial={focusInitial}
    onClose={close}
    onOpenOrganize={openOrganize}
  />
</Dialog>`;

function LiveSuggestionsModal({
  open,
  onOpenChange,
  suggestions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suggestions: Suggestion[];
}) {
  const { feed, rpc } = useFakeFeed(suggestions);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(82dvh,680px)] w-[min(94vw,1040px)] max-w-none flex-col gap-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        <SuggestionsReview
          rpc={rpc}
          feed={feed}
          sidebar={sidebar}
          focusInitial={{ current: () => {} }}
          onClose={() => onOpenChange(false)}
          onOpenOrganize={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function SuggestionsExample() {
  const [modalOpen, setModalOpen] = useState(false);
  const allSuggestions = [
    split,
    signIn,
    merge,
    group,
    rename,
    reparent,
    refile,
    retire,
    mobile,
  ];
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          label="Suggestions review"
          sources={SOURCES}
          source={suggestionsSource}
          controls={
            <ToolbarRow
              end={
                <ToolbarButton onClick={() => setModalOpen(true)}>
                  Open live modal…
                </ToolbarButton>
              }
            />
          }
        >
          <Variant label="Seven suggestions" hideLabel>
            <Frame suggestions={allSuggestions} />
          </Variant>
        </Stage>
        <LiveSuggestionsModal
          open={modalOpen}
          onOpenChange={setModalOpen}
          suggestions={allSuggestions}
        />
        <GalleryNotes>
          <p>
            Accept or Decline with A and D, step with J and K, and Undo with U.
            Each ribbon names its threads on hover or focus.
          </p>
        </GalleryNotes>
      </div>

      <Section
        title="One suggestion"
        description="A long split: one workstream into five, with a ribbon for each."
      >
        <Stage>
          <Variant label="One suggestion" hideLabel>
            <Frame suggestions={[split]} />
          </Variant>
        </Stage>
      </Section>

      <Section
        title="Move list"
        description="When a split gained threads since it was suggested, or an edit depends on a new group, review lists each planned move and arrival."
      >
        <Stage>
          <Variant label="Move list fallback" hideLabel>
            <Frame
              suggestions={[splitWithArrivals, dependentMove, outdatedEdit]}
            />
          </Variant>
        </Stage>
      </Section>

      <Section
        title="Compact viewport"
        description="On a phone the suggestion list becomes a drop-down."
      >
        <Stage>
          <Variant label="Compact viewport" hideLabel>
            <Frame suggestions={[merge, rename, group]} compact />
          </Variant>
        </Stage>
      </Section>
    </>
  );
}

export const suggestionsExample: GalleryExample = {
  id: "suggestions-review",
  title: "Suggestions review",
  group: "Components",
  fullWidth: true,
  description:
    "The modal the Workstreams count opens: each pending change as a sentence, and the sidebar now and after accepting it.",
  render: () => <SuggestionsExample />,
};
