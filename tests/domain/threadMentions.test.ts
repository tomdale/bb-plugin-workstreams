import { expect, it } from "vitest";
import {
  hasThreadMention,
  splitInlineThreadMentions,
  splitThreadMentions,
} from "../../src/domain/threadMentions.ts";

it("splits literal text around thread mentions", () => {
  expect(
    splitThreadMentions("@thread:thr_a runs it, then (@thread:thr_b)."),
  ).toEqual([
    { threadId: "thr_a" },
    " runs it, then (",
    { threadId: "thr_b" },
    ").",
  ]);
});
it("leaves text with no mention whole", () => {
  expect(splitThreadMentions("Plain.")).toEqual(["Plain."]);
  expect(splitThreadMentions("")).toEqual([""]);
});
it.each(["mail@thread:thr_a", "see /x/@thread:thr_a/y", "@thread:thr_a/y"])(
  "ignores a mention inside a longer word or path (%s)",
  (text) => expect(splitThreadMentions(text)).toEqual([text]),
);

it("splits bare and code-wrapped inline thread mentions while preserving code and links", () => {
  expect(
    splitInlineThreadMentions(
      "Promote `@thread:thr_a` or (@thread:thr_b) over `bb show @thread:thr_c`",
    ),
  ).toEqual([
    "Promote ",
    { threadId: "thr_a" },
    " or (",
    { threadId: "thr_b" },
    ") over `bb show @thread:thr_c`",
  ]);
  expect(
    splitInlineThreadMentions("See https://example.com/@thread:thr_a"),
  ).toEqual(["See https://example.com/@thread:thr_a"]);
  expect(
    splitInlineThreadMentions("[docs](https://example.com/@thread:thr_a)"),
  ).toEqual(["[docs](https://example.com/@thread:thr_a)"]);
});

it("detects whether text has a renderable inline thread mention", () => {
  expect(hasThreadMention("Promote @thread:thr_a")).toBe(true);
  expect(hasThreadMention("Promote `@thread:thr_a`")).toBe(true);
  expect(hasThreadMention("Plain option")).toBe(false);
  expect(hasThreadMention("Run `bb show @thread:thr_a`")).toBe(false);
  expect(hasThreadMention("https://example.com/@thread:thr_a")).toBe(false);
});
