import { useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { GalleryNotes, LiveExample, Variant, Variants } from "./ExampleFrame";
import { colorsExample } from "./examples/colors";
import { briefExample } from "./examples/briefs";
import { layoutExample } from "./examples/layout";
import { prApprovalExample } from "./examples/prApproval";
import { prReviewExample } from "./examples/prReview";
import { questionExample } from "./examples/questions";
import { recapExample } from "./examples/recaps";
import { settingsExample } from "./examples/settings";
import { overlaysExample } from "./examples/overlays";
import { suggestionsExample } from "./examples/suggestions";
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
  description: string;
  source: string;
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
    role: "Brief eyebrow",
    className: "ws-t-eyebrow",
    text: "PR review",
  },
  {
    role: "Brief headline",
    className: "ws-t-h1",
    text: "Migrated session cache invalidation to publish on commit",
  },
  {
    role: "Brief section",
    className: "ws-t-h2",
    text: "Audit findings",
  },
  {
    role: "Brief body",
    className: "ws-t-body",
    text: "Invalidation runs inside the post-commit hook so concurrent readers never observe pre-commit snapshots.",
  },
  {
    role: "Brief label",
    className: "ws-t-label",
    text: "Rollout",
  },
] as const;

function TypographyExample() {
  return (
    <LiveExample
      name="Type roles"
      sources={[
        "src/app/theme/tokens.css",
        "src/app/styles.css",
        "src/app/question/question-presentation.tsx",
      ]}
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
              <th scope="row" className="py-3 pr-4 text-xs font-medium">
                {item.role}
              </th>
              <td className="min-w-0 break-words py-3 pr-4">
                <span className={item.className}>{item.text}</span>
              </td>
              <td className="py-3 font-mono text-[11px] text-muted-foreground">
                {item.className.startsWith("ws-")
                  ? item.className
                  : "PROMPT_CLASS"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </LiveExample>
  );
}

const firstWorkstreamColor = allocateFamilyColor([]);
const workstreamColors = [
  firstWorkstreamColor,
  allocateFamilyColor([firstWorkstreamColor]),
];
const identityNames = ["Release tools", "Workstreams: Recaps"] as const;

const identitySamples = [
  { label: "Workstream hue, first workstream", tone: "accent", hue: 0 },
  { label: "Workstream hue, second workstream", tone: "accent", hue: 1 },
  { label: "Neutral", tone: "neutral", hue: 0 },
] as const;

function IdentityExample() {
  return (
    <LiveExample
      name="Icon and name"
      sources={["src/app/WorkstreamIcon.tsx", "src/app/WorkstreamName.tsx"]}
    >
      <Variants>
        {identitySamples.map(({ label, tone, hue }) => (
          <Variant key={label} label={label}>
            <div
              className="min-w-0 space-y-3 py-2"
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
    </LiveExample>
  );
}

function ControlsExample() {
  const [name, setName] = useState("Release summary");
  const [density, setDensity] = useState<"compact" | "full">("compact");
  const [status, setStatus] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <LiveExample
        name="Buttons and fields"
        sources={[
          "components/ui/button.tsx",
          "components/ui/input.tsx",
          "components/ui/select.tsx",
        ]}
      >
        <Variants minWidth="14rem">
          <Variant label="Button, default">
            <div>
              <Button
                type="button"
                onClick={() =>
                  setStatus(
                    `Previewing ${name || "Untitled"} in ${density} layout`,
                  )
                }
              >
                Preview
              </Button>
            </div>
          </Variant>
          <Variant label="Button, outline">
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setName("Release summary");
                  setDensity("compact");
                  setStatus("Controls reset");
                }}
              >
                Reset
              </Button>
            </div>
          </Variant>
          <Variant label="Button, ghost">
            <div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setStatus("Draft discarded")}
              >
                Discard
              </Button>
            </div>
          </Variant>
          <Variant label="Button, disabled">
            <div>
              <Button type="button" variant="outline" disabled>
                Unavailable
              </Button>
            </div>
          </Variant>
          <Variant label="Input" note="Edit the name used by Preview.">
            <Input
              aria-label="Example name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Variant>
          <Variant
            label="Input, invalid"
            note="Marked aria-invalid; the red border is added by the caller."
          >
            <Input
              aria-label="Invalid example"
              aria-invalid
              className="border-destructive"
              value=""
              readOnly
            />
          </Variant>
          <Variant label="Input, disabled">
            <Input
              aria-label="Disabled example"
              value="Release summary"
              disabled
            />
          </Variant>
          <Variant label="Select" note="Choose the layout used by Preview.">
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
          </Variant>
          <Variant label="Select, disabled">
            <Select value="compact" disabled>
              <SelectTrigger
                aria-label="Disabled layout"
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
      </LiveExample>
      {status && (
        <GalleryNotes>
          <p role="status">{status}</p>
        </GalleryNotes>
      )}
    </div>
  );
}

export const examples: GalleryExample[] = [
  colorsExample,
  {
    id: "typography",
    title: "Type roles",
    group: "Foundations",
    description: "Sidebar, question, and Turn Brief text styles.",
    source: `import { PROMPT_CLASS } from "../src/app/question/question-presentation";\n\n<span className="ws-text-section">Workstreams</span>\n<span className="ws-text-workstream">Release tools</span>\n<span className="ws-text-category">Ready to review</span>\n<span className="ws-text-thread">Check the release notes</span>\n<div className={PROMPT_CLASS}>Which layout should we use?</div>`,
    render: () => <TypographyExample />,
  },
  layoutExample,
  {
    id: "work-identity",
    title: "Work identity",
    group: "Components",
    description: "The shared icon and name, with workstream hues.",
    source: `import { WorkstreamIcon } from "../src/app/WorkstreamIcon";\nimport { WorkstreamName } from "../src/app/WorkstreamName";\nimport { allocateFamilyColor, workstreamColorStyle } from "../src/domain/workstreamColor";\n\n<div style={workstreamColorStyle(allocateFamilyColor([]))}>\n  <WorkstreamIcon />\n  <WorkstreamName name="Workstreams: Recaps" accent />\n</div>`,
    render: () => <IdentityExample />,
  },
  ...primitiveExamples,
  settingsExample,
  overlaysExample,
  suggestionsExample,
  recapExample,
  briefExample,
  prApprovalExample,
  prReviewExample,
  questionExample,
  {
    id: "bb-controls",
    title: "BB controls",
    group: "Components",
    description: "Buttons, input, and select.",
    source: `import { Button } from "../components/ui/button";\nimport { Input } from "../components/ui/input";\nimport { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../components/ui/select";\n\n<Input value={name} onChange={(event) => setName(event.target.value)} />\n<Select value={layout} onValueChange={setLayout}>\n  <SelectTrigger aria-label="Example layout"><SelectValue /></SelectTrigger>\n  <SelectContent>\n    <SelectItem value="compact">Compact</SelectItem>\n    <SelectItem value="full">Full</SelectItem>\n  </SelectContent>\n</Select>\n<Button onClick={preview}>Preview</Button>\n<Button variant="outline" onClick={reset}>Reset</Button>\n<Button variant="ghost" onClick={discard}>Discard</Button>\n<Button variant="outline" disabled>Unavailable</Button>`,
    render: () => <ControlsExample />,
  },
];
