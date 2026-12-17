import { useState, type ReactNode } from "react";
import {
  RecapCardPreview,
  type AgentView,
} from "../../src/app/composer/RecapCard";
import type { Recap } from "../../src/domain/recap";
import {
  RECAP_LAYOUT_OPTIONS,
  type RecapLayout,
} from "../../src/domain/recapPrefs";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  Toggle,
  ToolbarButton,
  ToolbarRow,
  Variant,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const recapBase = {
  id: "gallery-recap",
  turnId: "gallery-turn",
  at: 0,
  links: [],
  next: [],
  review: [],
  latest: [],
} satisfies Omit<Recap, "state" | "headline">;

const recaps: Record<Recap["state"], Recap> = {
  complete: {
    ...recapBase,
    state: "complete",
    headline: "Added the compact release summary",
    latest: [
      "Long filenames wrap inside the available width",
      {
        text: "Release notes include keyboard review steps",
        detail: "Review covers the footer actions",
      },
    ],
    next: [
      { title: "Review the copy", message: "Review the release summary copy" },
    ],
  },
  waiting: {
    ...recapBase,
    state: "waiting",
    headline: "Waiting for the release checks",
    waitingAgents: [
      { threadId: "gallery-agent", task: "Check the narrow layout" },
    ],
  },
  blocked: {
    ...recapBase,
    state: "blocked",
    headline: "Blocked on the missing release token",
    latest: ["The release script stops at the registry login"],
    unblock: [
      {
        text: "Add RELEASE_TOKEN to the environment",
        detail: "Then reply here and the release continues",
      },
    ],
    next: [{ title: "Try again", message: "Retry the release now" }],
  },
};

type Preset =
  | "summary"
  | "review"
  | "goal-only"
  | "long"
  | "artifacts"
  | "hashes"
  | "next"
  | "agents";
type AgentState = "all" | AgentView["tone"];

const agentStates = [
  { value: "running", label: "Running", title: "Layout checks" },
  { value: "done", label: "Finished", title: "Keyboard review" },
  { value: "input", label: "Needs input", title: "Release scope" },
  { value: "error", label: "Errored", title: "Build checks" },
  { value: "unknown", label: "Unavailable", title: "Report review" },
] as const;

function agentFixtures(state: AgentState) {
  const selected = agentStates.filter(
    (agent) => state === "all" || agent.value === state,
  );
  const agents: Record<string, AgentView> = {};
  const waitingAgents = selected.map((agent) => {
    const threadId = `gallery-agent-${agent.value}`;
    agents[threadId] = {
      title: agent.value === "unknown" ? null : agent.title,
      href: null,
      tone: agent.value,
      label: agent.label,
    };
    return { threadId, task: `Check ${agent.title.toLowerCase()}` };
  });
  return { agents, waitingAgents };
}

