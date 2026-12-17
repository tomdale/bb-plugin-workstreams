import { describe, expect, it } from "vitest";
import type { EnhancedResponseDocument } from "../../src/domain/postTurn/document.ts";
import {
  extractEnhancedResponseCommitPlacement,
  extractEnhancedResponseDiffContext,
  extractRawRichTextFileRefs,
  extractRichTextCommitShas,
  firstFileMentionIndices,
  normalizeWorkspaceFilePath,
  shortDiffFileLabels,
} from "../../src/domain/postTurn/fileDiffs.ts";

describe("normalizeWorkspaceFilePath", () => {
  it("normalizes relative paths, leading dot-slash, and line anchors", () => {
    expect(normalizeWorkspaceFilePath("./src/server/prompt.ts#L10-L20")).toBe(
      "src/server/prompt.ts",
    );
    expect(
      normalizeWorkspaceFilePath("eval/enhanced-response-cases.ts:815"),
    ).toBe("eval/enhanced-response-cases.ts");
  });

  it("strips workspaceRoot from absolute paths and rejects external paths", () => {
    expect(
      normalizeWorkspaceFilePath(
        "/repo/worktree/src/app/View.tsx#L42",
        "/repo/worktree",
      ),
    ).toBe("src/app/View.tsx");
    expect(
      normalizeWorkspaceFilePath("/etc/hosts", "/repo/worktree"),
    ).toBeNull();
    expect(
      normalizeWorkspaceFilePath("/repo/worktree/src/a.ts", null),
    ).toBeNull();
  });

  it("rejects URLs, directories, and traversal segments", () => {
    expect(
      normalizeWorkspaceFilePath("https://github.com/acme/web/pull/1"),
    ).toBeNull();
    expect(normalizeWorkspaceFilePath("src/server/")).toBeNull();
    expect(normalizeWorkspaceFilePath("../secret.env")).toBeNull();
  });
});

describe("extractRawRichTextFileRefs and extractRichTextCommitShas", () => {
  it("extracts file spans and path-shaped code spans without duplicates", () => {
    const rich = [
      "See ",
      {
        file: "src/server/inference/presentation/prompt.ts",
        label: "presentation prompt",
        line: 80,
      },
      " and ",
      { code: "eval/enhanced-response-cases.ts:820" },
      " and ",
      { code: "src/server/inference/presentation/prompt.ts" },
      " and ",
      { code: "npm test" },
    ];
    expect(extractRawRichTextFileRefs([rich])).toEqual([
      "src/server/inference/presentation/prompt.ts",
      "eval/enhanced-response-cases.ts",
    ]);
  });

  it("extracts commit SHAs from plain text, emphasis spans, code spans, and GitHub commit URLs", () => {
    const rich = [
      "Merged b66a2cde and ",
      { bold: "reverted 1234abcd" },
      " and ",
      { italic: "cherry-picked 9f8e7d6c" },
      " and ",
      { code: "860d8e99" },
      " (see ",
      {
        url: "https://github.com/tomdale/bb-plugin-workstreams/commit/51bef54a",
        label: "51bef54",
      },
      ")",
    ];
    expect(extractRichTextCommitShas([rich])).toEqual([
      "b66a2cde",
      "1234abcd",
      "9f8e7d6c",
      "860d8e99",
      "51bef54a",
    ]);
    expect(extractRawRichTextFileRefs([rich])).toEqual([]);
  });
});

describe("extractEnhancedResponseDiffContext", () => {
  it("collects commit SHAs across the brief and file references from rows and list", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        headline: "Shipped prompt fix in b66a2cde",
      },
      lead: "Rebased on 64e2b367 and updated presentation guidance.",
      modules: [
        {
          type: "rows",
          title: "Changes",
          items: [
            {
              label: "Prompt",
              text: [
                "Updated ",
                {
                  file: "src/server/inference/presentation/prompt.ts",
                  label: "presentation prompt",
                },
                ".",
              ],
            },
          ],
        },
        {
          type: "list",
          title: "Eval",
          ordered: false,
          items: [
            {
              text: [
                "Added case in ",
                { code: "eval/enhanced-response-cases.ts" },
                ".",
              ],
            },
          ],
        },
      ],
    };

    expect(extractEnhancedResponseDiffContext(brief)).toEqual({
      commitShas: ["b66a2cde", "64e2b367"],
      referencedFiles: [
        "src/server/inference/presentation/prompt.ts",
        "eval/enhanced-response-cases.ts",
      ],
    });
  });
});

