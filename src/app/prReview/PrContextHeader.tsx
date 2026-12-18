/**
 * Persistent pull request identity and live context shared by the collapsed
 * timeline card and the expanded review modal, so the reviewer always knows
 * which pull request, branch, status, and commit they are commenting on.
 */
import type { ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { ReviewModalHeader } from "../kits/cards/index.ts";
import { Diffstat } from "../kits/code/index.ts";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type { PrReviewTarget } from "../../server/prReview/contracts.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { PullRequestPopover } from "../pullRequests/PullRequestPopover.tsx";
import {
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
  statusHeading,
} from "../pullRequests/model.ts";
import {
  pullRequestLabel,
  pullRequestUrl,
  shortSha,
} from "./pr-review-state.ts";

export interface ResolvedPrContext {
  label: string;
  url: string | null;
  title: string | null;
  shape: ReturnType<typeof pullRequestShape>;
  tone: ReturnType<typeof pullRequestTone>;
  statusLabel: string | null;
  branches: { head: string; base: string } | null;
  diffstat: { files: number; additions: number; deletions: number } | null;
  reviewedSha: string;
  movedSha: string | null;
}

export function resolvePrContext(
  pullRequest: PrReviewTarget,
  currentHeadSha: string | null | undefined,
  tracked: TrackedPullRequest | null | undefined,
): ResolvedPrContext {
  const label = pullRequestLabel(pullRequest);
  const url = safeExternalUrl(pullRequestUrl(pullRequest));
  const title = pullRequest.title?.trim() || tracked?.title.trim() || null;
  const shape = tracked ? pullRequestShape(tracked.status) : "open";
  const tone = tracked ? pullRequestTone(tracked) : "muted";
  const statusLabel = tracked ? statusHeading(tracked, Date.now()) : null;
  const branches =
    tracked && tracked.headRefName && tracked.baseRefName
      ? { head: tracked.headRefName, base: tracked.baseRefName }
      : null;
  const diffstat =
    tracked &&
    (tracked.changedFiles > 0 || tracked.additions > 0 || tracked.deletions > 0)
      ? {
          files: tracked.changedFiles,
          additions: tracked.additions,
          deletions: tracked.deletions,
        }
      : null;
  const reviewedSha = shortSha(pullRequest.headSha);
  const movedSha =
    currentHeadSha && currentHeadSha !== pullRequest.headSha
      ? shortSha(currentHeadSha)
      : null;
  return {
    label,
    url,
    title,
    shape,
    tone,
    statusLabel,
    branches,
    diffstat,
    reviewedSha,
    movedSha,
  };
}

function PrRefLink({
  label,
  url,
  tracked,
  className,
}: {
  label: string;
  url: string | null;
  tracked: TrackedPullRequest | null | undefined;
  className?: string;
}) {
  const content = url ? (
    <UrlLink
      href={url}
      className={cn(
        "underline decoration-border underline-offset-2 transition-colors hover:text-foreground hover:decoration-foreground",
        className,
      )}
    >
      {label}
    </UrlLink>
  ) : (
    <span className={className}>{label}</span>
  );
  if (!tracked) return content;
  return (
    <PullRequestPopover pr={tracked} side="bottom" align="start">
      {(trigger) => (
        <span
          role="presentation"
          className="inline-flex min-w-0 items-center"
          onPointerEnter={trigger.onPointerEnter}
          onPointerLeave={trigger.onPointerLeave}
          onFocus={trigger.onFocus}
          onBlur={trigger.onBlur}
          onKeyDown={trigger.onKeyDown}
        >
          {url ? (
            <UrlLink
              href={url}
              aria-describedby={trigger["aria-describedby"]}
              onClick={() => trigger.close()}
              className={cn(
                "underline decoration-border underline-offset-2 transition-colors hover:text-foreground hover:decoration-foreground",
                className,
              )}
            >
              {label}
            </UrlLink>
          ) : (
            <span
              aria-describedby={trigger["aria-describedby"]}
              className={className}
            >
              {label}
            </span>
          )}
        </span>
      )}
    </PullRequestPopover>
  );
}

export function PrBranchesAndStats({
  branches,
  diffstat,
  className,
}: {
  branches: ResolvedPrContext["branches"];
  diffstat: ResolvedPrContext["diffstat"];
  className?: string;
}) {
  if (!branches && !diffstat) return null;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground",
        className,
      )}
    >
      {branches ? (
        <span className="inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap">
          <code className="inline min-w-0 truncate font-mono text-[11.5px] text-foreground/85">
            {branches.head}
          </code>
          <span className="shrink-0">into</span>
          <code className="inline shrink-0 font-mono text-[11.5px] text-foreground/85">
            {branches.base}
          </code>
        </span>
      ) : null}
      {diffstat ? (
        <Diffstat
          additions={diffstat.additions}
          deletions={diffstat.deletions}
          showZero
        />
      ) : null}
    </div>
  );
}

/**
 * Reusable pull request metadata strip (repo#number with hover card, live
 * check/merge status, branch pair, diffstat, and commit SHA) for modal headers
 * across `PrReviewForm` and `ReviewTriageForm`.
 */
