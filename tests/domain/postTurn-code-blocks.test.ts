import { describe, expect, it } from "vitest";
import {
  extractResponseCodeBlocks,
  formatCodeBlockManifest,
  sliceResponseCodeBlock,
} from "../../src/domain/postTurn/codeBlocks.ts";

describe("extractResponseCodeBlocks", () => {
  it("extracts fenced code blocks in document order with language and heading context", () => {
    const response = [
      "Here is the proposed script.",
      "",
      "### Default router: `src/sync/event-router.ts`",
      "",
      '```ts title="event-router.ts"',
      "export const config = {",
      "  name: 'Route repository events',",
      "};",
      "```",
      "",
      "### Example customization",
      "",
      "```tsx",
      "if (job.name === 'flaky') continue;",
      "```",
    ].join("\r\n");

    const blocks = extractResponseCodeBlocks(response);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      id: "code_1",
      language: "ts",
      code: "export const config = {\n  name: 'Route repository events',\n};",
      lines: 3,
      chars: 61,
      context: "Default router: src/sync/event-router.ts",
    });
    expect(blocks[1]).toEqual({
      id: "code_2",
      language: "tsx",
      code: "if (job.name === 'flaky') continue;",
      lines: 1,
      chars: 35,
      context: "Example customization",
    });
    expect(formatCodeBlockManifest(blocks)).toEqual([
      {
        id: "code_1",
        language: "ts",
        lines: 3,
        chars: 61,
        context: "Default router: src/sync/event-router.ts",
      },
      {
        id: "code_2",
        language: "tsx",
        lines: 1,
        chars: 35,
        context: "Example customization",
      },
    ]);
  });

  it("handles nested triple-backticks inside quadruple-backtick fences and tilde fences", () => {
    const response = [
      "````markdown",
      "Example snippet:",
      "```ts",
      "const x = 1;",
      "```",
      "````",
      "",
      "~~~sql",
      "SELECT 1;",
      "~~~",
    ].join("\n");

    const blocks = extractResponseCodeBlocks(response);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.language).toBe("markdown");
    expect(blocks[0]?.code).toBe("Example snippet:\n```ts\nconst x = 1;\n```");
    expect(blocks[0]?.lines).toBe(4);
    expect(blocks[1]?.language).toBe("sql");
    expect(blocks[1]?.code).toBe("SELECT 1;");
  });

  it("skips empty fences and drops invalid language identifiers", () => {
    const response = [
      "```ts",
      "   ",
      "```",
      "",
      "```not/a/valid/lang",
      "echo ok",
      "```",
    ].join("\n");

    const blocks = extractResponseCodeBlocks(response);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.id).toBe("code_1");
    expect(blocks[0]?.language).toBeUndefined();
    expect(blocks[0]?.code).toBe("echo ok");
  });
});

describe("sliceResponseCodeBlock", () => {
  const block = {
    id: "code_1",
    language: "ts",
    code: ["line 1", "line 2", "line 3", "line 4", "line 5"].join("\n"),
    lines: 5,
    chars: 34,
  };

  it("returns the full block when neither bound is provided", () => {
    expect(sliceResponseCodeBlock(block)).toEqual({
      ok: true,
      code: block.code,
    });
  });

  it("slices a 1-based inclusive line range and clamps mild endLine overshoot", () => {
    expect(sliceResponseCodeBlock(block, 2, 4)).toEqual({
      ok: true,
      code: "line 2\nline 3\nline 4",
      startLine: 2,
    });
    expect(sliceResponseCodeBlock(block, 4, 10)).toEqual({
      ok: true,
      code: "line 4\nline 5",
      startLine: 4,
    });
  });

  it("rejects out-of-range startLine or inverted ranges", () => {
    expect(sliceResponseCodeBlock(block, 6, 8)).toEqual({
      ok: false,
      error: 'codeRef "code_1" startLine 6 is outside its 1–5 line range.',
    });
    expect(sliceResponseCodeBlock(block, 4, 2)).toEqual({
      ok: false,
      error: 'codeRef "code_1" endLine 2 is before startLine 4.',
    });
  });
});
