import { useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ComboboxOption<V extends string = string> {
  value: V;
  label: string;
  description?: string;
}

/**
 * Popover listbox picker supporting optional search filtering, per-option
 * descriptions, and keyboard arrow navigation. Set `searchable={false}` for
 * small fixed option lists whose items carry descriptions; for small fixed
 * enums without descriptions, prefer `SelectField`.
 */
export function ComboboxPicker<V extends string = string>({
  label,
  value,
  options,
  onChange,
  searchable = true,
  placeholder = "Choose…",
  searchPlaceholder,
  emptyMessage = "No matches",
  disabled = false,
  className,
  contentClassName,
}: {
  label: string;
  value: V;
  options: readonly ComboboxOption<V>[];
  onChange: (value: V) => void;
  searchable?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
}) {
  const searchId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = options.find((option) => option.value === value);
  const filtered = searchable
    ? options.filter((option) =>
        option.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      )
    : options;

  const focusOption = (delta: number, fromIndex?: number) => {
    const list = listRef.current;
    if (!list) return;
    const optionNodes = Array.from(
      list.querySelectorAll<HTMLButtonElement>("[role=option]"),
    );
    if (!optionNodes.length) return;
    const currentIndex =
      fromIndex ??
      optionNodes.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      (currentIndex + delta + optionNodes.length) % optionNodes.length;
    optionNodes[nextIndex]?.focus();
  };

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
            !searchable && "w-44",
            className,
          )}
        >
          <span className="truncate">
            {current?.label ??
              (searchable ? placeholder : (options[0]?.label ?? placeholder))}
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
        className={cn("w-72 p-1.5", contentClassName)}
      >
        {searchable ? (
          <>
            <label
              className="sr-only"
              htmlFor={searchId}
            >{`Search ${label}`}</label>
            <input
              id={searchId}
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  focusOption(1, -1);
                }
              }}
              placeholder={
                searchPlaceholder ?? `Search ${label.toLowerCase()}…`
              }
              className="mb-1.5 h-8 w-full rounded border border-border bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </>
        ) : null}
        <div
          ref={listRef}
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          className={cn(
            "overflow-y-auto",
            searchable ? "max-h-60" : "max-h-64",
          )}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              focusOption(1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              focusOption(-1);
            } else if (event.key === "Home") {
              event.preventDefault();
              focusOption(1, -1);
            } else if (event.key === "End") {
              event.preventDefault();
              focusOption(-1, 0);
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
                  setQuery("");
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded px-2 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <span
                    className={cn(
                      "block truncate",
                      !searchable && "font-medium",
                    )}
                  >
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                {option.value === value ? (
                  <Icon
                    name="Check"
                    aria-hidden
                    className="size-3.5 shrink-0 text-foreground"
                  />
                ) : null}
              </button>
            ))
          ) : (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              {emptyMessage}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
