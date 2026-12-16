import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../components/ui/popover.tsx";
import {
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
} from "../Disclosure.tsx";

export function SettingRow({
  label,
  description,
  control,
  stacked = false,
  stackNarrow = false,
  disabled = false,
  className,
}: {
  label: string;
  description?: ReactNode;
  control?: ReactNode;
  stacked?: boolean;
  /** Stacks the control under the label in compact containers (`< 24rem`). */
  stackNarrow?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-between gap-5",
        stacked && "flex-col items-stretch gap-3",
        stackNarrow &&
          "@max-[24rem]/settings:flex-col @max-[24rem]/settings:items-stretch @max-[24rem]/settings:gap-2",
        disabled && "opacity-50",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {description ? (
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {control ? (
        <div
          className={cn(
            "shrink-0",
            stacked && "w-full",
            stackNarrow && "@max-[24rem]/settings:w-full",
          )}
        >
          {control}
        </div>
      ) : null}
    </div>
  );
}

export function SettingSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  size = "sm",
}: {
  checked: boolean;
  onChange(checked: boolean): void;
  label: string;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed",
        size === "sm" ? "h-4 w-7" : "h-[18px] w-[32px]",
        checked
          ? "border-transparent bg-primary"
          : "ws-switch-off border-transparent bg-muted-foreground/35",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none rounded-full bg-primary-foreground shadow-sm transition-transform",
          size === "sm" ? "size-3" : "size-3.5",
          checked
            ? size === "sm"
              ? "translate-x-[12px]"
              : "translate-x-[15px]"
            : size === "sm"
              ? "translate-x-[1px]"
              : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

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
  onChange(value: number): void;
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

type PickerOption<V extends string = string> = {
  value: V;
  label: string;
  description?: string;
};

/**
 * Searchable popover picker for dynamic or unbounded lists (projects,
 * workstreams, machines). For small fixed enums without descriptions use
 * `SelectField`; for small fixed enums with option descriptions use
 * `ChoiceDropdown`.
 */
export function SettingsPicker<V extends string = string>({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose…",
  disabled = false,
  className,
}: {
  label: string;
  value: V;
  options: readonly PickerOption<V>[];
  onChange(value: V): void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = options.find((option) => option.value === value);
  const filtered = options.filter((option) =>
    option.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "flex h-8 min-w-0 max-w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-background px-2.5 text-left text-sm text-foreground hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
        >
          <span className="truncate">{current?.label ?? placeholder}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-3.5 shrink-0 text-muted-foreground"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4.5 6 3.5 3.5L11.5 6" />
          </svg>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5">
        <label
          className="sr-only"
          htmlFor={searchId}
        >{`Search ${label}`}</label>
        <input
          id={searchId}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={`Search ${label.toLowerCase()}…`}
          className="mb-1.5 h-8 w-full rounded border border-border bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <div
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          className="max-h-60 overflow-y-auto"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              const optionNodes = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "[role=option]",
                ),
              );
              if (!optionNodes.length) return;
              event.preventDefault();
              const currentIndex = optionNodes.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const delta = event.key === "ArrowDown" ? 1 : -1;
              optionNodes[
                (currentIndex + delta + optionNodes.length) % optionNodes.length
              ]?.focus();
            }
          }}
        >
          {filtered.length ? (
            filtered.map((option) => (
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                key={option.value}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded px-2 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <span className="block truncate">{option.label}</span>
                  {option.description ? (
                    <span className="block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                {option.value === value ? (
                  <span aria-hidden="true">✓</span>
                ) : null}
              </button>
            ))
          ) : (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              No matches
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Non-searchable choice dropdown for small fixed option lists whose items
 * carry a sentence of explanation (such as Title transition).
 */
export function ChoiceDropdown<V extends string = string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: {
  label: string;
  value: V;
  options: readonly PickerOption<V>[];
  onChange(value: V): void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "flex h-8 w-44 min-w-0 max-w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-background px-2.5 text-left text-sm text-foreground hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
        >
          <span className="truncate">
            {current?.label ?? options[0]?.label}
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-3.5 shrink-0 text-muted-foreground"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4.5 6 3.5 3.5L11.5 6" />
          </svg>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5">
        <div
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          className="max-h-64 overflow-y-auto"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              const optionNodes = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "[role=option]",
                ),
              );
              if (!optionNodes.length) return;
              event.preventDefault();
              const currentIndex = optionNodes.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const delta = event.key === "ArrowDown" ? 1 : -1;
              optionNodes[
                (currentIndex + delta + optionNodes.length) % optionNodes.length
              ]?.focus();
            }
          }}
        >
          {options.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={option.value === value}
              key={option.value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded px-2 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  {option.label}
                </span>
                {option.description ? (
                  <span className="block text-xs text-muted-foreground">
                    {option.description}
                  </span>
                ) : null}
              </span>
              {option.value === value ? (
                <span aria-hidden="true">✓</span>
              ) : null}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A titled run of setting rows within a section. */
export function SettingsGroup({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-2">
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Collapsible disclosure inside `SectionRows` (separated by a hairline),
 * or as a standalone group header (`variant="header"`).
 */
export function SettingsDisclosure({
  title,
  summary,
  open,
  defaultOpen = false,
  onOpenChange,
  variant = "inline",
  children,
}: {
  title: string;
  summary?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  variant?: "inline" | "header";
  children: ReactNode;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = open ?? internalOpen;
  const handleChange = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  if (variant === "header") {
    return (
      <section aria-label={title}>
        <Disclosure open={isOpen} onOpenChange={handleChange}>
          <DisclosureTrigger className="flex w-full items-center justify-between gap-x-3 gap-y-1 rounded py-1 text-sm font-medium text-foreground @max-[24rem]/settings:flex-wrap">
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {summary ? (
              <span className="text-xs font-normal text-muted-foreground @max-[24rem]/settings:w-full @max-[24rem]/settings:pl-6">
                {summary}
              </span>
            ) : null}
          </DisclosureTrigger>
          <DisclosureContent className="mt-1.5">{children}</DisclosureContent>
        </Disclosure>
      </section>
    );
  }
  return (
    <div className="border-t border-border/60 pt-3">
      <Disclosure open={isOpen} onOpenChange={handleChange}>
        <DisclosureTrigger className="flex w-full items-center justify-between gap-x-3 gap-y-1 rounded py-0.5 text-sm font-medium text-foreground @max-[24rem]/settings:flex-wrap">
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {summary ? (
            <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground @max-[24rem]/settings:w-full @max-[24rem]/settings:pl-6">
              {summary}
            </span>
          ) : null}
        </DisclosureTrigger>
        <DisclosureContent className="mt-3 space-y-3">
          {children}
        </DisclosureContent>
      </Disclosure>
    </div>
  );
}

export function CompactSettingRow({
  label,
  control,
  accessory,
  stackNarrow = false,
}: {
  label: string;
  control: ReactNode;
  accessory?: ReactNode;
  /** Stacks wide trailing controls under the label in compact containers (`< 24rem`). */
  stackNarrow?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-h-8 items-center justify-between gap-3",
        stackNarrow &&
          "@max-[24rem]/settings:flex-col @max-[24rem]/settings:items-start @max-[24rem]/settings:gap-1.5 @max-[24rem]/settings:py-1",
      )}
    >
      <p className="min-w-0 flex-1 truncate text-sm text-foreground @max-[24rem]/settings:whitespace-normal">
        {label}
      </p>
      <div className="flex shrink-0 items-center justify-end gap-3">
        {accessory ? (
          <div className="flex min-w-24 shrink-0 justify-end">{accessory}</div>
        ) : null}
        <div className="flex shrink-0 justify-end">{control}</div>
      </div>
    </div>
  );
}

export function SectionRows({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn("min-w-0 pb-2", compact ? "[&>*+*]:mt-2" : "[&>*+*]:mt-5")}
    >
      {children}
    </div>
  );
}

/**
 * Shared visual radio card styling used by Working indicator shapes and Recap
 * layout options so visual pickers share one active/hover treatment.
 */
export const VISUAL_RADIO_CARD_CLASS = {
  base: "relative flex cursor-pointer flex-col items-center justify-center rounded-lg border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
  checked: "border-primary bg-accent text-foreground ring-1 ring-primary/40",
  unchecked:
    "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
} as const;

/**
 * A compact single choice among a few short options, drawn as one segmented
 * pill. Native radios give it arrow-key navigation and form semantics.
 *
 * Each label is `relative` so its visually hidden radio is positioned inside
 * it. Otherwise the radio's containing block is BB's page frame, outside the
 * settings scroller, and focusing it scrolls that `overflow: hidden` frame,
 * pushing the whole page out of view.
 */
export function SegmentedControl<V extends string>({
  label,
  value,
  options,
  onChange,
  fullWidth = false,
  proportional = false,
  compact = false,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange(value: V): void;
  /** Stretch to fill its container. */
  fullWidth?: boolean;
  /** When `fullWidth` is set, size options proportionally to label width instead of equal shares. */
  proportional?: boolean;
  /** Use tighter minimum segment widths so short options do not crowd adjacent labels. */
  compact?: boolean;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "ws-segmented h-7 items-center rounded-md border border-border bg-muted/60 p-0.5",
        fullWidth ? "flex w-full" : "inline-flex",
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "relative flex h-full cursor-pointer items-center justify-center rounded px-2 text-xs whitespace-nowrap transition-colors has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring",
              fullWidth
                ? proportional
                  ? "flex-auto"
                  : "min-w-0 flex-1"
                : compact
                  ? "min-w-12"
                  : "min-w-16",
              selected
                ? "ws-segmented-active bg-background font-medium text-foreground shadow-sm ring-1 ring-border/70"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={selected}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
