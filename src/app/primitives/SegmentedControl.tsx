import { type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Optional count rendered beside the label when non-null. */
  count?: number | null;
  hint?: ReactNode;
  disabled?: boolean;
}

export type SegmentedVariant = "pill" | "subtle" | "bordered";
export type SegmentedRole = "radiogroup" | "tablist" | "group";

const CONTAINER_CLASS: Record<SegmentedVariant, string> = {
  pill: "ws-segmented h-7 items-center rounded-md border border-border bg-muted/60 p-0.5",
  subtle:
    "shrink-0 items-center rounded-md border border-border/80 bg-background/60 p-0.5",
  bordered: "items-center rounded-md border border-border/70 p-0.5 text-xs",
};

const ITEM_BASE_CLASS: Record<SegmentedVariant, string> = {
  pill: "relative flex h-full cursor-pointer items-center justify-center gap-1.5 rounded px-2 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
  subtle:
    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1",
  bordered:
    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
};

const ITEM_ACTIVE_CLASS: Record<SegmentedVariant, string> = {
  pill: "ws-segmented-active bg-background font-medium text-foreground shadow-sm ring-1 ring-border/70",
  subtle: "bg-accent text-foreground",
  bordered: "bg-muted text-foreground",
};

const ITEM_INACTIVE_CLASS = "text-muted-foreground hover:text-foreground";

/**
 * Single-choice segmented control shared across settings, card toolbars, and
 * diagnostic filters. Supports radiogroup, tablist (with roving focus and arrow
 * keys), or toggle-button group semantics.
 */
export function SegmentedControl<T extends string>({
  label,
  "aria-labelledby": ariaLabelledBy,
  value,
  options,
  onChange,
  variant = "pill",
  role = "radiogroup",
  fullWidth = false,
  proportional = false,
  compact = false,
  wrap = false,
  disabled = false,
  className,
}: {
  label?: string;
  "aria-labelledby"?: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  variant?: SegmentedVariant;
  role?: SegmentedRole;
  /** Stretch to fill its container. */
  fullWidth?: boolean;
  /** When `fullWidth` is set, size options proportionally to label width instead of equal shares. */
  proportional?: boolean;
  /** Use tighter minimum segment widths on `pill` variant so short options do not crowd adjacent labels. */
  compact?: boolean;
  /** Allow options to wrap onto multiple lines in narrow containers. */
  wrap?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const roving = role === "radiogroup" || role === "tablist";
  const hasSelected = options.some((option) => option.value === value);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!roving || disabled) return;
    const enabled = options.filter((option) => !option.disabled);
    if (enabled.length === 0) return;
    const current = enabled.findIndex((option) => option.value === value);
    let next: SegmentedOption<T> | undefined;
    if (event.key === "ArrowRight") {
      next = enabled[(current + 1 + enabled.length) % enabled.length];
    } else if (event.key === "ArrowLeft") {
      next = enabled[(current - 1 + enabled.length) % enabled.length];
    } else if (event.key === "Home") {
      next = enabled[0];
    } else if (event.key === "End") {
      next = enabled[enabled.length - 1];
    } else {
      return;
    }
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    const group = event.currentTarget.closest<HTMLElement>(
      "[data-ws-segmented]",
    );
    onChange(next.value);
    const targetValue = next.value;
    requestAnimationFrame(() => {
      if (!group) return;
      for (const node of group.querySelectorAll<HTMLButtonElement>(
        "[data-segment-value]",
      )) {
        if (node.dataset.segmentValue === targetValue) {
          node.focus();
          break;
        }
      }
    });
  };

  return (
    <div
      role={role}
      aria-label={label}
      aria-labelledby={ariaLabelledBy}
      data-ws-segmented=""
      className={cn(
        CONTAINER_CLASS[variant],
        fullWidth ? "flex w-full" : "inline-flex",
        wrap && "flex-wrap",
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        const itemDisabled = disabled || Boolean(option.disabled);
        const widthClass =
          variant === "pill"
            ? fullWidth
              ? proportional
                ? "flex-auto"
                : "min-w-0 flex-1"
              : compact
                ? "min-w-12"
                : "min-w-16"
            : fullWidth
              ? proportional
                ? "flex-auto"
                : "min-w-0 flex-1"
              : undefined;

        const ariaProps =
          role === "radiogroup"
            ? {
                role: "radio" as const,
                "aria-checked": selected,
                tabIndex: selected || (!hasSelected && index === 0) ? 0 : -1,
              }
            : role === "tablist"
              ? {
                  role: "tab" as const,
                  "aria-selected": selected,
                  tabIndex: selected || (!hasSelected && index === 0) ? 0 : -1,
                }
              : {
                  "aria-pressed": selected,
                };

        const button = (
          <button
            key={option.value}
            type="button"
            data-segment-value={option.value}
            disabled={itemDisabled}
            onClick={() => onChange(option.value)}
            onKeyDown={roving ? handleKeyDown : undefined}
            {...ariaProps}
            className={cn(
              ITEM_BASE_CLASS[variant],
              widthClass,
              selected ? ITEM_ACTIVE_CLASS[variant] : ITEM_INACTIVE_CLASS,
            )}
          >
            <span>{option.label}</span>
            {option.count !== undefined && option.count !== null ? (
              <span className="tabular-nums text-[11px] text-muted-foreground">
                {option.count}
              </span>
            ) : null}
          </button>
        );

        return option.hint ? (
          <Hint key={option.value} label={option.hint}>
            {button}
          </Hint>
        ) : (
          button
        );
      })}
    </div>
  );
}
