/**
 * Canonical pull request chip shell shared by enhanced response PR chips
 * (`inline`) and the row above the composer (`bar`).
 *
 * Owns the chip element, its tone and status data attributes, and the hover
 * behavior: a tracked pull request shows `PullRequestPopover`, an untracked one
 * falls back to a `Hint` when the caller supplies `hint`. Callers supply the
 * chip's content because each variant lays out different parts.
 */
import type { MouseEvent, ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type { PrWatchSummary } from "../../server/contract.ts";
import { Hint } from "../Hint.tsx";
import { Chip } from "../primitives/index.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { PullRequestPopover } from "./PullRequestPopover.tsx";
import type { PullRequestShape, PullRequestTone } from "./model.ts";

export type PullRequestChipVariant = "inline" | "bar";

const CHIP_CLASS: Readonly<Record<PullRequestChipVariant, string>> = {
  inline: "ws-enhanced-pr-chip ws-pr-toned",
  bar: "ws-thread-pr-chip ws-pr-toned",
};

const WRAPPER_CLASS: Readonly<Record<PullRequestChipVariant, string>> = {
  inline: "inline-flex max-w-full min-w-0 align-baseline",
  bar: "inline-flex max-w-full min-w-0",
};

export interface PullRequestChipProps {
  variant?: PullRequestChipVariant;
  /** The tracked pull request; its popover opens on hover and focus. */
  tracked?: TrackedPullRequest | null;
  /** Optional active watch for this pull request. */
  watch?: PrWatchSummary | null;
  /** Safe external URL; the chip renders as a link only when present. */
  href: string | null;
  tone: PullRequestTone;
  shape: PullRequestShape;
  ariaLabel: string;
  /** Canonical `owner/repo#number` written to `data-doc-pr`. */
  docRef?: string;
  /** Runs on a click of the link after an open popover closes. */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Tooltip body for an untracked pull request; omitted means none. */
  hint?: ReactNode;
  children: ReactNode;
}

/** Standard icon + `#number` + clipped title body for `bar` PR chips. */
export function PullRequestBarChipContent({
  shape,
  number,
  title,
}: {
  shape: PullRequestShape;
  number: number;
  title: string;
}) {
  return (
    <>
      <span className="ws-thread-pr-icon" aria-hidden>
        <Icon
          name={PULL_REQUEST_ICON[shape]}
          aria-hidden
          className="size-3.5"
        />
      </span>
      <span className="ws-thread-pr-id" aria-hidden>
        #{number}
      </span>
      <span className="ws-thread-pr-title" aria-hidden>
        {title}
      </span>
    </>
  );
}

export function PullRequestChip({
  variant = "inline",
  tracked,
  watch,
  href,
  tone,
  shape,
  ariaLabel,
  docRef,
  onNavigate,
  hint,
  children,
}: PullRequestChipProps) {
  const className = CHIP_CLASS[variant];

  if (tracked) {
    return (
      <PullRequestPopover
        pr={tracked}
        watch={watch}
        shape={shape}
        tone={tone}
        side="top"
        align="start"
      >
        {(trigger) => (
          <span className={WRAPPER_CLASS[variant]}>
            {href ? (
              <Chip asChild variant={variant} tone={tone} className={className}>
                <UrlLink
                  href={href}
                  data-doc-pr={docRef}
                  data-pr-state={shape}
                  data-status={tracked.status}
                  aria-label={ariaLabel}
                  aria-describedby={trigger["aria-describedby"]}
                  onClick={(event) => {
                    trigger.close();
                    onNavigate?.(event);
                  }}
                  onPointerEnter={trigger.onPointerEnter}
                  onPointerLeave={trigger.onPointerLeave}
                  onFocus={trigger.onFocus}
                  onBlur={trigger.onBlur}
                  onKeyDown={trigger.onKeyDown}
                >
                  {children}
                </UrlLink>
              </Chip>
            ) : (
              <Chip asChild variant={variant} tone={tone} className={className}>
                <button
                  type="button"
                  data-doc-pr={docRef}
                  data-pr-state={shape}
                  data-status={tracked.status}
                  aria-label={ariaLabel}
                  onPointerEnter={trigger.onPointerEnter}
                  onPointerLeave={trigger.onPointerLeave}
                  onFocus={trigger.onFocus}
                  onBlur={trigger.onBlur}
                  onKeyDown={trigger.onKeyDown}
                >
                  {children}
                </button>
              </Chip>
            )}
          </span>
        )}
      </PullRequestPopover>
    );
  }

  const chip = href ? (
    <Chip asChild variant={variant} tone={tone} className={className}>
      <UrlLink
        href={href}
        data-doc-pr={docRef}
        data-pr-state={shape}
        aria-label={ariaLabel}
        onClick={onNavigate}
      >
        {children}
      </UrlLink>
    </Chip>
  ) : (
    <Chip
      variant={variant}
      tone={tone}
      role="img"
      data-doc-pr={docRef}
      data-pr-state={shape}
      aria-label={ariaLabel}
      className={className}
    >
      {children}
    </Chip>
  );
  return hint ? (
    <Hint side="top" label={hint}>
      {chip}
    </Hint>
  ) : (
    chip
  );
}
