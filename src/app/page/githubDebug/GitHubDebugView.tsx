/**
 * Debug-only GitHub tab on the Workstreams page: inspects every GitHub and
 * pull request integration lifecycle in one surface (tracked PR polling and
 * links, PR watches and baselines, PR review sessions and approval cards,
 * GitHub context cache, machine availability, snooze PR wakes, and Waiting
 * recap PR coverage).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, type useRpc } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { PullRequestDebugSnapshot } from "../../../domain/pullRequestDebug.ts";
import { relativeAge } from "../../../domain/presentation.ts";
import type { RpcContract } from "../../../server/contract.ts";
import { ReviewApprovalSection } from "./ReviewApprovalSection.tsx";
import { RuntimeContextSection } from "./RuntimeContextSection.tsx";
import { TimeHint } from "./shared.tsx";
import { TrackedPrSection } from "./TrackedPrSection.tsx";
import { WatchesSection } from "./WatchesSection.tsx";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;
type SectionId = "tracked" | "watches" | "reviews" | "runtime";

const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

export function GitHubDebugView({ rpc }: { rpc: Rpc }) {
  const [snapshot, setSnapshot] = useState<PullRequestDebugSnapshot | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [section, setSection] = useState<SectionId>("tracked");
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [refreshingPrIds, setRefreshingPrIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [busyWatchIds, setBusyWatchIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await rpc.call("pullRequestDebug", null);
      if (!mounted.current) return;
      setSnapshot(next);
      setNow(Date.now());
    } catch (cause) {
      if (!mounted.current) return;
      setError(errorText(cause));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [rpc]);

  const scheduleReload = useCallback(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      void load();
    }, 250);
  }, [load]);

  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => load());
    return () => {
      mounted.current = false;
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  useRealtime("pull-requests-changed", scheduleReload);
  useRealtime("changed", scheduleReload);

  const onRefreshPr = useCallback(
    async (id: string) => {
      setActionError(null);
      setRefreshingPrIds((prev) => new Set(prev).add(id));
      try {
        await rpc.call("pullRequestDebugRefresh", { id });
        await load();
      } catch (cause) {
        if (mounted.current) setActionError(errorText(cause));
      } finally {
        if (mounted.current) {
          setRefreshingPrIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      }
    },
    [rpc, load],
  );

  const onCheckWatchNow = useCallback(
    async (id: string) => {
      setActionError(null);
      setBusyWatchIds((prev) => new Set(prev).add(id));
      try {
        await rpc.call("pullRequestWatchCheckNow", { id });
        await load();
      } catch (cause) {
        if (mounted.current) setActionError(errorText(cause));
      } finally {
        if (mounted.current) {
          setBusyWatchIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      }
    },
    [rpc, load],
  );

  const onCancelWatch = useCallback(
    async (id: string) => {
      setActionError(null);
      setBusyWatchIds((prev) => new Set(prev).add(id));
      try {
        await rpc.call("pullRequestWatchCancel", { id });
        await load();
      } catch (cause) {
        if (mounted.current) setActionError(errorText(cause));
      } finally {
        if (mounted.current) {
          setBusyWatchIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      }
    },
    [rpc, load],
  );

  const onCopyJson = useCallback(async () => {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      setCopied(true);
      setTimeout(() => {
        if (mounted.current) setCopied(false);
      }, 1500);
    } catch (cause) {
      setActionError(errorText(cause));
    }
  }, [snapshot]);

  const activeWatchesCount =
    snapshot?.watches.filter((w) => w.status === "active").length ?? 0;
  const activeReviewCount =
    (snapshot?.reviewSessions.filter(
      (s) => s.status === "streaming" || s.status === "awaiting_review",
    ).length ?? 0) +
    (snapshot?.approvalCards.filter(
      (c) => c.status === "pending" || c.status === "sending",
    ).length ?? 0);
  const readyHostsCount =
    snapshot?.hosts.filter((h) => h.availableForReads).length ?? 0;
  const errorPrCount =
    snapshot?.tracked.filter((row) => row.item.error !== null).length ?? 0;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-ws-github-debug="">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          {snapshot ? (
            <>
              <span>{snapshot.tracked.length} tracked</span>
              <span>{activeWatchesCount} active watches</span>
              <span>{activeReviewCount} open cards</span>
              <span>
                {readyHostsCount} of {snapshot.hosts.length} hosts ready
              </span>
              {errorPrCount > 0 ? (
                <span className="text-(--ws-failed-text)">
                  {errorPrCount} read {errorPrCount === 1 ? "error" : "errors"}
                </span>
              ) : null}
              {snapshot.runtime.spendPaused ? (
                <span className="text-(--ws-needs-input-text)">
                  Spend cap pausing wakes
                </span>
              ) : null}
              <span>
                Snapshot{" "}
                <TimeHint
                  at={snapshot.capturedAt}
                  text={relativeAge(snapshot.capturedAt, now)}
                />
              </span>
            </>
          ) : (
            <span>
              {loading ? "Loading GitHub diagnostics…" : "No snapshot loaded"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2.5 text-xs text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
          >
            {loading ? (
              <Icon
                name="Loading"
                aria-hidden
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            <span>{loading ? "Refreshing" : "Refresh"}</span>
          </button>
          <button
            type="button"
            disabled={!snapshot}
            onClick={() => void onCopyJson()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2.5 text-xs text-foreground hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
          >
            <Icon
              name={copied ? "Check" : "Copy"}
              aria-hidden
              className="size-3.5"
            />
            <span>{copied ? "Copied" : "Copy JSON"}</span>
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="m-0 text-xs text-(--ws-failed-text)">
          Couldn’t load GitHub diagnostics: {error}
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="m-0 text-xs text-(--ws-failed-text)">
          {actionError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="GitHub debug sections"
          className="inline-flex flex-wrap rounded-md border border-border/70 p-0.5 text-xs"
        >
          {(
            [
              ["tracked", "Tracked PRs", snapshot?.tracked.length ?? 0],
              ["watches", "Watches", activeWatchesCount],
              [
                "reviews",
                "Review & approval",
                (snapshot?.reviewSessions.length ?? 0) +
                  (snapshot?.approvalCards.length ?? 0),
              ],
              ["runtime", "Context & pollers", null],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              onClick={() => setSection(id)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                section === id
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{label}</span>
              {count !== null && count > 0 ? (
                <span className="tabular-nums text-[11px] text-muted-foreground">
                  {count}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <input
          type="search"
          aria-label="Filter GitHub diagnostics"
          placeholder="Filter by repo, PR, thread, or host…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-7 w-64 max-w-full rounded-md border border-border/70 bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>

      {snapshot ? (
        section === "tracked" ? (
          <TrackedPrSection
            rows={snapshot.tracked}
            hosts={snapshot.hosts}
            watches={snapshot.watches}
            query={query}
            now={now}
            refreshingIds={refreshingPrIds}
            onRefreshPr={(id) => void onRefreshPr(id)}
          />
        ) : section === "watches" ? (
          <WatchesSection
            watches={snapshot.watches}
            query={query}
            now={now}
            busyIds={busyWatchIds}
            onCheckNow={(id) => void onCheckWatchNow(id)}
            onCancel={(id) => void onCancelWatch(id)}
          />
        ) : section === "reviews" ? (
          <ReviewApprovalSection
            reviewSessions={snapshot.reviewSessions}
            approvalCards={snapshot.approvalCards}
            query={query}
            now={now}
          />
        ) : (
          <RuntimeContextSection snapshot={snapshot} query={query} now={now} />
        )
      ) : null}
    </div>
  );
}
