/**
 * Progress through a review: a compact dot rail in the docked card and a
 * grouped findings list in the expanded dialog. A filled green dot is a
 * comment to post, a hollow ring a skipped finding, amber a Discuss note,
 * muted undecided, and the wide bar the finding on screen. While findings
 * stream in, the slots still to come pulse softly.
 */
import { memo, type KeyboardEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { DisclosureChevron } from "../Disclosure.tsx";
import type {
  PrReviewSession,
  PrReviewStoredFinding,
} from "../../server/prReview/contracts.ts";
import { Hint } from "../Hint.tsx";
import {
  groupFindings,
  isWithdrawn,
  plural,
  type FindingDraft,
  type ReviewStep,
} from "./pr-review-state.ts";
import { KeyChip } from "../primitives/index.ts";

type Mark = "post" | "skip" | "discuss" | "undecided";

function markFor(finding: PrReviewStoredFinding, draft: FindingDraft): Mark {
  if (isWithdrawn(finding, draft)) return "skip";
  return draft.decision;
}

const MARK_LABEL: Record<Mark, string> = {
  post: "comment approved",
  skip: "skipped",
  discuss: "discussing",
  undecided: "undecided",
};

function dotClass(mark: Mark, active: boolean): string {
  if (active) return "w-[18px] bg-(--ws-needs-input-strong)";
  switch (mark) {
    case "post":
      return "w-[7px] bg-(--ws-complete-text)";
    case "skip":
      return "w-[7px] border border-foreground/45 bg-transparent";
    case "discuss":
      return "w-[7px] bg-(--ws-needs-input-strong)";
    default:
      return "w-[7px] bg-foreground/20 group-hover:bg-foreground/40";
  }
}

function isActive(step: ReviewStep, id: string | "submit") {
  return id === "submit"
    ? step.kind === "submit"
    : step.kind === "finding" && step.id === id;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (step === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "[data-ws-pr-review-step]",
    ),
  );
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  if (current < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = buttons[(current + step + buttons.length) % buttons.length];
  next?.focus();
  next?.click();
}

export interface FindingRailProps {
  session: PrReviewSession;
  drafts: Readonly<Record<string, FindingDraft>>;
  step: ReviewStep;
  streaming: boolean;
  onSelect: (step: ReviewStep) => void;
  /** Omits the bottom hairline when the parent header band draws its own. */
  borderless?: boolean;
  /** Whether to show the active pill highlight on the current step (false on the collapsed card). */
  highlightActive?: boolean;
  /** Whether to show the right-aligned step progress text. */
  showProgress?: boolean;
  /** Optional toggle for the inline grouped findings index. */
  indexToggle?: {
    open: boolean;
    onToggle: () => void;
    controlsId: string;
  };
}

/** The card's compact progress rail. */
export const FindingRail = memo(function FindingRail({
  session,
  drafts,
  step,
  streaming,
  onSelect,
  borderless = false,
  highlightActive = true,
  showProgress = true,
  indexToggle,
}: FindingRailProps) {
  const findings = session.findings;
  const expected = Math.max(
    session.expectedCount ?? findings.length,
    findings.length,
  );
  const pending = streaming ? expected - findings.length : 0;
  const index =
    step.kind === "finding"
      ? findings.findIndex((finding) => finding.id === step.id)
      : -1;
  const progress = streaming
    ? `${findings.length} of ${expected} ready`
    : step.kind === "submit"
      ? "Submit review"
      : `${index + 1} of ${findings.length}`;
  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-2.5",
        borderless ? "pt-0.5" : "mb-1.5 border-b border-border pb-1",
      )}
    >
      <div
        role="toolbar"
        aria-label="Findings"
        tabIndex={-1}
        onKeyDown={moveFocus}
        className="-ml-1 flex shrink-0 flex-wrap items-center"
      >
        {findings.map((finding, position) => {
          const draft = drafts[finding.id]!;
          const mark = markFor(finding, draft);
          const active = highlightActive && isActive(step, finding.id);
          return (
            <Hint key={finding.id} label={finding.title}>
              <button
                type="button"
                data-ws-pr-review-step=""
                data-mark={mark}
                aria-current={active ? "step" : undefined}
                aria-label={`Finding ${position + 1} of ${expected}: ${finding.title}, ${MARK_LABEL[mark]}`}
                onClick={() => onSelect({ kind: "finding", id: finding.id })}
                className="group flex cursor-pointer items-center px-1 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-4"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "block h-[7px] rounded-full transition-[width,background-color,border-color] duration-150 motion-reduce:transition-none",
                    dotClass(mark, active),
                  )}
                />
              </button>
            </Hint>
          );
        })}
        {Array.from({ length: Math.max(0, pending) }, (_, slot) => (
          <span
            key={`pending-${slot}`}
            data-ws-pr-review-pending=""
            aria-hidden="true"
            className="flex items-center px-1 py-2"
          >
            <span
              className="block size-[7px] animate-pulse rounded-full bg-foreground/25 motion-reduce:animate-none"
              style={{ animationDelay: `${slot * 120}ms` }}
            />
          </span>
        ))}
        <Hint
          label={
            <>
              Submit review<KeyChip variant="quiet">G</KeyChip>
            </>
          }
        >
          <button
            type="button"
            data-ws-pr-review-step=""
            aria-current={
              highlightActive && step.kind === "submit" ? "step" : undefined
            }
            aria-label="Submit review"
            aria-keyshortcuts="G"
            onClick={() => onSelect({ kind: "submit" })}
            className={cn(
              "ml-1 flex cursor-pointer items-center rounded px-1 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
              highlightActive && step.kind === "submit"
                ? "text-(--ws-needs-input-text)"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon name="Check" className="size-3.5" aria-hidden />
          </button>
        </Hint>
      </div>
      {(indexToggle && findings.length > 1) || showProgress ? (
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {indexToggle && findings.length > 1 ? (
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
              All findings
            </button>
          ) : null}
          {showProgress ? (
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
});

const SHORT_DECISION: Partial<Record<Mark, string>> = {
  post: "Approved",
  skip: "Skipped",
  discuss: "Discussing",
};

/** Collapsible inline findings index inside the timeline card. */
export function InlineFindingIndex({
  id,
  session,
  drafts,
  step,
  streaming,
  onSelect,
}: FindingRailProps & { id: string }) {
  const groups = groupFindings(session.findings);
  const expected = Math.max(
    session.expectedCount ?? session.findings.length,
    session.findings.length,
  );
  const pending = streaming ? expected - session.findings.length : 0;
  return (
    // Arrow-key roving focus across the buttons inside this findings navigation landmark.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <nav
      id={id}
      aria-label="All findings"
      data-ws-pr-review-index=""
      onKeyDown={moveFocus}
      className="max-h-72 shrink-0 overflow-y-auto border-b border-border/70 bg-surface-recessed/50 px-5 py-2.5"
    >
      <div className="space-y-2.5">
        {groups.map((group) => (
          <div key={group.disposition}>
            <h4 className="m-0 mb-1 px-2 text-xs font-semibold text-muted-foreground">
              {group.heading}
            </h4>
            <ul className="m-0 list-none space-y-0.5 p-0">
              {group.findings.map((finding) => {
                const draft = drafts[finding.id]!;
                const mark = markFor(finding, draft);
                const active = isActive(step, finding.id);
                const decision = SHORT_DECISION[mark];
                return (
                  <li key={finding.id}>
                    <button
                      type="button"
                      data-ws-pr-review-step=""
                      aria-current={active ? "step" : undefined}
                      aria-label={`${finding.title}, ${MARK_LABEL[mark]}`}
                      onClick={() =>
                        onSelect({ kind: "finding", id: finding.id })
                      }
                      className={cn(
                        "flex w-full cursor-pointer items-baseline gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] leading-[1.4] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                        active
                          ? "bg-accent text-foreground"
                          : "text-foreground/90 hover:bg-state-hover hover:text-foreground",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-1.5 block h-[7px] shrink-0 self-start rounded-full",
                          dotClass(mark, false),
                        )}
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        {finding.title}
                      </span>
                      {decision ? (
                        <span
                          className={cn(
                            "shrink-0 text-xs font-medium",
                            mark === "post"
                              ? "text-(--ws-complete-text)"
                              : mark === "discuss"
                                ? "text-(--ws-needs-input-text)"
                                : "text-muted-foreground",
                          )}
                        >
                          {decision}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {pending > 0 ? (
          <p className="m-0 flex items-center gap-2 px-2 text-xs text-muted-foreground">
            <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
            {plural(pending, "more finding")} on the way
          </p>
        ) : null}
        <div className="border-t border-border/60 pt-2">
          <button
            type="button"
            data-ws-pr-review-step=""
            aria-current={step.kind === "submit" ? "step" : undefined}
            onClick={() => onSelect({ kind: "submit" })}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
              step.kind === "submit"
                ? "bg-accent text-foreground"
                : "text-foreground hover:bg-state-hover",
            )}
          >
            <Icon name="Check" className="size-3.5 shrink-0" aria-hidden />
            Submit review
          </button>
        </div>
      </div>
    </nav>
  );
}

/** The expanded dialog's findings list, grouped by disposition. */
export function FindingList({
  session,
  drafts,
  step,
  streaming,
  onSelect,
}: FindingRailProps) {
  const groups = groupFindings(session.findings);
  const expected = Math.max(
    session.expectedCount ?? session.findings.length,
    session.findings.length,
  );
  const pending = streaming ? expected - session.findings.length : 0;
  const approvedCount = session.findings.filter((finding) => {
    const draft = drafts[finding.id]!;
    return !isWithdrawn(finding, draft) && draft.decision === "post";
  }).length;
  return (
    // Arrow-key roving focus across the buttons inside this findings navigation landmark.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <nav
      aria-label="Findings"
      onKeyDown={moveFocus}
      className="flex min-h-0 w-72 shrink-0 flex-col border-r border-border/70 bg-surface-recessed/40"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {groups.map((group) => (
          <div key={group.disposition} className="mb-4 last:mb-0">
            <h4 className="m-0 mb-1 px-2 text-xs font-semibold text-muted-foreground">
              {group.heading}
            </h4>
            <ul className="m-0 list-none space-y-0.5 p-0">
              {group.findings.map((finding) => {
                const draft = drafts[finding.id]!;
                const mark = markFor(finding, draft);
                const active = isActive(step, finding.id);
                return (
                  <li key={finding.id}>
                    <button
                      type="button"
                      data-ws-pr-review-step=""
                      aria-current={active ? "step" : undefined}
                      aria-label={`${finding.title}, ${MARK_LABEL[mark]}`}
                      onClick={() =>
                        onSelect({ kind: "finding", id: finding.id })
                      }
                      className={cn(
                        "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] leading-[1.4] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                        active
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-1.5 block h-[7px] shrink-0 rounded-full",
                          dotClass(mark, false),
                        )}
                      />
                      <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
                        {finding.title}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {pending > 0 ? (
          <p className="m-0 mt-3 flex items-center gap-2 px-2 text-xs text-muted-foreground">
            <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
            {plural(pending, "more finding")} on the way
          </p>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-border/70 p-3">
        <button
          type="button"
          data-ws-pr-review-step=""
          aria-current={step.kind === "submit" ? "step" : undefined}
          onClick={() => onSelect({ kind: "submit" })}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
            step.kind === "submit"
              ? "bg-accent text-foreground"
              : "text-foreground hover:bg-state-hover",
          )}
        >
          <Icon name="Check" className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">Submit review</span>
          {approvedCount > 0 ? (
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {approvedCount}
            </span>
          ) : null}
        </button>
      </div>
    </nav>
  );
}
