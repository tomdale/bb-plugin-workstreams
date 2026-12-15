/**
 * The working indicator's settings: an animation shape, its color, and, for
 * shapes that draw a track, the track's color. Every shape choice is a native
 * radio button inside a positioned label so focusing it never scrolls an outer
 * BB layout container, and color choices reuse the shared `ColorPickerField`.
 */
import { useCallback, useId, useState } from "react";
import { cn } from "@/lib/utils";
import {
  COLOR_LABEL,
  HEX_COLOR,
  SHAPE_LABEL,
  SPINNER_COLORS,
  SPINNER_SHAPES,
  colorCss,
  hasTrack,
  trackCss,
  type SpinnerColor,
  type SpinnerStyle,
  type SpinnerTrack,
} from "../../domain/spinner.ts";
import { Hint } from "../Hint.tsx";
import { WorkingMark } from "../sidebar/StatusMark.tsx";
import { useSetSpinner, useSpinner } from "../spinner.ts";
import {
  ColorPickerField,
  FALLBACK_CUSTOM,
  type ColorSwatch,
} from "./ColorPickerField.tsx";
import { CompactSettingRow, VISUAL_RADIO_CARD_CLASS } from "./ui.tsx";

function describeSpinnerColor(value: SpinnerColor): string {
  if (HEX_COLOR.test(value)) return value;
  return COLOR_LABEL[value as keyof typeof COLOR_LABEL] ?? "Subtle gray";
}

function describeSpinnerTrack(value: SpinnerTrack): string {
  if (value === "auto") return "Faded color";
  if (value === "none") return "No track";
  return describeSpinnerColor(value);
}

export function SpinnerSettings() {
  const style = useSpinner();
  const [error, setError] = useState<string | null>(null);
  const onError = useCallback(
    (cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "Couldn't save the choice.",
      ),
    [],
  );
  const save = useSetSpinner(onError);
  const change = (patch: Partial<SpinnerStyle>) => {
    setError(null);
    save(patch);
  };
  const showTrack = hasTrack(style.shape);

  const primarySwatches: ColorSwatch[] = SPINNER_COLORS.map((color) => ({
    key: color,
    label: COLOR_LABEL[color],
    fill: colorCss(color),
    checked: style.primary === color,
    pick: () => change({ primary: color }),
  }));
  const primaryCustom = HEX_COLOR.test(style.primary) ? style.primary : null;

  const trackLeading: ColorSwatch[] = [
    {
      key: "auto",
      label: "Faded color",
      fill: trackCss({ ...style, secondary: "auto" }),
      checked: style.secondary === "auto",
      pick: () => change({ secondary: "auto" }),
    },
    {
      key: "none",
      label: "No track",
      fill: null,
      checked: style.secondary === "none",
      pick: () => change({ secondary: "none" }),
    },
  ];
  const trackSwatches: ColorSwatch[] = SPINNER_COLORS.map((color) => ({
    key: color,
    label: COLOR_LABEL[color],
    fill: colorCss(color),
    checked: style.secondary === color,
    pick: () => change({ secondary: color }),
  }));
  const trackCustom = HEX_COLOR.test(style.secondary) ? style.secondary : null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ShapeGrid style={style} onPick={(shape) => change({ shape })} />
      <div className="space-y-1 pt-1">
        <CompactSettingRow
          label="Indicator color"
          stackNarrow
          control={
            <ColorPickerField
              name="Indicator"
              caption={describeSpinnerColor(style.primary)}
              previewFill={colorCss(style.primary)}
              leadingSwatches={[]}
              paletteSwatches={primarySwatches}
              customHex={primaryCustom}
              onPickCustom={() =>
                change({
                  primary: (primaryCustom ?? FALLBACK_CUSTOM) as SpinnerColor,
                })
              }
              onChangeCustom={(primary) =>
                change({ primary: primary as SpinnerColor })
              }
            />
          }
        />
        {showTrack ? (
          <CompactSettingRow
            label="Track color"
            stackNarrow
            control={
              <ColorPickerField
                name="Track"
                caption={describeSpinnerTrack(style.secondary)}
                previewFill={trackCss(style)}
                leadingSwatches={trackLeading}
                paletteSwatches={trackSwatches}
                customHex={trackCustom}
                onPickCustom={() =>
                  change({
                    secondary: (trackCustom ?? FALLBACK_CUSTOM) as SpinnerTrack,
                  })
                }
                onChangeCustom={(secondary) =>
                  change({ secondary: secondary as SpinnerTrack })
                }
              />
            }
          />
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ShapeGrid({
  style,
  onPick,
}: {
  style: SpinnerStyle;
  onPick: (shape: SpinnerStyle["shape"]) => void;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label="Working indicator style"
      className="grid grid-cols-2 gap-2 min-[520px]:grid-cols-4 xl:grid-cols-7"
    >
      {SPINNER_SHAPES.map((shape) => {
        const { name: label, note } = SHAPE_LABEL[shape];
        const checked = style.shape === shape;
        return (
          <Hint key={shape} label={note}>
            <label
              className={cn(
                VISUAL_RADIO_CARD_CLASS.base,
                "min-w-0 gap-1 px-2 py-1.5 text-xs",
                checked
                  ? VISUAL_RADIO_CARD_CLASS.checked
                  : VISUAL_RADIO_CARD_CLASS.unchecked,
              )}
            >
              <input
                type="radio"
                name={name}
                value={shape}
                checked={checked}
                onChange={() => onPick(shape)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className="flex size-4 shrink-0 items-center justify-center"
              >
                <span className="inline-flex scale-[1.1]">
                  <WorkingMark spinner={{ ...style, shape }} />
                </span>
              </span>
              <span className={cn("truncate", checked && "font-medium")}>
                {label}
              </span>
            </label>
          </Hint>
        );
      })}
    </div>
  );
}
