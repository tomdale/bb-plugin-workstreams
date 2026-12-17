import { useState } from "react";
import {
  ComboboxPicker,
  FieldGroup,
  FieldList,
  FieldRow,
  SegmentedControl,
  Stepper,
  Switch,
} from "../../src/app/primitives";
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

type Layout = "normal" | "compact" | "stacked";

const projectOptions = [
  {
    value: "workstreams",
    label: "Workstreams",
    description: "Plugin UI and organization",
  },
  {
    value: "release-tools",
    label: "Release tools",
    description: "Release notes and packaging",
  },
  {
    value: "documentation",
    label: "Documentation",
    description: "Guides and API reference",
  },
];
const timestampOptions = [
  { value: "show", label: "Always" },
  { value: "hover", label: "On hover" },
  { value: "hide", label: "Never" },
] as const;

const layouts = [
  { value: "compact", label: "Compact" },
  { value: "normal", label: "Normal" },
  { value: "stacked", label: "Stacked" },
] as const satisfies readonly { value: Layout; label: string }[];

const settingsSource = `import { useState } from "react";
import { ComboboxPicker, FieldGroup, FieldList, FieldRow, SegmentedControl, Stepper, Switch } from "../src/app/primitives";

const [recent, setRecent] = useState(true);
const [limit, setLimit] = useState(5);
const [timestamp, setTimestamp] = useState("hover");
const [project, setProject] = useState("workstreams");

<FieldGroup title="Sections">
  <FieldList compact>
    <FieldRow density="compact" label="Recents"
      accessory={<div inert={!recent}>
        <Stepper size="sm" label="threads shown" value={limit}
          min={1} max={10} disabled={!recent} onChange={setLimit} />
      </div>}
      control={<Switch size="sm" label="Recents"
        checked={recent} onChange={setRecent} />} />
  </FieldList>
</FieldGroup>
<FieldGroup title="Details">
  <FieldList>
    <FieldRow label="Timestamp" stacked
      control={<SegmentedControl label="Timestamp" value={timestamp}
        options={[
          { value: "show", label: "Always" },
          { value: "hover", label: "On hover" },
          { value: "hide", label: "Never" },
        ]}
        onChange={setTimestamp} />} />
    <FieldRow label="Home project" stacked
      control={<ComboboxPicker label="Home project" value={project}
        options={projects} className="w-full" onChange={setProject} />} />
  </FieldList>
</FieldGroup>`;

