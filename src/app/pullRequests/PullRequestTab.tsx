/**
 * The thread side panel's Pull request tab: one of the thread's linked pull
 * requests in the shared detail view, a switcher across the others when it
 * links several, and a field to link another by its URL. Beside a thread the
 * view lets go of a pull request by unlinking this thread only.
 */
import { useEffect, useState } from "react";
import {
  experimental_useAppPanel,
  type ExperimentalThreadTabProps,
  type JsonValue,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { LinkPullRequestForm } from "./LinkPullRequestForm.tsx";
import { PullRequestDetail } from "./PullRequestDetail.tsx";
import { pullRequestShape, statusTone } from "./model.ts";
import { openPullRequestTab, parsePullRequestTabParams } from "./panel.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
  useReadOnOpen,
} from "./store.ts";

const TEXT = "text-[13px] leading-[1.45]";

export function ThreadPullRequestTab({
  threadId,
  params,
}: ExperimentalThreadTabProps & { params: JsonValue | null }) {
  const panel = experimental_useAppPanel();
  const requested = parsePullRequestTabParams(params)?.id ?? null;
  const [chosen, setChosen] = useState(requested);
  useEffect(() => setChosen(requested), [requested]);
  const linked = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );
  const status = usePullRequestSelector((state) => state.status);
  const [linking, setLinking] = useState(false);
  // A tab opened for one pull request stays bound to it: when the thread no
  // longer links it, the tab says so rather than showing, and offering to
  // unlink, another. A tab opened without one shows the thread's first.
  const pr = chosen
    ? (linked.find((item) => item.id === chosen) ?? null)
    : (linked[0] ?? null);
  const missing = chosen !== null && pr === null && status === "ready";
  useReadOnOpen(pr && pr.status !== "merged" ? pr.id : null);

  // Each pull request has its own tab, titled by its number; a BB without a
  // side panel to open one in flips this tab instead.
  const show = (next: TrackedPullRequest) => {
    if (next.id === pr?.id) return;
    if (!openPullRequestTab(panel, next)) setChosen(next.id);
  };
  const empty = status === "ready" && linked.length === 0 && !missing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5">
        {linked.length > 1 || (missing && linked.length > 0) ? (
          <Switcher items={linked} current={pr?.id ?? null} onShow={show} />
        ) : (
          <span className="flex-1" />
        )}
        {empty || linking ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1 px-2 text-muted-foreground"
            onClick={() => setLinking(true)}
          >
            <Icon name="Plus" aria-hidden className="size-3.5" />
            Link pull request
          </Button>
        )}
      </div>
      {linking || empty ? (
        <div className="shrink-0 px-4 pt-2">
          {empty ? (
            <p className={cn("m-0 mb-2 text-muted-foreground", TEXT)}>
              No pull requests are linked to this thread.
            </p>
          ) : null}
          <LinkPullRequestForm
            key={threadId}
            threadId={threadId}
            autoFocus={linking}
            onCancel={empty ? undefined : () => setLinking(false)}
            onLinked={(item) => {
              setLinking(false);
              // A numbered tab keeps its pull request and opens the new one
              // in its own tab; a tab opened without one shows it here.
              if (requested === null || !openPullRequestTab(panel, item))
                setChosen(item.id);
            }}
          />
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="@container/pr box-border w-full px-4 pb-10">
          {pr ? (
            <PullRequestDetail
              pr={pr}
              place={{ kind: "thread", threadId }}
              focusTitle={false}
            />
          ) : missing ? (
            <p
              role="status"
              data-unlinked=""
              className={cn("m-0 mt-4 text-muted-foreground", TEXT)}
            >
              No longer linked to this thread.
            </p>
          ) : status === "loading" ? (
            <p
              role="status"
              className={cn("m-0 mt-4 text-muted-foreground", TEXT)}
            >
              Loading pull requests…
            </p>
          ) : status === "error" ? (
            <p
              role="alert"
              className={cn("m-0 mt-4 text-muted-foreground", TEXT)}
            >
              Couldn’t load pull requests.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The thread's linked pull requests by number, the shown one pressed. */
function Switcher({
  items,
  current,
  onShow,
}: {
  items: readonly TrackedPullRequest[];
  current: string | null;
  onShow: (pr: TrackedPullRequest) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Linked pull requests"
      className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
    >
      {items.map((pr) => (
        <button
          key={pr.id}
          type="button"
          aria-pressed={pr.id === current}
          aria-label={`Pull request ${pr.number}: ${pr.title}`}
          data-tone={statusTone(pr.status)}
          onClick={() => onShow(pr)}
          className={cn(
            "ws-pr-toned inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[12px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            pr.id === current
              ? "bg-state-active font-medium text-foreground"
              : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className="inline-flex text-[color:var(--ws-pr-tone)]"
          >
            <Icon
              name={PULL_REQUEST_ICON[pullRequestShape(pr.status)]}
              aria-hidden
              className="size-3.5"
            />
          </span>
          #{pr.number}
        </button>
      ))}
    </div>
  );
}
