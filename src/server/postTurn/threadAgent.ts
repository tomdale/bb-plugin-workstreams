import type { Recap } from "../../domain/recap.ts";

export const THREAD_RESPONSE_SKILL = "workstreams-response";
export const THREAD_RESPONSE_INSTRUCTIONS = `In Thread agent mode, you write the finished Markdown. For substantial answers, use the ${THREAD_RESPONSE_SKILL} skill before reporting the result. When WorkstreamsRecap is available, use its feedback to shape the reply. Keep exact-output requests exact.`;

export class ThreadAgentResponses {
  private readonly authors = new Map<string, string | null>();

  constructor(private readonly enabled: () => boolean) {}

  configure(threadId: string, selected: boolean) {
    if (!selected) this.authors.delete(threadId);
    else if (!this.authors.has(threadId)) this.authors.set(threadId, null);
  }

  feedback(threadId: string, recap: Recap) {
    if (!this.enabled() || !this.authors.has(threadId)) return null;
    this.authors.set(threadId, recap.id);
    return threadResponseFeedback(recap);
  }

  isLive(threadId: string, recap: Recap) {
    return (
      this.enabled() &&
      recap.state === "complete" &&
      this.authors.get(threadId) === recap.id
    );
  }

  // A switch to Presenter after tool execution must not recompose that same reply.
  finish(threadId: string) {
    const reported = this.authors.get(threadId);
    if (reported) this.authors.set(threadId, null);
    return Boolean(reported);
  }
}

function threadResponseFeedback(recap: Recap): string {
  if (recap.state === "blocked")
    return "Name the blocker and the smallest action the reader can take to unblock the work.";
  if (recap.state === "waiting")
    return "Say what is still running and when you will check again.";
  const guidance = [];
  if (recap.links.length)
    guidance.push(
      "Pair each artifact link with what to inspect. Use the review steps to explain the change.",
    );
  else if (recap.review.length)
    guidance.push(
      "Start with what changed, then tell the reader where to check it and what to expect.",
    );
  const summary = [
    recap.headline,
    ...recap.latest.map((item) =>
      typeof item === "string" ? item : item.text,
    ),
  ].join(" ");
  if (
    /\b(retr(?:y|ied|ies)|rer[au]n|timeouts?|timed out|fail(?:ed|ures?)?)\b/i.test(
      summary,
    )
  )
    guidance.push(
      "Keep failed runs visible beside the retry results. Say which checks still need a full rerun.",
    );
  if (
    /\b(recommend(?:ed)?|compar(?:e|ed|ison)|decision|tradeoffs?|proposal)\b/i.test(
      summary,
    )
  )
    guidance.push(
      "Explain the choice through one example and say what evidence would change it.",
    );
  if (!guidance.length)
    guidance.push(
      "Lead with the consequence for the reader. Keep verification and its limits together.",
    );
  return guidance.join(" ");
}
