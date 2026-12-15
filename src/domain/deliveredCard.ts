/**
 * Compact header and Markdown formatting helpers for interactive card answers
 * delivered back to a thread as user messages (`AskUserQuestion`,
 * `RequestPullRequestApproval`, `RequestPullRequestReviewApproval`, and
 * `RequestReviewTriage`).
 *
 * The header carries the `ws_question` row ID so the timeline renderer can
 * hydrate the full receipt from SQLite without embedding redundant raw JSON
 * in the agent's context window.
 */

export const DELIVERED_CARD_TOOLS = [
  "AskUserQuestion",
  "RequestPullRequestApproval",
  "RequestPullRequestReviewApproval",
  "RequestReviewTriage",
] as const;

export type DeliveredCardTool = (typeof DELIVERED_CARD_TOOLS)[number];

// No trailing whitespace assertion after `)`: DOM `textContent` concatenates
// adjacent `<p>` / `<ul>` blocks without inserting newlines.
const DELIVERED_CARD_HEADER_RE =
  /^Answered (AskUserQuestion|RequestPullRequestApproval|RequestPullRequestReviewApproval|RequestReviewTriage) \(card ([0-9a-zA-Z_-]+)\)/;

export function deliveredCardHeader(
  tool: DeliveredCardTool,
  id: string,
): string {
  return `Answered ${tool} (card ${id})`;
}

export function deliveredCardId(
  text: string,
): { tool: DeliveredCardTool; id: string } | null {
  const match = DELIVERED_CARD_HEADER_RE.exec(text.trimStart());
  if (!match) return null;
  return {
    tool: match[1] as DeliveredCardTool,
    id: match[2]!,
  };
}

export function isCompactDeliveredCardMessage(text: string): boolean {
  return deliveredCardId(text) !== null;
}

/** Fast aggregate check before walking descendant elements in a timeline row. */
export function hasCompactDeliveredCardPrefix(text: string): boolean {
  return text.includes("Answered ") && text.includes("(card ");
}

/**
 * Wraps arbitrary text in a backtick code fence longer than any backtick run
 * inside `content`, so embedded Markdown code blocks never break out.
 */
export function markdownFence(content: string, lang = ""): string {
  let maxRun = 0;
  for (const match of content.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  const body = content.endsWith("\n") ? content : `${content}\n`;
  return `${fence}${lang}\n${body}${fence}`;
}