export function PrContextMetaItems({
  label,
  url,
  tracked,
  statusLabel,
  tone,
  branches,
  diffstat,
  reviewedSha,
  movedSha,
  shaPrefix = "Reviewed",
  showLabel = true,
}: {
  label: string;
  url: string | null;
  tracked: TrackedPullRequest | null | undefined;
  statusLabel: string | null;
  tone: ReturnType<typeof pullRequestTone>;
  branches: ResolvedPrContext["branches"];
  diffstat: ResolvedPrContext["diffstat"];
  reviewedSha?: string | null;
  movedSha?: string | null;
  shaPrefix?: string;
  showLabel?: boolean;
}) {
  return (
    <>
      {showLabel ? (
        <PrRefLink
          label={label}
          url={url}
          tracked={tracked}
          className="shrink-0 font-medium text-foreground/85"
        />
      ) : null}
      {statusLabel ? (
        <span
          data-tone={tone}
          className="ws-pr-toned shrink-0 whitespace-nowrap font-medium text-[color:var(--ws-pr-tone)]"
        >
          {statusLabel}
        </span>
      ) : null}
      {branches ? (
        <span className="inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap">
          <code className="inline min-w-0 truncate font-mono text-[11.5px] text-foreground/85">
            {branches.head}
          </code>
          <span className="shrink-0">into</span>
          <code className="inline shrink-0 font-mono text-[11.5px] text-foreground/85">
            {branches.base}
          </code>
        </span>
      ) : null}
      {diffstat ? (
        <Diffstat
          additions={diffstat.additions}
          deletions={diffstat.deletions}
          showZero
        />
      ) : null}
      {movedSha ? (
        <span className="inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap font-medium text-(--ws-needs-input-text)">
          <span>Head moved to</span>
          <code className="inline font-mono text-[11.5px]">{movedSha}</code>
        </span>
      ) : reviewedSha ? (
        <span className="inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap">
          <span>{shaPrefix}</span>
          <code className="inline font-mono text-[11.5px] text-foreground/85">
            {reviewedSha}
          </code>
        </span>
      ) : null}
    </>
  );
}

export interface PrContextHeaderProps {
  variant: "card" | "modal";
  pullRequest: PrReviewTarget;
  currentHeadSha?: string | null;
  trackedPullRequest?: TrackedPullRequest | null;
  trailing?: ReactNode;
  /** Optional close handler for the modal header's standard close button. */
  onClose?: () => void;
  /** Optional follow-up / prior-review notice shown inside the modal header. */
  notice?: ReactNode;
}

export function PrContextHeader({
  variant,
  pullRequest,
  currentHeadSha,
  trackedPullRequest = null,
  trailing,
  onClose,
  notice,
}: PrContextHeaderProps) {
  const ctx = resolvePrContext(pullRequest, currentHeadSha, trackedPullRequest);
  const prIcon = (sizeClass: string) => (
    <span
      data-tone={ctx.tone}
      aria-hidden="true"
      className={cn(
        "ws-pr-toned inline-flex shrink-0 items-center text-[color:var(--ws-pr-tone)]",
      )}
    >
      <Icon name={PULL_REQUEST_ICON[ctx.shape]} className={sizeClass} />
    </span>
  );

  if (variant === "card") {
    return (
      <div
        data-ws-pr-review-context="card"
        className="-mx-4 -mt-3 mb-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-[calc(var(--radius-lg,0.5rem)-1px)] border-b border-border/70 bg-surface-recessed px-4 py-2 text-xs"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            {prIcon("size-3.5")}
            <PrRefLink
              label={ctx.label}
              url={ctx.url}
              tracked={trackedPullRequest}
              className="truncate font-medium text-foreground"
            />
          </span>
          {ctx.statusLabel ? (
            <span
              data-tone={ctx.tone}
              className="ws-pr-toned shrink-0 whitespace-nowrap font-medium text-[color:var(--ws-pr-tone)]"
            >
              {ctx.statusLabel}
            </span>
          ) : null}
          {ctx.movedSha ? (
            <span className="inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap font-medium text-(--ws-needs-input-text)">
              <span>Head moved to</span>
              <code className="inline font-mono text-[11.5px]">
                {ctx.movedSha}
              </code>
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap text-muted-foreground">
              <span>at</span>
              <code className="inline font-mono text-[11.5px] text-foreground/80">
                {ctx.reviewedSha}
              </code>
            </span>
          )}
        </div>
        {trailing ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {trailing}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <ReviewModalHeader
      dataContext="modal"
      icon={prIcon("size-4")}
      title={
        ctx.title ? (
          ctx.title
        ) : (
          <PrRefLink
            label={ctx.label}
            url={ctx.url}
            tracked={trackedPullRequest}
            className="truncate text-foreground"
          />
        )
      }
      meta={
        <PrContextMetaItems
          label={ctx.label}
          url={ctx.url}
          tracked={trackedPullRequest}
          statusLabel={ctx.statusLabel}
          tone={ctx.tone}
          branches={ctx.branches}
          diffstat={ctx.diffstat}
          reviewedSha={ctx.reviewedSha}
          movedSha={ctx.movedSha}
          showLabel={Boolean(ctx.title)}
        />
      }
      notice={notice}
      trailing={trailing}
      onClose={onClose}
    />
  );
}
