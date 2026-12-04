/**
 * Progress through a review: a compact dot rail in the docked card and a
 * grouped findings list in the expanded dialog. A filled green dot is a
 * comment to post, a hollow ring a skipped finding, amber a Discuss note,
 * muted undecided, and the wide bar the finding on screen. While findings
 * stream in, the slots still to come pulse softly.
 */
import type { KeyboardEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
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
import { Keys } from "./ui.tsx";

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
}

/** The docked card's rail. */
export function FindingRail({
  session,
  drafts,
  step,
  streaming,
  onSelect,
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
    <div className="mb-1.5 flex min-w-0 shrink-0 items-center gap-2.5 border-b border-border pb-1">
      <div
        role="group"
        aria-label="Findings"
        onKeyDown={moveFocus}
        className="flex shrink-0 items-center"
      >
        {findings.map((finding, position) => {
          const draft = drafts[finding.id]!;
          const mark = markFor(finding, draft);
          const active = isActive(step, finding.id);
          return (
            <button
              key={finding.id}
              type="button"
              data-ws-pr-review-step=""
              data-mark={mark}
              aria-current={active ? "step" : undefined}
              aria-label={`Finding ${position + 1} of ${expected}: ${finding.title}, ${MARK_LABEL[mark]}`}
              onClick={() => onSelect({ kind: "finding", id: finding.id })}
              className="group flex cursor-pointer items-center px-[3px] py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring max-md:pointer-coarse:py-[16px]"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "block h-[7px] rounded-full transition-all duration-150 motion-reduce:transition-none",
                  dotClass(mark, active),
                )}
              />
            </button>
          );
        })}
        {Array.from({ length: Math.max(0, pending) }, (_, slot) => (
          <span
            key={`pending-${slot}`}
            data-ws-pr-review-pending=""
            aria-hidden="true"
            className="flex items-center px-[3px] py-2"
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
              Submit review<Keys>G</Keys>
            </>
          }
        >
          <button
            type="button"
            data-ws-pr-review-step=""
            aria-current={step.kind === "submit" ? "step" : undefined}
            aria-label="Submit review"
            aria-keyshortcuts="G"
            onClick={() => onSelect({ kind: "submit" })}
            className={cn(
              "ml-1 flex cursor-pointer items-center rounded px-1 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
              step.kind === "submit"
                ? "text-(--ws-needs-input-text)"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon name="Check" className="size-3.5" aria-hidden />
          </button>
        </Hint>
      </div>
      <span
        aria-live="polite"
        className="ml-auto shrink-0 text-xs font-medium tabular-nums text-muted-foreground"
      >
        {progress}
      </span>
    </div>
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
  return (
    <nav
      aria-label="Findings"
      onKeyDown={moveFocus}
      className="flex min-h-0 w-64 shrink-0 flex-col overflow-y-auto border-r border-border pr-3"
    >
      {groups.map((group) => (
        <div key={group.disposition} className="mb-3">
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
                      "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] leading-[1.4] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                      active
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-[5px] block h-[7px] shrink-0 rounded-full",
                        dotClass(mark, false),
                      )}
                    />
                    <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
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
        <p className="m-0 mb-3 flex items-center gap-2 px-2 text-xs text-muted-foreground">
          <Icon name="Spinner" className="size-3 animate-spin" aria-hidden />
          {plural(pending, "more finding")} on the way
        </p>
      ) : null}
      <button
        type="button"
        data-ws-pr-review-step=""
        aria-current={step.kind === "submit" ? "step" : undefined}
        onClick={() => onSelect({ kind: "submit" })}
        className={cn(
          "mt-auto flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
          step.kind === "submit"
            ? "bg-accent text-foreground"
            : "text-foreground hover:bg-state-hover",
        )}
      >
        <Icon name="Check" className="size-3.5 shrink-0" aria-hidden />
        Submit review
      </button>
    </nav>
  );
}
