/**
 * Progress through a review triage session: a compact dot rail on the inline
 * card and a grouped item list inside the expanded modal.
 */
import { memo, type KeyboardEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type {
  ReviewTriageDecision,
  ReviewTriageSession,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import { Hint } from "../Hint.tsx";
import { KeyChip } from "../primitives/index.ts";
import {
  DECISION_LABEL,
  SEVERITY_LABEL,
  groupItems,
  isWithdrawn,
  type TriageItemDraft,
  type TriageStep,
} from "./review-triage-state.ts";

function markFor(
  item: ReviewTriageStoredItem,
  draft: TriageItemDraft,
): ReviewTriageDecision {
  if (isWithdrawn(item, draft)) return "skip";
  return draft.decision;
}

function dotClass(mark: ReviewTriageDecision, active: boolean): string {
  if (active) return "w-4 bg-(--ws-needs-input-strong)";
  switch (mark) {
    case "fix":
    case "reply":
    case "defer":
      return "w-2 bg-(--ws-complete-text)";
    case "skip":
      return "w-2 border border-foreground/45 bg-transparent";
    case "discuss":
      return "w-2 bg-(--ws-needs-input-strong)";
    default:
      return "w-2 bg-foreground/20 group-hover:bg-foreground/40";
  }
}

function isActive(step: TriageStep, id: string | "confirm"): boolean {
  return id === "confirm"
    ? step.kind === "confirm"
    : step.kind === "item" && step.id === id;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const delta =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (delta === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "[data-ws-triage-step]",
    ),
  );
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = buttons[(current + delta + buttons.length) % buttons.length];
  next?.focus();
  next?.click();
}

export interface TriageRailProps {
  session: ReviewTriageSession;
  drafts: Readonly<Record<string, TriageItemDraft>>;
  step: TriageStep;
  onSelect: (step: TriageStep) => void;
  borderless?: boolean;
  highlightActive?: boolean;
  showProgress?: boolean;
}

export const TriageRail = memo(function TriageRail({
  session,
  drafts,
  step,
  onSelect,
  borderless = false,
  highlightActive = true,
  showProgress = true,
}: TriageRailProps) {
  const items = session.items;
  const index =
    step.kind === "item" ? items.findIndex((item) => item.id === step.id) : -1;
  const progress =
    step.kind === "confirm" ? "Confirm" : `${index + 1} of ${items.length}`;

  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-2.5",
        borderless ? "pt-0.5" : "mb-1.5 border-b border-border pb-1",
      )}
    >
      <div
        role="toolbar"
        aria-label="Triage items"
        tabIndex={-1}
        onKeyDown={moveFocus}
        className="-ml-1 flex shrink-0 flex-wrap items-center"
      >
        {items.map((item, position) => {
          const draft = drafts[item.id]!;
          const mark = markFor(item, draft);
          const active = highlightActive && isActive(step, item.id);
          return (
            <Hint key={item.id} label={item.title}>
              <button
                type="button"
                data-ws-triage-step=""
                data-mark={mark}
                aria-current={active ? "step" : undefined}
                aria-label={`Item ${position + 1} of ${items.length}: ${item.title}, ${DECISION_LABEL[mark]}`}
                onClick={() => onSelect({ kind: "item", id: item.id })}
                className="group flex cursor-pointer items-center px-1 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-4"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "block h-2 rounded-full transition-[width,background-color] duration-150 motion-reduce:transition-none",
                    dotClass(mark, active),
                  )}
                />
              </button>
            </Hint>
          );
        })}

        <Hint label="Confirm decisions">
          <button
            type="button"
            data-ws-triage-step=""
            data-mark="confirm"
            aria-current={
              highlightActive && isActive(step, "confirm") ? "step" : undefined
            }
            aria-label="Confirm decisions"
            onClick={() => onSelect({ kind: "confirm" })}
            className={cn(
              "ml-1 flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-xs font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
              highlightActive && isActive(step, "confirm")
                ? "text-(--ws-needs-input-text)"
                : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
            )}
          >
            <Icon name="Check" className="size-3" aria-hidden />
            <span>Confirm</span>
          </button>
        </Hint>
      </div>
      {showProgress ? (
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {progress}
        </span>
      ) : null}
    </div>
  );
});

export interface TriageListProps {
  session: ReviewTriageSession;
  drafts: Readonly<Record<string, TriageItemDraft>>;
  step: TriageStep;
  onSelect: (step: TriageStep) => void;
}

/** Left sidebar item list shown inside the wide triage modal. */
export const TriageList = memo(function TriageList({
  session,
  drafts,
  step,
  onSelect,
}: TriageListProps) {
  const groups = groupItems(session.items);
  return (
    // Keyboard arrow navigation delegates from the focusable item buttons inside the list.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <nav
      aria-label="Items to review"
      onKeyDown={moveFocus}
      className="flex min-h-0 flex-col gap-3 overflow-y-auto px-3 py-3"
    >
      {groups.map((group) => (
        <div key={group.severity} className="space-y-1">
          <div className="px-2 text-xs font-medium text-muted-foreground">
            {SEVERITY_LABEL[group.severity]}
          </div>
          <ul className="m-0 list-none space-y-0.5 p-0">
            {group.items.map((item) => {
              const draft = drafts[item.id]!;
              const mark = markFor(item, draft);
              const active = isActive(step, item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    data-ws-triage-step=""
                    data-mark={mark}
                    aria-current={active ? "step" : undefined}
                    aria-label={`${item.title}, ${DECISION_LABEL[mark]}`}
                    onClick={() => onSelect({ kind: "item", id: item.id })}
                    className={cn(
                      "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                      active
                        ? "bg-state-hover text-foreground"
                        : "text-muted-foreground hover:bg-state-hover/70 hover:text-foreground",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-1.5 block h-2 shrink-0 rounded-full",
                        dotClass(mark, false),
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "line-clamp-2 block font-medium leading-snug text-foreground",
                          mark === "skip" &&
                            "text-muted-foreground line-through",
                        )}
                      >
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        {mark === "undecided"
                          ? item.source?.author
                            ? `From ${item.source.author}`
                            : "Undecided"
                          : DECISION_LABEL[mark]}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <div className="mt-auto border-t border-border/70 pt-2">
        <button
          type="button"
          data-ws-triage-step=""
          aria-current={isActive(step, "confirm") ? "step" : undefined}
          onClick={() => onSelect({ kind: "confirm" })}
          className={cn(
            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
            isActive(step, "confirm")
              ? "bg-state-hover text-foreground"
              : "text-muted-foreground hover:bg-state-hover/70 hover:text-foreground",
          )}
        >
          <span className="flex items-center gap-1.5">
            <Icon name="Check" className="size-3.5" aria-hidden />
            Confirm decisions
          </span>
          <KeyChip variant="quiet">G</KeyChip>
        </button>
      </div>
    </nav>
  );
});
