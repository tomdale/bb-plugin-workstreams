/**
 * Progress through a review triage session: a compact dot rail on the inline
 * card and a grouped item list inside the expanded modal.
 */
import { memo } from "react";
import type {
  ReviewTriageDecision,
  ReviewTriageSession,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import {
  ReviewModalSidebar,
  StepRail,
  type StepRailTone,
} from "../kits/cards/index.ts";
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
  const readyCount = session.items.filter((item) => {
    const mark = markFor(item, drafts[item.id]!);
    return mark === "fix" || mark === "reply" || mark === "defer";
  }).length;
  return (
    <ReviewModalSidebar
      ariaLabel="Items to review"
      stepDataAttr="data-ws-triage-step"
      groups={groups.map((group) => ({
        key: group.severity,
        heading: SEVERITY_LABEL[group.severity],
        items: group.items.map((item) => {
          const draft = drafts[item.id]!;
          const mark = markFor(item, draft);
          const withdrawn = isWithdrawn(item, draft);
          const detail =
            mark === "undecided"
              ? item.source?.author
                ? `From ${item.source.author}`
                : null
              : withdrawn
                ? "Withdrawn"
                : DECISION_LABEL[mark];
          const detailTone =
            mark === "fix" || mark === "reply" || mark === "defer"
              ? "complete"
              : mark === "discuss"
                ? "discuss"
                : "muted";
          return {
            id: item.id,
            title: item.title,
            ariaLabel: `${item.title}, ${DECISION_LABEL[mark]}`,
            tone: toneFor(mark),
            mark,
            active: isActive(step, item.id),
            dimmed: mark === "skip",
            detail,
            detailTone,
            onSelect: () => onSelect({ kind: "item", id: item.id }),
          };
        }),
      }))}
      terminal={{
        label: "Confirm decisions",
        active: isActive(step, "confirm"),
        count: readyCount,
        shortcut: "G",
        onSelect: () => onSelect({ kind: "confirm" }),
      }}
    />
  );
});
