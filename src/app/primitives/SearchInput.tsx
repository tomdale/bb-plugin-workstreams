import { forwardRef, useRef, type ComponentPropsWithoutRef } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { KeyChip } from "./KeyChip.tsx";

export type SearchInputSize = "sm" | "md";
export type SearchInputVariant = "bordered" | "bare";

export interface SearchInputProps extends Omit<
  ComponentPropsWithoutRef<"input">,
  "value" | "onChange" | "size" | "type" | "title"
> {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name announced to assistive technology. */
  label: string;
  /** Optional callback when the clear button is clicked; defaults to `onChange("")`. */
  onClear?: () => void;
  /** Shows a spinning indicator while results are loading. */
  loading?: boolean;
  /** Renders a clear × button when `value` is non-empty. */
  clearable?: boolean;
  /** Optional shortcut chip (e.g. `"/"`) shown when empty and not loading. */
  shortcutHint?: string;
  size?: SearchInputSize;
  variant?: SearchInputVariant;
  inputClassName?: string;
}

/**
 * Standardized search field with leading search icon, optional spinner, clear
 * button, and optional keyboard shortcut chip.
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput(
    {
      value,
      onChange,
      label,
      onClear,
      loading = false,
      clearable = true,
      shortcutHint,
      size = "md",
      variant = "bordered",
      role = "searchbox",
      autoComplete = "off",
      className,
      inputClassName,
      ...rest
    },
    forwardedRef,
  ) {
    const innerRef = useRef<HTMLInputElement | null>(null);

    const setRef = (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    };

    const handleClear = () => {
      if (onClear) onClear();
      else onChange("");
      innerRef.current?.focus();
    };

    const showClear = clearable && value.length > 0;

    if (variant === "bare") {
      return (
        <div className={cn("flex min-w-0 items-center gap-2", className)}>
          <Icon
            name="Search"
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            ref={setRef}
            type="text"
            role={role}
            aria-label={label}
            autoComplete={autoComplete}
            value={value}
            onChange={(event) => onChange(event.currentTarget.value)}
            {...rest}
            className={cn(
              "min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base",
              inputClassName,
            )}
          />
          {loading ? (
            <Icon
              name="Spinner"
              aria-label="Searching"
              className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            />
          ) : null}
          {showClear ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={handleClear}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-[background-color,color] duration-100 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Icon name="X" aria-hidden className="size-3.5" />
            </button>
          ) : shortcutHint && !loading ? (
            <KeyChip aria-hidden="true" className="shrink-0">
              {shortcutHint}
            </KeyChip>
          ) : null}
        </div>
      );
    }

    const heightClass = size === "sm" ? "h-7 text-xs" : "h-8 text-sm";
    const rightPad = showClear || loading || shortcutHint ? "pr-8" : "pr-2.5";

    return (
      <div className={cn("relative min-w-0", className)}>
        <Icon
          name="Search"
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={setRef}
          type="text"
          role={role}
          aria-label={label}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          {...rest}
          className={cn(
            "w-full rounded-md border border-border bg-background pl-8 text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
            heightClass,
            rightPad,
            inputClassName,
          )}
        />
        {loading ? (
          <Icon
            name="Spinner"
            aria-label="Searching"
            className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        ) : showClear ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={handleClear}
            className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Icon name="X" aria-hidden className="size-3.5" />
          </button>
        ) : shortcutHint ? (
          <KeyChip
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2"
          >
            {shortcutHint}
          </KeyChip>
        ) : null}
      </div>
    );
  },
);
SearchInput.displayName = "SearchInput";
