import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  GalleryActivity,
  Section,
  Stage,
  Variant,
  Variants,
} from "./ExampleFrame";
import { arrivalCrownExample } from "./examples/arrivalCrown";
import { colorsExample } from "./examples/colors";
import { composerBannersExample } from "./examples/composerBanners";
import { enhancedResponseExample } from "./examples/enhanced-responses";
import { hoverCardsExample } from "./examples/hoverCards";
import { layoutExample } from "./examples/layout";
import { prApprovalExample } from "./examples/prApproval";
import { prReviewExample } from "./examples/prReview";
import { queueHomeExample } from "./examples/queueHome";
import { reviewTriageExample } from "./examples/reviewTriage";
import { questionExample } from "./examples/questions";
import { recapExample } from "./examples/recaps";
import { settingsExample } from "./examples/settings";
import { sidebarExample } from "./examples/sidebar";
import { overlaysExample } from "./examples/overlays";
import { suggestionsExample } from "./examples/suggestions";
import { threadContextExample } from "./examples/threadContext";
import { primitiveExamples } from "./examples/primitives";
import { WorkstreamIcon } from "../src/app/WorkstreamIcon";
import { WorkstreamName } from "../src/app/WorkstreamName";
import { PROMPT_CLASS } from "../src/app/question/question-presentation";
import {
  allocateFamilyColor,
  workstreamColorStyle,
} from "../src/domain/workstreamColor";

export interface GalleryExample {
  id: string;
  title: string;
  group: "Foundations" | "Components" | "Primitives";
  /** One sentence under the page title. */
  description: string;
  /**
   * Gives the page's stages the column "On this page" would take, for
   * specimens such as a desktop modal that need the room.
   */
  fullWidth?: boolean;
  /** The page body; its lead `Stage` carries the page's example code. */
  render: () => ReactNode;
}

const typeRoles = [
  {
    role: "Sidebar section",
    className: "ws-text-section",
    text: "Workstreams",
  },
  {
    role: "Workstream",
    className: "ws-text-workstream",
    text: "Release tools",
  },
  { role: "Category", className: "ws-text-category", text: "Ready to review" },
  {
    role: "Thread",
    className: "ws-text-thread",
    text: "Check the release notes",
  },
  {
    role: "Question prompt",
    className: PROMPT_CLASS,
    text: "Which layout should we use?",
  },
  {
    role: "Enhanced response eyebrow",
    className: "ws-t-eyebrow",
    text: "PR review",
  },
  {
    role: "Enhanced response headline",
    className: "ws-t-h1",
    text: "Migrated session cache invalidation to publish on commit",
  },
  {
    role: "Enhanced response section",
    className: "ws-t-h2",
    text: "Audit findings",
  },
  {
    role: "Enhanced response body",
    className: "ws-t-body",
    text: "Invalidation runs inside the post-commit hook so concurrent readers never observe pre-commit snapshots.",
  },
  {
    role: "Enhanced response label",
    className: "ws-t-label",
    text: "Rollout",
  },
] as const;

const typographySource = `import { PROMPT_CLASS } from "../src/app/question/question-presentation";

<span className="ws-text-section">Workstreams</span>
<span className="ws-text-workstream">Release tools</span>
<span className="ws-text-category">Ready to review</span>
<span className="ws-text-thread">Check the release notes</span>
<div className={PROMPT_CLASS}>Which layout should we use?</div>
<p className="ws-t-eyebrow">PR review</p>
<h1 className="ws-t-h1">Migrated session cache invalidation</h1>`;

