/**
 * Small controls shared by the review card's steps, matching the pull
 * request approval card: a segmented view switch, sentence-case section
 * headings, and a quiet inline text button.
 */
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

export const FOOTER_BUTTON_CLASS =
  "text-[13px] max-sm:px-2.5 max-md:pointer-coarse:h-11";

const SEGMENT_CLASS =
  "cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 max-md:pointer-coarse:px-2.5 max-md:pointer-coarse:py-1";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
}

/**
 * One choice among a few views or targets. Arrow keys move the selection,
 * as in the approval card's Ready/Draft switch.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const enabled = options.filter((option) => !option.disabled);
    const current = enabled.findIndex((option) => option.value === value);
    const next = enabled[(current + step + enabled.length) % enabled.length];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    const group = event.currentTarget;
    onChange(next.value);
    requestAnimationFrame(() =>
      group
        .querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)
        ?.focus(),
    );
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={move}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md border border-border/80 bg-background/60 p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const checked = option.value === value;
        const button = (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            data-value={option.value}
            tabIndex={checked ? 0 : -1}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              SEGMENT_CLASS,
              checked
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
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

export function SectionHeading({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <h4
      id={id}
      className={cn(
        "m-0 text-[13px] font-semibold leading-[1.35] text-foreground",
        className,
      )}
    >
      {children}
    </h4>
  );
}

export function TextButton({
  children,
  onClick,
  disabled,
  className,
  ...rest
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-expanded"?: boolean;
  "aria-keyshortcuts"?: string;
  "data-ws-expand-anchor-toggle"?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      {...rest}
      className={cn(
        "cursor-pointer rounded px-1 py-0.5 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-foreground hover:decoration-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:no-underline disabled:opacity-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Keyboard shortcut text inside a hint or button. */
export function Keys({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd
      aria-hidden="true"
      className={cn(
        "ml-1.5 font-sans text-[11px] font-medium text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Whether the running BB supplies an optional host member. */
export function hostProvides(name: string): boolean {
  const runtime = (
    globalThis as {
      __bbPluginRuntime?: { pluginSdkApp?: Record<string, unknown> };
    }
  ).__bbPluginRuntime;
  return runtime?.pluginSdkApp?.[name] !== undefined;
}
