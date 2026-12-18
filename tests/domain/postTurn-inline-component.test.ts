import { describe, expect, it } from "vitest";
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
