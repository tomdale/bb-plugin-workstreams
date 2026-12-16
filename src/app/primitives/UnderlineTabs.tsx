import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";

export interface UnderlineTabItem<T extends string> {
  id: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  hint?: ReactNode;
  /** Draws a subtle vertical hairline before this tab (e.g. before debug tabs). */
  dividerBefore?: boolean;
  disabled?: boolean;
  ariaCurrent?: "step" | "page";
  /** Optional screen-reader-only suffix inside the tab button. */
  srSuffix?: string;
}

export type UnderlineTabsTone = "foreground" | "needs-input";
export type UnderlineTabsSurface = "default" | "recessed";

/**
 * Horizontal underline tablist with roving tabindex and Left/Right/Home/End
 * keyboard navigation. Shared by top-level page tabs and multi-step card
 * header tabs.
 */
export function UnderlineTabs<T extends string>({
  label,
  value,
  items,
  onChange,
  indicatorTone = "foreground",
  surface = "default",
  className,
  tabClassName,
}: {
  label: string;
  /** Active tab id, or `null` when no tab is currently active (e.g. Overview route). */
  value: T | null;
  items: readonly UnderlineTabItem<T>[];
  onChange: (id: T) => void;
  indicatorTone?: UnderlineTabsTone;
  surface?: UnderlineTabsSurface;
  className?: string;
  tabClassName?: string;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasSelected = value !== null && items.some((item) => item.id === value);

  const handleKeyDown = (
    index: number,
    event: KeyboardEvent<HTMLButtonElement>,
  ) => {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length === 0) return;
    const pos = enabledIndices.indexOf(index);
    let targetIndex = -1;
    if (event.key === "ArrowRight") {
      targetIndex = enabledIndices[(pos + 1) % enabledIndices.length]!;
    } else if (event.key === "ArrowLeft") {
      targetIndex =
        enabledIndices[
          (pos - 1 + enabledIndices.length) % enabledIndices.length
        ]!;
    } else if (event.key === "Home") {
      targetIndex = enabledIndices[0]!;
    } else if (event.key === "End") {
      targetIndex = enabledIndices[enabledIndices.length - 1]!;
    }
    if (targetIndex < 0) return;
    event.preventDefault();
    const target = items[targetIndex]!;
    onChange(target.id);
    tabRefs.current[targetIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/70",
        surface === "recessed"
          ? "items-stretch justify-start bg-surface-recessed px-3 text-muted-foreground"
          : "bg-background px-5 pt-2",
        className,
      )}
    >
      {items.map((item, index) => {
        const selected = value === item.id;
        const button = (
          <button
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-current={selected ? item.ariaCurrent : undefined}
            disabled={item.disabled}
            tabIndex={selected || (!hasSelected && index === 0) ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => handleKeyDown(index, event)}
            className={cn(
              "relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
              surface === "recessed"
                ? "max-w-[180px] px-2.5 py-2 text-[12.5px] leading-[1.3]"
                : "px-2.5 pt-1 pb-2.5 text-[13px] leading-[18px]",
              selected
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
              tabClassName,
            )}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
            {item.srSuffix ? (
              <span className="sr-only">{item.srSuffix}</span>
            ) : null}
            {item.badge}
            {selected ? (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute bottom-0 h-0.5",
                  indicatorTone === "needs-input"
                    ? "inset-x-2 rounded-t-sm bg-(--ws-needs-input-strong)"
                    : "inset-x-1 rounded-full bg-foreground",
                )}
              />
            ) : null}
          </button>
        );

        const content = item.hint ? (
          <Hint label={item.hint}>{button}</Hint>
        ) : (
          button
        );

        return (
          <div key={item.id} className="flex shrink-0 items-center">
            {item.dividerBefore ? (
              <span
                aria-hidden="true"
                className="mx-1 mb-2 h-3.5 w-px shrink-0 bg-border/80"
              />
            ) : null}
            {content}
          </div>
        );
      })}
    </div>
  );
}