function SettingsExample() {
  const [recent, setRecent] = useState(true);
  const [upNext, setUpNext] = useState(true);
  const [limit, setLimit] = useState(5);
  const [timestamp, setTimestamp] = useState<"show" | "hover" | "hide">(
    "hover",
  );
  const [project, setProject] = useState("workstreams");
  const [layout, setLayout] = useState<Layout>("compact");
  const [disabled, setDisabled] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));
  const updateLimit = (value: number) => {
    setLimit(value);
    record(`Recents: ${value} threads`);
  };
  // The variants share one set of values, so a change in one shows in all.
  const specimen = (layout: Layout, disabled = false) => {
    const compact = layout === "compact";
    const size = compact ? "sm" : "md";
    const recentSwitch = (
      <Switch
        label="Recents"
        size={size}
        checked={recent}
        disabled={disabled}
        onChange={(value) => {
          setRecent(value);
          record(`Recents ${value ? "shown" : "hidden"}`);
        }}
      />
    );
    const count = (
      <div inert={disabled || !recent}>
        <Stepper
          label="threads shown"
          value={limit}
          min={1}
          max={10}
          size={size}
          disabled={disabled || !recent}
          onChange={updateLimit}
        />
      </div>
    );
    const upNextSwitch = (
      <Switch
        label="Up Next"
        size={size}
        checked={upNext}
        disabled={disabled}
        onChange={(value) => {
          setUpNext(value);
          record(`Up Next ${value ? "shown" : "hidden"}`);
        }}
      />
    );
    return (
      <div
        inert={disabled}
        className={disabled ? "space-y-4 opacity-50" : "space-y-4"}
      >
        <FieldGroup title="Sections">
          {" "}
          {/* slop-ok: 1 Preserve the demonstrated settings component’s own grouping */}
          <FieldList compact={compact}>
            {compact ? (
              <>
                <FieldRow
                  density="compact"
                  label="Up Next"
                  control={upNextSwitch}
                />
                <FieldRow
                  density="compact"
                  label="Recents"
                  accessory={count}
                  control={recentSwitch}
                />
              </>
            ) : (
              <>
                <FieldRow
                  label="Up Next"
                  description="Threads most worth your attention." // slop-ok: 1 Preserve the demonstrated settings row’s own description
                  stacked={layout === "stacked"}
                  control={upNextSwitch}
                />
                <FieldRow
                  label="Recents"
                  description="Show recently active threads." // slop-ok: 1 Preserve the demonstrated settings row’s own description
                  stacked={layout === "stacked"}
                  control={
                    <div className="flex flex-wrap items-center gap-3">
                      {count}
                      {recentSwitch}
                    </div>
                  }
                />
              </>
            )}
          </FieldList>
        </FieldGroup>
        <FieldGroup title="Details">
          {" "}
          {/* slop-ok: 1 Preserve the demonstrated settings component’s own grouping */}
          <FieldList compact={compact}>
            <FieldRow
              label="Timestamp"
              stacked
              control={
                <SegmentedControl
                  label="Timestamp"
                  value={timestamp}
                  options={timestampOptions}
                  onChange={(value) => {
                    setTimestamp(value);
                    record(
                      `Timestamp: ${timestampOptions.find((option) => option.value === value)?.label}`,
                    );
                  }}
                />
              }
            />
            <FieldRow
              label="Home project"
              stacked
              control={
                <ComboboxPicker
                  label="Home project"
                  value={project}
                  options={projectOptions}
                  disabled={disabled}
                  className="w-full"
                  onChange={(value) => {
                    setProject(value);
                    record(
                      `Home project: ${projectOptions.find((option) => option.value === value)?.label}`,
                    );
                  }}
                />
              }
            />
          </FieldList>
        </FieldGroup>
      </div>
    );
  };
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Settings rows"
          sources={[
            "src/app/primitives/FieldLayout.tsx",
            "src/app/primitives/Switch.tsx",
            "src/app/primitives/Stepper.tsx",
            "src/app/primitives/SegmentedControl.tsx",
            "src/app/primitives/ComboboxPicker.tsx",
          ]}
          source={settingsSource}
          controls={
            <ToolbarRow
              end={
                <>
                  <ToolbarButton
                    disabled={disabled || !recent}
                    onClick={() => updateLimit(1)}
                  >
                    Set minimum to 1
                  </ToolbarButton>
                  <ToolbarButton
                    disabled={disabled || !recent}
                    onClick={() => updateLimit(10)}
                  >
                    Set maximum to 10
                  </ToolbarButton>
                </>
              }
            >
              <Segmented
                showLabel
                label="Layout"
                value={layout}
                onChange={setLayout}
                options={layouts}
              />
              <Toggle
                label="Disabled"
                checked={disabled}
                onChange={setDisabled}
              />
            </ToolbarRow>
          }
        >
          <div className="w-[480px] max-w-full">
            {specimen(layout, disabled)}
          </div>
        </Stage>
        <GalleryActivity entries={log} />
      </div>

      <Section title="Layouts and states">
        <Stage flush>
          <Variants minWidth="18rem">
            {layouts.map(({ value, label }) => (
              <Variant key={value} label={label}>
                {specimen(value)}
              </Variant>
            ))}
            <Variant label="Disabled">{specimen("normal", true)}</Variant>
          </Variants>
        </Stage>
      </Section>
    </>
  );
}

export const settingsExample: GalleryExample = {
  id: "settings",
  title: "Settings",
  group: "Components",
  description: "Rows, switches, steppers, segmented choices, and a picker.",
  render: () => <SettingsExample />,
};