function TypographyExample() {
  return (
    <div className="gallery-section">
      <Stage
        size="lg"
        label="Type roles"
        sources={[
          "src/app/theme/tokens.css",
          "src/app/styles.css",
          "src/app/question/question-presentation.tsx",
        ]}
        source={typographySource}
      >
        <table className="w-full min-w-0 border-collapse text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 pr-4 font-medium">
                Role
              </th>
              <th scope="col" className="pb-2 pr-4 font-medium">
                Sample
              </th>
              <th scope="col" className="pb-2 font-medium">
                Class
              </th>
            </tr>
          </thead>
          <tbody>
            {typeRoles.map((item) => (
              <tr
                key={item.role}
                className="border-t border-border align-baseline"
              >
                <th
                  scope="row"
                  className="py-3 pr-4 text-xs font-medium text-muted-foreground"
                >
                  {item.role}
                </th>
                <td className="min-w-0 break-words py-3 pr-4">
                  <span className={item.className}>{item.text}</span>
                </td>
                <td className="whitespace-nowrap py-3 font-mono text-[11px] text-muted-foreground">
                  {item.className.startsWith("ws-")
                    ? item.className
                    : "PROMPT_CLASS"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Stage>
    </div>
  );
}

const firstWorkstreamColor = allocateFamilyColor([]);
const workstreamColors = [
  firstWorkstreamColor,
  allocateFamilyColor([firstWorkstreamColor]),
];
const identityNames = ["Release tools", "Workstreams: Recaps"] as const;

const identitySamples = [
  { label: "First workstream hue", tone: "accent", hue: 0 },
  { label: "Second workstream hue", tone: "accent", hue: 1 },
  { label: "Neutral", tone: "neutral", hue: 0 },
] as const;

const identitySource = `import { WorkstreamIcon } from "../src/app/WorkstreamIcon";
import { WorkstreamName } from "../src/app/WorkstreamName";
import { allocateFamilyColor, workstreamColorStyle } from "../src/domain/workstreamColor";

<div style={workstreamColorStyle(allocateFamilyColor([]))}>
  <WorkstreamIcon />
  <WorkstreamName name="Workstreams: Recaps" accent />
</div>`;

function IdentityExample() {
  return (
    <div className="gallery-section">
      <Stage
        size="lg"
        label="Icon and name"
        sources={["src/app/WorkstreamIcon.tsx", "src/app/WorkstreamName.tsx"]}
        source={identitySource}
      >
        <Variants minWidth="12rem">
          {identitySamples.map(({ label, tone, hue }) => (
            <Variant key={label} label={label}>
              <div
                className="min-w-0 space-y-3"
                style={
                  workstreamColorStyle(workstreamColors[hue]!) as CSSProperties
                }
              >
                {identityNames.map((name) => (
                  <div key={name} className="flex min-w-0 items-center gap-2">
                    <WorkstreamIcon />
                    <WorkstreamName name={name} accent={tone === "accent"} />
                  </div>
                ))}
              </div>
            </Variant>
          ))}
        </Variants>
      </Stage>
    </div>
  );
}

const controlsSource = `import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../components/ui/select";

<Input value={name} onChange={(event) => setName(event.target.value)} />
<Select value={layout} onValueChange={setLayout}>
  <SelectTrigger aria-label="Example layout"><SelectValue /></SelectTrigger>
  <SelectContent>
    <SelectItem value="compact">Compact</SelectItem>
    <SelectItem value="full">Full</SelectItem>
  </SelectContent>
</Select>
<div className="flex items-center gap-2">
  <Checkbox id="include-context" checked={includeContext} onCheckedChange={(next) => setIncludeContext(next === true)} />
  <label htmlFor="include-context" className="text-xs text-foreground">Include thread context</label>
</div>
<Button onClick={preview}>Preview</Button>
<Button variant="outline" onClick={reset}>Reset</Button>
<Button variant="ghost" onClick={discard}>Discard</Button>
<Button variant="outline" disabled>Unavailable</Button>`;

function ControlsExample() {
  const [name, setName] = useState("Release summary");
  const [density, setDensity] = useState<"compact" | "full">("compact");
  const [includeContext, setIncludeContext] = useState(true);
  const checkboxId = useId();
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Buttons, input, select, and checkbox"
          sources={[
            "components/ui/button.tsx",
            "components/ui/checkbox.tsx",
            "components/ui/input.tsx",
            "components/ui/select.tsx",
          ]}
          source={controlsSource}
        >
          <div className="flex w-full max-w-md min-w-0 flex-col gap-3">
            <Input
              aria-label="Example name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Select
              value={density}
              onValueChange={(next) => setDensity(next as typeof density)}
            >
              <SelectTrigger
                aria-label="Example layout"
                className="w-full text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="compact">Compact</SelectItem>
                <SelectItem value="full">Full</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              <Checkbox
                id={checkboxId}
                checked={includeContext}
                onCheckedChange={(next) => {
                  const checked = next === true;
                  setIncludeContext(checked);
                  record(
                    checked
                      ? "Thread context enabled"
                      : "Thread context disabled",
                  );
                }}
              />
              <label
                htmlFor={checkboxId}
                className="cursor-pointer text-xs text-foreground select-none"
              >
                Include thread context
              </label>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => record("Draft discarded")}
              >
                Discard
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setName("Release summary");
                  setDensity("compact");
                  setIncludeContext(true);
                  record("Controls reset");
                }}
              >
                Reset
              </Button>
              <Button
                type="button"
                onClick={() =>
                  record(
                    `Previewing ${name || "Untitled"} in ${density} layout`,
                  )
                }
              >
                Preview
              </Button>
            </div>
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section title="Buttons">
        <Stage>
          <Variants minWidth="8rem">
            <Variant label="Default">
              <div>
                <Button type="button">Preview</Button>
              </div>
            </Variant>
            <Variant label="Outline">
              <div>
                <Button type="button" variant="outline">
                  Reset
                </Button>
              </div>
            </Variant>
            <Variant label="Ghost">
              <div>
                <Button type="button" variant="ghost">
                  Discard
                </Button>
              </div>
            </Variant>
            <Variant label="Disabled">
              <div>
                <Button type="button" variant="outline" disabled>
                  Unavailable
                </Button>
              </div>
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section title="Fields">
        <Stage>
          <Variants minWidth="12rem">
            <Variant label="Default">
              <Input
                aria-label="Default field"
                defaultValue="Release summary"
              />
            </Variant>
            <Variant
              label="Invalid"
              note="The caller adds the red border beside aria-invalid."
            >
              <Input
                aria-label="Invalid field"
                aria-invalid
                className="border-destructive"
                value=""
                readOnly
              />
            </Variant>
            <Variant label="Disabled">
              <Input
                aria-label="Disabled field"
                value="Release summary"
                disabled
              />
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section title="Checkboxes">
        <Stage>
          <Variants minWidth="10rem">
            <Variant label="Checked">
              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label="Checked checkbox"
                  checked
                  onCheckedChange={() => undefined}
                />
                <span className="text-xs text-foreground">
                  Include thread context
                </span>
              </div>
            </Variant>
            <Variant label="Unchecked">
              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label="Unchecked checkbox"
                  checked={false}
                  onCheckedChange={() => undefined}
                />
                <span className="text-xs text-foreground">
                  Include thread context
                </span>
              </div>
            </Variant>
            <Variant label="Disabled">
              <div className="flex items-center gap-2">
                <Checkbox aria-label="Disabled checkbox" checked disabled />
                <span className="text-xs text-muted-foreground">
                  Include thread context
                </span>
              </div>
            </Variant>
          </Variants>
        </Stage>
      </Section>

      <Section title="Selects">
        <Stage>
          <Variants minWidth="12rem">
            <Variant label="Default">
              <Select defaultValue="full">
                <SelectTrigger
                  aria-label="Default select"
                  className="w-full text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="compact">Compact</SelectItem>
                  <SelectItem value="full">Full</SelectItem>
                </SelectContent>
              </Select>
            </Variant>
            <Variant label="Disabled">
              <Select value="compact" disabled>
                <SelectTrigger
                  aria-label="Disabled select"
                  className="w-full text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="compact">Compact</SelectItem>
                </SelectContent>
              </Select>
            </Variant>
          </Variants>
        </Stage>
      </Section>
    </>
  );
}

export const examples: GalleryExample[] = [
  colorsExample,
  {
    id: "typography",
    title: "Type roles",
    group: "Foundations",
    description: "Sidebar, question, and enhanced response text styles.",
    render: () => <TypographyExample />,
  },
  layoutExample,
  {
    id: "work-identity",
    title: "Work identity",
    group: "Components",
    description: "The shared icon and name, with workstream hues.",
    render: () => <IdentityExample />,
  },
  ...primitiveExamples,
  sidebarExample,
  hoverCardsExample,
  composerBannersExample,
  arrivalCrownExample,
  queueHomeExample,
  threadContextExample,
  settingsExample,
  overlaysExample,
  suggestionsExample,
  recapExample,
  enhancedResponseExample,
  prApprovalExample,
  prReviewExample,
  reviewTriageExample,
  questionExample,
  {
    id: "bb-controls",
    title: "BB controls",
    group: "Components",
    description: "Buttons, input, select, and checkbox.",
    render: () => <ControlsExample />,
  },
];
