import { expect, it } from "vitest";
import {
  exactThreadMention,
  hasThreadMention,
  parseExactThreadMention,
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
it.each([
  "mail@thread:thr_a",
  "see /x/@thread:thr_a/y",
  "@thread:thr_a/y",
  "/threads/thr_aaaa1111bb",
  "feature/fix-thr_aaaa1111bb",
  "thr_aaaa1111bb-1",
  "thr_aaaa1111bb_extra",
  "my_thr_aaaa1111bb",
  "thr_aaaa1111bb.ts",
  "thr_aaaa1111bb:form:int_1",
  "thread:thr_aaaa1111bb",
  "thr_status",
  "thr_recaps",
])("ignores a mention inside a longer word, path, or short id (%s)", (text) =>
  expect(splitThreadMentions(text)).toEqual([text]),
);

it("splits bare canonical 10+ char BB thread ids with surrounding punctuation", () => {
  expect(
    splitThreadMentions(
      "Nest thr_bbbb2222cc under thr_aaaa1111bb; archive (thr_cccc3333dd).",
    ),
  ).toEqual([
    "Nest ",
    { threadId: "thr_bbbb2222cc" },
    " under ",
    { threadId: "thr_aaaa1111bb" },
    "; archive (",
    { threadId: "thr_cccc3333dd" },
    ").",
  ]);
  expect(splitThreadMentions("thr_aaaa1111bb: active work")).toEqual([
    { threadId: "thr_aaaa1111bb" },
    ": active work",
  ]);
});

it("preserves optional #msg=<seq> message hashes on mentions", () => {
  expect(splitThreadMentions("See @thread:thr_a#msg=42 now.")).toEqual([
    "See ",
    { threadId: "thr_a", hash: "#msg=42" },
    " now.",
  ]);
  expect(parseExactThreadMention("@thread:thr_a#msg=12")).toEqual({
    threadId: "thr_a",
    hash: "#msg=12",
  });
  expect(parseExactThreadMention("thr_aaaa1111bb")).toEqual({
    threadId: "thr_aaaa1111bb",
  });
  expect(exactThreadMention("thr_aaaa1111bb")).toBe("thr_aaaa1111bb");
  expect(exactThreadMention("thr_short")).toBeNull();
});

it("splits bare and code-wrapped inline thread mentions while preserving code and links", () => {
  expect(
    splitInlineThreadMentions(
      "Promote `@thread:thr_a`, `thr_aaaa1111bb`, or (@thread:thr_b) over `bb show @thread:thr_c` and `bb show thr_bbbb2222cc`",
    ),
  ).toEqual([
    "Promote ",
    { threadId: "thr_a" },
    ", ",
    { threadId: "thr_aaaa1111bb" },
    ", or (",
    { threadId: "thr_b" },
    ") over `bb show @thread:thr_c` and `bb show thr_bbbb2222cc`",
  ]);
  expect(
    splitInlineThreadMentions("See https://example.com/@thread:thr_a"),
  ).toEqual(["See https://example.com/@thread:thr_a"]);
  expect(
    splitInlineThreadMentions("See https://example.com/threads/thr_aaaa1111bb"),
  ).toEqual(["See https://example.com/threads/thr_aaaa1111bb"]);
  expect(
    splitInlineThreadMentions("[docs](https://example.com/@thread:thr_a)"),
  ).toEqual(["[docs](https://example.com/@thread:thr_a)"]);
});

it("detects whether text has a renderable inline thread mention", () => {
  expect(hasThreadMention("Promote @thread:thr_a")).toBe(true);
  expect(hasThreadMention("Promote `@thread:thr_a`")).toBe(true);
  expect(hasThreadMention("Reuse thr_aaaa1111bb + archive 1")).toBe(true);
  expect(hasThreadMention("Reuse `thr_aaaa1111bb`")).toBe(true);
  expect(hasThreadMention("Plain option")).toBe(false);
  expect(hasThreadMention("Check thr_status")).toBe(false);
  expect(hasThreadMention("Run `bb show @thread:thr_a`")).toBe(false);
  expect(hasThreadMention("Run `bb show thr_aaaa1111bb`")).toBe(false);
  expect(hasThreadMention("https://example.com/@thread:thr_a")).toBe(false);
});
