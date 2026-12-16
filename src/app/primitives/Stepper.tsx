import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Numeric spinbutton with +/- repeat-on-hold, keyboard stepping (Arrows,
 * PageUp/PageDown, Shift+Arrow, Home/End), and click-or-type inline editing.
 */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  prefix,
  unit,
  variant = "boxed",
  disabled = false,
  size = "sm",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Optional muted leading label inside the readout (e.g. `"Show"`). */
  prefix?: string;
  /** Optional singular/plural inline unit label (e.g. `["thread", "threads"]`). */
  unit?: readonly [singular: string, plural: string];
  /**
   * `"boxed"` draws the standard bordered stepper; `"ghost"` hides the frame
   * and ± buttons at rest and reveals them on hover or focus without shifting
   * the count text.
   */
  variant?: "boxed" | "ghost";
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  const repeatTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeatInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  const isEditing = editing && !disabled;

  const stopRepeat = () => {
    if (repeatTimeout.current !== null) {
      clearTimeout(repeatTimeout.current);
      repeatTimeout.current = null;
    }
    if (repeatInterval.current !== null) {
      clearInterval(repeatInterval.current);
      repeatInterval.current = null;
    }
  };

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => stopRepeat, []);

  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  const stepBy = (delta: number) => {
    if (disabled) return;
    const next = clamp(valueRef.current + delta);
    if (next !== valueRef.current) onChange(next);
  };

  const startHold = (delta: number) => {
    if (disabled) return;
    stopRepeat();
    repeatTimeout.current = setTimeout(() => {
      repeatInterval.current = setInterval(() => {
        const next = clamp(valueRef.current + delta);
        if (next === valueRef.current) {
          stopRepeat();
          return;
        }
        onChange(next);
      }, 95);
    }, 360);
  };

  const beginEdit = (initial?: string) => {
    if (disabled) return;
    setDraft(initial ?? String(value));
    setEditing(true);
    queueMicrotask(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      if (initial === undefined) input.select();
    });
  };

  const commitEdit = () => {
    setEditing(false);
    const parsed = Number.parseInt(draft.trim(), 10);
    if (Number.isNaN(parsed)) return;
    const next = clamp(parsed);
    if (next !== value) onChange(next);
  };

  const ghost = variant === "ghost";
  const heightClass = size === "xs" ? "h-5" : size === "sm" ? "h-7" : "h-8";
  const buttonWidth = ghost
    ? "w-5 text-xs"
    : size === "xs"
      ? "w-5 text-[11px] leading-none"
      : size === "sm"
        ? "w-6 text-xs"
        : "w-7 text-xs";
  const unitLabel = unit ? (value === 1 ? unit[0] : unit[1]) : null;
  const ariaValueText = unitLabel ? `${value} ${unitLabel}` : undefined;
  const ghostRevealClass = ghost
    ? "ws-stepper-ghost-btn opacity-0 transition-opacity duration-150 group-hover/section:opacity-100 group-focus-within/section:opacity-100 group-hover/stepper:opacity-100 group-focus-within/stepper:opacity-100"
    : "";

  return (
    <div
      role="spinbutton"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={ariaValueText}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(event) => {
        if (disabled || isEditing) return;
        const jump = event.shiftKey ? 5 : 1;
        if (event.key === "ArrowUp") {
          event.preventDefault();
          stepBy(jump);
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          stepBy(-jump);
        } else if (event.key === "PageUp") {
          event.preventDefault();
          stepBy(5);
        } else if (event.key === "PageDown") {
          event.preventDefault();
          stepBy(-5);
        } else if (event.key === "Home") {
          event.preventDefault();
          if (value !== min) onChange(min);
        } else if (event.key === "End") {
          event.preventDefault();
          if (value !== max) onChange(max);
        } else if (event.key === "Enter") {
          event.preventDefault();
          beginEdit();
        } else if (
          /^[0-9]$/.test(event.key) &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          event.preventDefault();
          beginEdit(event.key);
        }
      }}
      className={cn(
        "group/stepper inline-flex shrink-0 items-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        ghost
          ? "border-transparent bg-transparent hover:border-border/70 hover:bg-muted/35 focus-within:border-border focus-within:bg-muted/35 group-hover/section:border-border/70 group-hover/section:bg-muted/35"
          : "border-border bg-background",
        heightClass,
        disabled && "opacity-45",
      )}
    >
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={disabled || value <= min}
        onClick={() => stepBy(-1)}
        onPointerDown={(event) => {
          if (event.button === 0) startHold(-1);
        }}
        onPointerUp={stopRepeat}
        onPointerLeave={stopRepeat}
        onPointerCancel={stopRepeat}
        className={cn(
          "flex h-full shrink-0 cursor-pointer items-center justify-center rounded-l-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
          buttonWidth,
          ghostRevealClass,
        )}
      >
        −
      </button>
      {isEditing ? (
        <span
          className={cn(
            "inline-flex h-full items-center justify-center gap-1 px-1 text-xs",
            unit && (prefix ? "w-28" : "w-20"),
          )}
        >
          {prefix ? (
            <span className="text-muted-foreground">{prefix}</span>
          ) : null}
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            aria-label={label}
            value={draft}
            onChange={(event) =>
              setDraft(event.currentTarget.value.replace(/[^0-9]/g, ""))
            }
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
            }}
            className="w-6 rounded bg-accent/60 text-center text-xs font-medium tabular-nums text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {unit ? (
            <span className="w-11 text-left text-xs text-muted-foreground">
              {unit[1]}
            </span>
          ) : null}
        </span>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={`Edit ${label}`}
          onClick={() => beginEdit()}
          className={cn(
            "inline-flex h-full cursor-text items-center justify-center gap-1 px-1 text-xs transition-colors hover:bg-accent/40 disabled:cursor-default disabled:hover:bg-transparent",
            unit
              ? prefix
                ? "w-28"
                : "w-20"
              : size === "xs"
                ? "min-w-5 text-[11px]"
                : "min-w-6",
          )}
        >
          {prefix ? (
            <span className="text-muted-foreground">{prefix}</span>
          ) : null}
          <output
            aria-label={label}
            aria-live="polite"
            aria-atomic="true"
            className={cn(
              "font-medium tabular-nums text-foreground",
              unit ? "w-5 text-right" : "text-center",
            )}
          >
            {value}
          </output>
          {unitLabel ? (
            <span className="w-11 text-left text-muted-foreground">
              {unitLabel}
            </span>
          ) : null}
        </button>
      )}
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={disabled || value >= max}
        onClick={() => stepBy(1)}
        onPointerDown={(event) => {
          if (event.button === 0) startHold(1);
        }}
        onPointerUp={stopRepeat}
        onPointerLeave={stopRepeat}
        onPointerCancel={stopRepeat}
        className={cn(
          "flex h-full shrink-0 cursor-pointer items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
          buttonWidth,
          ghostRevealClass,
        )}
      >
        +
      </button>
    </div>
  );
}
