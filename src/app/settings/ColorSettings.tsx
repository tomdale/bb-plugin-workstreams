import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  COLOR_TOKENS,
  COLOR_TOKEN_LABEL,
  COLOR_TOKEN_VAR,
  DEFAULT_COLORS,
  THEME_COLORS,
  THEME_MATCH,
  resolveColor,
  type ColorChoice,
  type ColorPrefs,
  type ColorToken,
  type ThemeColor,
} from "../../domain/colors.ts";
import { usePrefs } from "../prefs.ts";
import { StatusDot } from "../primitives/StatusDot.tsx";
import {
  ColorPickerField,
  currentCssVarHex,
  type ColorSwatch,
} from "./ColorPickerField.tsx";
import {
  CompactSettingRow,
  SectionRows,
  SettingRow,
  SettingSwitch,
  SettingsDisclosure,
} from "./ui.tsx";

/** Settings → Workstreams → Style → Colors. Token overrides apply in both normal and vivid modes. */
export function ColorSettings({
  tokensOpen,
  defaultTokensOpen = false,
  onTokensOpenChange,
}: {
  tokensOpen?: boolean;
  defaultTokensOpen?: boolean;
  onTokensOpenChange?: (open: boolean) => void;
} = {}) {
  const { prefs, save } = usePrefs();
  const [error, setError] = useState<string | null>(null);
  if (!prefs)
    return <p className="text-xs text-muted-foreground">Loading settings…</p>;
  const update = (colors: Partial<ColorPrefs>) => {
    setError(null);
    save({ colors }).catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "Couldn't save the color.",
      ),
    );
  };
  const colors = prefs.colors;
  const customizedCount = COLOR_TOKENS.filter(
    (token) => colors[token].kind !== "default",
  ).length;

  const summary = (
    <>
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        {COLOR_TOKENS.map((token) => (
          <StatusDot
            key={token}
            size="md"
            className="border border-border"
            style={{ backgroundColor: `var(${COLOR_TOKEN_VAR[token]})` }}
          />
        ))}
      </span>
      <span>
        {customizedCount > 0 ? `${customizedCount} customized` : "Default"}
      </span>
    </>
  );

  return (
    <div className="space-y-3">
      {/* slop-ok: 2 The existing Colors settings use this outlined group */}
      <SectionRows>
        <SettingRow
          label="Use vivid colors"
          description="Enhances Workstreams status accents within BB's active theme. Custom hex colors stay exact."
          control={
            <SettingSwitch
              label="Use vivid colors"
              checked={colors.vivid}
              onChange={(vivid) => update({ vivid })}
            />
          }
        />
        <SettingsDisclosure
          title="Customize status colors"
          summary={summary}
          open={tokensOpen}
          defaultOpen={defaultTokensOpen}
          onOpenChange={onTokensOpenChange}
        >
          <StatusColorRows colors={colors} onUpdate={update} />
        </SettingsDisclosure>
      </SectionRows>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The 6 status color rows + reset button, shared by ColorSettings and search results. */
export function StatusColorRows({
  colors,
  onUpdate,
}: {
  colors: ColorPrefs;
  onUpdate: (patch: Partial<ColorPrefs>) => void;
}) {
  const customizedCount = COLOR_TOKENS.filter(
    (token) => colors[token].kind !== "default",
  ).length;
  return (
    <div className="space-y-2">
      {COLOR_TOKENS.map((token) => (
        <ColorRow
          key={token}
          token={token}
          colors={colors}
          onChange={(choice) => onUpdate({ [token]: choice })}
        />
      ))}
      {customizedCount > 0 ? (
        <div className="flex justify-end pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onUpdate({ ...DEFAULT_COLORS })}
          >
            Reset status colors
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** What a token draws with, in a few plain words. */
function describeToken(colors: ColorPrefs, token: ColorToken): string {
  const resolved = resolveColor(colors, token);
  if (resolved.kind === "custom") return resolved.color;
  const label = THEME_COLORS[resolved.color].label;
  return resolved.byDefault ? `Default (${label})` : label;
}

function ColorRow({
  token,
  colors,
  onChange,
}: {
  token: ColorToken;
  colors: ColorPrefs;
  onChange: (choice: ColorChoice) => void;
}) {
  const name = COLOR_TOKEN_LABEL[token];
  const caption = describeToken(colors, token);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const choice = colors[token];
  const matched = THEME_COLORS[THEME_MATCH[token]];

  const leadingSwatches: ColorSwatch[] = [
    {
      key: "default",
      label: `Default (${matched.label})`,
      fill: `var(${matched.base})`,
      checked: choice.kind === "default",
      pick: () => onChange({ kind: "default" }),
    },
  ];
  const paletteSwatches: ColorSwatch[] = (
    Object.keys(THEME_COLORS) as ThemeColor[]
  ).map((color) => ({
    key: color,
    label: THEME_COLORS[color].label,
    fill: `var(${THEME_COLORS[color].base})`,
    checked: choice.kind === "theme" && choice.color === color,
    pick: () => onChange({ kind: "theme", color }),
  }));

  const pickCustom = useCallback(
    () =>
      onChange({
        kind: "custom",
        color: currentCssVarHex(triggerRef.current, COLOR_TOKEN_VAR[token]),
      }),
    [onChange, token],
  );

  return (
    <CompactSettingRow
      label={name}
      stackNarrow
      control={
        <span data-ws-color-caption={token}>
          <ColorPickerField
            name={name}
            caption={caption}
            previewFill={`var(${COLOR_TOKEN_VAR[token]})`}
            previewToken={token}
            previewStyle={{
              borderColor: `var(${COLOR_TOKEN_VAR[token]}-border)`,
              backgroundColor: `var(${COLOR_TOKEN_VAR[token]}-surface)`,
              color: `var(${COLOR_TOKEN_VAR[token]}-text)`,
            }}
            leadingSwatches={leadingSwatches}
            paletteSwatches={paletteSwatches}
            customHex={choice.kind === "custom" ? choice.color : null}
            onPickCustom={pickCustom}
            onChangeCustom={(color) => onChange({ kind: "custom", color })}
            triggerRef={triggerRef}
          />
        </span>
      }
    />
  );
}