function recapFor(
  preset: Preset,
  state: Recap["state"],
  waitingAgents: NonNullable<Recap["waitingAgents"]>,
): Recap {
  const recap = recaps[state];
  switch (preset) {
    case "review":
      return {
        ...recapBase,
        state: "complete",
        headline: "Prepared the release summary for review",
        latest: ["The summary covers the receipt and discount changes"],
        review: [
          {
            text: "Review the package list and migration instructions",
            detail: "Confirm that each renamed option includes its replacement",
          },
          "Approve the release scope before publishing",
        ],
        next: [
          {
            title: "Inspect the summary",
            message: "Inspect the release summary",
          },
        ],
      };
    case "goal-only":
      return {
        ...recapBase,
        state,
        headline:
          state === "waiting"
            ? "Waiting for the release report"
            : "The release summary fits in a narrow pane",
      };
    case "long":
      return {
        ...recap,
        headline:
          state === "waiting"
            ? "Waiting for the release summary and narrow-pane review"
            : "Prepared the release summary and its supporting review instructions",
        latest: [
          {
            text: "Release instructions include the publishing checklist",
            detail:
              "The checklist covers version numbers, package publishing, and release notes",
          },
          {
            text: "Long package paths remain part of the report",
            detail:
              "`packages/release-tools/src/reports/quarterly-release-summary.tsx` contains the summary",
          },
          {
            text: "Release notes separate package changes from migration instructions",
            detail:
              "Migration instructions cover renamed options and removed configuration fields",
          },
        ],
        review: [
          {
            text: "Review the release scope and supporting details",
            detail:
              "Confirm that the receipt and discount changes ship together",
          },
          {
            text: "Compare the package changes with the migration instructions",
            detail:
              "Each renamed option should include its replacement and a configuration example",
          },
          {
            text: "Compare the release notes with the package versions",
            detail:
              "The package list should include both checkout and shared components",
          },
        ],
      };
    case "artifacts":
      return {
        ...recapFor("review", "complete", waitingAgents),
        links: [
          {
            title: "Design system",
            location:
              "https://github.com/tomdale/bb-plugin-workstreams/blob/main/docs/design-system.md",
          },
          {
            title: "Narrow layout screenshot",
            location: "/reports/screenshots/release-summary-narrow.png",
          },
          {
            title: "Package report with a long filename",
            location:
              "/reports/packages/release-tools/quarterly-release-summary-review.md",
          },
        ],
      };
    case "hashes":
      return {
        ...recap,
        headline:
          state === "waiting"
            ? "Waiting for commit review"
            : "Prepared commits for the release summary",
        latest: [
          "Context and details: c90f6a4be27432c637dffac40e4ea496b5023827",
          {
            text: "Comparison and recommendation: 4564b3bb01eea2023ed9301d76a52b24e4569d9c",
            detail:
              "Notes cover the release checklist and migration instructions",
          },
        ],
        review: [
          "Read the layout at c90f6a4be27432c637dffac40e4ea496b5023827",
          "Compare the supporting notes and their qualifications",
        ],
      };
    case "next":
      return {
        ...recapFor("review", "complete", waitingAgents),
        next: [
          {
            title: "Review the summary",
            message: "Review the release summary copy and its qualifications",
            description:
              "Read the result before choosing the next release step",
          },
          {
            title: "Inspect narrow layout",
            message: "Inspect the summary in a narrow pane",
            description:
              "Check paths, artifact labels, and review instructions",
          },
          "Prepare a release checklist",
        ],
      };
    case "agents":
      return { ...recap, waitingAgents };
    default:
      return recap;
  }
}

type LeadState = "review" | Recap["state"];

const leadStates: readonly { value: LeadState; label: string }[] = [
  { value: "review", label: "Ready for review" },
  { value: "complete", label: "Complete" },
  { value: "waiting", label: "Waiting" },
  { value: "blocked", label: "Blocked" },
];

const fixtures = agentFixtures("all");
const agents: Record<string, AgentView> = {
  ...fixtures.agents,
  "gallery-agent": {
    title: "Layout checks",
    href: null,
    tone: "running",
    label: "Running",
  },
};

function recapForLead(state: LeadState) {
  return state === "review"
    ? recapFor("review", "complete", fixtures.waitingAgents)
    : recapFor("summary", state, fixtures.waitingAgents);
}

function RecapSpecimen({
  preset,
  state,
  layout = "full",
  archive = false,
  onAction,
}: {
  preset: Preset;
  state: Recap["state"];
  layout?: RecapLayout;
  archive?: boolean;
  onAction?: (message: string) => void;
}) {
  return (
    <RecapFrame>
      <RecapCardPreview
        recap={recapFor(preset, state, fixtures.waitingAgents)}
        layout={layout}
        showArchive={archive}
        agents={agents}
        onSend={onAction ? (action) => onAction(`Sent: ${action}`) : undefined}
        onCompose={
          onAction
            ? (action) => onAction(`Loaded in composer: ${action}`)
            : undefined
        }
        onDismiss={onAction ? () => onAction("Dismissed recap") : undefined}
        onArchive={onAction ? () => onAction("Archived thread") : undefined}
      />
    </RecapFrame>
  );
}

/**
 * Clips sideways like BB's timeline does: the card measures its next actions
 * in an invisible row that is wider than the card.
 */
function RecapFrame({
  maxWidth,
  children,
}: {
  maxWidth?: number;
  children: ReactNode;
}) {
  return (
    <div
      className="gallery-trim"
      style={{
        width: maxWidth ?? "100%",
        maxWidth: "100%",
        minWidth: 0,
        overflowX: "clip",
      }}
    >
      {children}
    </div>
  );
}

