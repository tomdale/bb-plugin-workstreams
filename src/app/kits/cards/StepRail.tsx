import type { KeyboardEvent, ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DisclosureChevron, Hint, IconButton } from "../../primitives/index.ts";

export type StepRailTone = "complete" | "skip" | "discuss" | "undecided";

export interface StepRailItem {
  id: string;
  /** Tooltip shown on hover/focus. */
  hint: ReactNode;
  /** Accessible button label. */
  ariaLabel: string;
  tone: StepRailTone;
  /** Optional `data-mark` attribute value preserved for semantic selectors/tests. */
  mark?: string;
  active: boolean;
  onSelect: () => void;
}

export interface StepRailTerminalStep {
  hint: ReactNode;
  ariaLabel: string;
  ariaKeyShortcuts?: string;
  mark?: string;
  active: boolean;
  onSelect: () => void;
}

function dotClass(
  tone: StepRailTone,
  active: boolean,
  dotSize: "sm" | "md",
): string {
  const w = dotSize === "sm" ? "w-[7px]" : "w-2";
  if (active) {
    return dotSize === "sm"
      ? "w-[18px] bg-(--ws-needs-input-strong)"
      : "w-4 bg-(--ws-needs-input-strong)";
  }
  switch (tone) {
    case "complete":
      return `${w} bg-(--ws-complete-text)`;
    case "skip":
      return `${w} border border-foreground/45 bg-transparent`;
    case "discuss":
      return `${w} bg-(--ws-needs-input-strong)`;
    default:
      return `${w} bg-foreground/20 group-hover:bg-foreground/40`;
  }
}

/**
 * Arrow-key roving focus across step buttons inside a `StepRail` toolbar or
 * sidebar list container.
 */
export function moveStepFocus(
  event: KeyboardEvent<HTMLElement>,
  selector: string,
): void {
  const delta =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (delta === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(selector),
  );
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = buttons[(current + delta + buttons.length) % buttons.length];
  next?.focus();
  next?.click();
}

/**
 * Compact dot progress rail shared by multi-step workflow cards (`FindingRail`,
 * `TriageRail`): tone-coded dots, active pill highlight, optional pulsing
 * streaming slots, terminal check-icon step, optional index toggle, and
 * right-aligned progress counter.
 */
export function StepRail({
  label,
  items,
  pendingCount = 0,
  terminalStep,
  progress,
  showProgress = true,
  borderless = false,
  dotSize = "sm",
  stepDataAttr = "data-ws-step",
  pendingDataAttr = "data-ws-step-pending",
  indexToggle,
  className,
}: {
  label: string;
  items: readonly StepRailItem[];
  pendingCount?: number;
  terminalStep?: StepRailTerminalStep;
  progress?: ReactNode;
  showProgress?: boolean;
  borderless?: boolean;
  dotSize?: "sm" | "md";
  /** Custom data attribute stamped on step buttons for existing test/DOM hooks. */
  stepDataAttr?: string;
  pendingDataAttr?: string;
  indexToggle?: {
    open: boolean;
    onToggle: () => void;
    controlsId: string;
    label: string;
  };
  className?: string;
}) {
  const stepAttr = { [stepDataAttr]: "" };
  const pendingAttr = { [pendingDataAttr]: "" };
  const dotHeight = dotSize === "sm" ? "h-[7px]" : "h-2";

  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-2.5",
        borderless ? "pt-0.5" : "mb-1.5 border-b border-border pb-1",
        className,
      )}
    >
      <div
        role="toolbar"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(event) => moveStepFocus(event, `[${stepDataAttr}]`)}
        className="-ml-1 flex shrink-0 flex-wrap items-center"
      >
        {items.map((item) => (
          <Hint key={item.id} label={item.hint}>
            <button
              type="button"
              {...stepAttr}
              data-mark={item.mark ?? item.tone}
              aria-current={item.active ? "step" : undefined}
              aria-label={item.ariaLabel}
              onClick={item.onSelect}
              className="group flex cursor-pointer items-center px-1 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-4"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "block rounded-full transition-[width,background-color,border-color] duration-150 motion-reduce:transition-none",
                  dotHeight,
                  dotClass(item.tone, item.active, dotSize),
                )}
              />
            </button>
          </Hint>
        ))}

        {Array.from({ length: Math.max(0, pendingCount) }, (_, slot) => (
          <span
            key={`pending-${slot}`}
            {...pendingAttr}
            aria-hidden="true"
            className="flex items-center px-1 py-2"
          >
            <span
              className="block size-[7px] animate-pulse rounded-full bg-foreground/25 motion-reduce:animate-none"
              style={{ animationDelay: `${slot * 120}ms` }}
            />
          </span>
        ))}

        {terminalStep ? (
          <Hint label={terminalStep.hint}>
            <button
              type="button"
              {...stepAttr}
              data-mark={terminalStep.mark}
              aria-current={terminalStep.active ? "step" : undefined}
              aria-label={terminalStep.ariaLabel}
              aria-keyshortcuts={terminalStep.ariaKeyShortcuts}
              onClick={terminalStep.onSelect}
              className={cn(
                "ml-1 flex cursor-pointer items-center rounded px-1 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                terminalStep.active
                  ? "text-(--ws-needs-input-text)"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon name="Check" className="size-3.5" aria-hidden />
            </button>
          </Hint>
        ) : null}
      </div>

      {indexToggle || (showProgress && progress !== undefined) ? (
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {indexToggle ? (
            <button
              type="button"
              aria-expanded={indexToggle.open}
              aria-controls={indexToggle.controlsId}
              onClick={indexToggle.onToggle}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
            >
              <DisclosureChevron
                open={indexToggle.open}
                className="size-3 text-current"
              />
              {indexToggle.label}
            </button>
          ) : null}
          {showProgress && progress !== undefined ? (
            <span
              aria-live="polite"
              className="text-xs font-medium tabular-nums text-muted-foreground"
            >
              {progress}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Compact previous/next carousel navigator with a tabular step counter. */
export function CarouselNav({
  currentIndex,
  total,
  onPrev,
  onNext,
  prevLabel = "Previous",
  nextLabel = "Next",
  summary,
  wrap = false,
  disabled = false,
  className,
}: {
  /** Zero-based current item index. */
  currentIndex: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  prevLabel?: string;
  nextLabel?: string;
  summary?: ReactNode;
  /** Keep Prev and Next enabled at boundaries for cyclic carousels. */
  wrap?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      <IconButton
        label={prevLabel}
        size="xs"
        variant="ghost"
        disabled={disabled || (!wrap && currentIndex <= 0)}
        onClick={onPrev}
      >
        <Icon name="ChevronLeft" aria-hidden className="size-3.5" />
      </IconButton>
      <span
        aria-live="polite"
        className="px-1 text-xs font-medium tabular-nums text-muted-foreground"
      >
        {summary ?? `${currentIndex + 1} of ${total}`}
      </span>
      <IconButton
        label={nextLabel}
        size="xs"
        variant="ghost"
        disabled={disabled || (!wrap && currentIndex >= total - 1)}
        onClick={onNext}
      >
        <Icon name="ChevronRight" aria-hidden className="size-3.5" />
      </IconButton>
    </div>
  );
}
