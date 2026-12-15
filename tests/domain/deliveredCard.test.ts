import { describe, expect, it } from "vitest";
import {
  DELIVERED_CARD_TOOLS,
  deliveredCardHeader,
  deliveredCardId,
  hasCompactDeliveredCardPrefix,
  isCompactDeliveredCardMessage,
  markdownFence,
} from "../../src/domain/deliveredCard.ts";

describe("deliveredCard helpers", () => {
  it.each(DELIVERED_CARD_TOOLS)(
    "round-trips header and card id for %s",
    (tool) => {
      const header = deliveredCardHeader(tool, "card_123-abc");
      expect(deliveredCardId(`${header}\n\n- Answer: yes`)).toEqual({
        tool,
        id: "card_123-abc",
      });
      expect(isCompactDeliveredCardMessage(header)).toBe(true);
      expect(hasCompactDeliveredCardPrefix(`prefix ${header} suffix`)).toBe(
        true,
      );
    },
  );

  it("matches headers concatenated with adjacent DOM text or clipped previews", () => {
    expect(
      deliveredCardId(
        "Answered RequestPullRequestReviewApproval (card q-42)Outcome: submit",
      ),
    ).toEqual({
      tool: "RequestPullRequestReviewApproval",
      id: "q-42",
    });
    expect(deliveredCardId("Answered AskUserQuestion (card q-99)…")).toEqual({
      tool: "AskUserQuestion",
      id: "q-99",
    });
    expect(
      deliveredCardId("  Answered RequestReviewTriage (card t-7)..."),
    ).toEqual({
      tool: "RequestReviewTriage",
      id: "t-7",
    });
  });

  it("rejects unrelated text and unknown tool names", () => {
    expect(deliveredCardId("Answered UnknownTool (card q-1)")).toBeNull();
    expect(deliveredCardId("The user answered AskUserQuestion")).toBeNull();
    expect(deliveredCardId("Answered AskUserQuestion (card )")).toBeNull();
    expect(isCompactDeliveredCardMessage("hello world")).toBe(false);
  });

  it("picks a fence longer than any backtick run inside content", () => {
    expect(markdownFence("plain text", "markdown")).toBe(
      "```markdown\nplain text\n```",
    );
    const nested = "Before\n```ts\nconst x = 1;\n```\nAfter";
    const fenced = markdownFence(nested, "markdown");
    expect(fenced.startsWith("````markdown\n")).toBe(true);
    expect(fenced.endsWith("\n````")).toBe(true);
    expect(fenced).toContain(nested);
  });
});
