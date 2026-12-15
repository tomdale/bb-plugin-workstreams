/**
 * Shared color-picker control used by both Working indicator and Status colors
 * so every color choice in Workstreams settings shares one aligned trigger,
 * swatch popover, hover label, and debounced custom `#rrggbb` editor.
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../components/ui/popover.tsx";
import { CUSTOM_COLOR } from "../../domain/colors.ts";
import { StatusDot } from "../primitives/StatusDot.tsx";

const SAVE_DELAY_MS = 250;
/** Starting `#rrggbb` for the native color input when the current paint isn't hex. */
const FALLBACK_CUSTOM = "#808080";

/** The custom swatch's color wheel, drawn from theme colors. */
const WHEEL =
  "conic-gradient(var(--destructive), var(--attention), var(--success), var(--timeline-accent), var(--pr-merged), var(--destructive))"; // slop-ok: 2 Existing color-wheel swatch

export type ColorSwatch = {
  readonly key: string;
  readonly label: string;
  /** CSS paint, or `null` for a struck-through "none" swatch. */
  readonly fill: string | null;
  readonly checked: boolean;
  readonly pick: () => void;
};

export function ColorPickerField({
  name,
  caption,
  previewFill,
  previewToken,
  previewStyle,
  leadingSwatches,
  paletteSwatches,
  customHex,
  onPickCustom,
  onChangeCustom,
  triggerRef,
}: {
  /** Human name of the color setting (e.g., "Complete", "Indicator", "Track"). */
  name: string;
  /** Short label shown inside the trigger button (e.g., "Default (Success)"). */
  caption: string;
  /** Paint for the trigger's dot, or `null` for the struck-through "No track" dot. */
  previewFill: string | null;
  /** Optional status token id exposed via `data-ws-color-preview`. */
  previewToken?: string;
  /** Optional semantic surface/border/text paints applied to the trigger's preview span. */
  previewStyle?: CSSProperties;
  /** Default / special swatches before the first divider. */
  leadingSwatches: readonly ColorSwatch[];
  /** Named theme or palette swatches between the dividers. */
  paletteSwatches: readonly ColorSwatch[];
  /** Currently selected `#rrggbb` when custom mode is active, else `null`. */
  customHex: string | null;
  /** Switches to custom mode (choosing a starting `#rrggbb`). */
  onPickCustom: () => void;
  /** Saves a new custom `#rrggbb`. */
  onChangeCustom: (hex: string) => void;
  /** Optional ref to the trigger button (for reading computed theme color). */
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const group = useId();
  const [pointed, setPointed] = useState<string | null>(null);
  const customSwatch: ColorSwatch = {
    key: "custom",
    label: "Custom color",
    fill: customHex ?? WHEEL,
    checked: customHex !== null,
    pick: onPickCustom,
  };
  const all = [...leadingSwatches, ...paletteSwatches, customSwatch];
  const named =
    all.find((option) => option.key === pointed) ??
    all.find((option) => option.checked);

  const renderSwatch = (option: ColorSwatch) => (
    <SwatchOption
      key={option.key}
      group={group}
      option={option}
      onPoint={(pointing) =>
        setPointed((was) =>
          pointing ? option.key : was === option.key ? null : was,
        )
      }
    />
  );

  return (
    <Popover onOpenChange={() => setPointed(null)}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={`${name} color`}
          className="flex h-8 w-48 shrink-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-background px-2 text-xs text-foreground hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span
            data-ws-color-preview={previewToken}
            style={previewStyle}
            className={cn(
              "flex min-w-0 items-center gap-1.5",
              previewStyle && "h-6 rounded border px-1.5 font-medium",
            )}
          >
            {previewFill ? (
              <StatusDot
                size="md"
                className="shrink-0 border border-border"
                style={{ backgroundColor: previewFill }}
              />
            ) : (
              <span
                aria-hidden="true"
                className="relative block size-2.5 shrink-0 overflow-hidden rounded-full border border-border"
              >
                <span className="absolute left-1/2 top-[-2px] h-3.5 w-px -translate-x-1/2 rotate-45 bg-muted-foreground" />
              </span>
            )}
            <span className="truncate">{caption}</span>
          </span>
          <Icon
            name="ChevronDown"
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-auto p-2"
        onOpenAutoFocus={(event) => {
          const checked = (
            event.currentTarget as HTMLElement | null
          )?.querySelector<HTMLInputElement>("input[type=radio]:checked");
          if (!checked) return;
          event.preventDefault();
          checked.focus({ preventScroll: true });
        }}
      >
        <p
          aria-hidden="true"
          className="mb-1 px-1 text-xs text-muted-foreground"
        >
          <span className="font-medium text-foreground">{name}</span>
          {named ? `: ${named.label}` : null}
        </p>
        <div
          role="radiogroup"
          aria-label={`${name} color`}
          className="flex items-center"
        >
          {leadingSwatches.map(renderSwatch)}
          {leadingSwatches.length > 0 ? <Divider /> : null}
          {paletteSwatches.map(renderSwatch)}
          <Divider />
          {renderSwatch(customSwatch)}
        </div>
        {customHex !== null ? (
          <CustomColorFields
            name={name}
            value={customHex}
            onChange={onChangeCustom}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />;
}

/**
 * One choice as a round swatch. The radio stays visually hidden inside its
 * `relative` label so focusing it never scrolls an outer BB layout container.
 */
function SwatchOption({
  group,
  option,
  onPoint,
}: {
  group: string;
  option: ColorSwatch;
  onPoint: (pointing: boolean) => void;
}) {
  return (
    <label
      onPointerEnter={() => onPoint(true)}
      onPointerLeave={() => onPoint(false)}
      className="relative flex size-7 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-ring"
    >
      <input
        type="radio"
        name={group}
        checked={option.checked}
        onChange={option.pick}
        onFocus={() => onPoint(true)}
        onBlur={() => onPoint(false)}
        aria-label={option.label}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "relative block size-5 overflow-hidden rounded-full border border-border",
          option.checked &&
            "ring-2 ring-foreground/70 ring-offset-1 ring-offset-popover",
        )}
        style={option.fill ? { background: option.fill } : undefined}
      >
        {option.fill ? null : (
          <span className="absolute left-1/2 top-[-2px] h-6 w-px -translate-x-1/2 rotate-45 bg-muted-foreground" />
        )}
      </span>
    </label>
  );
}

function CustomColorFields({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange: (color: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [text, setText] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setDraft(value);
    setText(value);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const commitText = () => {
    const next = (text.startsWith("#") ? text : `#${text}`).toLowerCase();
    if (CUSTOM_COLOR.test(next)) {
      setDraft(next);
      if (next !== value) onChange(next);
    } else setText(value);
  };
  return (
    <div className="mt-2 flex items-center gap-1.5 border-t border-border px-1 pt-2">
      <input
        type="color"
        aria-label={`${name} custom color`}
        value={draft}
        onChange={(event) => {
          const next = event.target.value.toLowerCase();
          if (!CUSTOM_COLOR.test(next)) return;
          setDraft(next);
          setText(next);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            timer.current = null;
            onChange(next);
          }, SAVE_DELAY_MS);
        }}
        className="h-7 w-8 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0.5"
      />
      <input
        type="text"
        aria-label={`${name} hex color`}
        value={text}
        spellCheck={false}
        maxLength={7}
        onChange={(event) => setText(event.target.value.trim())}
        onBlur={commitText}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitText();
        }}
        className="h-7 w-24 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring" // slop-ok: 2 Existing hex-code input
      />
    </div>
  );
}

/** Reads a computed CSS custom property as `#rrggbb` when the browser can paint. */
export function currentCssVarHex(
  element: HTMLElement | null,
  cssVar: string,
): string {
  if (!element) return FALLBACK_CUSTOM;
  const value = getComputedStyle(element).getPropertyValue(cssVar).trim();
  return (value && cssColorToHex(value)) || FALLBACK_CUSTOM;
}

/** Converts any CSS color expression to `#rrggbb` via a 1px canvas, or null. */
export function cssColorToHex(color: string): string | null {
  if (CUSTOM_COLOR.test(color)) return color;
  if (typeof CSS === "undefined" || !CSS.supports?.("color", color))
    return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}

export { FALLBACK_CUSTOM };
