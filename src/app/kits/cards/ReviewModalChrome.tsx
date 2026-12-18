/**
 * Shared structural chrome for Workstreams' expanded review modals
 * (`PrReviewForm`, `ReviewTriageForm`, and `PrApprovalForm`):
 *
 * - `ReviewModalHeader`: recessed header bar with optional leading icon,
 *   15px title, indented metadata strip, optional notice, trailing status/controls,
 *   a hairline divider, and the standard close button.
 * - `ReviewModalSidebar`: 17rem left navigation rail with grouped 13px step
 *   rows, uniform 7px status dots, optional secondary status lines, and a
 *   pinned bottom terminal step carrying the `G` shortcut keycap.
 * - `ReviewModalNavButtons`: quiet `Prev K` / `Next J` footer navigation pair
 *   separated from `Dismiss` by a hairline divider.
 */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { FOOTER_BUTTON_CLASS, Hint, KeyChip } from "../../primitives/index.ts";
import { moveStepFocus, type StepRailTone } from "./StepRail.tsx";

function ModalCloseButton({
  onClose,
  label = "Close",
}: {
  onClose: () => void;
  label?: string;
}) {
  return (
    <Hint
      label={
        <>
          {label}
          <KeyChip variant="quiet">Esc</KeyChip>
        </>
      }
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={onClose}
        className="size-7 text-muted-foreground hover:text-foreground"
      >
        <Icon name="X" className="size-4" aria-hidden />
      </Button>
    </Hint>
  );
}

export interface ReviewModalHeaderProps {
  /** Leading icon aligned with the title's first line (indents metadata/notice to align under the title). */
  icon?: ReactNode;
  /** Primary modal title (rendered inside an `<h2>` when plain text/inline nodes). */
  title: ReactNode;
  /** Optional metadata strip rendered below the title (PR link, status, branches, diffstat, SHA). */
  meta?: ReactNode;
  /** Optional follow-up or prior-review notice below the metadata strip. */
  notice?: ReactNode;
  /** Optional right-side readout or controls placed before the close divider. */
  trailing?: ReactNode;
  /** Called when the standard header close button is clicked. */
  onClose?: () => void;
  closeLabel?: string;
  /** Optional data attribute value for `data-ws-pr-review-context` or testing hooks. */
  dataContext?: string;
}

