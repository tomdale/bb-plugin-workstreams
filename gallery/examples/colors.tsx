import { useLayoutEffect, useState, type CSSProperties } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { WorkstreamIcon } from "../../src/app/WorkstreamIcon";
import { WorkstreamName } from "../../src/app/WorkstreamName";
import { RecapCardPreview } from "../../src/app/composer/RecapCard";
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
import { SettingSwitch } from "../../src/app/settings/ui";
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
import { ExampleChoice } from "../ExampleChoice";
import {
  GalleryControls,
  GalleryNotes,
  LiveExample,
  Variant,
  Variants,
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
  { value: "#f5f5f5", label: "Very light (#f5f5f5)" },
  { value: "#101010", label: "Very dark (#101010)" },
  { value: "#ff00ff", label: "Saturated (#ff00ff)" },
] as const;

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
      className="flex h-7 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm" // slop-ok: 2 Existing token swatch shape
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
    variable === "--ws-accent-muted";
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

export function ColorsExample({
  initialPrefs = defaults,
  initialToken = "needsInput",
}: ColorsExampleProps) {
  const [prefs, setPrefs] = useState<ColorPrefs>(() => ({ ...initialPrefs }));
  const [token, setToken] = useState<ColorToken>(initialToken);
  const [hex, setHex] = useState("#ff00ff");
  const [surface, setSurface] = useState<Surface>("page");
  const [answer, setAnswer] = useState<string | null>(null);
  const choice = prefs[token];
  const parsedHex = colorChoiceSchema.safeParse({ kind: "custom", color: hex });
  useLayoutEffect(() => installColorTokens(prefs), [prefs]);
  const sampleStyle: CSSProperties = {
    background:
      surface === "page"
        ? "var(--background)"
        : `var(--surface-${surface}-solid)`,
  };
  const setChoice = (next: ColorChoice) =>
    setPrefs((current) => ({ ...current, [token]: next }));
  return (
    <div className="space-y-6">
      <GalleryControls label="Color editor">
        <div
          className="grid gap-3"
          style={{
            gridTemplateColumns:
              "repeat(auto-fit, minmax(min(100%, 20rem), 1fr))",
          }}
        >
          <label className="flex items-center justify-between gap-3 text-sm">
            Use vivid colors
            <SettingSwitch
              label="Use vivid colors"
              checked={prefs.vivid}
              onChange={(vivid) =>
                setPrefs((current) => ({ ...current, vivid }))
              }
            />
          </label>
          <ExampleChoice<ColorToken>
            label="Edit token"
            value={token}
            options={COLOR_TOKENS.map((value) => ({
              value,
              label: COLOR_TOKEN_LABEL[value],
            }))}
            onChange={(next) => {
              setToken(next);
              const nextChoice = prefs[next];
              setHex(
                nextChoice.kind === "custom" ? nextChoice.color : "#ff00ff",
              );
            }}
          />
          <ExampleChoice<ColorChoice["kind"]>
            label="Color choice"
            value={choice.kind}
            options={[
              { value: "default", label: "Follow default set" },
              { value: "theme", label: "BB theme override" },
              { value: "custom", label: "Custom hex" },
            ]}
            onChange={(kind) => {
              if (kind === "default") setChoice({ kind });
              else if (kind === "theme")
                setChoice({ kind, color: "timeline-accent" });
              else {
                const color =
                  parsedHex.success && parsedHex.data.kind === "custom"
                    ? parsedHex.data.color
                    : "#ff00ff";
                setHex(color);
                setChoice({ kind, color });
              }
            }}
          />
          {choice.kind === "theme" && (
            <ExampleChoice<ThemeColor>
              label="BB theme color"
              value={choice.color}
              options={themeOptions}
              onChange={(color) => setChoice({ kind: "theme", color })}
            />
          )}
          {choice.kind === "custom" && (
            <>
              <ExampleChoice<string>
                label="Custom preset"
                value={
                  customOptions.some((option) => option.value === choice.color)
                    ? choice.color
                    : "entered"
                }
                options={[
                  ...customOptions,
                  { value: "entered", label: "Entered hex" },
                ]}
                onChange={(color) => {
                  if (color === "entered") return;
                  setHex(color);
                  setChoice({ kind: "custom", color });
                }}
              />
              <label className="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground">
                Custom hex
                <Input
                  value={hex}
                  aria-invalid={!parsedHex.success}
                  className="text-foreground"
                  onChange={(event) => {
                    const value = event.target.value;
                    setHex(value);
                    const parsed = colorChoiceSchema.safeParse({
                      kind: "custom",
                      color: value,
                    });
                    if (parsed.success) setChoice(parsed.data);
                  }}
                />
                {!parsedHex.success && (
                  <span>
                    Use #rrggbb; the last valid color remains applied.
                  </span>
                )}
              </label>
            </>
          )}
          <ExampleChoice<Surface>
            label="Neutral surface"
            value={surface}
            options={[
              { value: "page", label: "Page" },
              { value: "raised", label: "Raised" },
              { value: "recessed", label: "Recessed" },
            ]}
            onChange={setSurface}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setPrefs({ ...defaults });
            setHex("#ff00ff");
          }}
        >
          Reset colors
        </Button>
      </GalleryControls>
      <LiveExample // slop-ok: 1 Keep the requested Live example frame and token-sample identity
        name="State colors" // slop-ok: 1 User-requested accurate sample identity
        sources={["src/app/theme/tokens.css", "src/domain/colors.ts"]}
      >
        <div className="grid gap-3 p-3 @lg:grid-cols-2" style={sampleStyle}>
          {COLOR_TOKENS.map((item) => {
            const variable = COLOR_TOKEN_VAR[item];
            return (
              <section key={item} className="min-w-0 p-3">
                <h3
                  className="mb-3 text-[13px] font-medium"
                  style={{ color: `var(${variable}-text)` }}
                >
                  {COLOR_TOKEN_LABEL[item]}
                </h3>
                <dl className="space-y-2 text-xs">
                  {roles.map((role) => (
                    <div
                      key={role.suffix}
                      className="flex min-w-0 items-center gap-2"
                    >
                      <RoleSample variable={variable} suffix={role.suffix} />
                      <div className="min-w-0">
                        <dt>{role.label}</dt>
                        <dd className="break-all font-mono text-[11px] text-muted-foreground">
                          {variable}
                          {role.suffix}
                        </dd>
                      </div>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </LiveExample>
      <GalleryNotes>
        <dl className="grid gap-2 text-xs @sm:grid-cols-2">
          {roles.map((role) => (
            <div key={role.suffix}>
              <dt className="font-medium">{role.label}</dt>
              <dd className="text-muted-foreground">{role.use}</dd>
            </div>
          ))}
        </dl>
      </GalleryNotes>
      <LiveExample // slop-ok: 1 Keep the requested Live example frame and workstream-sample identity
        name="Workstream colors and accent tints" // slop-ok: 1 User-requested accurate sample identity
        sources={[
          "src/app/theme/tokens.css",
          "src/app/WorkstreamIcon.tsx",
          "src/app/WorkstreamName.tsx",
          "src/domain/workstreamColor.ts",
        ]}
      >
        <div className="p-3" style={sampleStyle}>
          <Variants>
            {families.map((family, index) => (
              <Variant
                key={index}
                label={
                  index === 0
                    ? "First allocated family"
                    : "Second allocated family"
                }
              >
                <Identity family={family} />
              </Variant>
            ))}
          </Variants>
        </div>
      </LiveExample>
      <GalleryNotes>
        <dl className="grid gap-2 text-xs @sm:grid-cols-2">
          {WORKSTREAM_ACCENT_ROLES.map((role) => (
            <div key={role.variable}>
              <dt className="font-medium">{role.label}</dt>
              <dd className="text-muted-foreground">{role.use}</dd>
            </div>
          ))}
        </dl>
      </GalleryNotes>
      <LiveExample // slop-ok: 1 Keep the requested Live example frame and component identity
        name="QuestionForm"
        sources={[
          "src/app/question/question-form.tsx",
          "src/app/question/question-presentation.tsx",
        ]}
      >
        <div className="p-3" style={sampleStyle}>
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
              onSubmit={() => setAnswer("Answer submitted")}
              onCancel={() => setAnswer("Answer cancelled")}
            />
          </div>
        </div>
      </LiveExample>
      {answer && (
        <GalleryNotes>
          <p role="status" className="text-xs text-muted-foreground">
            {answer}
          </p>
        </GalleryNotes>
      )}
      <LiveExample // slop-ok: 1 Keep the requested Live example frame and component identity
        name="RecapCardPreview"
        sources={["src/app/composer/RecapCard.tsx"]}
      >
        <div className="p-3" style={sampleStyle}>
          <Variants>
            {RECAP_STATES.map((state) => (
              <Variant key={state} label={RECAP_STATE_LABEL[state]}>
                <RecapCardPreview recap={recapFor(state)} layout="full" />
              </Variant>
            ))}
          </Variants>
        </div>
      </LiveExample>
      <GalleryNotes>
        <details className="text-xs">
          <summary className="cursor-pointer">
            Color preferences and generated CSS
          </summary>
          <pre className="mt-3 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-3">
            <code>
              {JSON.stringify(prefs, null, 2)}
              {"\n\n"}
              {colorTokenCss(prefs)}
            </code>
          </pre>
        </details>
      </GalleryNotes>
    </div>
  );
}

export const colorsExample: GalleryExample = {
  id: "colors",
  group: "Foundations",
  title: "Colors",
  description:
    "The six state colors and the calculated workstream accent tint ladder, with vivid, BB theme, and custom choices.",
  source: `import { useLayoutEffect } from "react";
import { DEFAULT_COLORS, type ColorPrefs } from "../../src/domain/colors";
import { installColorTokens } from "../../src/app/theme/colorTokens";
import { RecapCardPreview } from "../../src/app/composer/RecapCard";

const prefs: ColorPrefs = { ...DEFAULT_COLORS, vivid: true,
  needsInput: { kind: "custom", color: "#ff00ff" } };

useLayoutEffect(() => installColorTokens(prefs), [prefs]);
<RecapCardPreview recap={recap} layout="full" />`,
  render: () => <ColorsExample />,
};
