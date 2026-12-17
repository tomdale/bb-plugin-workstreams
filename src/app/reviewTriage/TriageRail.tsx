/**
 * Progress through a review triage session: a compact dot rail on the inline
 * card and a grouped item list inside the expanded modal.
 */
import { memo } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type {
  ReviewTriageDecision,
  ReviewTriageSession,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  StepRail,
  moveStepFocus,
  type StepRailTone,
} from "../kits/cards/index.ts";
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

function toneFor(mark: ReviewTriageDecision): StepRailTone {
  switch (mark) {
    case "fix":
    case "reply":
    case "defer":
      return "complete";
    case "skip":
      return "skip";
    case "discuss":
      return "discuss";
    default:
      return "undecided";
  }
}

function isActive(step: TriageStep, id: string | "confirm"): boolean {
  return id === "confirm"
    ? step.kind === "confirm"
    : step.kind === "item" && step.id === id;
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

  const confirmActive = highlightActive && isActive(step, "confirm");

  return (
    <StepRail
      label="Triage items"
      borderless={borderless}
      dotSize="md"
      stepDataAttr="data-ws-triage-step"
      showProgress={showProgress}
      progress={progress}
      items={items.map((item, position) => {
        const mark = markFor(item, drafts[item.id]!);
        return {
          id: item.id,
          hint: item.title,
          ariaLabel: `Item ${position + 1} of ${items.length}: ${item.title}, ${DECISION_LABEL[mark]}`,
          tone: toneFor(mark),
          mark,
          active: highlightActive && isActive(step, item.id),
          onSelect: () => onSelect({ kind: "item", id: item.id }),
        };
      })}
      terminalStep={{
        hint: "Confirm decisions",
        ariaLabel: "Confirm decisions",
        mark: "confirm",
        active: confirmActive,
        onSelect: () => onSelect({ kind: "confirm" }),
      }}
    />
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
      onKeyDown={(event) => moveStepFocus(event, "[data-ws-triage-step]")}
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
