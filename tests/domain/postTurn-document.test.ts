import { describe, expect, it } from "vitest";
import {
  ENHANCED_RESPONSE_LIMITS,
  checkEnhancedResponseCompleteness,
  checksSummary,
  DOCUMENT_LIMITS,
  documentText,
  excerptCopyText,
  foldedTotals,
  isEnhancedResponseDocument,
  validateDocument,
  type BlocksDocument,
  type EnhancedResponseDocument,
} from "../../src/domain/postTurn/document.ts";
import {
  assistantMessageId,
  parseAssistantRowId,
} from "../../src/domain/postTurn/message.ts";
import { RESPONSE_INSTRUCTIONS } from "../../src/domain/postTurn/instructions.ts";
import {
  CORRECTION,
  DEPLOYED_CHANGE,
  SETTINGS_PLAN,
} from "../fixtures/postTurn.ts";

const issuesOf = (candidate: unknown) => {
  const result = validateDocument(candidate);
  return result.ok ? [] : result.issues;
};
const paragraph = (text: unknown) => ({
  version: 1,
  blocks: [{ type: "paragraph", text }],
});

describe("validateDocument", () => {
  it("accepts both fixture shapes", () => {
    expect(validateDocument(DEPLOYED_CHANGE)).toEqual({
      ok: true,
      document: DEPLOYED_CHANGE,
    });
    expect(validateDocument(CORRECTION).ok).toBe(true);
  });

  it.each([
    ["no version", { blocks: [] }, "version"],
    ["another version", { version: 2, blocks: [] }, "version"],
    ["no blocks", { version: 1, blocks: [] }, "blocks"],
    [
      "an unknown block type",
      { version: 1, blocks: [{ type: "html", html: "<b>x</b>" }] },
      "blocks[0].type",
    ],
    [
      "an event handler field",
      {
        version: 1,
        blocks: [{ type: "paragraph", text: "x", onClick: "alert(1)" }],
      },
      "blocks[0]",
    ],
    [
      "a style field",
      { version: 1, blocks: [{ type: "note", text: "x", style: "color:red" }] },
      "blocks[0]",
    ],
    [
      "a nested unknown field",
      {
        version: 1,
        blocks: [
          {
            type: "checks",
            items: [{ name: "Build", result: "passed", href: "x" }],
          },
        ],
      },
      "blocks[0].items[0]",
    ],
    [
      "an unknown result",
      {
        version: 1,
        blocks: [{ type: "checks", items: [{ name: "Build", result: "ok" }] }],
      },
      "blocks[0].items[0].result",
    ],
    [
      "a negative count",
      {
        version: 1,
        blocks: [
          {
            type: "checks",
            items: [
              { name: "Tests", result: "passed", totals: { passed: -1 } },
            ],
          },
        ],
      },
      "blocks[0].items[0].totals.passed",
    ],
    ["a non-text paragraph", paragraph(42), "blocks[0].text"],
  ])("rejects %s at its field", (_, candidate, path) => {
    const issues = issuesOf(candidate);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((issue) => issue.path)).toContain(path);
  });

  it("rejects content rules with field paths", () => {
    expect(issuesOf(paragraph("  "))).toEqual([
      { path: "blocks[0].text", message: "Text is empty." },
    ]);
    expect(issuesOf(paragraph("Run <script>alert(1)</script>"))[0]).toEqual({
      path: "blocks[0].text",
      message:
        'HTML is not rendered (found "<script>"). Put literal markup in a code span.',
    });
    expect(
      issuesOf(paragraph(["Use ", { code: "<Icon name>" }, " here"])),
    ).toEqual([]);
    expect(issuesOf(paragraph(["a ", "<img src=x>"]))[0]?.path).toBe(
      "blocks[0].text[1]",
    );
    expect(issuesOf(paragraph("bell\u0007"))[0]?.message).toBe(
      "Text contains control characters.",
    );
  });

  it("checks table shape and check consistency", () => {
    expect(
      issuesOf({
        version: 1,
        blocks: [
          { type: "table", columns: ["A", "B"], rows: [["x", 1], ["y"]] },
        ],
      }),
    ).toEqual([
      {
        path: "blocks[0].rows[1]",
        message: "Row has 1 cells; the table has 2 columns.",
      },
    ]);
    expect(
      issuesOf({
        version: 1,
        blocks: [
          {
            type: "checks",
            items: [
              { name: "Tests", result: "passed", totals: { failed: 2 } },
              { name: "Lint", result: "passed", totals: {} },
            ],
          },
        ],
      }),
    ).toEqual([
      {
        path: "blocks[0].items[0].result",
        message: "A check that reports 2 failed tests did not pass.",
      },
      {
        path: "blocks[0].items[1].totals",
        message: "Report at least one count, or omit totals.",
      },
    ]);
  });

  it("bounds size, depth, and count", () => {
    const long = issuesOf(paragraph("x".repeat(DOCUMENT_LIMITS.chars)));
    expect(long).toHaveLength(1);
    expect(long[0]!.path).toBe("(document)");
    expect(
      issuesOf(paragraph("x".repeat(DOCUMENT_LIMITS.text + 1)))[0]?.message,
    ).toContain(`limit is ${DOCUMENT_LIMITS.text}`);
    const deep = {
      version: 1,
      blocks: [
        {
          type: "section",
          title: "One",
          blocks: [
            {
              type: "section",
              title: "Two",
              blocks: [
                {
                  type: "section",
                  title: "Three",
                  blocks: [{ type: "paragraph", text: "x" }],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(issuesOf(deep)).toEqual([
      {
        path: "blocks[0].blocks[0].blocks[0]",
        message: "Sections nest at most 2 deep.",
      },
    ]);
    const many = {
      version: 1,
      blocks: Array.from({ length: DOCUMENT_LIMITS.blocks + 1 }, () => ({
        type: "paragraph",
        text: "x",
      })),
    };
    expect(issuesOf(many)).toEqual([
      { path: "blocks", message: "Use at most 40 blocks in all." },
    ]);
  });

  it("caps the issues it lists", () => {
    const issues = issuesOf({
      version: 1,
      blocks: Array.from({ length: 30 }, () => ({
        type: "paragraph",
        text: " ",
      })),
    });
    expect(issues).toHaveLength(20);
  });

  it("refuses values that are not JSON", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(issuesOf(cyclic)).toEqual([
      { path: "(document)", message: "Not a JSON value." },
    ]);
  });
});

describe("plan documents", () => {
  const plan = (patch: Record<string, unknown>) => ({
    version: 1,
    plan: { ...SETTINGS_PLAN.plan, ...patch },
  });
  const paths = (candidate: unknown) =>
    issuesOf(candidate).map((issue) => issue.path);

  it("accepts a plan and keeps blocks out of it", () => {
    expect(validateDocument(SETTINGS_PLAN)).toEqual({
      ok: true,
      document: SETTINGS_PLAN,
    });
    expect(paths({ ...SETTINGS_PLAN, blocks: DEPLOYED_CHANGE.blocks })).toEqual(
      ["(document)"],
    );
    expect(paths(plan({ approve: "Ship it" }))).toEqual(["plan"]);
    expect(paths(plan({ steps: [] }))).toEqual(["plan.steps"]);
  });

  it("checks plan text with field paths", () => {
    expect(paths(plan({ steps: [{ title: "", detail: "<b>x</b>" }] }))).toEqual(
      ["plan.steps[0].title", "plan.steps[0].detail"],
    );
    expect(paths(plan({ risks: ["   "] }))).toEqual(["plan.risks[0]"]);
    expect(
      paths(
        plan({
          steps: Array.from({ length: DOCUMENT_LIMITS.steps + 1 }, () => ({
            title: "Step",
          })),
        }),
      ),
    ).toEqual(["plan.steps"]);
  });

  it("validates optional paragraph and list blocks inside plan steps and formats them in documentText", () => {
    const richPlan = plan({
      steps: [
        {
          title: "Migrate preferences",
          detail: "Keep JSON mirror active during rollout.",
          blocks: [
            {
              type: "list",
              items: [
                {
                  text: "Create SQLite table",
                  detail: ["Add ", { code: "ws_setting" }, " migration."],
                },
                "Mirror writes for one release",
              ],
            },
            {
              type: "paragraph",
              text: [
                { bold: "Rollback:" },
                " leave reads unchanged until ",
                { italic: "backfill" },
                " completes.",
              ],
            },
          ],
        },
        {
          title: "Run verification",
          blocks: [
            {
              type: "list",
              ordered: true,
              items: ["Start two writers", "Confirm zero lost updates"],
            },
          ],
        },
      ],
    });
    const validated = validateDocument(richPlan);
    expect(validated).toEqual({
      ok: true,
      document: richPlan,
    });
    if (!validated.ok) return;
    expect(documentText(validated.document)).toContain(
      [
        "1. Migrate preferences",
        "   Keep JSON mirror active during rollout.",
        "",
        "   - Create SQLite table",
        "     Add `ws_setting` migration.",
        "   - Mirror writes for one release",
        "",
        "   **Rollback:** leave reads unchanged until *backfill* completes.",
        "2. Run verification",
        "   1. Start two writers",
        "   2. Confirm zero lost updates",
      ].join("\n"),
    );

    expect(
      paths(
        plan({
          steps: [
            {
              title: "Step",
              detail: [{ bold: "<b>bad</b>" }, { italic: "<i>bad</i>" }],
            },
          ],
        }),
      ),
    ).toEqual(["plan.steps[0].detail[0]", "plan.steps[0].detail[1]"]);

    expect(paths(plan({ steps: [{ title: "Step", blocks: [] }] }))).toEqual([
      "plan.steps[0].blocks",
    ]);
    expect(
      paths(
        plan({
          steps: [
            {
              title: "Step",
              blocks: Array.from(
                { length: DOCUMENT_LIMITS.stepBlocks + 1 },
                () => ({ type: "paragraph", text: "Point" }),
              ),
            },
          ],
        }),
      ),
    ).toEqual(["plan.steps[0].blocks"]);
    expect(
      paths(
        plan({
          steps: [
            {
              title: "Step",
              blocks: [
                { type: "paragraph", text: "<b>bad</b>" },
                {
                  type: "list",
                  items: [{ text: "   ", detail: "<b>also bad</b>" }],
                },
              ],
            },
          ],
        }),
      ),
    ).toEqual([
      "plan.steps[0].blocks[0].text",
      "plan.steps[0].blocks[1].items[0].text",
      "plan.steps[0].blocks[1].items[0].detail",
    ]);
  });

  it("limits replies to distinct one-line messages other than approval", () => {
    expect(paths(plan({ replies: [{ code: "x" }] }))).toEqual([
      "plan.replies[0]",
    ]);
    expect(
      issuesOf(
        plan({
          replies: ["Why?", "why?", "Line one\nline two", "Approved."],
        }),
      ),
    ).toEqual([
      { path: "plan.replies[1]", message: "Replies repeat." },
      { path: "plan.replies[2]", message: "A reply is one line." },
      {
        path: "plan.replies[3]",
        message: "Approve already sends this; offer another reply.",
      },
    ]);
    expect(paths(plan({ replies: ["a", "b", "c", "d", "e"] }))).toEqual([
      "plan.replies",
    ]);
  });

  it("writes a text form with steps, risks, and notes, without replies", () => {
    expect(documentText(SETTINGS_PLAN)).toBe(
      [
        "Plan: Move settings from JSON to SQLite",
        "Stop two windows from overwriting each other's settings in the shared JSON blob.",
        [
          "1. Add SQLite storage",
          "   Create the `ws_setting` table, then write settings to SQLite and JSON for one release.",
          "2. Switch reads to SQLite",
          "   On the next release's first launch, copy the JSON values into SQLite.",
          "3. Keep the JSON fallback",
          "   Leave the blob unchanged for two releases, then delete it.",
          "4. Remove dual writes",
          "   Delete the code that writes to both stores.",
        ].join("\n"),
        "## Risks\n\n- A downgrade after step 2 restores the last JSON values.\n- Changes made after that copy won't appear in older releases.",
        "## Notes\n\nVersioned JSON: less work, but two windows saving at once could still overwrite each other.",
      ].join("\n\n"),
    );
    expect(documentText(SETTINGS_PLAN)).not.toContain("copy fails");
  });
});

describe("checks summaries", () => {
  it("derives the folded line from results, never from a claim", () => {
    const checks = (
      DEPLOYED_CHANGE.blocks[0] as {
        blocks: { type: string; items?: unknown }[];
      }
    ).blocks[3] as Extract<
      BlocksDocument["blocks"][number],
      { type: "checks" }
    >;
    expect(checksSummary(checks.items, "local")).toBe(
      "All four local checks passed",
    );
    expect(foldedTotals(checks.items)).toBe("1 test skipped");
    expect(
      checksSummary([
        { name: "Build", result: "passed" },
        { name: "Tests", result: "failed", totals: { failed: 3 } },
        { name: "Lint", result: "skipped" },
      ]),
    ).toBe("3 checks: 1 passed, 1 failed, 1 skipped");
    expect(
      foldedTotals([
        { name: "Tests", result: "failed", totals: { failed: 3, skipped: 2 } },
      ]),
    ).toBe("3 tests failed, 2 tests skipped");
  });

  it("reports CI status without guessing the unit of a row or its totals", () => {
    const items = [
      { name: "Build", result: "passed", totals: { passed: 42, skipped: 1 } },
    ] as const;
    expect(checksSummary(items, "CI")).toBe("CI reported skips");
    expect(foldedTotals(items, "CI")).toBeNull();
    expect(foldedTotals(items, "local")).toBe("1 test skipped");
    expect(checksSummary([{ name: "Build", result: "passed" }], "CI")).toBe(
      "CI passed",
    );
    expect(checksSummary([{ name: "Build", result: "blocked" }], "CI")).toBe(
      "CI is blocked",
    );
  });

  it("names a single passed check in its folded summary when short", () => {
    expect(checksSummary([{ name: "Unit tests", result: "passed" }])).toBe(
      "Unit tests passed",
    );
    expect(checksSummary([{ name: "x".repeat(65), result: "passed" }])).toBe(
      "The check passed",
    );
  });
});

describe("interactive spans and structured blocks", () => {
  it("validates inline file/url spans, rows, links, code blocks, and rich list items", () => {
    const candidate: BlocksDocument = {
      version: 1,
      blocks: [
        {
          type: "section",
          title: "Ruleset applied",
          blocks: [
            {
              type: "rows",
              title: "Changes",
              items: [
                {
                  label: "Docs",
                  text: [
                    "Updated ",
                    {
                      file: "README.md",
                      label: "README.md",
                      line: 12,
                      endLine: 20,
                    },
                    " and ",
                    { url: "https://example.com/spec", label: "Sync spec" },
                    ".",
                  ],
                  detail: "Committed a1b2c3d.",
                },
              ],
            },
            {
              type: "list",
              ordered: true,
              items: [
                {
                  text: "First step",
                  detail: ["See ", { file: "src/app.ts" }],
                },
                "Plain step",
              ],
            },
            {
              type: "links",
              title: "Outputs",
              items: [
                {
                  label: "Settings preview (dark)",
                  file: "/tmp/shots/Settings preview.png",
                },
                { label: "Sync design doc", url: "https://example.com/spec" },
              ],
            },
            {
              type: "code",
              label: "CLI output",
              code: "docs/guide.md:14  intent\n```nested```",
            },
          ],
        },
      ],
    };
    expect(validateDocument(candidate)).toEqual({
      ok: true,
      document: candidate,
    });
    const text = documentText(candidate);
    expect(text).toContain(
      "- Docs: Updated [README.md](README.md#L12-L20) and [Sync spec](https://example.com/spec).\n  Committed a1b2c3d.",
    );
    expect(text).toContain(
      "1. First step\n   See [app.ts](src/app.ts)\n2. Plain step",
    );
    expect(text).toContain(
      "- [Settings preview (dark)](/tmp/shots/Settings%20preview.png)\n- [Sync design doc](https://example.com/spec)",
    );
    expect(text).toContain(
      "````\ndocs/guide.md:14  intent\n```nested```\n````",
    );
  });

  it("rejects unsafe link targets, directory paths, traversal, and bad line ranges", () => {
    expect(
      issuesOf({
        version: 1,
        blocks: [
          {
            type: "paragraph",
            text: [
              { url: "javascript:alert(1)", label: "Bad" },
              " ",
              { file: "../secret.txt", label: "Escape" },
              " ",
              { file: "src/dir/", label: "Dir" },
              " ",
              { file: "src/a.ts#L10", label: "Hash" },
              " ",
              { file: "src/b.ts", line: 20, endLine: 10 },
            ],
          },
        ],
      }),
    ).toEqual([
      {
        path: "blocks[0].text[0].url",
        message: "Use an https:// or http:// URL.",
      },
      {
        path: "blocks[0].text[2].file",
        message: "Relative file paths cannot use '..'.",
      },
      {
        path: "blocks[0].text[4].file",
        message: "Link a file, not a directory.",
      },
      {
        path: "blocks[0].text[6].file",
        message: "Put line numbers in line and endLine rather than #L in file.",
      },
      {
        path: "blocks[0].text[8].endLine",
        message: "endLine must be at least line.",
      },
    ]);
  });

  it("enforces bounds on rows, links, and code blocks", () => {
    expect(
      issuesOf({
        version: 1,
        blocks: [
          {
            type: "rows",
            items: [
              { label: "x".repeat(DOCUMENT_LIMITS.rowLabel + 1), text: "ok" },
            ],
          },
          {
            type: "links",
            items: [
              {
                label: "x".repeat(DOCUMENT_LIMITS.linkLabel + 1),
                url: "https://example.com",
              },
            ],
          },
          { type: "code", code: "   " },
        ],
      }).map((issue) => issue.path),
    ).toEqual([
      "blocks[0].items[0].label",
      "blocks[1].items[0].label",
      "blocks[2].code",
    ]);
  });
});

describe("documentText", () => {
  it("includes folded check rows, totals, tables, notes, and code spans", () => {
    expect(documentText(DEPLOYED_CHANGE)).toBe(
      [
        "## Snooze presets now follow you between windows",
        "A preset saved in one window appears in every open window within a second. Editing a preset no longer resets the snoozes that already use it.",
        "- Deleting a preset leaves current snoozes running until they end.\n- The stored shape is unchanged, so `snoozePrefs` needs no migration.",
        "I pushed the change to `main` and reloaded Workstreams.",
        "All four local checks passed:\n- Typecheck: passed\n- Build: passed\n- Plugin smoke check: passed\n- Test suite: passed (2,104 passed, 0 failed, 1 skipped)",
        "Note: Windows opened before the reload pick up presets after their next refresh.",
      ].join("\n\n"),
    );
    const text = documentText(CORRECTION);
    expect(text).toContain(
      "Correction: I overstated how often the summary dropped the deadline.\nThis result no longer supports my earlier suggestion to switch summary models.",
    );
    expect(text).toContain(
      "| Model | Kept the deadline | Runs |\n| --- | --- | --- |\n| Model A | 5 | 5 |\n| Model B | 5 | 5 |\n\nFive runs per model on the revised note.",
    );
    expect(text).toContain(
      "Note: These are small samples, not a general reliability comparison.",
    );
  });

  it("escapes table pipes and code spans that hold backticks", () => {
    const text = documentText({
      version: 1,
      blocks: [
        {
          type: "table",
          columns: ["Pattern"],
          rows: [[[{ code: "a|b `c`" }]]],
        },
      ],
    });
    expect(text).toContain("| `` a\\|b `c` `` |");
  });
});

describe("message identity", () => {
  it("names the row BB draws for a thread's own final message", () => {
    const ref = { threadId: "thr_a", turnId: "turn-1", itemId: "msg_9:x" };
    const id = assistantMessageId(ref);
    expect(id).toBe(
      "thr_a:assistant:kind:assistant|turn:turn-1|parent:root|item:msg_9:x",
    );
    expect(parseAssistantRowId(id)).toEqual(ref);
  });

  it.each([
    "thr_a:user-seed:42",
    "thr_a:assistant:legacy:12",
    "thr_a:assistant:kind:assistant|turn:t|parent:call_1|item:i",
    "thr_p:delegation:call_1:child:thr_a:assistant:kind:assistant|turn:t|parent:root|item:i",
    "thr_a:turn-1:turn",
  ])("ignores %s", (rowId) => {
    expect(parseAssistantRowId(rowId)).toBeNull();
  });
});

describe("response contract", () => {
  it("asks for plain Markdown without layout fences", () => {
    expect(RESPONSE_INSTRUCTIONS).toMatch(/plain Markdown/);
    expect(RESPONSE_INSTRUCTIONS).toMatch(/write no `workstreams` fences/);
    expect(RESPONSE_INSTRUCTIONS.length).toBeLessThan(4096);
  });
});

describe("EnhancedResponseDocument (version 2)", () => {
  it("validates a composable enhanced response with all seven module types and formats documentText", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Diagnosed stale cache invalidation on reconnect",
      },
      lead: "Reconnect skipped the cache-clear callback when the socket resumed within 500ms.",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Root causes",
              items: [
                {
                  kind: "bug",
                  summary: "Socket resume bypassed cache reset",
                  sources: [
                    {
                      file: "src/sync/client.ts",
                      label: "client.ts:88-94",
                      line: 88,
                      endLine: 94,
                    },
                  ],
                  detail:
                    "Fast reconnect returned early before calling clear().",
                  action: "Reset cache before resolving the reconnect promise.",
                },
              ],
            },
          ],
        },
        {
          type: "rows",
          title: "Changes",
          items: [
            {
              label: "Sync client",
              text: ["Moved ", { code: "clear()" }, " ahead of resume."],
              detail: "Committed a1b2c3d.",
            },
          ],
        },
        {
          type: "comparison",
          title: "Retry strategies",
          columns: ["Strategy", "Latency", "Safety"],
          rows: [
            { cells: ["Clear on resume", "2ms", "High"], recommended: true },
            { cells: ["TTL expiry only", "0ms", "Low"] },
          ],
          note: "Measured on local reconnect tests.",
        },
        {
          type: "checks",
          scope: "local",
          items: [
            { name: "Unit tests", result: "passed", totals: { passed: 42 } },
          ],
        },
        {
          type: "excerpt",
          label: "Reconnect log",
          code: "reconnect: cleared 3 stale entries",
          source: { file: "src/sync/client.ts", line: 91 },
        },
        {
          type: "caveat",
          tone: "warning",
          title: "Untested path",
          text: "Multi-tab offline recovery was not exercised.",
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    expect(isEnhancedResponseDocument(brief)).toBe(true);
    const md = documentText(brief);
    expect(md).toContain("Diagnosed stale cache invalidation on reconnect");
    expect(md).toContain(
      "- [bug] Socket resume bypassed cache reset ([client.ts:88-94](src/sync/client.ts#L88-L94))",
    );
    expect(md).toContain("| Clear on resume (recommended) | 2ms | High |");
    expect(md).toContain("Untested path: Multi-tab offline recovery");
  });

  it("enforces module cap, caveat cap, single recommended row, and detail length limits", () => {
    const tooMany = issuesOf({
      version: 2,
      kind: "brief",
      lead: "x".repeat(ENHANCED_RESPONSE_LIMITS.lead + 1),
      modules: [
        {
          type: "comparison",
          title: "Options",
          columns: ["Option", "Result"],
          rows: [
            { cells: ["A", "Fast"], recommended: true },
            { cells: ["B", "Safe"], recommended: true },
          ],
        },
        { type: "caveat", tone: "info", text: "One" },
        { type: "caveat", tone: "warning", text: "Two" },
        { type: "caveat", tone: "info", text: "Three" },
        {
          type: "rows",
          title: "Tight",
          items: [
            {
              label: "Area",
              text: "Summary",
              detail: "d".repeat(ENHANCED_RESPONSE_LIMITS.rowDetail + 1),
            },
          ],
        },
        {
          type: "links",
          items: [{ label: "Bad", url: "javascript:alert(1)" }],
        },
        { type: "excerpt", label: "Log", code: "ok" },
        { type: "discussion", paragraphs: ["Background note."] },
        { type: "review", items: ["Check staging logs"] },
      ],
    });
    const paths = tooMany.map((issue) => issue.path);
    expect(paths).toContain("lead");
    expect(paths).toContain("modules");
    expect(paths).toContain("modules[0].rows");
    expect(paths).toContain("modules[4].items[0].detail");
    expect(paths).toContain("modules[5].items[0].url");
  });

  it("allows longer explanatory row and list details up to ENHANCED_RESPONSE_LIMITS and rejects overruns", () => {
    expect(ENHANCED_RESPONSE_LIMITS.rowDetail).toBeGreaterThanOrEqual(1_500);
    expect(ENHANCED_RESPONSE_LIMITS.listItemDetail).toBeGreaterThanOrEqual(
      1_500,
    );

    const withinLimit: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "rows",
          title: "Options",
          items: [
            {
              label: "Git-backed",
              text: "Hydrate a collapsed diff for a referenced file.",
              detail: "d".repeat(650),
            },
          ],
        },
        {
          type: "list",
          title: "Details",
          items: [
            {
              text: "Preserve concrete backing in list detail.",
              detail: "e".repeat(650),
            },
          ],
        },
      ],
    };
    expect(validateDocument(withinLimit)).toEqual({
      ok: true,
      document: withinLimit,
    });

    const overListDetail = issuesOf({
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "list",
          items: [
            {
              text: "Main line",
              detail: "e".repeat(ENHANCED_RESPONSE_LIMITS.listItemDetail + 1),
            },
          ],
        },
      ],
    });
    expect(overListDetail).toEqual([
      {
        path: "modules[0].items[0].detail",
        message: `Text is ${ENHANCED_RESPONSE_LIMITS.listItemDetail + 1} characters; the limit is ${ENHANCED_RESPONSE_LIMITS.listItemDetail}.`,
      },
    ]);
  });

  it("accepts dense plan steps with rich inline spans, verbatim long quote excerpts, and over-target check details", () => {
    const richSpans = Array.from({ length: 50 }, (_, i) => [
      `Step item ${i}: update `,
      { code: `symbol_${i}` },
      " in ",
      { file: `src/module_${i}.ts`, line: i + 1 },
      ". ",
    ]).flat();
    expect(richSpans.length).toBeGreaterThan(80);
    expect(
      validateDocument({
        version: 1,
        plan: {
          title: "Migrate job queue to Postgres",
          summary:
            "Move scheduled work onto transactional storage before retiring Redis.",
          steps: [
            {
              title: "Roll out transactional lease claims across workers",
              detail: richSpans,
            },
          ],
        },
      }).ok,
    ).toBe(true);

    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        verdict: { headline: "Draft reply and verification checks ready" },
        modules: [
          {
            type: "excerpt",
            format: "quote",
            label: "Draft Slack reply",
            paragraphs: ["p".repeat(1_200)],
          },
          {
            type: "checks",
            scope: "local",
            items: [
              {
                name: "Unit tests",
                result: "passed",
                detail: "c".repeat(260),
              },
            ],
          },
        ],
      }).ok,
    ).toBe(true);
  });

  it("validates Canvas brief modules (grouped typed findings, comparison, review, discussion, artifacts)", () => {
    const canvasEnhancedResponse: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Queue worker recovers pending jobs without duplicates",
      },
      lead: "The worker now stores claim leases inside Postgres so rolling restarts never schedule duplicate runs.",
      modules: [
        {
          type: "comparison",
          columns: ["Backend", "New infra", "Restart safety"],
          rows: [
            {
              cells: ["Postgres queue", "None", "Transactional"],
              recommended: true,
            },
            { cells: ["In-memory poller", "None", "Single-node only"] },
          ],
        },
        {
          type: "findings",
          sections: [
            {
              title: "What worked",
              items: [
                {
                  kind: "win",
                  summary:
                    "Lease claims commit in the same transaction as schedule updates",
                  glance:
                    "A crash right after scheduling can no longer leave an orphaned job row",
                  detail: [
                    "Moved ",
                    { code: "claimLease()" },
                    " inside the schedule transaction.",
                  ],
                  sources: [
                    { file: "src/worker/queue.ts", line: 44, endLine: 68 },
                    {
                      url: "https://example.com/queue-design",
                      label: "Queue spec",
                    },
                  ],
                },
              ],
            },
            {
              title: "Trade-off to watch",
              items: [
                {
                  kind: "risk",
                  summary: "Polling interval sets a one-second floor",
                  glance:
                    "Interactive sub-second jobs would require a push broker later",
                  detail: "Current sweeps run on minute boundaries.",
                  action: "Keep the backend behind the QueueAdapter interface.",
                },
              ],
            },
          ],
        },
        {
          type: "review",
          items: [
            "Confirm Postgres lease retention window matches operations policy",
          ],
        },
        {
          type: "discussion",
          paragraphs: [
            "SQLite was ruled out because rolling deploys run two API replicas in parallel.",
          ],
        },
      ],
      artifacts: [
        { label: "Queue benchmark report", file: "docs/queue-report.md" },
      ],
    };
    expect(validateDocument(canvasEnhancedResponse)).toEqual({
      ok: true,
      document: canvasEnhancedResponse,
    });
    const text = documentText(canvasEnhancedResponse);
    expect(text).toContain(
      "Queue worker recovers pending jobs without duplicates",
    );
    expect(text).toContain(
      "- [win] Lease claims commit in the same transaction",
    );
    expect(text).toContain("1. Confirm Postgres lease retention window");
    expect(text).toContain("SQLite was ruled out because rolling deploys");
    expect(text).toContain("- [Queue benchmark report](docs/queue-report.md)");
  });

  it("requires kind on finding items and rejects unknown location fields or retired beforeAfter", () => {
    const missingKind = validateDocument({
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Root causes",
              items: [{ summary: "Missing kind" }],
            },
          ],
        },
      ],
    });
    expect(missingKind.ok).toBe(false);

    const withLocationField = validateDocument({
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Root causes",
              items: [
                {
                  kind: "bug",
                  severity: "high",
                  location: { file: "src/sync/client.ts", line: 88 },
                  summary: "Extra fields rejected",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(withLocationField.ok).toBe(false);

    const withRetiredBeforeAfter = validateDocument({
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "beforeAfter",
          before: "Old behavior",
          after: "New behavior",
        },
      ],
    });
    expect(withRetiredBeforeAfter.ok).toBe(false);
  });

  it("allows findingDetail up to ENHANCED_RESPONSE_LIMITS.findingDetail and rejects longer text", () => {
    expect(ENHANCED_RESPONSE_LIMITS.findingDetail).toBeGreaterThanOrEqual(
      2_000,
    );
    const makeEnhancedResponse = (
      detailLen: number,
    ): EnhancedResponseDocument => ({
      version: 2,
      kind: "brief",
      verdict: { state: "complete", headline: "Detailed finding check" },
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Details",
              items: [
                {
                  kind: "note",
                  summary: "Expanded technical detail fits comfortably",
                  detail: "d".repeat(detailLen),
                },
              ],
            },
          ],
        },
      ],
    });
    expect(validateDocument(makeEnhancedResponse(1_200)).ok).toBe(true);
    expect(
      validateDocument(
        makeEnhancedResponse(ENHANCED_RESPONSE_LIMITS.findingDetail),
      ).ok,
    ).toBe(true);
    const over = validateDocument(
      makeEnhancedResponse(ENHANCED_RESPONSE_LIMITS.findingDetail + 1),
    );
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.issues.map((i) => i.path)).toContain(
        "modules[0].sections[0].items[0].detail",
      );
    }
  });

  it("validates brief list modules, titleless rows, expanded finding kinds, custom labels, ordered findings, groups, embedded blocks, and appendices", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { state: "complete", headline: "Shipped queue durability" },
      modules: [
        {
          type: "list",
          title: "What changed",
          items: [
            {
              text: ["Added ", { code: "pending_deliveries" }, " table."],
              detail: "Survives worker restarts.",
            },
            "Drains persisted rows in FIFO order.",
          ],
        },
        {
          type: "list",
          ordered: true,
          items: ["Enqueue row", "Acquire worker slot", "Mark delivered"],
        },
        {
          type: "rows",
          items: [
            { label: "Commit", text: "a1b2c3d4" },
            { label: "Owner", text: "Platform" },
          ],
        },
        {
          type: "findings",
          distribution: { high: 1, medium: 2, low: 5 },
          sections: [
            {
              title: "Audit findings",
              severity: "high",
              ordered: true,
              items: [
                {
                  kind: "bug",
                  severity: "high",
                  summary: "Expired cleanup skips locked rows.",
                  glance: "Batch deletes by familyId.",
                  detail: "Deleting only the parent row leaves child rows.",
                  blocks: [
                    {
                      type: "excerpt",
                      format: "diff",
                      label: "Suggested diff",
                      language: "ts",
                      startLine: 10,
                      before: "where(eq(tokens.id, id))",
                      after: "where(eq(tokens.familyId, familyId))",
                      source: { file: "src/oauth/refresh.ts", line: 10 },
                    },
                  ],
                  action: "Delete by familyId inside one transaction.",
                  sources: [
                    { file: "src/oauth/refresh.ts", line: 10, endLine: 18 },
                    { file: "src/oauth/store.ts", line: 42 },
                  ],
                  verification: {
                    flag: "Static proof",
                    note: "Confirmed from generated queries without a live write.",
                    summary: "Found by both model families",
                    proof: "Traced caller path from exchangeRefreshToken.",
                  },
                },
                {
                  kind: "cause",
                  label: "Root cause",
                  summary: "Replay left child rows intact.",
                },
              ],
            },
            {
              title: "Medium by area",
              severity: "medium",
              groups: [
                {
                  title: "Token storage",
                  summary: "Stale rows and missing concurrent coverage.",
                  items: [
                    {
                      kind: "gap",
                      summary: "Concurrent refresh exchanges are untested.",
                    },
                    {
                      kind: "question",
                      summary: "Legacy CLI rollout policy remains open.",
                    },
                  ],
                },
              ],
            },
          ],
          appendices: [
            {
              label: "5 Low findings",
              summary: "Deferred cleanups.",
              items: [{ text: "Unused helper remains exported." }],
            },
            {
              label: "Method and limits",
              paragraphs: ["Checked without live production writes."],
            },
          ],
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("What changed");
    expect(text).toContain("- Added `pending_deliveries` table.");
    expect(text).toContain("1. Enqueue row");
    expect(text).toContain("- Commit: a1b2c3d4");
    expect(text).toContain(
      "1. [bug] Expired cleanup skips locked rows. (Static proof)",
    );
    expect(text).toContain("Suggested diff");
    expect(text).toContain("2. [Root cause] Replay left child rows intact.");
    expect(text).toContain("Token storage");
    expect(text).toContain("5 Low findings");
    expect(text).toContain("- Unused helper remains exported.");

    const withRemovedId = validateDocument({
      version: 2,
      kind: "brief",
      verdict: { headline: "Audit findings" },
      modules: [
        {
          type: "findings",
          sections: [
            {
              items: [
                {
                  id: "code-drop",
                  kind: "bug",
                  summary: "Stored finding with retired id field.",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(withRemovedId.ok).toBe(false);

    const longLabel = validateDocument({
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Audit",
              items: [
                {
                  kind: "risk",
                  label: "x".repeat(ENHANCED_RESPONSE_LIMITS.findingLabel + 1),
                  summary: "Too long label",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(longLabel.ok).toBe(false);
    if (!longLabel.ok) {
      expect(longLabel.issues.map((i) => i.path)).toContain(
        "modules[0].sections[0].items[0].label",
      );
    }
  });
});

describe("checkEnhancedResponseCompleteness", () => {
  const multiSectionResponse = [
    "### 1. Architecture",
    "a".repeat(1_200),
    "### 2. Ranking rules",
    "b".repeat(1_200),
    "### 3. Simulation",
    "c".repeat(1_200),
    "### 4. Open choices",
    "d".repeat(1_200),
  ].join("\n\n");

  const collapsedEnhancedResponse: EnhancedResponseDocument = {
    version: 2,
    kind: "brief",
    verdict: { state: "complete", headline: "Short stub brief" },
    lead: "Summarizes only section one.",
    modules: [
      {
        type: "findings",
        sections: [
          {
            title: "Section 1",
            items: [
              { kind: "note", summary: "First point", detail: "Short detail." },
              {
                kind: "note",
                summary: "Second point",
                detail: "Short detail.",
              },
            ],
          },
        ],
      },
    ],
  };

  it("flags a single-module stub that collapses a long multi-section response", () => {
    const issue = checkEnhancedResponseCompleteness(
      multiSectionResponse,
      collapsedEnhancedResponse,
    );
    expect(issue).toMatch(/collapsed a \d+-character, 4-section response/);
  });

  it("requests a retry when a medium report becomes a single introductory paragraph", () => {
    const response = ["Timeline", "Causes", "Remedies", "Limits"]
      .map((title) => `### ${title}\n${"Details. ".repeat(90)}`)
      .join("\n\n");
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "prose",
          blocks: [{ type: "paragraph", text: "The cache expired." }],
        },
      ],
    };
    expect(checkEnhancedResponseCompleteness(response, brief)).toMatch(
      /4-section/,
    );
    expect(
      checkEnhancedResponseCompleteness(response.replaceAll("### ", ""), brief),
    ).toBeNull();
  });

  it("allows a multi-module brief covering the same long multi-section response", () => {
    const fullEnhancedResponse: EnhancedResponseDocument = {
      ...collapsedEnhancedResponse,
      modules: [
        ...collapsedEnhancedResponse.modules,
        {
          type: "comparison",
          title: "Rules",
          columns: ["Tier", "Rule"],
          rows: [
            { cells: ["Colleague waiting", "15m wait"] },
            { cells: ["Staged handoff", "30m wait"] },
          ],
        },
        {
          type: "caveat",
          tone: "info",
          title: "Open choices",
          text: "Confirm the wait timer and recency rule.",
        },
      ],
    };
    expect(
      checkEnhancedResponseCompleteness(
        multiSectionResponse,
        fullEnhancedResponse,
      ),
    ).toBeNull();
  });

  it("flags a dropped substantial fenced code block and passes once an excerpt covers it", () => {
    const bigScript = Array.from(
      { length: 120 },
      (_, i) => `export const step_${i + 1} = () => "value_${i + 1}";`,
    ).join("\n");
    const smallSnippet = "if (job.name === 'slow-suite') continue;";
    const codeHeavy = [
      "### 1. Summary",
      "Short explanation of the change.",
      "### 2. Full script",
      "```ts\n" + bigScript + "\n```",
      "### 3. Customization",
      "```ts\n" + smallSnippet + "\n```",
    ].join("\n\n");

    const droppedIssue = checkEnhancedResponseCompleteness(
      codeHeavy,
      collapsedEnhancedResponse,
    );
    expect(droppedIssue).toContain('codeRef: "code_1"');

    // Including only the 1-line snippet while dropping the 120-line script still fails.
    const partialIssue = checkEnhancedResponseCompleteness(codeHeavy, {
      ...collapsedEnhancedResponse,
      modules: [
        ...collapsedEnhancedResponse.modules,
        {
          type: "excerpt",
          label: "Customization",
          language: "ts",
          code: smallSnippet,
        },
      ],
    });
    expect(partialIssue).toContain('codeRef: "code_1"');

    // Including the primary script (open or collapsed) passes even with concise prose.
    expect(
      checkEnhancedResponseCompleteness(codeHeavy, {
        ...collapsedEnhancedResponse,
        modules: [
          ...collapsedEnhancedResponse.modules,
          {
            type: "excerpt",
            label: "Full script",
            language: "ts",
            code: bigScript,
          },
        ],
      }),
    ).toBeNull();
  });

  it("does not flag small incidental code snippets when summarized in prose", () => {
    const withSmallSnippet = [
      "### Summary",
      "Updated the timeout constant.",
      "```ts",
      "const TIMEOUT_MS = 5_000;",
      "```",
    ].join("\n\n");
    expect(
      checkEnhancedResponseCompleteness(
        withSmallSnippet,
        collapsedEnhancedResponse,
      ),
    ).toBeNull();
  });

  it("allows generous disclosed-content payloads (long code, quotes, prose, discussion, expanded findings)", () => {
    const longCode = Array.from(
      { length: 400 },
      (_, i) => `const handler_${i} = () => "processed_${i}";`,
    ).join("\n");
    const longQuote = Array.from(
      { length: 30 },
      (_, i) => `Paragraph ${i + 1}: ${"d".repeat(200)}`,
    );
    const result = validateDocument({
      version: 2,
      kind: "brief",
      verdict: {
        label: "Architecture sketch",
        headline: "Long artifacts validate cleanly",
      },
      modules: [
        {
          type: "excerpt",
          label: "Default script",
          language: "ts",
          code: longCode,
        },
        {
          type: "excerpt",
          format: "quote",
          label: "Draft RFC",
          paragraphs: longQuote,
        },
        {
          type: "prose",
          title: "Design rationale",
          blocks: [{ type: "paragraph", text: "p".repeat(2_500) }],
        },
        {
          type: "findings",
          sections: [
            {
              title: "Details",
              items: [
                {
                  kind: "risk",
                  summary: "Short surface summary stays crisp",
                  detail: "x".repeat(2_600),
                  action: "a".repeat(1_000),
                  verification: {
                    flag: "Executed",
                    proof: "q".repeat(6_000),
                  },
                },
              ],
            },
          ],
        },
        {
          type: "discussion",
          title: "Implementation notes",
          paragraphs: Array.from(
            { length: 12 },
            (_, i) => `Note ${i + 1}: ${"n".repeat(400)}`,
          ),
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it("allows short responses and non-brief documents", () => {
    expect(
      checkEnhancedResponseCompleteness(
        "Short answer with no truncation.",
        collapsedEnhancedResponse,
      ),
    ).toBeNull();
    expect(
      checkEnhancedResponseCompleteness(multiSectionResponse, {
        version: 1,
        plan: {
          title: "Plan",
          steps: [{ title: "Step 1" }],
        },
      }),
    ).toBeNull();
  });

  it("validates syntax-highlighted, annotated, diff, and quote excerpt modes", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "excerpt",
          format: "code",
          label: "Early return on fast reconnect",
          language: "ts",
          startLine: 79,
          code: "if (elapsed < 5_000) {\n  return client.cache.snapshot();\n}",
          annotations: [
            {
              line: 80,
              tone: "bug",
              text: ["Returns before ", { code: "clear()" }, "."],
            },
          ],
          source: { file: "src/sync/client.ts", line: 79, endLine: 81 },
        },
        {
          type: "excerpt",
          format: "diff",
          label: "Header-only brief card",
          language: "tsx",
          startLine: 1495,
          before: '<section className="ws-enhanced-card">\n  <header />',
          after: '<section>\n  <header className="ws-enhanced-header-card" />',
          annotations: [
            {
              line: 1496,
              tone: "win",
              text: "Moves the card border onto the header only.",
            },
          ],
          source: {
            file: "src/app/postTurn/DocumentView.tsx",
            line: 1495,
            endLine: 1496,
          },
          collapsed: true,
        },
        {
          type: "excerpt",
          format: "quote",
          label: "Draft review comment",
          paragraphs: [
            ["Looks good to merge; keep ", { code: "429" }, " forwarded."],
          ],
          source: {
            url: "https://github.com/org/repo/pull/42",
            label: "org/repo#42",
          },
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("```ts");
    expect(text).toContain("- Line 80: Returns before `clear()`.");
    expect(text).toContain("```diff");
    expect(text).toContain('-<section className="ws-enhanced-card">');
    expect(text).toContain("> Looks good to merge; keep `429` forwarded.");

    // Reject mismatched fields across excerpt formats.
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "excerpt",
            format: "quote",
            label: "Bad quote",
            code: "not allowed",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "excerpt",
            format: "diff",
            label: "Bad diff",
            code: "-a\n+b",
            before: "a",
            after: "b",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "excerpt",
            label: "Bad annotation range",
            code: "const x = 1;",
            annotations: [{ line: 10, endLine: 5, text: "Inverted" }],
          },
        ],
      }).ok,
    ).toBe(false);

    // Quote excerpts allow multi-paragraph drafts up to ENHANCED_RESPONSE_LIMITS.excerptQuoteParagraphs.
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "excerpt",
            format: "quote",
            label: "Draft email",
            paragraphs: Array.from(
              { length: ENHANCED_RESPONSE_LIMITS.excerptQuoteParagraphs },
              (_, i) => `Paragraph ${i + 1}.`,
            ),
          },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "excerpt",
            format: "quote",
            label: "Oversized draft",
            paragraphs: Array.from(
              { length: ENHANCED_RESPONSE_LIMITS.excerptQuoteParagraphs + 1 },
              (_, i) => `Paragraph ${i + 1}.`,
            ),
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("preserves single newlines and nested indentation in quote excerpt copy and markdown text", () => {
    const quoteMod = {
      type: "excerpt" as const,
      format: "quote" as const,
      label: "Draft Slack reply",
      paragraphs: [
        [
          "Quick update on the rollout:\n• Shipped ",
          { code: "migrate()" },
          "\n  • Backfill finishes tonight\n• Monitoring error rates",
        ],
        "Let me know if anything looks off.\n\nThanks!",
      ],
    };
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [quoteMod],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    expect(excerptCopyText(quoteMod)).toBe(
      [
        "Quick update on the rollout:",
        "• Shipped `migrate()`",
        "  • Backfill finishes tonight",
        "• Monitoring error rates",
        "",
        "Let me know if anything looks off.",
        "",
        "Thanks!",
      ].join("\n"),
    );
    expect(documentText(brief)).toBe(
      [
        "Draft Slack reply",
        "",
        "> Quick update on the rollout:",
        "> • Shipped `migrate()`",
        ">   • Backfill finishes tonight",
        "> • Monitoring error rates",
        ">",
        "> Let me know if anything looks off.",
        ">",
        "> Thanks!",
      ].join("\n"),
    );
  });

  it("validates inline verification images modules and rejects non-raster files", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "images",
          title: "Verification screenshots",
          items: [
            {
              file: "shots/dark-desktop.png",
              caption: "Dark desktop",
              alt: "Dark mode desktop capture",
            },
            {
              file: "/tmp/light-desktop.webp",
              caption: "Light desktop",
            },
          ],
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("Verification screenshots");
    expect(text).toContain("- [Dark desktop](shots/dark-desktop.png)");
    expect(text).toContain("- [Light desktop](/tmp/light-desktop.webp)");

    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "images",
            items: [{ file: "shots/diagram.svg", caption: "SVG rejected" }],
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "images",
            items: Array.from({ length: 7 }, (_, i) => ({
              file: `shots/${i}.png`,
              caption: `Shot ${i}`,
            })),
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates and serializes optional leadPoints on enhanced responses", () => {
    const brief = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: {
        state: "review" as const,
        headline: "No blocking issues found on the companion API pull request",
      },
      lead: "Reviewing the backend endpoint after approving the frontend PR.",
      leadPoints: [
        [
          "Approved ",
          { url: "https://github.com/acme/web/pull/41", label: "acme/web#41" },
          " earlier in this thread.",
        ],
        "Zero blockers survived checks; two non-blocking items are ready.",
      ],
      modules: [
        {
          type: "findings" as const,
          sections: [
            {
              title: "Should-fix items",
              items: [
                {
                  kind: "risk" as const,
                  summary: "Add an explicit read gate on scoped API keys.",
                },
              ],
            },
          ],
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain(
      "- Approved [acme/web#41](https://github.com/acme/web/pull/41) earlier in this thread.",
    );
    expect(text).toContain(
      "- Zero blockers survived checks; two non-blocking items are ready.",
    );

    expect(
      validateDocument({
        ...brief,
        leadPoints: ["a", "b", "c", "d", "e"],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        ...brief,
        leadPoints: ["x".repeat(ENHANCED_RESPONSE_LIMITS.leadPointText + 1)],
      }).ok,
    ).toBe(false);
  });

  it("validates slack brief modules and formats them in documentText", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Webhook relay PR misses a shared proxy route",
      },
      modules: [
        {
          type: "slack",
          channel: "#security-triage",
          channelKind: "channel",
          isThread: true,
          url: "https://example.slack.com/archives/C01/p1796409616000100",
          selfHandles: ["alex"],
          messages: [
            {
              author: "Release Bot",
              bot: true,
              timestamp: "Dec 4, 1:40 PM",
              url: "https://example.slack.com/archives/C01/p1796409616000100",
              text: "CI green; assigned @alex on <details>",
            },
            {
              author: "Release Bot",
              bot: true,
              timestamp: "Dec 4, 1:41 PM",
              reply: true,
              text: "Follow-up reply in thread",
            },
          ],
        },
      ],
    };
    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain(
      "Thread in #security-triage ([Open in Slack](https://example.slack.com/archives/C01/p1796409616000100))",
    );
    expect(text).toContain(
      "**Release Bot** (APP) [Dec 4, 1:40 PM](https://example.slack.com/archives/C01/p1796409616000100)",
    );
    expect(text).toContain("> CI green; assigned @alex on <details>");
    expect(text).toContain("\n\n1 reply\n\n");
    expect(text).toContain("> Follow-up reply in thread");

    expect(
      validateDocument({
        ...brief,
        modules: [{ type: "slack", messages: [] }],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "slack",
            url: "javascript:alert(1)",
            messages: [{ author: "Alex", text: "Hi" }],
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "slack",
            messages: [{ author: "Alex", text: "   " }],
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates and serializes pull_request brief modules", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Migration 0117 needs regeneration before merging",
      },
      modules: [
        {
          type: "pull_request",
          repository: "northstar/ledger-db",
          number: 4812,
          url: "https://github.com/northstar/ledger-db/pull/4812",
          title: "Add partial created_at index for recent invoice queries",
          state: "open",
          author: "nina-cho",
          headBranch: "nina/invoice-created-index",
          baseBranch: "main",
          additions: 64,
          deletions: 12,
          changedFiles: 5,
          labels: ["database", "performance"],
          createdAt: "Dec 4, 2026",
          body: "## Why\n\nSpeeds up recent invoice lookups.",
          collapsed: true,
        },
      ],
    };

    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain(
      "northstar/ledger-db#4812 (open): Add partial created_at index for recent invoice queries ([Open on GitHub](https://github.com/northstar/ledger-db/pull/4812))",
    );
    expect(text).toContain(
      "nina-cho wants to merge `nina/invoice-created-index` into `main` on Dec 4, 2026 — +64 -12, 5 files",
    );
    expect(text).toContain("Labels: database, performance");
    expect(text).toContain("> ## Why");

    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "pull_request",
            repository: "northstar/ledger-db",
            number: 4812,
            url: "javascript:alert(1)",
            title: "Bad URL",
          },
        ],
      }).ok,
    ).toBe(false);
    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "pull_request",
            repository: "northstar/ledger-db",
            number: 4812,
            url: "https://github.com/northstar/ledger-db/pull/4812",
            title: "Empty body",
            body: "   ",
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates structured prose brief modules, formats documentText, and enforces prose limits", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Proposal",
        headline: "Consolidate webhook signature fixes into one backend PR",
      },
      lead: "One backend PR closes the overlapping handler edits while a thin proxy change preserves raw bytes.",
      modules: [
        {
          type: "prose",
          title: "Why consolidate",
          blocks: [
            {
              type: "paragraph",
              text: [
                "All three PRs modify ",
                { code: "services/webhooks/src/verify.ts" },
                ".",
              ],
            },
            {
              type: "list",
              ordered: true,
              items: [
                {
                  text: "Fold overlapping PRs",
                  detail: "Close #410 and #415 as superseded.",
                },
                "Keep the retry helper separate.",
              ],
            },
          ],
        },
        {
          type: "prose",
          blocks: [
            {
              type: "paragraph",
              text: "Nothing has been edited on GitHub yet.",
            },
          ],
        },
      ],
    };

    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("Why consolidate");
    expect(text).toContain(
      "All three PRs modify `services/webhooks/src/verify.ts`.",
    );
    expect(text).toContain(
      "1. Fold overlapping PRs\n   Close #410 and #415 as superseded.",
    );
    expect(text).toContain("2. Keep the retry helper separate.");
    expect(text).toContain("Nothing has been edited on GitHub yet.");

    const tooLong = issuesOf({
      ...brief,
      modules: [
        {
          type: "prose",
          title: "t".repeat(ENHANCED_RESPONSE_LIMITS.proseTitle + 1),
          blocks: [
            {
              type: "paragraph",
              text: "p".repeat(ENHANCED_RESPONSE_LIMITS.proseParagraph + 1),
            },
          ],
        },
      ],
    });
    expect(tooLong.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["modules[0].title", "modules[0].blocks[0].text"]),
    );

    expect(
      validateDocument({
        ...brief,
        modules: [{ type: "prose", blocks: [] }],
      }).ok,
    ).toBe(false);
  });

  it("validates decisions modules, enforces bounds, and includes them in documentText and completeness checks", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Proposal",
        headline: "Protected slots keep waiting reviews visible",
      },
      modules: [
        {
          type: "decisions",
          title: "Confirm before coding",
          intro: "Pick your preferences to draft a follow-up reply.",
          items: [
            {
              prompt: "Wait window for colleague reviews",
              options: [
                {
                  label: "Wait 15 min with two reserved slots",
                  description:
                    "Lets you finish an urgent thread before reviews jump to #1.",
                  recommended: true,
                  replyText:
                    "Use the 15-minute wait window with two reserved slots.",
                },
                {
                  label: "Always jump straight to #1",
                  replyText: "Always place waiting colleague reviews at #1.",
                },
              ],
            },
            {
              prompt: "Interaction with recency window",
              options: [
                {
                  label: "Overdue reviews beat recency",
                  recommended: true,
                  replyText: "Let overdue reviews beat the recency window.",
                },
                {
                  label: "Recency always wins",
                  replyText: "Let the recency window always win.",
                },
              ],
            },
          ],
        },
      ],
    };

    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("Confirm before coding");
    expect(text).toContain("1. Wait window for colleague reviews");
    expect(text).toContain(
      "- Wait 15 min with two reserved slots (recommended):",
    );
    expect(text).toContain("2. Interaction with recency window");

    // Rejects >1 recommended option in the same decision item.
    const twoRec = issuesOf({
      ...brief,
      modules: [
        {
          type: "decisions",
          items: [
            {
              prompt: "Pick one",
              options: [
                { label: "A", recommended: true, replyText: "Use A." },
                { label: "B", recommended: true, replyText: "Use B." },
              ],
            },
          ],
        },
      ],
    });
    expect(twoRec.map((issue) => issue.path)).toContain(
      "modules[0].items[0].options",
    );

    // Rejects <2 options or >3 options or >3 decision items.
    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "decisions",
            items: [
              {
                prompt: "Only one option",
                options: [{ label: "A", replyText: "Use A." }],
              },
            ],
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "decisions",
            items: [
              {
                prompt: "Too many options",
                options: [
                  { label: "A", replyText: "Use A." },
                  { label: "B", replyText: "Use B." },
                  { label: "C", replyText: "Use C." },
                  { label: "D", replyText: "Use D." },
                ],
              },
            ],
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateDocument({
        ...brief,
        modules: [
          {
            type: "decisions",
            items: [1, 2, 3, 4].map((n) => ({
              prompt: `Decision ${n}`,
              options: [
                { label: "Yes", replyText: `Yes ${n}.` },
                { label: "No", replyText: `No ${n}.` },
              ],
            })),
          },
        ],
      }).ok,
    ).toBe(false);

    // Rejects empty replyText and HTML tags in option label.
    const badReply = issuesOf({
      ...brief,
      modules: [
        {
          type: "decisions",
          items: [
            {
              prompt: "Pick",
              options: [
                { label: "<b>Bold</b>", replyText: "   " },
                { label: "Plain", replyText: "Use plain." },
              ],
            },
          ],
        },
      ],
    });
    expect(badReply.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "modules[0].items[0].options[0].label",
        "modules[0].items[0].options[0].replyText",
      ]),
    );
  });

  it("validates discussion modules with items only, paragraphs only, or both, and rejects empty discussion", () => {
    const itemsOnly: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "discussion",
          title: "Thresholds and stored fields",
          items: [
            {
              label: "Slot floor",
              text: ["Uses ", { code: "Math.min(2, Math.floor(shown / 2))" }],
              detail: "Holds up to two waiting rows above Show more.",
            },
          ],
        },
      ],
    };
    expect(validateDocument(itemsOnly)).toEqual({
      ok: true,
      document: itemsOnly,
    });
    const itemsText = documentText(itemsOnly);
    expect(itemsText).toContain("Thresholds and stored fields");
    expect(itemsText).toContain(
      "- Slot floor: Uses `Math.min(2, Math.floor(shown / 2))`",
    );
    expect(itemsText).toContain(
      "Holds up to two waiting rows above Show more.",
    );

    const combined: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "discussion",
          paragraphs: ["Normal threads continue clearing on read."],
          items: [{ label: "Expiry", text: "7 days" }],
        },
      ],
    };
    expect(validateDocument(combined)).toEqual({
      ok: true,
      document: combined,
    });
    const combinedText = documentText(combined);
    expect(combinedText).toContain("Normal threads continue clearing on read.");
    expect(combinedText).toContain("- Expiry: 7 days");

    // Rejects discussion with neither paragraphs nor items.
    const empty = issuesOf({
      version: 2,
      kind: "brief",
      modules: [{ type: "discussion", title: "Empty" }],
    });
    expect(empty.map((issue) => issue.path)).toContain("modules[0]");
  });

  it("validates flow and bars modules, enforces bounds, and includes them in documentText", () => {
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Proposal",
        headline: "Protected reviews stay visible within slot caps",
      },
      modules: [
        {
          type: "flow",
          title: "Read lifecycle",
          intro: "Protected threads clear on action instead of read state.",
          lanes: [
            {
              label: "Normal thread",
              tone: "neutral",
              steps: ["Turn finishes", "Open and read", "Cleared immediately"],
            },
            {
              label: "Protected thread",
              tone: "attention",
              steps: ["Turn finishes", "Open and read", "Stays on your list"],
              exits: [
                { label: "Reply or pick Next" },
                {
                  label: "Dismiss from Up Next",
                  detail: "Clears if handled outside BB",
                },
              ],
            },
          ],
        },
        {
          type: "bars",
          title: "Slot guardrails",
          intro: "Five visible rows balance reviews and incoming work.",
          items: [
            {
              label: "Protected slot floor",
              summary: "Up to 2 of 5 slots",
              caption: "Holds up to two waiting reviews above Show more.",
              segments: [
                { label: "Active", count: 3, tone: "neutral" },
                { label: "Reserved", count: 2, tone: "attention" },
              ],
            },
            {
              label: "Turn wall-clock",
              summary: "42.3s total",
              segments: [
                { label: "Subagents (30.1s)", count: 30.1, tone: "accent" },
                { label: "Tests (12.2s)", count: 12.2, tone: "complete" },
              ],
            },
          ],
        },
      ],
    };

    expect(validateDocument(doc)).toEqual({ ok: true, document: doc });
    const text = documentText(doc);
    expect(text).toContain("Read lifecycle");
    expect(text).toContain(
      "- Normal thread: Turn finishes -> Open and read -> Cleared immediately",
    );
    expect(text).toContain(
      "  - Dismiss from Up Next (Clears if handled outside BB)",
    );
    expect(text).toContain("Slot guardrails");
    expect(text).toContain(
      "- Protected slot floor (Up to 2 of 5 slots): Active: 3, Reserved: 2",
    );

    // Rejects flow with >2 lanes, <2 steps, or >5 steps.
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "flow",
            lanes: [1, 2, 3].map((n) => ({
              label: `Lane ${n}`,
              steps: ["Start", "End"],
            })),
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "flow",
            lanes: [{ label: "Single step", steps: ["Only one"] }],
          },
        ],
      }).ok,
    ).toBe(false);

    // Rejects bars with non-positive counts, <2 segments, or >4 bar items.
    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "bars",
            items: [
              {
                label: "Invalid",
                segments: [
                  { label: "A", count: 0 },
                  { label: "B", count: 5 },
                ],
              },
            ],
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateDocument({
        version: 2,
        kind: "brief",
        modules: [
          {
            type: "bars",
            items: [1, 2, 3, 4, 5].map((n) => ({
              label: `Bar ${n}`,
              segments: [
                { label: "A", count: 1 },
                { label: "B", count: 1 },
              ],
            })),
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates titled paragraph, list, and rows blocks inside findings and includes them in documentText", () => {
    const brief: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Disposition review",
        headline: "Persistent sandboxes lack a disk-retention TTL",
      },
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Retention gaps",
              items: [
                {
                  kind: "risk",
                  summary: "Persistent sandboxes outlive undeleted sessions.",
                  detail: "Sandbox creation sets an idle timeout only.",
                  blocks: [
                    {
                      type: "list",
                      title: "Where sandboxes remain",
                      items: [
                        { text: "CLI sessions", detail: "No delete endpoint." },
                        "Deleted teams",
                      ],
                    },
                    {
                      type: "rows",
                      title: "Related tickets",
                      items: [
                        {
                          label: "T-101",
                          text: "Retention cascades",
                          detail: "In Progress, omits persistent sandboxes.",
                        },
                        {
                          label: "T-102",
                          text: "Platform disk expiry",
                        },
                      ],
                    },
                    {
                      type: "paragraph",
                      title: "Why tests missed it",
                      text: "Integration fixtures tear down sandboxes in afterEach.",
                    },
                  ],
                  action: "Add persistent sandbox cleanup to T-101.",
                },
              ],
            },
          ],
        },
      ],
    };

    expect(validateDocument(brief)).toEqual({ ok: true, document: brief });
    const text = documentText(brief);
    expect(text).toContain("Where sandboxes remain:");
    expect(text).toContain("- CLI sessions — No delete endpoint.");
    expect(text).toContain("Related tickets:");
    expect(text).toContain(
      "- T-101: Retention cascades — In Progress, omits persistent sandboxes.",
    );
    expect(text).toContain("Why tests missed it:");

    const tooLong = issuesOf({
      ...brief,
      modules: [
        {
          type: "findings",
          sections: [
            {
              items: [
                {
                  kind: "risk",
                  summary: "Overflow check.",
                  blocks: [
                    {
                      type: "rows",
                      title: "x".repeat(
                        ENHANCED_RESPONSE_LIMITS.findingBlockTitle + 1,
                      ),
                      items: [
                        {
                          label: "l".repeat(
                            ENHANCED_RESPONSE_LIMITS.rowLabel + 1,
                          ),
                          text: "Value",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(tooLong.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "modules[0].sections[0].items[0].blocks[0].title",
        "modules[0].sections[0].items[0].blocks[0].items[0].label",
      ]),
    );
  });
});