describe("shortDiffFileLabels", () => {
  it("uses basenames when unique and disambiguates collisions with parent directories", () => {
    const labels = shortDiffFileLabels([
      "src/server/inference/presentation/prompt.ts",
      "src/server/inference/classify/prompt.ts",
      "eval/enhanced-response-cases.ts",
    ]);
    expect(labels.get("src/server/inference/presentation/prompt.ts")).toBe(
      "presentation/prompt.ts",
    );
    expect(labels.get("src/server/inference/classify/prompt.ts")).toBe(
      "classify/prompt.ts",
    );
    expect(labels.get("eval/enhanced-response-cases.ts")).toBe(
      "enhanced-response-cases.ts",
    );
  });
});

describe("firstFileMentionIndices", () => {
  it("marks only the first mention of each file across text and detail", () => {
    const text = [
      "Updated ",
      { file: "src/prompt.ts", label: "prompt" },
      " and ",
      { code: "./src/prompt.ts:12" },
      ".",
    ];
    const detail = [
      "See ",
      { file: "src/prompt.ts#L80", label: "prompt.ts:80" },
      " and ",
      { code: "eval/enhanced-response-cases.ts" },
      ".",
    ];
    const [textSet, detailSet] = firstFileMentionIndices([text, detail]);
    expect([...textSet!]).toEqual([1]);
    expect([...detailSet!]).toEqual([3]);
  });
});

describe("extractEnhancedResponseCommitPlacement", () => {
  it("deduplicates prefix-matching SHAs, preserves GitHub URLs, and places row vs trailing commits", () => {
    const fullSha = "a314086088e180a4078784ee25b912d7c525f2f6";
    const ghUrl = `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`;
    const otherUrl = "https://github.com/acme/web/commit/4d5e6f7a9999";
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Landed a3140860 on main" },
      lead: "Summary referencing only a short hash in the header.",
      artifacts: [
        { label: "Commit on GitHub", url: ghUrl },
        { label: "Follow-up", url: otherUrl },
      ],
      modules: [
        {
          type: "rows",
          title: "Changes",
          items: [
            {
              label: "Chips",
              text: ["Updated chip in ", { code: "a314086" }],
            },
            {
              label: "Repeat",
              text: "Same commit a3140860 should not duplicate.",
            },
          ],
        },
      ],
    };

    const placement = extractEnhancedResponseCommitPlacement(brief);
    expect(placement.byItem.get("modules[0].items[0]")).toEqual([
      {
        sha: fullSha,
        url: ghUrl,
        repository: "tomdale/bb-plugin-workstreams",
      },
    ]);
    expect(placement.byItem.has("modules[0].items[1]")).toBe(false);
    expect(placement.trailing).toEqual([
      {
        sha: "4d5e6f7a9999",
        url: otherUrl,
        repository: "acme/web",
      },
    ]);
    expect(placement.all).toHaveLength(2);
  });

  it("extracts referenced files and commit placements from prose paragraphs and lists", () => {
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Consolidated webhook verification" },
      modules: [
        {
          type: "prose",
          title: "Scope",
          blocks: [
            {
              type: "paragraph",
              text: [
                "Commit 1a2b3c4d updates ",
                { file: "src/webhooks/verify.ts", label: "verify.ts" },
                ".",
              ],
            },
            {
              type: "list",
              items: [
                {
                  text: [
                    "Commit 5e6f7a8b updates ",
                    { file: "src/routes/replay.ts", label: "replay.ts" },
                    ".",
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const ctx = extractEnhancedResponseDiffContext(doc, "/repo");
    expect(ctx.commitShas).toEqual(["1a2b3c4d", "5e6f7a8b"]);
    expect(ctx.referencedFiles).toEqual([
      "src/webhooks/verify.ts",
      "src/routes/replay.ts",
    ]);

    const placement = extractEnhancedResponseCommitPlacement(doc);
    expect(placement.byItem.get("modules[0].blocks[0]")).toEqual([
      { sha: "1a2b3c4d" },
    ]);
    expect(placement.byItem.get("modules[0].blocks[1].items[0]")).toEqual([
      { sha: "5e6f7a8b" },
    ]);
    expect(placement.trailing).toEqual([]);
  });
});
