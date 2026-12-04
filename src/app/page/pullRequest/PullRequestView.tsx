/**
 * A tracked pull request on the Workstreams page: the back control, then the
 * shared detail view (`pullRequests/PullRequestDetail.tsx`). Here the view
 * lets go of a pull request by untracking it for every thread; beside a
 * thread it unlinks only that thread.
 */
import { useEffect, type ReactNode } from "react";
import { PullRequestDetail } from "../../pullRequests/PullRequestDetail.tsx";
import {
  usePullRequest,
  usePullRequestSelector,
  useReadOnOpen,
} from "../../pullRequests/store.ts";
import { setOpenPullRequest } from "../../pullRequests/route.ts";
import { BackButton } from "../overview/Overview.tsx";

/** The page around a pull request: the back control, then what `children` say. */
function Frame({
  onBack,
  children,
}: {
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="@container/pr mx-auto box-border w-full max-w-3xl px-5 pb-16 pt-6 md:px-8">
        <BackButton onClick={onBack} />
        {children}
      </div>
    </div>
  );
}

export function PullRequestView({
  id,
  onBack,
}: {
  /** A tracked pull request's id, as the sidebar row opens it. */
  id: string;
  onBack: () => void;
}) {
  const pr = usePullRequest(id);
  const status = usePullRequestSelector((state) => state.status);
  // The sidebar marks the pull request whose view is open.
  useEffect(() => {
    setOpenPullRequest(id);
    return () => setOpenPullRequest(null);
  }, [id]);
  useReadOnOpen(id);

  if (!pr) {
    const message =
      status === "loading"
        ? "Loading pull request…"
        : status === "error"
          ? "Couldn’t load pull requests."
          : "This pull request is no longer tracked. It stops being tracked when no thread links it.";
    return (
      <Frame onBack={onBack}>
        <p
          role={status === "error" ? "alert" : "status"}
          className="mt-10 text-[13px] leading-[1.45] text-muted-foreground"
        >
          {message}
        </p>
      </Frame>
    );
  }
  return (
    <Frame onBack={onBack}>
      <PullRequestDetail pr={pr} place={{ kind: "page" }} />
    </Frame>
  );
}