export function ReviewModalHeader({
  icon,
  title,
  meta,
  notice,
  trailing,
  onClose,
  closeLabel = "Close",
  dataContext,
}: ReviewModalHeaderProps) {
  const indentClass = icon ? "pl-6" : undefined;
  return (
    <header
      data-ws-review-modal-header=""
      data-ws-pr-review-context={dataContext}
      className="flex shrink-0 items-start justify-between gap-4 border-b border-border/70 bg-surface-recessed px-5 py-3.5"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <h2 className="m-0 min-w-0 truncate text-[15px] font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">
            {title}
          </h2>
        </div>
        {meta ? (
          <div
            className={cn(
              "mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-[1.4] text-muted-foreground",
              indentClass,
            )}
          >
            {meta}
          </div>
        ) : null}
        {notice ? (
          <div className={cn("mt-1.5", indentClass)}>{notice}</div>
        ) : null}
      </div>
      {trailing || onClose ? (
        <div className="flex shrink-0 items-center gap-2.5 self-center">
          {trailing}
          {trailing && onClose ? (
            <span
              aria-hidden="true"
              className="h-4 w-px shrink-0 bg-border/70"
            />
          ) : null}
          {onClose ? (
            <ModalCloseButton onClose={onClose} label={closeLabel} />
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

export interface ReviewModalSidebarItem {
  id: string;
  title: string;
  ariaLabel: string;
  tone: StepRailTone;
  mark?: string;
  active: boolean;
  /** Mutes and strikes through skipped/withdrawn rows. */
  dimmed?: boolean;
  /** Optional concise secondary line (e.g. "Approved", "From sam", "Deferred"). */
  detail?: string | null;
  /** Tone for `detail` text when representing a decision state. */
  detailTone?: "complete" | "discuss" | "muted";
  onSelect: () => void;
}

export interface ReviewModalSidebarGroup {
  key: string;
  heading: string;
  items: readonly ReviewModalSidebarItem[];
}

export interface ReviewModalSidebarTerminal {
  label: string;
  active: boolean;
  count?: number;
  shortcut?: string;
  onSelect: () => void;
}

function sidebarDotClass(tone: StepRailTone): string {
  switch (tone) {
    case "complete":
      return "bg-(--ws-complete-text)";
    case "skip":
      return "border border-foreground/45 bg-transparent";
    case "discuss":
      return "bg-(--ws-needs-input-strong)";
    default:
      return "bg-foreground/20 group-hover:bg-foreground/40";
  }
}

export interface ReviewModalSidebarProps {
  ariaLabel: string;
  stepDataAttr: string;
  groups: readonly ReviewModalSidebarGroup[];
  footerNote?: ReactNode;
  terminal: ReviewModalSidebarTerminal;
}

export function ReviewModalSidebar({
  ariaLabel,
  stepDataAttr,
  groups,
  footerNote,
  terminal,
}: ReviewModalSidebarProps) {
  const stepSelector = `[${stepDataAttr}]`;
  const stepAttr = { [stepDataAttr]: "" };
  return (
    // Arrow-key roving focus across the focusable step buttons inside this navigation landmark.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <nav
      aria-label={ariaLabel}
      data-ws-review-modal-sidebar=""
      onKeyDown={(event) => moveStepFocus(event, stepSelector)}
      className="flex min-h-0 w-[17rem] shrink-0 flex-col border-r border-border/70 bg-surface-recessed/40"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
        {groups.map((group) => (
          <div key={group.key} className="mb-4 last:mb-0">
            <h4 className="m-0 mb-1.5 px-2.5 text-[11.5px] font-medium leading-[1.3] text-muted-foreground">
              {group.heading}
            </h4>
            <ul className="m-0 list-none space-y-0.5 p-0">
              {group.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    {...stepAttr}
                    data-mark={item.mark}
                    aria-current={item.active ? "step" : undefined}
                    aria-label={item.ariaLabel}
                    onClick={item.onSelect}
                    className={cn(
                      "group flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                      item.active
                        ? "bg-accent text-foreground"
                        : "text-foreground/85 hover:bg-state-hover hover:text-foreground",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-1.5 block size-[7px] shrink-0 rounded-full transition-colors",
                        sidebarDotClass(item.tone),
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "line-clamp-2 block text-[13px] leading-[1.35] [overflow-wrap:anywhere]",
                          item.active ? "font-medium" : "font-normal",
                          item.dimmed &&
                            "text-muted-foreground line-through decoration-muted-foreground/60",
                        )}
                      >
                        {item.title}
                      </span>
                      {item.detail ? (
                        <span
                          className={cn(
                            "mt-0.5 block truncate text-[11.5px] leading-[1.3]",
                            item.detailTone === "complete"
                              ? "font-medium text-(--ws-complete-text)"
                              : item.detailTone === "discuss"
                                ? "font-medium text-(--ws-needs-input-text)"
                                : "text-muted-foreground",
                          )}
                        >
                          {item.detail}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {footerNote ? <div className="mt-3 px-2.5">{footerNote}</div> : null}
      </div>

      <div className="shrink-0 border-t border-border/70 p-2.5">
        <button
          type="button"
          {...stepAttr}
          aria-current={terminal.active ? "step" : undefined}
          onClick={terminal.onSelect}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
            terminal.active
              ? "bg-accent text-foreground"
              : "text-foreground/90 hover:bg-state-hover hover:text-foreground",
          )}
        >
          <Icon name="Check" className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{terminal.label}</span>
          {terminal.count !== undefined && terminal.count > 0 ? (
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {terminal.count}
            </span>
          ) : null}
          {terminal.shortcut ? (
            <KeyChip variant="quiet" className="ml-0.5">
              {terminal.shortcut}
            </KeyChip>
          ) : null}
        </button>
      </div>
    </nav>
  );
}

/**
 * Quiet `Prev K` / `Next J` step navigation buttons paired with a hairline
 * divider beside `Dismiss` in the modal footer.
 */
export function ReviewModalNavButtons({
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
}: {
  onPrev: () => void;
  onNext: () => void;
  prevDisabled: boolean;
  nextDisabled: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <span
        aria-hidden="true"
        className="mx-1 h-3.5 w-px shrink-0 bg-border/70"
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-keyshortcuts="K"
        className={cn("px-2 text-muted-foreground", FOOTER_BUTTON_CLASS)}
        disabled={prevDisabled}
        onClick={onPrev}
      >
        Prev
        <KeyChip variant="quiet">K</KeyChip>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-keyshortcuts="J"
        className={cn("px-2 text-muted-foreground", FOOTER_BUTTON_CLASS)}
        disabled={nextDisabled}
        onClick={onNext}
      >
        Next
        <KeyChip variant="quiet">J</KeyChip>
      </Button>
    </span>
  );
}
