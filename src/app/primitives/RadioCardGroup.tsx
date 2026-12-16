import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

/**
 * Shared visual radio card styling used by visual pickers (Working indicator
 * shapes, Recap layout cards) so every card picker shares one active/hover
 * treatment.
 */
export const RADIO_CARD_CLASS = {
  base: "relative flex cursor-pointer flex-col items-center justify-center rounded-lg border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
  checked: "border-primary bg-accent text-foreground ring-1 ring-primary/40",
  unchecked:
    "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
} as const;

export type RadioCardVariant = "card" | "swatch" | "row";

interface RadioCardGroupContextValue {
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  variant: RadioCardVariant;
  tone: "primary" | "needs-input";
}

const RadioCardGroupContext = createContext<RadioCardGroupContextValue | null>(
  null,
);

/**
 * Accessible radio group for visual cards (`card`), round color swatches
 * (`swatch`), or full-width titled radio rows (`row`).
 *
 * For `card` and `swatch`, each option wraps a visually hidden native radio
 * inside a `relative` label so focusing it never scrolls an outer BB layout
 * container. For `row`, buttons with roving focus and arrow-key navigation
 * are used.
 */
export function RadioCardGroup<T extends string>({
  label,
  "aria-labelledby": ariaLabelledBy,
  name: providedName,
  value,
  onChange,
  variant = "card",
  tone = "primary",
  disabled = false,
  className,
  children,
}: {
  label?: string;
  "aria-labelledby"?: string;
  name?: string;
  value: T;
  onChange: (value: T) => void;
  variant?: RadioCardVariant;
  tone?: "primary" | "needs-input";
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const autoName = useId();
  const name = providedName ?? autoName;

  const handleChange = useCallback(
    (next: string) => onChange(next as T),
    [onChange],
  );

  const handleRowKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (variant !== "row" || disabled) return;
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? -1
          : 0;
    if (step === 0) return;
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button[role="radio"]:not([aria-disabled="true"])',
      ),
    );
    if (buttons.length === 0) return;
    const index = buttons.findIndex(
      (btn) => btn.getAttribute("aria-checked") === "true",
    );
    const next = buttons[(index + step + buttons.length) % buttons.length];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    const nextValue = next.dataset.radioValue;
    if (nextValue !== undefined) onChange(nextValue as T);
    next.focus();
  };

  const contextValue = useMemo(
    () => ({
      name,
      value,
      onChange: handleChange,
      disabled,
      variant,
      tone,
    }),
    [name, value, handleChange, disabled, variant, tone],
  );

  return (
    <RadioCardGroupContext.Provider value={contextValue}>
      <div
        role="radiogroup"
        aria-label={label}
        aria-labelledby={ariaLabelledBy}
        tabIndex={variant === "row" ? -1 : undefined}
        onKeyDown={variant === "row" ? handleRowKeyDown : undefined}
        className={className}
      >
        {children}
      </div>
    </RadioCardGroupContext.Provider>
  );
}

export function RadioCardOption({
  value,
  label,
  description,
  hint,
  disabled: optionDisabled = false,
  onPoint,
  className,
  children,
}: {
  value: string;
  /** Accessible name for swatch options, or visible title for row options. */
  label?: string;
  /** Secondary text rendered under `label` when `variant="row"`. */
  description?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  /** Pointer/focus hover callback (used by color swatch hover preview). */
  onPoint?: (pointing: boolean) => void;
  className?: string;
  children?: ReactNode;
}) {
  const ctx = useContext(RadioCardGroupContext);
  if (!ctx) {
    throw new Error("RadioCardOption must be rendered inside RadioCardGroup");
  }
  const checked = ctx.value === value;
  const disabled = ctx.disabled || optionDisabled;

  if (ctx.variant === "row") {
    const dotClass = checked
      ? ctx.tone === "needs-input"
        ? "border-(--ws-needs-input-strong) bg-(--ws-needs-input-strong) text-(--ws-needs-input-on-strong)"
        : "border-primary bg-primary text-primary-foreground"
      : "border-foreground/55";

    const button = (
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        aria-disabled={disabled || undefined}
        data-radio-value={value}
        tabIndex={checked ? 0 : -1}
        onClick={disabled ? undefined : () => ctx.onChange(value)}
        className={cn(
          "group -mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:py-3",
          disabled
            ? "cursor-default opacity-55"
            : "cursor-pointer hover:bg-state-hover hover:duration-0",
          className,
        )}
      >
        <span
          className={cn(
            "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 motion-reduce:transition-none",
            dotClass,
          )}
        >
          {checked ? (
            <span className="size-1.5 rounded-full bg-current" aria-hidden />
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          {label ? (
            <span className="block text-[13.5px] font-medium leading-[1.4] text-foreground">
              {label}
            </span>
          ) : null}
          {description ? (
            <span className="mt-px block text-[12px] leading-[1.45] text-muted-foreground">
              {description}
            </span>
          ) : null}
          {children}
        </span>
      </button>
    );

    return hint ? <Hint label={hint}>{button}</Hint> : button;
  }

  if (ctx.variant === "swatch") {
    const swatch = (
      <label
        onPointerEnter={onPoint ? () => onPoint(true) : undefined}
        onPointerLeave={onPoint ? () => onPoint(false) : undefined}
        className={cn(
          "relative flex size-7 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-ring",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
      >
        <input
          type="radio"
          name={ctx.name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={() => ctx.onChange(value)}
          onFocus={onPoint ? () => onPoint(true) : undefined}
          onBlur={onPoint ? () => onPoint(false) : undefined}
          aria-label={label}
          className="sr-only"
        />
        {children}
      </label>
    );
    return hint ? <Hint label={hint}>{swatch}</Hint> : swatch;
  }

  const card = (
    <label
      onPointerEnter={onPoint ? () => onPoint(true) : undefined}
      onPointerLeave={onPoint ? () => onPoint(false) : undefined}
      className={cn(
        RADIO_CARD_CLASS.base,
        checked ? RADIO_CARD_CLASS.checked : RADIO_CARD_CLASS.unchecked,
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <input
        type="radio"
        name={ctx.name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => ctx.onChange(value)}
        onFocus={onPoint ? () => onPoint(true) : undefined}
        onBlur={onPoint ? () => onPoint(false) : undefined}
        aria-label={label}
        className="sr-only"
      />
      {children}
    </label>
  );

  return hint ? <Hint label={hint}>{card}</Hint> : card;
}