const source = `import { RecapCardPreview } from "../../src/app/composer/RecapCard";
import type { Recap } from "../../src/domain/recap";

const recap: Recap = ${JSON.stringify(recapFor("hashes", "complete", []), null, 2)};

<RecapCardPreview recap={recap} layout="full" showArchive={false} />

<RecapCardPreview layout="full"
  recap={{ ...recap, state: "waiting", waitingAgents: [
    { threadId: "gallery-agent", task: "Check the narrow layout" },
  ] }}
  agents={{ "gallery-agent": {
    title: "Layout checks", href: null, tone: "running", label: "Running",
  } }} />`;

function RecapPage() {
  const [state, setState] = useState<LeadState>("review");
  const [layout, setLayout] = useState<RecapLayout>("full");
  const [archive, setArchive] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [variantLog, setVariantLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));
  const recordVariant = (message: string) =>
    setVariantLog((items) => [message, ...items].slice(0, 5));
  const [full, compact] = RECAP_LAYOUT_OPTIONS;
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Recap card"
          sources={["src/app/composer/RecapCard.tsx"]}
          source={source}
          controls={
            <ToolbarRow
              end={
                dismissed ? (
                  <ToolbarButton
                    onClick={() => {
                      setDismissed(false);
                      record("Restored recap");
                    }}
                  >
                    Restore recap
                  </ToolbarButton>
                ) : undefined
              }
            >
              <Segmented
                showLabel
                label="State"
                value={state}
                onChange={(next) => {
                  setState(next);
                  setDismissed(false);
                }}
                options={leadStates}
              />
              <Segmented
                showLabel
                label="Layout"
                value={layout}
                onChange={setLayout}
                options={RECAP_LAYOUT_OPTIONS}
              />
              <Toggle
                label="Archive button"
                checked={archive}
                onChange={setArchive}
              />
            </ToolbarRow>
          }
        >
          <RecapFrame maxWidth={720}>
            {dismissed ? (
              <p className="m-0 py-4 text-center text-xs text-muted-foreground">
                Recap dismissed. Use Restore recap in the toolbar to bring it
                back.
              </p>
            ) : (
              <RecapCardPreview
                recap={recapForLead(state)}
                layout={layout}
                showArchive={archive}
                agents={agents}
                onSend={(action) => record(`Sent: ${action}`)}
                onCompose={(action) => record(`Loaded in composer: ${action}`)}
                onDismiss={() => {
                  setDismissed(true);
                  record("Dismissed recap");
                }}
                onArchive={() => record("Archived thread")}
              />
            )}
          </RecapFrame>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section title="States">
        <Stage flush>
          <Variants minWidth="20rem">
            <Variant label="Ready for review">
              <RecapSpecimen
                preset="review"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Complete">
              <RecapSpecimen
                preset="summary"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Waiting">
              <RecapSpecimen
                preset="summary"
                state="waiting"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Blocked">
              <RecapSpecimen
                preset="summary"
                state="blocked"
                onAction={recordVariant}
              />
            </Variant>
          </Variants>
        </Stage>
        <GalleryActivity entries={variantLog} />
      </Section>

      <Section title="Layouts">
        <Stage flush>
          <Variants minWidth="20rem">
            <Variant label={full!.label} note={full!.description}>
              <RecapSpecimen
                preset="review"
                state="complete"
                layout="full"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label={compact!.label} note={compact!.description}>
              <RecapSpecimen
                preset="review"
                state="complete"
                layout="minimal"
                onAction={recordVariant}
              />
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section title="Content">
        <Stage flush>
          <Variants minWidth="20rem">
            <Variant label="Goal only">
              <RecapSpecimen
                preset="goal-only"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Long results and review">
              <RecapSpecimen
                preset="long"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Artifacts and file locations">
              <RecapSpecimen
                preset="artifacts"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Commit hashes">
              <RecapSpecimen
                preset="hashes"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section title="Actions and agents">
        <Stage flush>
          <Variants minWidth="20rem">
            <Variant label="Multiple next actions">
              <RecapSpecimen
                preset="next"
                state="complete"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Awaited agent states">
              <RecapSpecimen
                preset="agents"
                state="waiting"
                onAction={recordVariant}
              />
            </Variant>
            <Variant label="Archive button">
              <RecapSpecimen
                preset="review"
                state="complete"
                archive
                onAction={recordVariant}
              />
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </>
  );
}

export const recapExample: GalleryExample = {
  id: "recap-card",
  title: "Recap card",
  group: "Components",
  description:
    "Results, review steps, artifacts, next actions, and awaited agents.",
  render: () => <RecapPage />,
};
