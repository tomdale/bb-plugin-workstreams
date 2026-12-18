import { describe, expect, it } from "vitest";
import { ENHANCED_RESPONSE_LIMITS } from "../../src/domain/postTurn/document.ts";
import {
  INLINE_COMPONENT_LANGUAGES,
  inlineComponentLabel,
  parseInlineComponent,
} from "../../src/domain/postTurn/inlineComponent.ts";

describe("parseInlineComponent", () => {
  it("parses ws-checks with status aliases and inline Markdown", () => {
    const res = parseInlineComponent(
      "ws-checks",
      JSON.stringify({
        title: "Local checks",
        scope: "task worktree",
        items: [
          {
            name: "`npm test`",
            status: "pass",
            detail: "See [runner.ts](src/runner.ts#L12)",
            totals: { passed: 42, failed: 0, skipped: 1 },
          },
          {
            name: "CI lint",
            result: "fail",
            detail: "Timed out on @thread:thr_demo123",
          },
        ],
      }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.component.kind).toBe("modules");
    if (res.component.kind !== "modules") return;
    expect(res.component.modules).toHaveLength(1);
    const mod = res.component.modules[0]!;
    expect(mod.type).toBe("checks");
    if (mod.type !== "checks") return;
    expect(mod.items[0]?.result).toBe("passed");
    expect(mod.items[0]?.name).toEqual([{ code: "npm test" }]);
    expect(mod.items[1]?.result).toBe("failed");
  });

  it("parses flat ws-findings shorthand with string sources", () => {
    const res = parseInlineComponent(
      "ws-findings",
      JSON.stringify({
        title: "Audit",
        items: [
          {
            kind: "bug",
            severity: "high",
            summary: "Missing tenant scope",
            detail: "Read `tenantId` in [cache.ts](src/cache.ts#L42).",
            action: "Add `tenantId` to the key.",
            sources: [
              "src/cache.ts:42-50",
              "https://github.com/acme/app/pull/7",
            ],
          },
        ],
      }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok || res.component.kind !== "modules") return;
    const mod = res.component.modules[0]!;
    expect(mod.type).toBe("findings");
    if (mod.type !== "findings") return;
    expect(mod.sections).toHaveLength(1);
    expect(mod.sections[0]?.items?.[0]?.sources).toEqual([
      { file: "src/cache.ts", line: 42, endLine: 50 },
      { url: "https://github.com/acme/app/pull/7", label: "acme/app#7" },
    ]);
  });

  it("parses ws-rows (including value alias), ws-comparison, ws-caveat, ws-review, ws-discussion, ws-list, ws-links", () => {
    const rows = parseInlineComponent(
      "ws-rows",
      JSON.stringify({
        title: "Metadata",
        items: [{ label: "Commit", value: "a1b2c3d on `main`" }],
      }),
    );
    expect(rows.ok).toBe(true);

    const comparison = parseInlineComponent(
      "ws-comparison",
      JSON.stringify({
        title: "Options",
        columns: ["Choice", "Latency"],
        rows: [
          { cells: ["SQLite", "1 ms"], recommended: true },
          ["Postgres", "12 ms"],
        ],
      }),
    );
    expect(comparison.ok).toBe(true);

    const caveat = parseInlineComponent(
      "ws-caveat",
      JSON.stringify({ text: "Run migration before deploy." }),
    );
    expect(caveat.ok).toBe(true);
    if (caveat.ok && caveat.component.kind === "modules") {
      expect(caveat.component.modules[0]?.type).toBe("caveat");
      if (caveat.component.modules[0]?.type === "caveat") {
        expect(caveat.component.modules[0].tone).toBe("warning");
      }
    }

    const review = parseInlineComponent(
      "ws-review",
      JSON.stringify({
        items: ["Open Settings", "Verify `ws-checks` renders"],
      }),
    );
    expect(review.ok).toBe(true);

    const discussion = parseInlineComponent(
      "ws-discussion",
      JSON.stringify({
        title: "Background",
        text: "First paragraph.\n\nSecond paragraph.",
        items: [{ label: "Owner", text: "Core" }],
      }),
    );
    expect(discussion.ok).toBe(true);

    const list = parseInlineComponent(
      "ws-list",
      JSON.stringify({
        ordered: true,
        items: ["First", { text: "Second", detail: "With detail" }],
      }),
    );
    expect(list.ok).toBe(true);

    const links = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        items: [
          { label: "PR", location: "https://github.com/acme/web/pull/12" },
          { label: "Source", location: "src/app.ts:15" },
        ],
      }),
    );
    expect(links.ok).toBe(true);
  });

  it("accepts ws-links strips with more than 12 items up to ENHANCED_RESPONSE_LIMITS.links", () => {
    const makeItems = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        label: `Artifact ${i + 1}`,
        file: `/work/artifacts/item-${i + 1}.html`,
      }));

    const thirteen = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        title: "Artifacts & screenshots",
        items: makeItems(13),
      }),
    );
    expect(thirteen.ok).toBe(true);
    if (thirteen.ok && thirteen.component.kind === "modules") {
      const mod = thirteen.component.modules[0];
      expect(mod?.type).toBe("links");
      if (mod?.type === "links") {
        expect(mod.items).toHaveLength(13);
      }
    }

    const atCap = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        items: makeItems(ENHANCED_RESPONSE_LIMITS.links),
      }),
    );
    expect(atCap.ok).toBe(true);

    const overCap = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        items: makeItems(ENHANCED_RESPONSE_LIMITS.links + 1),
      }),
    );
    expect(overCap.ok).toBe(false);
    if (!overCap.ok) {
      expect(overCap.error).toContain(
        `Use at most ${ENHANCED_RESPONSE_LIMITS.links} links.`,
      );
    }
  });

  it("parses ws-decisions single-item shorthand and defaults replyText", () => {
    const res = parseInlineComponent(
      "ws-decisions",
      JSON.stringify({
        prompt: "Which rollout?",
        options: [
          { label: "Canary", recommended: true },
          { label: "Full", replyText: "Roll out to 100%" },
        ],
      }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok || res.component.kind !== "modules") return;
    const mod = res.component.modules[0]!;
    expect(mod.type).toBe("decisions");
    if (mod.type !== "decisions") return;
    expect(mod.items[0]?.options[0]?.replyText).toBe("Canary");
    expect(mod.items[0]?.options[1]?.replyText).toBe("Roll out to 100%");
  });

  it("infers ws-excerpt format for code, diff, and quote", () => {
    const diff = parseInlineComponent(
      "ws-excerpt",
      JSON.stringify({
        label: "cache.ts",
        before: "const key = id;\n",
        after: "const key = `${tenant}:${id}`;\n",
      }),
    );
    expect(diff.ok).toBe(true);
    if (diff.ok && diff.component.kind === "modules") {
      expect(diff.component.modules[0]?.type).toBe("excerpt");
      if (diff.component.modules[0]?.type === "excerpt") {
        expect(diff.component.modules[0].format).toBe("diff");
      }
    }

    const quote = parseInlineComponent(
      "ws-excerpt",
      JSON.stringify({
        label: "Draft reply",
        text: "Para one.\n\nPara two.",
      }),
    );
    expect(quote.ok).toBe(true);
    if (quote.ok && quote.component.kind === "modules") {
      expect(quote.component.modules[0]?.type).toBe("excerpt");
      if (quote.component.modules[0]?.type === "excerpt") {
        expect(quote.component.modules[0].format).toBe("quote");
        expect(quote.component.modules[0].paragraphs).toEqual([
          "Para one.",
          "Para two.",
        ]);
      }
    }
  });

  it("parses ws-plan and generic ws arrays", () => {
    const plan = parseInlineComponent(
      "ws-plan",
      JSON.stringify({
        title: "Ship migration",
        steps: ["Add table", { title: "Backfill", detail: "Run in batches" }],
        notes: ["Zero downtime expected."],
        replies: ["Skip backfill"],
      }),
    );
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.component.kind).toBe("plan");

    const multi = parseInlineComponent(
      "ws",
      JSON.stringify([
        { type: "caveat", tone: "info", text: "Local check only." },
        {
          type: "checks",
          items: [{ name: "lint", result: "passed" }],
        },
      ]),
    );
    expect(multi.ok).toBe(true);
    if (multi.ok && multi.component.kind === "modules") {
      expect(multi.component.modules).toHaveLength(2);
    }
  });

  it("accepts natural array-key aliases across ws-* fences and nested finding blocks", () => {
    const rows = parseInlineComponent(
      "ws-rows",
      JSON.stringify({
        title: "Phase 1 workers",
        rows: [
          {
            label: "Worker 1",
            value: "Correctness & callers (@thread:thr_demo123)",
          },
          { label: "Worker 2", text: "Auth & routing" },
        ],
      }),
    );
    expect(rows.ok).toBe(true);
    if (rows.ok && rows.component.kind === "modules") {
      const mod = rows.component.modules[0];
      expect(mod?.type).toBe("rows");
      if (mod?.type === "rows") {
        expect(mod.items).toHaveLength(2);
        expect(mod.items[0]?.label).toBe("Worker 1");
      }
    }

    const checks = parseInlineComponent(
      "ws-checks",
      JSON.stringify({
        title: "Local checks",
        checks: [{ name: "`npm test`", status: "pass" }],
      }),
    );
    expect(checks.ok).toBe(true);

    const flatFindings = parseInlineComponent(
      "ws-findings",
      JSON.stringify({
        title: "Audit",
        findings: [
          {
            kind: "bug",
            severity: "high",
            summary: "Missing tenant scope",
            blocks: [
              {
                type: "rows",
                title: "Affected keys",
                rows: [{ label: "Cache", value: "`session:<id>`" }],
              },
            ],
          },
        ],
      }),
    );
    expect(flatFindings.ok).toBe(true);
    if (flatFindings.ok && flatFindings.component.kind === "modules") {
      const mod = flatFindings.component.modules[0];
      expect(mod?.type).toBe("findings");
      if (mod?.type === "findings") {
        const block = mod.sections[0]?.items?.[0]?.blocks?.[0];
        expect(block?.type).toBe("rows");
        if (block?.type === "rows") {
          expect(block.items).toHaveLength(1);
        }
      }
    }

    const sectionedFindings = parseInlineComponent(
      "ws-findings",
      JSON.stringify({
        sections: [
          {
            title: "Blocking",
            findings: [{ kind: "bug", summary: "Drops write on retry" }],
          },
          {
            title: "Grouped",
            groups: [
              {
                title: "Auth",
                findings: [{ kind: "risk", summary: "Missing audience check" }],
              },
            ],
          },
        ],
      }),
    );
    expect(sectionedFindings.ok).toBe(true);

    const links = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        links: [{ label: "Source", file: "src/app.ts", line: 10 }],
      }),
    );
    expect(links.ok).toBe(true);

    const review = parseInlineComponent(
      "ws-review",
      JSON.stringify({
        title: "How to verify",
        steps: ["Open Settings", "Reload plugin"],
      }),
    );
    expect(review.ok).toBe(true);

    const decisions = parseInlineComponent(
      "ws-decisions",
      JSON.stringify({
        decisions: [
          {
            prompt: "Rollout?",
            options: [{ label: "Canary" }, { label: "Full" }],
          },
        ],
      }),
    );
    expect(decisions.ok).toBe(true);

    const discussion = parseInlineComponent(
      "ws-discussion",
      JSON.stringify({
        title: "Context",
        paragraphs: ["Background notes."],
        rows: [{ label: "Owner", value: "Core" }],
      }),
    );
    expect(discussion.ok).toBe(true);

    const comparison = parseInlineComponent(
      "ws-comparison",
      JSON.stringify({
        columns: ["Option", "Latency"],
        items: [
          ["SQLite", "1 ms"],
          { cells: ["Postgres", "12 ms"], recommended: true },
        ],
      }),
    );
    expect(comparison.ok).toBe(true);

    const prose = parseInlineComponent(
      "ws-prose",
      JSON.stringify({
        title: "Summary",
        paragraphs: ["First paragraph.", "Second paragraph."],
      }),
    );
    expect(prose.ok).toBe(true);

    const slack = parseInlineComponent(
      "ws-slack",
      JSON.stringify({
        channel: "#eng",
        items: [{ author: "Alice", text: "Looks good to ship." }],
      }),
    );
    expect(slack.ok).toBe(true);

    const plan = parseInlineComponent(
      "ws-plan",
      JSON.stringify({
        title: "Ship migration",
        items: ["Add table", { title: "Backfill", detail: "Run in batches" }],
      }),
    );
    expect(plan.ok).toBe(true);

    // Canonical key takes precedence over alias when both are present.
    const canonicalWins = parseInlineComponent(
      "ws-rows",
      JSON.stringify({
        items: [{ label: "Canonical", text: "Used" }],
        rows: [{ label: "Alias", text: "Ignored" }],
      }),
    );
    expect(canonicalWins.ok).toBe(true);
    if (canonicalWins.ok && canonicalWins.component.kind === "modules") {
      const mod = canonicalWins.component.modules[0];
      if (mod?.type === "rows") {
        expect(mod.items).toHaveLength(1);
        expect(mod.items[0]?.label).toBe("Canonical");
      }
    }
  });

  it("recovers common LLM JSON syntax slips (trailing commas, comments, escapes, literal newlines, trailing text)", () => {
    const messy = `\uFEFF{
      // leading comment
      "title": "Status",
      /* block comment */
      "rows": [
        { "label": "Regex", "value": "It\\'s matching \\d+\\s+tokens" },
        { "label": "Multi", "value": "line 1
line 2\tok", },
      ],
    }
    {"duplicate": true}`;
    const res = parseInlineComponent("ws-rows", messy);
    expect(res.ok).toBe(true);
    if (!res.ok || res.component.kind !== "modules") return;
    const mod = res.component.modules[0];
    expect(mod?.type).toBe("rows");
    if (mod?.type !== "rows") return;
    expect(mod.items).toHaveLength(2);
    expect(mod.items[0]?.text).toBe("It's matching \\d+\\s+tokens");
    expect(mod.items[1]?.text).toBe("line 1\nline 2\tok");
  });

  it("recovers bare arrays in typed fences, wrapper envelopes, and type aliases", () => {
    const bareRows = parseInlineComponent(
      "ws-rows",
      JSON.stringify([
        { key: "Port", value: 3000 },
        ["TLS", true, "Enabled in prod"],
      ]),
    );
    expect(bareRows.ok).toBe(true);
    if (bareRows.ok && bareRows.component.kind === "modules") {
      const mod = bareRows.component.modules[0];
      expect(mod?.type).toBe("rows");
      if (mod?.type === "rows") {
        expect(mod.items).toEqual([
          { label: "Port", text: "3000" },
          { label: "TLS", text: "true", detail: "Enabled in prod" },
        ]);
      }
    }

    const bareFindings = parseInlineComponent(
      "ws-findings",
      JSON.stringify([
        { type: "defect", priority: "P0", title: "Drops tenant scope" },
        "Follow-up cleanup note",
      ]),
    );
    expect(bareFindings.ok).toBe(true);
    if (bareFindings.ok && bareFindings.component.kind === "modules") {
      const mod = bareFindings.component.modules[0];
      expect(mod?.type).toBe("findings");
      if (mod?.type === "findings") {
        expect(mod.sections[0]?.items?.[0]?.kind).toBe("bug");
        expect(mod.sections[0]?.items?.[0]?.severity).toBe("high");
        expect(mod.sections[0]?.items?.[1]?.kind).toBe("note");
      }
    }

    const mapRows = parseInlineComponent(
      "ws-rows",
      JSON.stringify({
        title: "Env",
        items: { Host: "api.example.com", Replicas: 3 },
      }),
    );
    expect(mapRows.ok).toBe(true);

    const briefEnvelope = parseInlineComponent(
      "ws",
      JSON.stringify({
        brief: {
          modules: [
            { type: "ws-warning", level: "caution", message: "Backfill first" },
            { type: "code", label: "a.ts", content: "const x = 1;" },
          ],
        },
      }),
    );
    expect(briefEnvelope.ok).toBe(true);
    if (briefEnvelope.ok && briefEnvelope.component.kind === "modules") {
      expect(briefEnvelope.component.modules).toHaveLength(2);
      expect(briefEnvelope.component.modules[0]?.type).toBe("caveat");
      expect(briefEnvelope.component.modules[1]?.type).toBe("excerpt");
    }
  });

  it("recovers ws-findings sections, blocks, enums, single-item shorthand, and distribution", () => {
    const single = parseInlineComponent(
      "ws-findings",
      JSON.stringify({
        kind: "security",
        severity: "critical",
        title: "Missing signature check",
        explanation: "Webhook handler accepts unsigned requests.",
        fix: "Verify HMAC header before parsing.",
        file: "`src/webhook.ts:50-42`",
        verification: "Reproduced with unsigned POST.",
        blocks: [
          { type: "code", language: "ts (strict)", content: "verify(req);" },
          { type: "unknown-widget", foo: "bar" },
          "Plain paragraph block.",
        ],
      }),
    );
    expect(single.ok).toBe(true);
    if (single.ok && single.component.kind === "modules") {
      const mod = single.component.modules[0];
      expect(mod?.type).toBe("findings");
      if (mod?.type === "findings") {
        const item = mod.sections[0]?.items?.[0];
        expect(item?.kind).toBe("bug");
        expect(item?.severity).toBe("high");
        expect(item?.sources).toEqual([
          { file: "src/webhook.ts", line: 42, endLine: 50 },
        ]);
        expect(item?.blocks).toHaveLength(2);
        expect(item?.blocks?.[0]?.type).toBe("excerpt");
        expect(item?.blocks?.[1]?.type).toBe("paragraph");
      }
    }

    const mixedSectionAndDist = parseInlineComponent(
      "ws-findings",
      JSON.stringify({
        distribution: { high: 1, medium: 2 },
        sections: [
          { title: "Empty section", items: [] },
          {
            title: "Mixed",
            items: [{ kind: "CustomTag", summary: "Custom badge preserved" }],
            groups: [
              {
                name: "Auth",
                issues: [{ kind: "warn", title: "Short token TTL" }],
              },
            ],
          },
        ],
      }),
    );
    expect(mixedSectionAndDist.ok).toBe(true);
    if (
      mixedSectionAndDist.ok &&
      mixedSectionAndDist.component.kind === "modules"
    ) {
      const mod = mixedSectionAndDist.component.modules[0];
      expect(mod?.type).toBe("findings");
      if (mod?.type === "findings") {
        expect(mod.distribution).toEqual({ high: 1, medium: 2, low: 0 });
        expect(mod.sections).toHaveLength(2);
        expect(mod.sections[0]?.items?.[0]?.label).toBe("CustomTag");
        expect(mod.sections[1]?.groups?.[0]?.items[0]?.kind).toBe("risk");
      }
    }
  });

  it("recovers keyed ws-comparison rows, missing columns, short/blank cells, and duplicate recommended", () => {
    const res = parseInlineComponent(
      "ws-comparison",
      JSON.stringify({
        rows: [
          { Option: "SQLite", Latency: "1 ms", Notes: "", recommended: "true" },
          { Option: "Postgres", Latency: "12 ms", recommended: true },
        ],
      }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok || res.component.kind !== "modules") return;
    const mod = res.component.modules[0];
    expect(mod?.type).toBe("comparison");
    if (mod?.type !== "comparison") return;
    expect(mod.columns).toEqual(["Option", "Latency", "Notes"]);
    expect(mod.rows[0]?.cells).toEqual(["SQLite", "1 ms", "—"]);
    expect(mod.rows[0]?.recommended).toBe(true);
    expect(mod.rows[1]?.cells).toEqual(["Postgres", "12 ms", "—"]);
    expect(mod.rows[1]?.recommended).toBeUndefined();
  });

  it("recovers ws-excerpt, ws-checks, ws-review, ws-decisions, ws-links, ws-slack, ws-pr, and ws-plan edge cases", () => {
    const diffAdd = parseInlineComponent(
      "ws-excerpt",
      JSON.stringify({
        format: "patch",
        title: "cache.ts",
        after: "export const ttl = 60;\n",
        code: "ignored when after is set",
        paragraphs: ["ignored in diff"],
        language: "ts (node)",
        annotations: [
          { line: "3", endLine: "1", tone: "error", message: "Check TTL" },
        ],
      }),
    );
    expect(diffAdd.ok).toBe(true);

    const quoteFromCode = parseInlineComponent(
      "ws-excerpt",
      JSON.stringify({
        format: "blockquote",
        code: "First paragraph.\n\nSecond paragraph.",
        language: "md",
        startLine: 1,
      }),
    );
    expect(quoteFromCode.ok).toBe(true);

    const checksInferred = parseInlineComponent(
      "ws-checks",
      JSON.stringify({
        runs: [
          { command: "`npm test`", counts: { pass: "12", fail: "0" } },
          { label: "CI build", state: "in progress", message: "Queued" },
        ],
      }),
    );
    expect(checksInferred.ok).toBe(true);
    if (checksInferred.ok && checksInferred.component.kind === "modules") {
      const mod = checksInferred.component.modules[0];
      if (mod?.type === "checks") {
        expect(mod.items[0]?.result).toBe("passed");
        expect(mod.items[1]?.result).toBe("untested");
      }
    }

    const reviewObjects = parseInlineComponent(
      "ws-review",
      JSON.stringify({
        actions: [
          "1. Reload plugin",
          { title: "2) Open thread", expect: "Rows card renders" },
        ],
      }),
    );
    expect(reviewObjects.ok).toBe(true);

    const decisionsStrings = parseInlineComponent(
      "ws-decisions",
      JSON.stringify({
        question: "1. Which mode?",
        choices: [
          "Canary",
          { title: "Full", recommended: true },
          { title: "Hold", recommended: true },
        ],
      }),
    );
    expect(decisionsStrings.ok).toBe(true);

    const linksAliases = parseInlineComponent(
      "ws-links",
      JSON.stringify({
        artifacts: [
          "[PR #42](https://github.com/acme/web/pull/42)",
          { title: "Docs", href: "https://example.com/docs" },
          {
            name: "Handler",
            path: "`src/handler.ts`",
            line: "20",
            endLine: "10",
          },
        ],
      }),
    );
    expect(linksAliases.ok).toBe(true);

    const slackAliases = parseInlineComponent(
      "ws-slack",
      JSON.stringify({
        channel: "#eng",
        channelKind: "public",
        selfHandles: ["@alice"],
        posts: [{ user: "Bob", message: "Ready to merge", time: "10:02" }],
      }),
    );
    expect(slackAliases.ok).toBe(true);

    const prDerived = parseInlineComponent(
      "ws-pr",
      JSON.stringify({
        url: "https://github.com/acme/web/pull/99",
        title: "Fix cache key",
        state: "OPEN",
        author: "@alice",
        base: "main",
        head: "fix/cache",
        files: "4",
      }),
    );
    expect(prDerived.ok).toBe(true);
    if (prDerived.ok && prDerived.component.kind === "modules") {
      const mod = prDerived.component.modules[0];
      if (mod?.type === "pull_request") {
        expect(mod.repository).toBe("acme/web");
        expect(mod.number).toBe(99);
        expect(mod.state).toBe("open");
        expect(mod.author).toBe("alice");
        expect(mod.changedFiles).toBe(4);
      }
    }

    const planBare = parseInlineComponent(
      "ws-plan",
      JSON.stringify([
        "1. Add migration",
        { text: "2. Backfill rows", note: "Batches of 1k" },
      ]),
    );
    expect(planBare.ok).toBe(true);
    if (planBare.ok && planBare.component.kind === "plan") {
      expect(planBare.component.plan.title).toBe("Plan");
      expect(planBare.component.plan.steps).toHaveLength(2);
    }
  });

  it("enforces validateDocument security checks and rejects images/invalid JSON", () => {
    expect(parseInlineComponent("ws-checks", "{not json").ok).toBe(false);
    expect(
      parseInlineComponent("ws", JSON.stringify({ type: "images", items: [] }))
        .ok,
    ).toBe(false);
    expect(
      parseInlineComponent(
        "ws-caveat",
        JSON.stringify({ tone: "warning", text: "<script>alert(1)</script>" }),
      ).ok,
    ).toBe(false);
    expect(
      parseInlineComponent(
        "ws-links",
        JSON.stringify({
          items: [{ label: "Bad", url: "javascript:alert(1)" }],
        }),
      ).ok,
    ).toBe(false);
  });

  it("derives readable labels and valid BB fence language tokens", () => {
    for (const lang of INLINE_COMPONENT_LANGUAGES) {
      expect(lang).toMatch(/^[a-z0-9][a-z0-9+#._-]*$/);
    }
    expect(inlineComponentLabel("ws-checks")).toBe("Checks");
    expect(inlineComponentLabel("ws-findings")).toBe("Findings");
    expect(inlineComponentLabel("ws", '{"type":"comparison","col')).toBe(
      "Comparison",
    );
    expect(inlineComponentLabel("ws", "{")).toBe("Component");
  });
});
