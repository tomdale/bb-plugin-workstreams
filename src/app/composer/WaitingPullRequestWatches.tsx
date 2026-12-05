import { useEffect, useMemo, useState, type ReactNode } from "react";
import { UrlLink, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { parsePullRequestUrl } from "../../domain/pullRequests.ts";
import type { PrWatchSummary, RpcContract } from "../../server/contract.ts";
import { StatusDot } from "../primitives/StatusDot.tsx";
import { useSharedServerStateSelector } from "../serverState.ts";

const EVENT_LABEL = {
  checks_settled: "completed checks",
  checks_failed: "failed checks",
  checks_passed: "passing checks",
  merge_conflicts: "merge conflicts",
  conflicts_resolved: "resolved conflicts",
  new_commits: "new commits",
  review_submitted: "new reviews",
  review_requested: "review requests",
  new_comments: "new comments",
  re_review_needed: "re-review needed",
  ready_to_merge: "merge readiness",
  state_changed: "PR state changes",
  any_change: "any PR change",
} satisfies Record<PrWatchSummary["events"][number], string>;

const ACTION = "h-7 px-2 text-xs max-md:pointer-coarse:h-9";

function WatchRow({ watch }: { watch: PrWatchSummary }) {
  const rpc = useRpc<RpcContract>();
  const [busy, setBusy] = useState<"check" | "cancel" | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (message !== "Still watching" || busy) return;
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message, busy]);
  const run = async (action: "check" | "cancel") => {
    if (busy) return;
    setBusy(action);
    setMessage("");
    try {
      if (action === "check") {
        const { watch: result } = await rpc.call("pullRequestWatchCheckNow", {
          id: watch.id,
        });
        if (result?.status === "active" && !result.waitingForSpendCap)
          setMessage("Still watching");
      } else {
        await rpc.call("pullRequestWatchCancel", { id: watch.id });
      }
    } catch {
      setMessage(
        action === "check"
          ? "Couldn’t check this pull request"
          : "Couldn’t cancel this watch",
      );
    } finally {
      setBusy(null);
    }
  };
  const parsed = parsePullRequestUrl(watch.url);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1 text-xs">
      <StatusDot
        size="sm"
        tone="bg-(--ws-waiting)"
        className="mt-1.5 self-start"
      />
      <div className="min-w-0 flex-1 basis-44 break-words">
        {parsed.ok ? (
          <UrlLink
            href={parsed.target.url}
            className="font-medium text-foreground hover:underline"
          >
            {parsed.target.repository}#{parsed.target.number}
          </UrlLink>
        ) : (
          <span>{watch.prId}</span>
        )}
        <p className="text-muted-foreground">
          Watching for{" "}
          {watch.events.map((event) => EVENT_LABEL[event]).join(", ")}
        </p>
        {watch.note && <p>{watch.note}</p>}
        {watch.waitingForSpendCap && (
          <p role="status" className="text-muted-foreground">
            Waiting for spend cap
          </p>
        )}
        {watch.readError && (
          <p role="status" className="text-muted-foreground">
            Couldn’t read this pull request: {watch.readError}
          </p>
        )}
      </div>
      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className={ACTION}
          disabled={!!busy}
          onClick={() => void run("check")}
        >
          {busy === "check" ? "Checking…" : "Check now"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={ACTION}
          disabled={!!busy}
          onClick={() => void run("cancel")}
        >
          {busy === "cancel" ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
      {message &&
        !(message === "Still watching" && watch.waitingForSpendCap) && (
          <p role="status" className="w-full text-right text-muted-foreground">
            {message}
          </p>
        )}
    </li>
  );
}

export function WaitingPullRequestWatches({
  threadId,
  children,
  compact,
}: {
  threadId: string;
  children: ReactNode;
  compact: boolean;
}) {
  const summaries = useSharedServerStateSelector(
    (server) => server.pullRequestWatches,
  );
  const watches = useMemo(
    () =>
      summaries?.filter(
        (watch) => watch.threadId === threadId && watch.status === "active",
      ),
    [summaries, threadId],
  );
  if (!watches?.length) return children;
  const list = (
    <ul
      aria-label="Watched pull requests"
      className={`thread-scrollbar max-h-[min(40dvh,18rem)] list-none overflow-y-auto overscroll-contain p-0 ${compact ? "mt-1" : "mt-1.5"}`}
    >
      {watches.map((watch) => (
        <WatchRow key={watch.id} watch={watch} />
      ))}
    </ul>
  );
  // Watches that report what the recap waits for replace its countdown; a
  // recap that waits on something else keeps its status check, and shows it.
  if (watches.some((watch) => watch.pausesStatusCheck !== false)) return list;
  return (
    <>
      {list}
      {children}
    </>
  );
}
