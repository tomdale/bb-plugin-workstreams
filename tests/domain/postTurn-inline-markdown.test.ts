import { describe, expect, it } from "vitest";
import { validateDocument } from "../../src/domain/postTurn/document.ts";
import { parseInlineMarkdown } from "../../src/domain/postTurn/inlineMarkdown.ts";
import {
  normalizePresentationOutput,
  presentationOutputSchema,
} from "../../src/server/inference/presentation/prompt.ts";

describe("parseInlineMarkdown", () => {
  it("returns plain strings untouched when no code or link syntax appears", () => {
    expect(parseInlineMarkdown("All checks passed.")).toBe(
      "All checks passed.",
    );
    expect(parseInlineMarkdown("Keep **bold** and *italics* literal.")).toBe(
      "Keep **bold** and *italics* literal.",
    );
    expect(parseInlineMarkdown("")).toBe("");
  });

  it("parses inline code spans including multi-backtick spans and angle brackets", () => {
    expect(
      parseInlineMarkdown("Run `bb thread log <subagent-id>` locally."),
    ).toEqual(["Run ", { code: "bb thread log <subagent-id>" }, " locally."]);
    expect(parseInlineMarkdown("Escaped ``a`b`` span.")).toEqual([
      "Escaped ",
      { code: "a`b" },
      " span.",
    ]);
  });

  it("parses file links with optional #L and :line ranges and strips backticked labels", () => {
    expect(
      parseInlineMarkdown("Updated [`driver.ts`](src/driver.ts#L10-L24)."),
    ).toEqual([
      "Updated ",
      { file: "src/driver.ts", label: "driver.ts", line: 10, endLine: 24 },
      ".",
    ]);
    expect(
      parseInlineMarkdown(
        "See [host.ts](src/host.ts:42) and [a.ts](a.ts:1-5).",
      ),
    ).toEqual([
      "See ",
      { file: "src/host.ts", label: "host.ts", line: 42 },
      " and ",
      { file: "a.ts", label: "a.ts", line: 1, endLine: 5 },
      ".",
    ]);
    expect(
      parseInlineMarkdown("Report: [Q4 Notes](</Users/me/Q4 Notes.pdf>)"),
    ).toEqual([
      "Report: ",
      { file: "/Users/me/Q4 Notes.pdf", label: "Q4 Notes" },
    ]);
  });

  it("parses HTTP(S) URLs including balanced parentheses and routes unsafe schemes to url spans for validation", () => {
    expect(
      parseInlineMarkdown(
        "Read [Foo](https://en.wikipedia.org/wiki/Foo_(bar)) now.",
      ),
    ).toEqual([
      "Read ",
      { url: "https://en.wikipedia.org/wiki/Foo_(bar)", label: "Foo" },
      " now.",
    ]);
    expect(parseInlineMarkdown("[Click](javascript:alert(1))")).toEqual([
      { url: "javascript:alert(1)", label: "Click" },
    ]);
  });

  it("leaves unclosed backticks or broken links as literal text", () => {
    expect(parseInlineMarkdown("Unclosed `tick and [broken](link")).toBe(
      "Unclosed `tick and [broken](link",
    );
  });
});

describe("normalizePresentationOutput", () => {
  it("normalizes blocks envelopes, parses inline Markdown, and omits empty sentinels", () => {
    const normalized = normalizePresentationOutput({
      kind: "blocks",
      plan: null,
      blocks: [
        {
          type: "section",
          title: "Updated `driver.ts`",
          blocks: [
            {
              type: "rows",
              title: "",
              items: [
                {
                  label: "Change",
                  text: "Edited [driver.ts](src/driver.ts#L12) for `<tag>`.",
                  detail: "",
                },
              ],
            },
            {
              type: "checks",
              title: "",
              scope: "local",
              items: [
                {
                  name: "Tests",
                  result: "passed",
                  detail: "",
                  passed: 12,
                  failed: 0,
                  skipped: -1,
                },
              ],
            },
            {
              type: "links",
              title: "Files",
              items: [
                {
                  label: "Driver",
                  file: "src/driver.ts",
                  line: 12,
                  endLine: 0,
                  url: "",
                },
                {
                  label: "PR #9",
                  file: "",
                  line: 0,
                  endLine: 0,
                  url: "https://github.com/acme/repo/pull/9",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.document).toEqual({
      version: 1,
      blocks: [
        {
          type: "section",
          title: ["Updated ", { code: "driver.ts" }],
          blocks: [
            {
              type: "rows",
              items: [
                {
                  label: "Change",
                  text: [
                    "Edited ",
                    { file: "src/driver.ts", label: "driver.ts", line: 12 },
                    " for ",
                    { code: "<tag>" },
                    ".",
                  ],
                },
              ],
            },
            {
              type: "checks",
              scope: "local",
              items: [
                {
                  name: "Tests",
                  result: "passed",
                  totals: { passed: 12, failed: 0 },
                },
              ],
            },
            {
              type: "links",
              title: "Files",
              items: [
                { label: "Driver", file: "src/driver.ts", line: 12 },
                {
                  label: "PR #9",
                  url: "https://github.com/acme/repo/pull/9",
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("rejects unsafe URL schemes after inline Markdown parsing via validateDocument", () => {
    const normalized = normalizePresentationOutput({
      kind: "blocks",
      plan: null,
      blocks: [{ type: "paragraph", text: "See [bad](javascript:alert(1))." }],
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(false);
    if (!valid.ok)
      expect(valid.issues[0]?.message).toContain("https:// or http://");
  });

  it("returns a flat non-recursive Brief schema compatible with Google, OpenAI, and Anthropic", () => {
    const google = JSON.stringify(
      presentationOutputSchema("google/gemini-3.1-flash-lite"),
    );
    const openai = JSON.stringify(
      presentationOutputSchema("openai/gpt-6-luna"),
    );
    const anthropic = JSON.stringify(
      presentationOutputSchema("anthropic/claude-sonnet-5.5"),
    );
    expect(google).toBe(openai);
    expect(anthropic).toBe(openai);
    expect(google).toContain('"$ref":"#/$defs/brief"');
    expect(google).not.toContain('"$ref":"#/$defs/block"');
    expect(google).not.toContain('"const":"section"');
  });
});
