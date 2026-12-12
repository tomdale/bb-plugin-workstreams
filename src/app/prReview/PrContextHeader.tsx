/**
 * Persistent pull request identity and live context shared by the collapsed
 * timeline card and the expanded review modal, so the reviewer always knows
 * which pull request, branch, status, and commit they are commenting on.
 */
import type { ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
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
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <code className="font-mono text-[11.5px] text-foreground/85">
            {branches.head}
          </code>{" "}
          into{" "}
          <code className="font-mono text-[11.5px] text-foreground/85">
            {branches.base}
          </code>
        </span>
      ) : null}
      {diffstat ? (
        <span className="shrink-0 tabular-nums">
          <span className="text-(--ws-complete-text)">
            +{diffstat.additions}
          </span>{" "}
          <span className="text-(--ws-failed-text)">−{diffstat.deletions}</span>
        </span>
      ) : null}
    </div>
  );
}

export interface PrContextHeaderProps {
  variant: "card" | "modal";
  pullRequest: PrReviewTarget;
  currentHeadSha?: string | null;
  trackedPullRequest?: TrackedPullRequest | null;
  trailing?: ReactNode;
  /** Optional follow-up / prior-review notice shown inside the modal header. */
  notice?: ReactNode;
}

export function PrContextHeader({
  variant,
  pullRequest,
  currentHeadSha,
  trackedPullRequest = null,
  trailing,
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
              className="ws-pr-toned shrink-0 font-medium text-[color:var(--ws-pr-tone)]"
            >
              {ctx.statusLabel}
            </span>
          ) : null}
          {ctx.movedSha ? (
            <span className="shrink-0 font-medium text-(--ws-needs-input-text)">
              Head moved to{" "}
              <code className="font-mono text-[11.5px]">{ctx.movedSha}</code>
            </span>
          ) : (
            <span className="shrink-0 text-muted-foreground">
              at{" "}
              <code className="font-mono text-[11.5px] text-foreground/80">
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
    <header
      data-ws-pr-review-context="modal"
      className="flex shrink-0 items-start justify-between gap-4 border-b border-border/70 bg-surface-recessed px-5 py-3"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {prIcon("size-4")}
          {ctx.title ? (
            <h2 className="m-0 min-w-0 truncate text-[15px] font-semibold leading-[1.35] tracking-[-0.008em] text-foreground">
              {ctx.title}
            </h2>
          ) : (
            <PrRefLink
              label={ctx.label}
              url={ctx.url}
              tracked={trackedPullRequest}
              className="truncate text-[15px] font-semibold leading-[1.35] tracking-[-0.008em] text-foreground"
            />
          )}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pl-6 text-xs text-muted-foreground">
          {ctx.title ? (
            <PrRefLink
              label={ctx.label}
              url={ctx.url}
              tracked={trackedPullRequest}
              className="font-medium text-foreground/85"
            />
          ) : null}
          {ctx.statusLabel ? (
            <span
              data-tone={ctx.tone}
              className="ws-pr-toned shrink-0 font-medium text-[color:var(--ws-pr-tone)]"
            >
              {ctx.statusLabel}
            </span>
          ) : null}
          {ctx.branches ? (
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <code className="font-mono text-[11.5px] text-foreground/85">
                {ctx.branches.head}
              </code>{" "}
              into{" "}
              <code className="font-mono text-[11.5px] text-foreground/85">
                {ctx.branches.base}
              </code>
            </span>
          ) : null}
          {ctx.diffstat ? (
            <span className="shrink-0 tabular-nums">
              <span className="text-(--ws-complete-text)">
                +{ctx.diffstat.additions}
              </span>{" "}
              <span className="text-(--ws-failed-text)">
                −{ctx.diffstat.deletions}
              </span>
            </span>
          ) : null}
          {ctx.movedSha ? (
            <span className="shrink-0 font-medium text-(--ws-needs-input-text)">
              Head moved to{" "}
              <code className="font-mono text-[11.5px]">{ctx.movedSha}</code>
            </span>
          ) : (
            <span className="shrink-0">
              Reviewed{" "}
              <code className="font-mono text-[11.5px] text-foreground/85">
                {ctx.reviewedSha}
              </code>
            </span>
          )}
        </div>
        {notice ? <div className="mt-1 pl-6">{notice}</div> : null}
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-3">{trailing}</div>
      ) : null}
    </header>
  );
}
