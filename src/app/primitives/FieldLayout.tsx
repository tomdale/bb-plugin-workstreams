import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
} from "../Disclosure.tsx";
import { InlineError } from "./InlineError.tsx";

export type FieldRowDensity = "default" | "compact";

/**
 * One label-and-control row inside a settings panel or form list.
 *
 * - `density="default"` shows a medium-weight label, optional description, and
 *   trailing control (or full-width control when `stacked` is set).
 * - `density="compact"` draws a single 32px-min row with an optional leading
 *   `accessory` slot beside `control` (for section toggles + count steppers).
 */
export function FieldRow({
  label,
  description,
  control,
  accessory,
  density = "default",
  stacked = false,
  stackNarrow = false,
  disabled = false,
  className,
  labelClassName,
  controlClassName,
}: {
  label: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  /** Optional secondary control placed immediately before `control` in `compact` density. */
  accessory?: ReactNode;
  density?: FieldRowDensity;
  stacked?: boolean;
  /** Stacks the control under the label in compact containers (`< 24rem`). */
  stackNarrow?: boolean;
  disabled?: boolean;
  className?: string;
  labelClassName?: string;
  controlClassName?: string;
}) {
  if (density === "compact") {
    return (
      <div
        className={cn(
          "flex min-h-8 items-center justify-between gap-3",
          stackNarrow &&
            "@max-[24rem]/settings:flex-col @max-[24rem]/settings:items-start @max-[24rem]/settings:gap-1.5 @max-[24rem]/settings:py-1",
          disabled && "opacity-50",
          className,
        )}
      >
        <p
          className={cn(
            "min-w-0 flex-1 truncate text-sm text-foreground @max-[24rem]/settings:whitespace-normal",
            labelClassName,
          )}
        >
          {label}
        </p>
        {accessory || control ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-end gap-3",
              stackNarrow && "@max-[24rem]/settings:w-full",
              controlClassName,
            )}
          >
            {accessory ? (
              <div className="flex min-w-24 shrink-0 justify-end">
                {accessory}
              </div>
            ) : null}
            {control ? (
              <div
                className={cn(
                  "flex shrink-0 justify-end",
                  !accessory && stackNarrow && "@max-[24rem]/settings:w-full",
                )}
              >
                {control}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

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
        <p
          className={cn("text-sm font-medium text-foreground", labelClassName)}
        >
          {label}
        </p>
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
            controlClassName,
          )}
        >
          {control}
        </div>
      ) : null}
    </div>
  );
}

/** A titled section of field rows with a hairline heading and optional action. */
export function FieldGroup({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={className}>
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-2">
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Consistent vertical spacing between rows inside a `FieldGroup`. */
export function FieldList({
  children,
  compact = false,
  className,
}: {
  children: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 pb-2",
        compact ? "[&>*+*]:mt-2" : "[&>*+*]:mt-5",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Collapsible disclosure inside `FieldList` (separated by a hairline),
 * or as a standalone group header (`variant="header"`).
 */
export function FieldDisclosure({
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

/**
 * Stacked form field for dialogs and modal forms: label above control with
 * optional required mark, helper description, and inline validation error.
 */
export function FormField({
  label,
  htmlFor,
  required = false,
  description,
  error,
  className,
  children,
}: {
  label: string;
  /** Connects `<label htmlFor>` to a native input; omit when the child carries its own `aria-label` (e.g. `SelectField`). */
  htmlFor?: string;
  required?: boolean;
  description?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  const labelText = required ? `${label} *` : label;
  return (
    <div className={cn("space-y-1", className)}>
      {htmlFor ? (
        <label
          htmlFor={htmlFor}
          className="block text-xs font-medium text-foreground"
        >
          {labelText}
        </label>
      ) : (
        <span className="block text-xs font-medium text-foreground">
          {labelText}
        </span>
      )}
      {children}
      {description ? (
        <p className="text-xs text-muted-foreground">{description}</p>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  );
}
