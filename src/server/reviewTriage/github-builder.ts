import { reviewTarget } from "../prReview/target.ts";
import type {
  ReviewTriageGithubOperation,
  ReviewTriageGithubPlan,
  ReviewTriagePullRequest,
  ReviewTriageResultItem,
  ReviewTriageStoredItem,
} from "./contracts.ts";

const REPLY_THREAD_MUTATION =
  "mutation($input: AddPullRequestReviewThreadReplyInput!) { addPullRequestReviewThreadReply(input: $input) { comment { id url } } }";
const RESOLVE_THREAD_MUTATION =
  "mutation($input: ResolveReviewThreadInput!) { resolveReviewThread(input: $input) { thread { id isResolved } } }";

export function triageGithubHostname(
  pullRequest: ReviewTriagePullRequest,
): string {
  return reviewTarget({
    repository: pullRequest.repository,
    number: pullRequest.number,
    ...(pullRequest.url ? { url: pullRequest.url } : {}),
  }).hostname;
}

/**
 * Builds the exact ordered GitHub API operations for approved reply and
 * thread-resolution decisions. Replies always precede thread resolutions for
 * the same thread so GitHub records the comment before closing the thread.
 */
export function buildReviewTriageGithubPlan({
  pullRequest,
  storedItems,
  resultItems,
}: {
  pullRequest?: ReviewTriagePullRequest;
  storedItems: readonly ReviewTriageStoredItem[];
  resultItems: readonly ReviewTriageResultItem[];
}): ReviewTriageGithubPlan | undefined {
  if (!pullRequest) return undefined;
  const byId = new Map(storedItems.map((item) => [item.id, item]));
  const operations: ReviewTriageGithubOperation[] = [];

  for (const item of resultItems) {
    if (item.decision !== "reply" || !item.reply) continue;
    const stored = byId.get(item.id);
    const threadId = item.threadId ?? stored?.source?.threadId;
    const commentId = item.commentId ?? stored?.source?.commentId;
    const body = item.reply.body.trim();
    const resolveThread = Boolean(item.reply.resolveThread && threadId);

    if (threadId) {
      if (body.length > 0) {
        operations.push({
          kind: "graphql",
          itemId: item.id,
          action: "reply_thread",
          query: REPLY_THREAD_MUTATION,
          variables: {
            input: {
              pullRequestReviewThreadId: threadId,
              body,
            },
          },
        });
      }
      if (resolveThread) {
        operations.push({
          kind: "graphql",
          itemId: item.id,
          action: "resolve_thread",
          query: RESOLVE_THREAD_MUTATION,
          variables: {
            input: {
              threadId,
            },
          },
        });
      }
      continue;
    }

    if (commentId !== undefined && body.length > 0) {
      operations.push({
        kind: "rest",
        itemId: item.id,
        action: "reply_comment",
        method: "POST",
        endpoint: `/repos/${pullRequest.repository}/pulls/${pullRequest.number}/comments/${commentId}/replies`,
        body: { body },
      });
      continue;
    }

    if (body.length > 0) {
      operations.push({
        kind: "rest",
        itemId: item.id,
        action: "issue_comment",
        method: "POST",
        endpoint: `/repos/${pullRequest.repository}/issues/${pullRequest.number}/comments`,
        body: { body },
      });
    }
  }

  if (operations.length === 0) return undefined;
  return {
    hostname: triageGithubHostname(pullRequest),
    operations,
  };
}
