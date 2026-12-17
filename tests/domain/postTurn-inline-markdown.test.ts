import { describe, expect, it } from "vitest";
import { validateDocument } from "../../src/domain/postTurn/document.ts";
import {
  parseInlineCode,
  parseInlineMarkdown,
} from "../../src/domain/postTurn/inlineMarkdown.ts";
import {
  PRESENTATION_SYSTEM_PROMPT,
  normalizePresentationOutput,
  presentationOutputSchema,
} from "../../src/server/inference/presentation/prompt.ts";

describe("parseInlineMarkdown", () => {
  it("returns plain strings untouched when no inline formatting syntax appears", () => {
    expect(parseInlineMarkdown("All checks passed.")).toBe(
      "All checks passed.",
    );
    expect(
      parseInlineMarkdown(
        "Keep ~~strike~~, snake_case_name, __dunder__, 2 * 3 * 4, model-alpha* and API_KEY*, foo*bar*baz, and src/**/a/**/b literal.",
      ),
    ).toBe(
      "Keep ~~strike~~, snake_case_name, __dunder__, 2 * 3 * 4, model-alpha* and API_KEY*, foo*bar*baz, and src/**/a/**/b literal.",
    );
    expect(parseInlineMarkdown("")).toBe("");
  });

  it("parses safe bold and italic spans without breaking code, links, globs, or math", () => {
    expect(parseInlineMarkdown("Keep **bold** and *italics* crisp.")).toEqual([
      "Keep ",
      { bold: "bold" },
      " and ",
      { italic: "italics" },
      " crisp.",
    ]);
    expect(
      parseInlineMarkdown(
        "*(High priority)*, (*nested parens*), and **Note:** see `foo.ts`.",
      ),
    ).toEqual([
      { italic: "(High priority)" },
      ", (",
      { italic: "nested parens" },
      "), and ",
      { bold: "Note:" },
      " see ",
      { code: "foo.ts" },
      ".",
    ]);
    expect(
      parseInlineMarkdown("**Disable `exporter.ts` first** before release."),
    ).toEqual([
      { bold: "Disable " },
      { code: "exporter.ts" },
      { bold: " first" },
      " before release.",
    ]);
    expect(
      parseInlineMarkdown(
        "**Keep `a**b` literal** and *see [docs](https://example.com)*.",
      ),
    ).toEqual([
      { bold: "Keep " },
      { code: "a**b" },
      { bold: " literal" },
      " and ",
      { italic: "see " },
      { url: "https://example.com", label: "docs" },
      ".",
    ]);
    expect(
      parseInlineMarkdown("Unclosed **bold and *italic* still works"),
    ).toEqual(["Unclosed **bold and ", { italic: "italic" }, " still works"]);
    expect(
      parseInlineMarkdown("Unclosed *italic and **bold** still works"),
    ).toEqual(["Unclosed *italic and ", { bold: "bold" }, " still works"]);
    expect(parseInlineMarkdown("**across\nlines** and ***triple***")).toBe(
      "**across\nlines** and ***triple***",
    );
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

describe("parseInlineCode", () => {
  it("splits inline backtick code spans while leaving links and other Markdown literal", () => {
    expect(parseInlineCode("Plain reply.")).toEqual(["Plain reply."]);
    expect(parseInlineCode("")).toEqual([]);
    expect(
      parseInlineCode(
        "Keep `ws_setting` dual-writes for two releases instead.",
      ),
    ).toEqual([
      "Keep ",
      { code: "ws_setting" },
      " dual-writes for two releases instead.",
    ]);
    expect(
      parseInlineCode("Escaped ``a`b`` and [link](https://example.com)"),
    ).toEqual([
      "Escaped ",
      { code: "a`b" },
      " and [link](https://example.com)",
    ]);
    expect(parseInlineCode("Unclosed `tick stays literal")).toEqual([
      "Unclosed `tick stays literal",
    ]);
    expect(parseInlineCode("Keep **bold** and *italic* literal")).toEqual([
      "Keep **bold** and *italic* literal",
    ]);
  });
});

describe("normalizePresentationOutput", () => {
  it("normalizes brief envelopes, parses inline Markdown, and omits empty sentinels", () => {
    const normalized = normalizePresentationOutput({
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Done",
        verdictHeadline: "Updated `driver.ts`",
        lead: "",
        modules: [
          {
            type: "rows",
            title: "Summary",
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
            title: "Verification",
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
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.document).toEqual({
      version: 2,
      kind: "brief",
      verdict: {
        label: "Done",
        headline: ["Updated ", { code: "driver.ts" }],
      },
      modules: [
        {
          type: "rows",
          title: "Summary",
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
          title: "Verification",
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
              label: "acme/repo#9",
              url: "https://github.com/acme/repo/pull/9",
            },
          ],
        },
      ],
    });
  });

  it("rejects unsafe URL schemes after inline Markdown parsing via validateDocument", () => {
    const normalized = normalizePresentationOutput({
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Done",
        verdictHeadline: "Summary",
        lead: "See [bad](javascript:alert(1)).",
        modules: [
          {
            type: "list",
            title: "Links",
            items: ["See [bad](javascript:alert(1))."],
          },
        ],
      },
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(false);
    if (!valid.ok)
      expect(valid.issues[0]?.message).toContain("https:// or http://");
  });

  it("returns a flat non-recursive Brief schema", () => {
    const serialized = JSON.stringify(presentationOutputSchema());
    expect(serialized).toContain('"$ref":"#/$defs/brief"');
    expect(serialized).not.toContain('"$ref":"#/$defs/block"');
    expect(serialized).not.toContain('"const":"section"');
  });

  it("canonicalizes PR references in briefs into consistent owner/repo#number links while preserving quote excerpts", () => {
    const knownPr = {
      url: "https://github.com/acme/billing/pull/482",
      repository: "acme/billing",
      number: 482,
      ref: "acme/billing#482",
    };
    const normalized = normalizePresentationOutput(
      {
        kind: "brief",
        plan: null,
        brief: {
          verdictHeadline: "Reviewed #482: webhook retry guard passes checks",
          lead: "PR #482 adds idempotent retries, matching https://github.com/acme/billing/pull/482.",
          leadPoints: [
            "Tracked in [PR #482](https://github.com/acme/billing/pull/482/) and `billing#482`.",
          ],
          modules: [
            {
              type: "findings",
              distributionHigh: -1,
              distributionMedium: -1,
              distributionLow: -1,
              sections: [
                {
                  title: "Review findings",
                  severity: "",
                  ordered: false,
                  groups: [],
                  items: [
                    {
                      id: "",
                      kind: "question",
                      severity: "",
                      label: "",
                      summary: "Backoff ceiling in PR 482 needs confirmation.",
                      glance: "",
                      detail: "Checked `acme/billing#482` callers.",
                      blocks: [],
                      action: "",
                      sources: [
                        {
                          file: "",
                          line: 0,
                          endLine: 0,
                          url: "https://github.com/acme/billing/pull/482/",
                          label: "PR #482",
                        },
                      ],
                      verificationFlag: "",
                      verificationNote: "",
                      verificationSummary: "",
                      verificationProof: "",
                    },
                  ],
                },
              ],
              appendices: [],
            },
            {
              type: "excerpt",
              format: "quote",
              label: "Draft reply for PR #482",
              language: "",
              startLine: 0,
              code: "",
              before: "",
              after: "",
              paragraphs: [
                "Could you confirm the retry ceiling on PR #482 before merging?",
              ],
              annotations: [],
              sourceFile: "",
              sourceLine: 0,
              sourceEndLine: 0,
              sourceUrl: "https://github.com/acme/billing/pull/482",
              sourceLabel: "#482",
            },
          ],
        },
      },
      {
        state: "complete",
        headline: "Reviewed #482",
        latest: [],
        review: [],
        unblock: [],
        links: [
          {
            title: "PR #482",
            location: "https://github.com/acme/billing/pull/482/",
          },
        ],
        next: [],
      },
      [knownPr],
    );
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok || valid.document.version !== 2) return;
    const canonicalSpan = {
      url: "https://github.com/acme/billing/pull/482",
      label: "acme/billing#482",
    };
    expect(valid.document.verdict).toEqual({
      headline: [
        "Reviewed ",
        canonicalSpan,
        ": webhook retry guard passes checks",
      ],
    });
    expect(valid.document.lead).toEqual([
      canonicalSpan,
      " adds idempotent retries, matching ",
      canonicalSpan,
      ".",
    ]);
    expect(valid.document.leadPoints).toEqual([
      ["Tracked in ", canonicalSpan, " and ", canonicalSpan, "."],
    ]);
    expect(valid.document.artifacts).toEqual([
      {
        label: "acme/billing#482",
        url: "https://github.com/acme/billing/pull/482",
      },
    ]);
    const findingMod = valid.document.modules[0];
    expect(findingMod?.type).toBe("findings");
    if (findingMod?.type === "findings") {
      const firstItem = findingMod.sections[0]?.items?.[0];
      expect(firstItem?.summary).toEqual([
        "Backoff ceiling in ",
        canonicalSpan,
        " needs confirmation.",
      ]);
      expect(firstItem?.detail).toEqual([
        "Checked ",
        canonicalSpan,
        " callers.",
      ]);
      expect(firstItem?.sources).toEqual([canonicalSpan]);
    }
    const excerptMod = valid.document.modules[1];
    expect(excerptMod?.type).toBe("excerpt");
    if (excerptMod?.type === "excerpt") {
      expect(excerptMod.label).toEqual(["Draft reply for ", canonicalSpan]);
      expect(excerptMod.source).toEqual(canonicalSpan);
      // Outbound quote paragraphs stay verbatim so Copy keeps exact text.
      expect(excerptMod.paragraphs).toEqual([
        "Could you confirm the retry ceiling on PR #482 before merging?",
      ]);
    }
  });

  it("canonicalizes shorthand PR mentions using PR URLs present elsewhere in the model envelope", () => {
    const normalized = normalizePresentationOutput({
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "PR review",
        verdictHeadline: "PR #3215 has a failing lint check",
        lead: "PR #3215 updates proxy reuse, and service#3215 needs a formatting fix.",
        leadPoints: [],
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Blocking findings",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    id: "",
                    kind: "bug",
                    severity: "",
                    label: "",
                    summary: "The lint job fails on the new unit test.",
                    glance: "Formatting check failed.",
                    detail: "See the review thread.",
                    blocks: [],
                    action: "Run biome format.",
                    sources: [
                      {
                        file: "",
                        line: 0,
                        endLine: 0,
                        url: "https://github.com/acme/service/pull/3215#discussion_r99",
                        label: "Review comment",
                      },
                    ],
                    verificationFlag: "",
                    verificationNote: "",
                    verificationSummary: "",
                    verificationProof: "",
                  },
                ],
              },
            ],
            appendices: [],
          },
        ],
      },
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok || valid.document.version !== 2) return;
    const canonicalSpan = {
      url: "https://github.com/acme/service/pull/3215",
      label: "acme/service#3215",
    };
    expect(valid.document.verdict).toEqual({
      label: "PR review",
      headline: [canonicalSpan, " has a failing lint check"],
    });
    expect(valid.document.lead).toEqual([
      canonicalSpan,
      " updates proxy reuse, and ",
      canonicalSpan,
      " needs a formatting fix.",
    ]);
  });

  it("normalizes decisions and discussion.items, and strips decisions when interactiveForm is active", () => {
    const raw = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Proposal",
        verdictHeadline: "Protected slots keep waiting reviews visible",
        lead: "Two knobs settle the policy before code changes.",
        leadPoints: [],
        modules: [
          {
            type: "decisions",
            title: "Confirm before coding",
            intro: "",
            items: [
              {
                prompt: "1. Wait window for colleague reviews",
                options: [
                  {
                    label: "  Wait 15 min  ",
                    description: "Uses `escalationDelayMs` before promotion.",
                    recommended: true,
                    replyText: "Use the 15-minute\n  wait window.",
                  },
                  {
                    label: "Always #1",
                    description: "",
                    recommended: false,
                    replyText: "Always place waiting reviews at #1.",
                  },
                ],
              },
            ],
          },
          {
            type: "discussion",
            title: "Thresholds and formulas",
            paragraphs: [],
            items: [
              {
                label: "Slot floor",
                text: "`Math.min(2, Math.floor(shown / 2))`",
                detail: "",
              },
            ],
          },
        ],
      },
    };

    const normalized = normalizePresentationOutput(raw);
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok || valid.document.version !== 2) return;
    expect(valid.document.modules).toEqual([
      {
        type: "decisions",
        title: "Confirm before coding",
        items: [
          {
            prompt: "Wait window for colleague reviews",
            options: [
              {
                label: "Wait 15 min",
                description: [
                  "Uses ",
                  { code: "escalationDelayMs" },
                  " before promotion.",
                ],
                recommended: true,
                replyText: "Use the 15-minute wait window.",
              },
              {
                label: "Always #1",
                replyText: "Always place waiting reviews at #1.",
              },
            ],
          },
        ],
      },
      {
        type: "discussion",
        title: "Thresholds and formulas",
        items: [
          {
            label: "Slot floor",
            text: [{ code: "Math.min(2, Math.floor(shown / 2))" }],
          },
        ],
      },
    ]);

    // When an interactiveForm is active, decisions modules are stripped.
    const stripped = normalizePresentationOutput(raw, null, undefined, {
      stripDecisions: true,
    });
    expect(stripped.kind).toBe("document");
    if (stripped.kind !== "document") return;
    const validStripped = validateDocument(stripped.candidate);
    expect(validStripped.ok).toBe(true);
    if (!validStripped.ok || validStripped.document.version !== 2) return;
    expect(validStripped.document.modules.map((m) => m.type)).toEqual([
      "discussion",
    ]);

    // Schema exposes decisions and discussion.items; prompt includes plain-English & proposal guidance.
    const schemaJson = JSON.stringify(presentationOutputSchema());
    expect(schemaJson).toContain('"const":"decisions"');
    expect(schemaJson).toContain('"replyText"');
    expect(PRESENTATION_SYSTEM_PROMPT).toContain("`decisions`");
    expect(PRESENTATION_SYSTEM_PROMPT).toContain("`discussion.items`");
    expect(PRESENTATION_SYSTEM_PROMPT).toContain("comparison");
    expect(PRESENTATION_SYSTEM_PROMPT).toContain("declarative statement");
    expect(schemaJson).not.toContain('"const":"flow"');
    expect(schemaJson).not.toContain('"const":"bars"');
    expect(PRESENTATION_SYSTEM_PROMPT).not.toContain("`flow`");
    expect(PRESENTATION_SYSTEM_PROMPT).not.toContain("`bars`");
  });

  it("normalizes titled list, rows, and paragraph finding blocks and exposes anyOf variants in schema", () => {
    const raw = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Audit finding",
        verdictHeadline: "Persistent sandboxes have no retention TTL",
        lead: "Sandboxes persist past session or team deletion.",
        leadPoints: [],
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Retention gaps",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    id: "H8",
                    kind: "risk",
                    severity: "",
                    label: "Retention gap",
                    summary: "Persistent sandboxes outlive their sessions.",
                    glance: "Fold cleanup into T-101.",
                    detail: "Calls `createSandbox` with `persistent: true`.",
                    blocks: [
                      {
                        type: "list",
                        title: "Trace",
                        ordered: true,
                        items: [
                          { text: "1. Session opens", detail: "" },
                          {
                            text: "2. Team deleted",
                            detail: "Leaves disk behind.",
                          },
                          { text: "   ", detail: "" },
                        ],
                      },
                      {
                        type: "rows",
                        title: "Related tickets",
                        items: [
                          {
                            label: "T-101",
                            text: "[Retention cascades](https://example.com/t-101)",
                            detail: "In Progress, misses sandboxes.",
                          },
                          {
                            label: "",
                            text: "Dropped blank label",
                            detail: "",
                          },
                        ],
                      },
                      {
                        type: "paragraph",
                        title: "Test gap",
                        text: "Fixture cleans up in `afterEach`.",
                      },
                    ],
                    action: "Add sandbox cleanup to T-101.",
                    sources: [],
                    verificationFlag: "",
                    verificationNote: "",
                    verificationSummary: "",
                    verificationProof: "",
                  },
                ],
              },
            ],
            appendices: [],
          },
        ],
      },
    };

    const normalized = normalizePresentationOutput(raw);
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
    if (!valid.ok || valid.document.version !== 2) return;
    const findingsMod = valid.document.modules[0];
    expect(findingsMod?.type).toBe("findings");
    if (!findingsMod || findingsMod.type !== "findings") return;
    const item = findingsMod.sections[0]?.items?.[0];
    expect(item?.blocks).toEqual([
      {
        type: "list",
        title: "Trace",
        ordered: true,
        items: [
          "Session opens",
          { text: "Team deleted", detail: "Leaves disk behind." },
        ],
      },
      {
        type: "rows",
        title: "Related tickets",
        items: [
          {
            label: "T-101",
            text: [
              {
                url: "https://example.com/t-101",
                label: "Retention cascades",
              },
            ],
            detail: "In Progress, misses sandboxes.",
          },
        ],
      },
      {
        type: "paragraph",
        title: "Test gap",
        text: ["Fixture cleans up in ", { code: "afterEach" }, "."],
      },
    ]);

    const schema = presentationOutputSchema() as {
      $defs: Record<string, Record<string, unknown>>;
    };
    const resolveVariant = (variant: Record<string, unknown>) => {
      if (typeof variant.$ref === "string") {
        const name = variant.$ref.replace(/^#\/\$defs\//, "");
        return schema.$defs[name]!;
      }
      return variant;
    };
    const variantKeys = (list: unknown) =>
      (list as Array<Record<string, unknown>>).map((entry) => {
        const resolved = resolveVariant(entry);
        const props = resolved.properties as
          Record<string, { const?: string }> | undefined;
        const type = props?.type?.const;
        const format = props?.format?.const;
        return format ? `${type}:${format}` : type;
      });
    expect(variantKeys(schema.$defs.findingBlock!.anyOf)).toEqual([
      "list",
      "rows",
      "paragraph",
      "excerpt:quote",
      "excerpt:code",
      "excerpt:diff",
    ]);
    expect(variantKeys(schema.$defs.proseBlock!.anyOf)).toEqual([
      "paragraph",
      "list",
    ]);
    const planSteps = (
      schema.$defs.plan!.properties as {
        steps: { items: { required: string[] } };
      }
    ).steps;
    expect(planSteps.items.required).toEqual(["title", "detail", "blocks"]);
    expect(PRESENTATION_SYSTEM_PROMPT).toContain('type: "rows"');
  });

  it("exposes discriminated excerpt variants and satisfies strict JSON Schema invariants", () => {
    const schema = presentationOutputSchema() as Record<string, unknown>;
    const defs = schema.$defs as Record<string, Record<string, unknown>>;

    // Excerpt variants require only the fields relevant to their format.
    const quoteReq = defs.excerptQuote!.required as string[];
    const codeReq = defs.excerptCode!.required as string[];
    const diffReq = defs.excerptDiff!.required as string[];
    expect(quoteReq).toContain("paragraphs");
    for (const dead of [
      "language",
      "codeRef",
      "startLine",
      "endLine",
      "code",
      "before",
      "after",
      "annotations",
    ]) {
      expect(quoteReq).not.toContain(dead);
    }
    expect(codeReq).toContain("code");
    expect(codeReq).toContain("codeRef");
    for (const dead of ["before", "after", "paragraphs"]) {
      expect(codeReq).not.toContain(dead);
    }
    expect(diffReq).toContain("before");
    expect(diffReq).toContain("after");
    expect(diffReq).not.toContain("paragraphs");

    // Walk the entire schema to enforce strict-mode invariants and zero dead $defs.
    const referencedDefs = new Set<string>();
    const visit = (node: unknown, stack: Set<string>) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item, stack);
        return;
      }
      const obj = node as Record<string, unknown>;
      if (typeof obj.$ref === "string") {
        expect(Object.keys(obj)).toEqual(["$ref"]);
        const match = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(obj.$ref);
        expect(match).not.toBeNull();
        const defName = match![1]!;
        expect(defs[defName]).toBeDefined();
        expect(stack.has(defName)).toBe(false);
        referencedDefs.add(defName);
        const nextStack = new Set(stack);
        nextStack.add(defName);
        visit(defs[defName], nextStack);
        return;
      }
      if (obj.type === "object") {
        expect(obj.additionalProperties).toBe(false);
        const props = Object.keys(
          (obj.properties as Record<string, unknown>) ?? {},
        );
        const req = (obj.required as string[]) ?? [];
        expect([...req].sort()).toEqual([...props].sort());
      }
      for (const [key, value] of Object.entries(obj)) {
        if (key === "$defs") continue;
        visit(value, stack);
      }
    };
    visit(schema, new Set());
    expect([...referencedDefs].sort()).toEqual(Object.keys(defs).sort());

    // Slim discriminated wire envelopes normalize and validate without unused sentinel fields.
    const normalized = normalizePresentationOutput({
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Draft ready",
        verdictHeadline: "Slack reply and code snippet ready for review",
        lead: "",
        leadPoints: [],
        modules: [
          {
            type: "excerpt",
            format: "quote",
            label: "Draft Slack reply",
            paragraphs: ["Looks good — shipping after CI finishes."],
            sourceFile: "",
            sourceLine: 0,
            sourceEndLine: 0,
            sourceUrl: "",
            sourceLabel: "",
            collapsed: false,
          },
          {
            type: "excerpt",
            format: "code",
            label: "Retry guard",
            language: "ts",
            codeRef: "",
            startLine: 10,
            endLine: 12,
            code: "if (generation !== current) return;",
            annotations: [],
            sourceFile: "src/app/debug/FeedbackDialog.tsx",
            sourceLine: 10,
            sourceEndLine: 12,
            sourceUrl: "",
            sourceLabel: "FeedbackDialog.tsx:10-12",
            collapsed: false,
          },
        ],
      },
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const valid = validateDocument(normalized.candidate);
    expect(valid.ok).toBe(true);
  });

  it("normalizes plan step blocks with inline Markdown, PR chips, and ordered numbering cleanup", () => {
    const knownPrs = [
      {
        repository: "acme/api",
        number: 42,
        ref: "acme/api#42",
        url: "https://github.com/acme/api/pull/42",
      },
    ];
    const normalized = normalizePresentationOutput(
      {
        kind: "plan",
        brief: null,
        plan: {
          title: "Lock down transcript egress",
          summary: "Stop external egress before removing the consent gate.",
          steps: [
            {
              title: "Disable third-party telemetry",
              detail:
                "Remove external exporters first.\n\nKeep in-house metrics active.",
              blocks: [
                {
                  type: "list",
                  ordered: false,
                  items: [
                    {
                      text: "Remove exporter hooks",
                      detail:
                        "Delete calls in `src/telemetry.ts` and close acme/api#42.",
                    },
                    { text: "Verify no fallback keys remain", detail: "" },
                    { text: "   ", detail: "ignored empty lead" },
                  ],
                },
                {
                  type: "paragraph",
                  text: "**Note:** confirm *historical* retention in acme/api#42.",
                },
                { type: "paragraph", text: "   " },
              ],
            },
            {
              title: "Enforce gateway policy",
              detail: "",
              blocks: [
                {
                  type: "list",
                  ordered: true,
                  items: [
                    { text: "1. Enable `strictMode: true`", detail: "" },
                    { text: "2. Run smoke checks", detail: "" },
                  ],
                },
              ],
            },
            {
              title: "Simple step with empty blocks",
              detail: "One-line follow-up.",
              blocks: [],
            },
          ],
          risks: [],
          notes: [],
          replies: ["Skip step 2"],
        },
      },
      null,
      knownPrs,
    );
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const validated = validateDocument(normalized.candidate);
    expect(validated.ok).toBe(true);
    if (!validated.ok || !("plan" in validated.document)) return;
    const [first, second, third] = validated.document.plan.steps;
    expect(first?.blocks).toEqual([
      {
        type: "list",
        items: [
          {
            text: "Remove exporter hooks",
            detail: [
              "Delete calls in ",
              { code: "src/telemetry.ts" },
              " and close ",
              {
                url: "https://github.com/acme/api/pull/42",
                label: "acme/api#42",
              },
              ".",
            ],
          },
          "Verify no fallback keys remain",
        ],
      },
      {
        type: "paragraph",
        text: [
          { bold: "Note:" },
          " confirm ",
          { italic: "historical" },
          " retention in ",
          {
            url: "https://github.com/acme/api/pull/42",
            label: "acme/api#42",
          },
          ".",
        ],
      },
    ]);
    expect(second?.detail).toBeUndefined();
    expect(second?.blocks).toEqual([
      {
        type: "list",
        ordered: true,
        items: [["Enable ", { code: "strictMode: true" }], "Run smoke checks"],
      },
    ]);
    expect(third?.blocks).toBeUndefined();
  });
});
