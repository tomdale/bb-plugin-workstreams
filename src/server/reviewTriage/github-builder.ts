import { reviewTarget } from "../prReview/target.ts";
import type {
  ReviewTriageGithubOperation,
  ReviewTriageGithubPlan,
  ReviewTriagePullRequest,
  ReviewTriageResultItem,
} from "./contracts.ts";

const REPLY_THREAD_MUTATION =
  "mutation($input: AddPullRequestReviewThreadReplyInput!) { addPullRequestReviewThreadReply(input: $input) { comment { id url } } }";
const RESOLVE_THREAD_MUTATION =
  "mutation($input: ResolveReviewThreadInput!) { resolveReviewThread(input: $input) { thread { id isResolved } } }";

/**
 * Builds the exact ordered GitHub API operations for approved reply and
 * thread-resolution decisions. Replies always precede thread resolutions for
 * the same thread—even when multiple items target the same thread—so GitHub
 * records every comment before resolving the thread once.
 */
export function buildReviewTriageGithubPlan({
  pullRequest,
  resultItems,
}: {
  pullRequest?: ReviewTriagePullRequest;
  resultItems: readonly ReviewTriageResultItem[];
}): ReviewTriageGithubPlan | undefined {
  if (!pullRequest) return undefined;
  const operations: ReviewTriageGithubOperation[] = [];
  const pendingResolves = new Map<string, ReviewTriageGithubOperation>();
  const lastReplyIndexByThread = new Map<string, number>();

  for (const item of resultItems) {
    if (item.decision !== "reply" || !item.reply) continue;
    const threadId = item.threadId;
    const commentId = item.commentId;
    const body = item.reply.body.trim();
    const resolveThread = Boolean(item.reply.resolveThread && threadId);

    if (threadId) {
      if (body.length > 0) {
        lastReplyIndexByThread.set(threadId, operations.length);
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
      if (resolveThread && !pendingResolves.has(threadId)) {
        pendingResolves.set(threadId, {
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

  // Insert each thread's single resolve_thread immediately after its final
  // reply_thread (or at the end for resolve-only threads).
  const ordered: ReviewTriageGithubOperation[] = [];
  const emittedResolves = new Set<string>();
  for (let i = 0; i < operations.length; i += 1) {
    const op = operations[i]!;
    ordered.push(op);
    if (op.kind === "graphql" && op.action === "reply_thread") {
      const threadId = (
        op.variables.input as { pullRequestReviewThreadId?: string }
      ).pullRequestReviewThreadId;
      if (
        threadId &&
        lastReplyIndexByThread.get(threadId) === i &&
        pendingResolves.has(threadId)
      ) {
        ordered.push(pendingResolves.get(threadId)!);
        emittedResolves.add(threadId);
      }
    }
  }
  for (const [threadId, op] of pendingResolves) {
    if (!emittedResolves.has(threadId)) ordered.push(op);
  }

  if (ordered.length === 0) return undefined;
  return {
    hostname: reviewTarget(pullRequest).hostname,
    operations: ordered,
  };
}
