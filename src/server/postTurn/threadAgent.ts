import type { Recap } from "../../domain/recap.ts";
import { getMeta, setMeta, type Database } from "../db.ts";

export const THREAD_RESPONSE_SKILL = "workstreams-response";
export const THREAD_RESPONSE_INSTRUCTIONS = `In Thread agent mode, you write the finished Markdown. For substantial answers, use the ${THREAD_RESPONSE_SKILL} skill before reporting the result. When WorkstreamsRecap is available, use its feedback to shape the reply. Keep exact-output requests exact.`;

const THREAD_AGENT_RESPONSES_KEY = "thread-agent-responses";

export class ThreadAgentResponses {
  private readonly authors = new Map<string, string | null>();

  constructor(
    private readonly enabled: () => boolean,
    private readonly db?: Database,
  ) {
    if (db) this.load(db);
  }

  private load(db: Database) {
    const raw = getMeta(db, THREAD_AGENT_RESPONSES_KEY);
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return;
      for (const [threadId, value] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
        if (typeof value === "string" || value === null) {
          this.authors.set(threadId, value);
        }
      }
    } catch {
      /* Ignore malformed stored state and start clean. */
    }
  }

  private persist() {
    if (!this.db) return;
    setMeta(
      this.db,
      THREAD_AGENT_RESPONSES_KEY,
      JSON.stringify(Object.fromEntries(this.authors)),
    );
  }

  configure(threadId: string, selected: boolean) {
    if (!selected) {
      if (this.authors.delete(threadId)) this.persist();
    } else if (!this.authors.has(threadId)) {
      this.authors.set(threadId, null);
      this.persist();
    }
  }

  feedback(threadId: string, recap: Recap) {
    if (!this.enabled() || !this.authors.has(threadId)) return null;
    if (this.authors.get(threadId) !== recap.id) {
      this.authors.set(threadId, recap.id);
      this.persist();
    }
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
    if (reported) {
      this.authors.set(threadId, null);
      this.persist();
    }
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
