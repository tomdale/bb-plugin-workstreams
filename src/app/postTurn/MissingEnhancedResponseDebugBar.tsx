/**
 * Compact debug-mode bar drawn below a finished assistant message that has no
 * stored enhanced response. Shows why composition failed or was skipped, links to the
 * recorded presentation trace when one exists, and offers a one-click retry or
 * on-demand generation.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { experimental_Icon as Icon, useRpc } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "@/lib/portal-scope";
import type { PresentationIssue } from "../../domain/postTurn/message.ts";
import type { RpcContract } from "../../server/contract.ts";
import { InspectButton } from "../debug/InspectButton.tsx";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { requestPresentationRefresh } from "./enhancedResponseFormState.ts";

type LocalError = {
  reason: string;
  beforeClickIssueAt: number | null;
  settledIssueAt: number | null;
};

export function MissingEnhancedResponseDebugBar({
  threadId,
  turnId,
  issue,
  isPending,
  isChecking,
  isLatestRow,
  armGeneration,
}: {
  threadId: string;
  turnId: string;
  issue: PresentationIssue | null;
  isPending: boolean;
  isChecking: boolean;
  isLatestRow: boolean;
  armGeneration?: () => (() => void) | undefined;
}) {
  const scope = usePortalScopeProps();
  const rpc = useRpc<RpcContract>();
  const thread = useSidebarThread(threadId);
  const isRunning = thread?.status === "active";
  const [generating, setGenerating] = useState(false);
  const [localError, setLocalError] = useState<LocalError | null>(null);
  const latestIssueRef = useRef(issue);
  useEffect(() => {
    latestIssueRef.current = issue;
  });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const supersededByFreshIssue =
    localError !== null &&
    issue !== null &&
    issue.updatedAt !== localError.beforeClickIssueAt &&
    (issue.updatedAt !== localError.settledIssueAt ||
      issue.reason === localError.reason);
  const activeLocalError =
    localError && !supersededByFreshIssue ? localError.reason : null;

  const busy = generating || isPending || isChecking;

  const regenerate = useCallback(() => {
    if (busy) return;
    setGenerating(true);
    setLocalError(null);
    const beforeClickIssueAt = latestIssueRef.current?.updatedAt ?? null;
    const disarm = armGeneration?.();
    void rpc
      .call("presentation_generate", { threadId, turnId })
      .then(
        async ({ outcome }) => {
          if (outcome.kind === "stored") {
            const docTurns = await requestPresentationRefresh(threadId);
            if (!mountedRef.current) return;
            if (docTurns === undefined || docTurns?.has(turnId)) return;
            disarm?.();
            setLocalError({
              reason:
                docTurns === null
                  ? "Enhanced response was saved, but refreshing the thread failed."
                  : "Enhanced response was saved, but could not be displayed for this turn.",
              beforeClickIssueAt,
              settledIssueAt: latestIssueRef.current?.updatedAt ?? null,
            });
            return;
          }
          if (outcome.reason === "This response already has one.") {
            const docTurns = await requestPresentationRefresh(threadId);
            if (!mountedRef.current) return;
            if (docTurns?.has(turnId)) return;
            disarm?.();
            setLocalError({
              reason:
                docTurns === null
                  ? "Server reported an existing enhanced response, but refreshing the thread failed."
                  : "Server reported an existing enhanced response, but none could be loaded for this turn.",
              beforeClickIssueAt,
              settledIssueAt: latestIssueRef.current?.updatedAt ?? null,
            });
            return;
          }
          disarm?.();
          if (!mountedRef.current) return;
          setLocalError({
            reason: outcome.reason,
            beforeClickIssueAt,
            settledIssueAt: latestIssueRef.current?.updatedAt ?? null,
          });
        },
        (error: unknown) => {
          disarm?.();
          if (!mountedRef.current) return;
          const reason =
            error instanceof Error && error.message
              ? error.message
              : "Could not generate enhanced response.";
          setLocalError({
            reason,
            beforeClickIssueAt,
            settledIssueAt: latestIssueRef.current?.updatedAt ?? null,
          });
        },
      )
      .finally(() => {
        if (mountedRef.current) setGenerating(false);
      });
  }, [armGeneration, busy, rpc, threadId, turnId]);

  if (isRunning && isLatestRow && !issue && !busy && !activeLocalError) {
    return null;
  }

  const retrying = busy && !generating && issue?.kind === "failed";
  const failedReason =
    activeLocalError ?? (issue?.kind === "failed" ? issue.reason : null);
  const state = retrying
    ? "retrying"
    : busy
      ? "generating"
      : failedReason
        ? "failed"
        : issue
          ? issue.kind
          : "missing";

  const showTrace = Boolean(!activeLocalError && issue?.traceId);

  return (
    <div
      data-bb-plugin-root=""
      data-bb-plugin={scope["data-bb-plugin"]}
      data-ws-post-turn-debug=""
      data-ws-enhanced-debug-state={state}
      className="mt-2 mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 px-2 text-[12px] leading-[18px]"
    >
      {busy ? (
        <>
          <Icon
            name="Spinner"
            aria-hidden
            className="size-3 shrink-0 animate-spin text-muted-foreground"
          />
          <span className="text-muted-foreground">
            {retrying
              ? "Retrying enhanced response:"
              : "Generating enhanced response…"}
          </span>
          {retrying && issue ? (
            <span className="min-w-0 break-words text-destructive-text/90">
              {issue.reason}
            </span>
          ) : null}
          {retrying && showTrace && issue?.traceId ? (
            <InspectButton
              target={{ traceIds: [issue.traceId] }}
              title="Enhanced response trace"
              label="Inspect enhanced response trace"
            />
          ) : null}
        </>
      ) : failedReason ? (
        <>
          <Icon
            name="Bug"
            aria-hidden
            className="size-3 shrink-0 text-destructive-text/80"
          />
          <span className="font-medium text-destructive-text">
            Enhanced response failed:
          </span>
          <span className="min-w-0 break-words text-destructive-text/90">
            {failedReason}
          </span>
          {showTrace && issue?.traceId ? (
            <InspectButton
              target={{ traceIds: [issue.traceId] }}
              title="Enhanced response trace"
              label="Inspect enhanced response trace"
            />
          ) : null}
          <button
            type="button"
            data-ws-regenerate-enhanced-response=""
            onClick={regenerate}
            className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Retry
          </button>
        </>
      ) : issue ? (
        <>
          <Icon
            name="Bug"
            aria-hidden
            className="size-3 shrink-0 text-muted-foreground/75"
          />
          <span className="min-w-0 break-words text-muted-foreground">
            No enhanced response: {issue.reason}
          </span>
          {showTrace && issue.traceId ? (
            <InspectButton
              target={{ traceIds: [issue.traceId] }}
              title="Enhanced response trace"
              label="Inspect enhanced response trace"
            />
          ) : null}
          <button
            type="button"
            data-ws-regenerate-enhanced-response=""
            onClick={regenerate}
            className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Generate
          </button>
        </>
      ) : (
        <>
          <Icon
            name="Bug"
            aria-hidden
            className="size-3 shrink-0 text-muted-foreground/75"
          />
          <span className="text-muted-foreground">No enhanced response</span>
          <button
            type="button"
            data-ws-regenerate-enhanced-response=""
            onClick={regenerate}
            className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Generate
          </button>
        </>
      )}
    </div>
  );
}
