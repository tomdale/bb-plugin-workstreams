import { useLayoutEffect, useState, type CSSProperties } from "react";
import { WorkstreamIcon } from "../../src/app/WorkstreamIcon";
import { WorkstreamName } from "../../src/app/WorkstreamName";
import { RecapCardPreview } from "../../src/app/composer/RecapCard";
import { usePrefsSelector } from "../../src/app/prefs";
import { QuestionForm } from "../../src/app/question/question-form";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";
import {
  COLOR_TOKENS,
  COLOR_TOKEN_LABEL,
  COLOR_TOKEN_VAR,
  DEFAULT_COLORS,
  THEME_COLORS,
  colorChoiceSchema,
  colorTokenCss,
  type ColorChoice,
  type ColorPrefs,
  type ColorToken,
  type ThemeColor,
} from "../../src/domain/colors";
import { installColorTokens } from "../../src/app/theme/colorTokens";
import {
  RECAP_STATE_LABEL,
  RECAP_STATES,
  type Recap,
} from "../../src/domain/recap";
import {
  WORKSTREAM_ACCENT_ROLES,
  allocateChildColor,
  allocateFamilyColor,
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../src/domain/workstreamColor";
import {
  GalleryActivity,
  GalleryNotes,
  Section,
  Segmented,
  Stage,
  TextKnob,
  Toggle,
  ToolbarButton,
  ToolbarRow,
  Variant,
  Variants,
  useGalleryMode,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const roles = [
  { suffix: "", label: "Solid", use: "Dots and bars" },
  { suffix: "-text", label: "Text", use: "Text on a page or card" },
  { suffix: "-strong", label: "Strong", use: "Fills and mid text" },
  { suffix: "-on-strong", label: "On strong", use: "Text on a strong fill" },
  { suffix: "-soft", label: "Soft", use: "Quiet text and pills" },
  { suffix: "-mark", label: "Mark", use: "Sidebar and Home glyphs" },
  { suffix: "-band", label: "Band", use: "Up Next block" },
  { suffix: "-border", label: "Border", use: "Card frame" },
  { suffix: "-surface", label: "Surface", use: "Translucent card tint" },
  { suffix: "-footer", label: "Footer", use: "Translucent footer tint" },
  { suffix: "-rule", label: "Rule", use: "Internal hairline" },
] as const;

const defaults: ColorPrefs = { ...DEFAULT_COLORS, vivid: true };
const firstFamily = allocateFamilyColor([]);
const families = [firstFamily, allocateFamilyColor([firstFamily])];
const themeOptions = (Object.keys(THEME_COLORS) as ThemeColor[]).map(
  (value) => ({
    value,
    label: THEME_COLORS[value].label,
  }),
);
const customOptions = [
  { value: "#f5f5f5", label: "Very light" },
  { value: "#101010", label: "Very dark" },
  { value: "#ff00ff", label: "Saturated" },
] as const;
const tokenOptions = COLOR_TOKENS.map((value) => ({
  value,
  label: COLOR_TOKEN_LABEL[value],
}));
const choiceOptions = [
  { value: "default", label: "Default" },
  { value: "theme", label: "BB theme" },
  { value: "custom", label: "Custom hex" },
] as const satisfies readonly { value: ColorChoice["kind"]; label: string }[];
const surfaceOptions = [
  { value: "page", label: "Page" },
  { value: "raised", label: "Raised" },
  { value: "recessed", label: "Recessed" },
] as const satisfies readonly { value: Surface; label: string }[];

type Surface = "page" | "raised" | "recessed";

export interface ColorsExampleProps {
  initialPrefs?: ColorPrefs;
  initialToken?: ColorToken;
}

function RoleSample({
  variable,
  suffix,
}: {
  variable: string;
  suffix: (typeof roles)[number]["suffix"];
}) {
  const color = `var(${variable}${suffix})`;
  const onStrong = suffix === "-on-strong" || suffix === "-strong";
  const text = suffix === "-text" || suffix === "-soft";
  return (
    <span
      aria-hidden="true"
      className="flex h-7 w-10 shrink-0 items-center justify-center overflow-hidden rounded-sm" // slop-ok: 2 Existing token swatch shape
      style={
        onStrong
          ? {
              background: `var(${variable}-strong)`,
              color: `var(${variable}-on-strong)`,
            }
          : text
            ? { color }
            : suffix === "-border"
              ? { border: `2px solid ${color}` }
              : suffix === "-rule"
                ? {
                    background: `linear-gradient(${color}, ${color}) center / 100% 1px no-repeat`, // slop-ok: 2 Existing single-color rule swatch
                  }
                : suffix === "-mark"
                  ? { color }
                  : { background: color }
      }
    >
      {onStrong || text ? "Aa" : suffix === "-mark" ? "✓" : null}
    </span>
  );
}

function workstreamSamples(family: WorkstreamColor) {
  const firstChild = allocateChildColor(family, [], [family]);
  const secondChild = allocateChildColor(
    family,
    [firstChild],
    [family, firstChild],
  );
  return [
    { name: "Release tools", color: family, relationship: "Group" },
    {
      name: "Release tools: Publishing",
      color: firstChild,
      relationship: "First child",
    },
    {
      name: "Release tools: Release notes",
      color: secondChild,
      relationship: "Second child",
    },
  ];
}

function recapFor(recapState: Recap["state"]): Recap {
  return {
    id: `gallery-colors-recap-${recapState}`,
    turnId: "gallery-local",
    at: 0,
    state: recapState,
    headline:
      recapState === "waiting"
        ? "Waiting for the release checks"
        : "Prepared the release notes",
    latest:
      recapState === "waiting"
        ? []
        : ["Release notes include the publishing checklist"],
    review: [],
    ...(recapState === "blocked"
      ? { unblock: ["Add the release token to the environment"] }
      : {}),
    links: [],
    next:
      recapState === "waiting"
        ? []
        : [
            {
              title: "Inspect the draft",
              message: "Inspect the release notes",
            },
          ],
  };
}

function WorkstreamTintSample({
  variable,
}: {
  variable: (typeof WORKSTREAM_ACCENT_ROLES)[number]["variable"];
}) {
  const isText =
    variable === "--ws-accent-strong" ||
    variable === "--ws-accent" ||
    variable === "--ws-accent-muted" ||
    variable === "--ws-accent-eyebrow";
  const isRule =
    variable === "--ws-accent-rule" || variable === "--ws-accent-hairline";
  const ruleHeight = variable === "--ws-accent-rule" ? "2px" : "1px";
  return (
    <span
      aria-hidden="true"
      className="flex h-7 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm" // slop-ok: 2 Existing token swatch shape
      style={
        isText
          ? { color: `var(${variable})` }
          : isRule
            ? {
                background: `linear-gradient(var(${variable}), var(${variable})) center / 100% ${ruleHeight} no-repeat`, // slop-ok: 2 Existing single-color rule swatch
              }
            : { background: `var(${variable})` }
      }
    >
      {isText ? "Aa" : null}
    </span>
  );
}

function Identity({ family }: { family: WorkstreamColor }) {
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {workstreamSamples(family).map((item) => (
          <div
            key={item.name}
            className="min-w-0"
            style={workstreamColorStyle(item.color) as CSSProperties}
          >
            <div className="flex min-w-0 items-center gap-2">
              <WorkstreamIcon />
              <WorkstreamName name={item.name} accent />
            </div>
            {item.relationship === "Second child" && (
              <p className="ws-text-category ws-category-label mt-1">Drafts</p>
            )}
          </div>
        ))}
      </div>
      <dl
        data-ws-accented=""
        data-ws-workstream-tints=""
        className="space-y-2 border-t border-border/60 pt-3 text-xs"
        style={workstreamColorStyle(family) as CSSProperties}
      >
        {WORKSTREAM_ACCENT_ROLES.map((role) => (
          <div key={role.variable} className="flex min-w-0 items-center gap-2">
            <WorkstreamTintSample variable={role.variable} />
            <div className="min-w-0">
              <dt>{role.label}</dt>
              <dd className="break-all font-mono text-[11px] text-muted-foreground">
                {role.variable}
              </dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Every state token's roles as one grid: a row per state, a column per role. */
function StateColorMatrix({ style }: { style: CSSProperties }) {
  return (
    <div className="w-full overflow-x-auto rounded-md p-3" style={style}>
      <table className="w-full min-w-[600px] border-collapse text-left text-xs">
        <thead>
          <tr>
            <th scope="col" className="pb-2 pr-3 font-medium">
              <span className="sr-only">State</span>
            </th>
            {roles.map((role) => (
              <th
                key={role.suffix}
                scope="col"
                className="px-1 pb-2 text-center text-[11px] font-medium leading-tight text-muted-foreground"
              >
                {role.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COLOR_TOKENS.map((item) => {
            const variable = COLOR_TOKEN_VAR[item];
            return (
              <tr key={item}>
                <th
                  scope="row"
                  className="whitespace-nowrap py-1.5 pr-3 text-[13px] font-medium"
                  style={{ color: `var(${variable}-text)` }}
                >
                  {COLOR_TOKEN_LABEL[item]}
                </th>
                {roles.map((role) => (
                  <td
                    key={role.suffix}
                    className="px-1 py-1.5"
                    title={`${variable}${role.suffix}`}
                  >
                    <div className="flex justify-center">
                      <RoleSample variable={variable} suffix={role.suffix} />
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const colorsSource = `import { useLayoutEffect } from "react";
import { DEFAULT_COLORS, type ColorPrefs } from "../../src/domain/colors";
import { installColorTokens } from "../../src/app/theme/colorTokens";
import { RecapCardPreview } from "../../src/app/composer/RecapCard";

const prefs: ColorPrefs = { ...DEFAULT_COLORS, vivid: true,
  needsInput: { kind: "custom", color: "#ff00ff" } };

useLayoutEffect(() => installColorTokens(prefs), [prefs]);
<span style={{ color: "var(--ws-needs-input-text)" }}>Needs input</span>
<RecapCardPreview recap={recap} layout="full" />`;

const COLORS_PREVIEW_ROOTS =
  '[data-bb-plugin="workstreams"] [data-ws-colors-preview], [data-bb-plugin-root]:not([data-bb-plugin]) [data-ws-colors-preview]';

function ColorsExampleInner({
  initialPrefs = defaults,
  initialToken = "needsInput",
  embedded,
  userColors,
}: ColorsExampleProps & {
  embedded: boolean;
  userColors?: ColorPrefs | null;
}) {
  const basePrefs = (embedded ? userColors : null) ?? initialPrefs;
  const [editedPrefs, setEditedPrefs] = useState<ColorPrefs | null>(null);
  const prefs = editedPrefs ?? basePrefs;
  const [token, setToken] = useState<ColorToken>(initialToken);
  const [editedHex, setEditedHex] = useState<string | null>(null);
  const [surface, setSurface] = useState<Surface>("page");
  const [answers, setAnswers] = useState<string[]>([]);
  const choice = prefs[token];
  const hex =
    editedHex ?? (choice.kind === "custom" ? choice.color : "#ff00ff");
  const parsedHex = colorChoiceSchema.safeParse({ kind: "custom", color: hex });
  useLayoutEffect(
    () =>
      installColorTokens(
        prefs,
        embedded ? { roots: COLORS_PREVIEW_ROOTS } : undefined,
      ),
    [embedded, prefs],
  );
  const sampleStyle: CSSProperties = {
    background:
      surface === "page"
        ? "var(--background)"
        : `var(--surface-${surface}-solid)`,
  };
  const setChoice = (next: ColorChoice) => {
    setEditedPrefs((current) => ({ ...(current ?? basePrefs), [token]: next }));
  };
  const record = (message: string) =>
    setAnswers((items) => [message, ...items].slice(0, 5));
  const content = (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          label="State colors"
          sources={["src/app/theme/tokens.css", "src/domain/colors.ts"]}
          source={colorsSource}
          controls={
            <>
              <ToolbarRow
                end={
                  <>
                    {embedded && userColors ? (
                      <ToolbarButton
                        onClick={() => {
                          setEditedPrefs(null);
                          setEditedHex(null);
                        }}
                      >
                        Use my settings
                      </ToolbarButton>
                    ) : null}
                    <ToolbarButton
                      onClick={() => {
                        setEditedPrefs({ ...defaults });
                        setEditedHex("#ff00ff");
                      }}
                    >
                      Reset colors
                    </ToolbarButton>
                  </>
                }
              >
                <Segmented<ColorToken>
                  showLabel
                  label="Edit token"
                  value={token}
                  options={tokenOptions}
                  onChange={(next) => {
                    setToken(next);
                    setEditedHex(null);
                  }}
                />
              </ToolbarRow>
              <ToolbarRow>
                <Segmented<ColorChoice["kind"]>
                  showLabel
                  label="Color choice"
                  value={choice.kind}
                  options={choiceOptions}
                  onChange={(kind) => {
                    if (kind === "default") setChoice({ kind });
                    else if (kind === "theme")
                      setChoice({ kind, color: "timeline-accent" });
                    else {
                      const color =
                        parsedHex.success && parsedHex.data.kind === "custom"
                          ? parsedHex.data.color
                          : "#ff00ff";
                      setEditedHex(color);
                      setChoice({ kind, color });
                    }
                  }}
                />
                {choice.kind === "theme" && (
                  <Segmented<ThemeColor>
                    showLabel
                    label="BB theme color"
                    value={choice.color}
                    options={themeOptions}
                    onChange={(color) => setChoice({ kind: "theme", color })}
                  />
                )}
                {choice.kind === "custom" && (
                  <>
                    <Segmented<string>
                      showLabel
                      label="Preset"
                      value={choice.color}
                      options={customOptions}
                      onChange={(color) => {
                        setEditedHex(color);
                        setChoice({ kind: "custom", color });
                      }}
                    />
                    <TextKnob
                      label="Hex"
                      value={hex}
                      invalid={!parsedHex.success}
                      onChange={(value) => {
                        setEditedHex(value);
                        const parsed = colorChoiceSchema.safeParse({
                          kind: "custom",
                          color: value,
                        });
                        if (parsed.success) setChoice(parsed.data);
                      }}
                    />
                  </>
                )}
              </ToolbarRow>
              <ToolbarRow>
                <Segmented<Surface>
                  showLabel
                  label="Surface"
                  value={surface}
                  options={surfaceOptions}
                  onChange={setSurface}
                />
                <Toggle
                  label="Vivid colors"
                  checked={prefs.vivid}
                  onChange={(vivid) => {
                    setEditedPrefs((current) => ({
                      ...(current ?? basePrefs),
                      vivid,
                    }));
                  }}
                />
              </ToolbarRow>
            </>
          }
        >
          <StateColorMatrix style={sampleStyle} />
        </Stage>
        <GalleryNotes>
          {choice.kind === "custom" && !parsedHex.success && (
            <p role="alert">Use #rrggbb; the last valid color stays applied.</p>
          )}
          <details>
            <summary>Preferences and generated CSS</summary>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-3 font-mono text-[11px]">
              <code>
                {JSON.stringify(prefs, null, 2)}
                {"\n\n"}
                {colorTokenCss(prefs)}
              </code>
            </pre>
          </details>
        </GalleryNotes>
      </div>

      <Section
        title="State color roles"
        description="Each state color expands into the same roles. A role's variable is the state's variable plus the suffix, as in --ws-complete-text."
      >
        <table className="gallery-table">
          <thead>
            <tr>
              <th scope="col">Role</th>
              <th scope="col">Suffix</th>
              <th scope="col">Used for</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.suffix}>
                <th scope="row">{role.label}</th>
                <td>{role.suffix ? <code>{role.suffix}</code> : "None"}</td>
                <td>{role.use}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section
        title="Workstream colors"
        description="A group takes a family hue and its children step from it. Accent tints follow the hue on any element marked data-ws-accented."
      >
        <Stage
          flush
          sources={[
            "src/domain/workstreamColor.ts",
            "src/app/WorkstreamName.tsx",
          ]}
        >
          <Variants minWidth="16rem">
            {families.map((family, index) => (
              <Variant
                key={index}
                label={index === 0 ? "First family" : "Second family"}
              >
                <Identity family={family} />
              </Variant>
            ))}
          </Variants>
        </Stage>
        <table className="gallery-table">
          <thead>
            <tr>
              <th scope="col">Tint</th>
              <th scope="col">Variable</th>
              <th scope="col">Used for</th>
            </tr>
          </thead>
          <tbody>
            {WORKSTREAM_ACCENT_ROLES.map((role) => (
              <tr key={role.variable}>
                <th scope="row">{role.label}</th>
                <td>
                  <code>{role.variable}</code>
                </td>
                <td>{role.use}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section
        title="In components"
        description="The question card and recap card with the colors above applied."
      >
        <Stage
          flush
          sources={[
            "src/app/question/question-form.tsx",
            "src/app/composer/RecapCard.tsx",
          ]}
        >
          <Variants minWidth="20rem">
            <Variant label="Question form">
              <div className="gallery-trim w-full">
                <div className={QUESTION_CARD_CLASS}>
                  <QuestionForm
                    questions={[
                      {
                        id: "gallery-colors-question",
                        shortLabel: "Release",
                        prompt: "Which release notes should we inspect?",
                        multiSelect: false,
                        allowFreeText: false,
                        options: [
                          {
                            value: "draft",
                            label: "Draft notes",
                            description: "Read the current draft.",
                          },
                          {
                            value: "published",
                            label: "Published notes",
                            description: "Compare the published version.",
                          },
                        ],
                      },
                    ]}
                    disabled={false}
                    cancelDisabled={false}
                    onSubmit={() => record("Answer submitted")}
                    onCancel={() => record("Answer cancelled")}
                  />
                </div>
              </div>
            </Variant>
            {RECAP_STATES.map((state) => (
              <Variant key={state} label={RECAP_STATE_LABEL[state]}>
                <div className="gallery-trim w-full rounded-lg bg-background">
                  <RecapCardPreview recap={recapFor(state)} layout="full" />
                </div>
              </Variant>
            ))}
          </Variants>
        </Stage>
        <GalleryActivity entries={answers} />
      </Section>
    </>
  );
  return embedded ? <div data-ws-colors-preview="">{content}</div> : content;
}

function EmbeddedColorsExample(props: ColorsExampleProps) {
  const userColors = usePrefsSelector((p) => p?.colors ?? null);
  return <ColorsExampleInner {...props} embedded userColors={userColors} />;
}

export function ColorsExample(props: ColorsExampleProps) {
  const mode = useGalleryMode();
  return mode === "embedded" ? (
    <EmbeddedColorsExample {...props} />
  ) : (
    <ColorsExampleInner {...props} embedded={false} />
  );
}

export const colorsExample: GalleryExample = {
  id: "colors",
  group: "Foundations",
  title: "Colors",
  description:
    "The six state colors and the calculated workstream accent tint ladder, with vivid, BB theme, and custom choices.",
  render: () => <ColorsExample />,
};
