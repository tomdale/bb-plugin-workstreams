import { describe, expect, it, vi } from "vitest";
import {
  ENHANCED_RESPONSE_LIMITS,
  DOCUMENT_LIMITS,
  documentText,
  isEnhancedResponseDocument,
} from "../../../src/domain/postTurn/document.ts";
import type { Usage } from "../../../src/domain/trace.ts";
import {
  runPresentation,
  type PresentationModel,
} from "../../../src/server/inference/presentation/driver.ts";
import {
  ENHANCED_RESPONSE_TARGETS,
  PLAN_TARGETS,
  PRESENTATION_SYSTEM_PROMPT,
  presentationOutputSchema,
  presentationRequest,
} from "../../../src/server/inference/presentation/prompt.ts";

const input = {
  response: "Updated `src/app.ts` and ran tests.",
  title: "Presentation driver check",
  workstream: null,
};

const outputSchema = presentationOutputSchema();

const VALID_ENVELOPE = {
  kind: "brief",
  plan: null,
  brief: {
    verdictLabel: "Done",
    verdictHeadline: "Updated `src/app.ts`",
    lead: "Edited [app.ts](src/app.ts#L4) and verified tests.",
    modules: [
      {
        type: "list",
        title: "Changes",
        items: ["Edited [app.ts](src/app.ts#L4) and verified tests."],
      },
    ],
  },
};

function scripted(
  replies: { text: string; stopReason?: string | null; usage?: Usage }[],
): { model: PresentationModel; calls: Parameters<PresentationModel>[0][] } {
  const calls: Parameters<PresentationModel>[0][] = [];
  const model: PresentationModel = async (request) => {
    calls.push(request);
    const next = replies.shift();
    if (!next) throw new Error("Ran out of scripted replies.");
    return {
      text: next.text,
      stopReason: next.stopReason ?? "stop",
      usage: next.usage ?? { input: 500, output: 120, cost: 0.0005 },
    };
  };
  return { model, calls };
}

describe("runPresentation", () => {
  it("returns a validated document in one model call when output is valid", async () => {
    const { model, calls } = scripted([
      { text: JSON.stringify(VALID_ENVELOPE) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.usage).toEqual({ input: 500, output: 120, cost: 0.0005 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.messages[0]!.role).toBe("system");
    expect(calls[0]!.messages[1]!.role).toBe("user");
    expect(calls[0]!.outputSchema).toBe(outputSchema);
  });

  it("returns none when the model chooses kind='none'", async () => {
    const { model } = scripted([
      {
        text: JSON.stringify({ kind: "none", blocks: [], plan: null }),
        usage: { input: 300, output: 10, cost: null },
      },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "none",
      reason: "The model chose to add no document.",
      modelCalls: 1,
      usage: { input: 300, output: 10, cost: null },
      attempts: [
        {
          call: 1,
          stopReason: "stop",
          issue: null,
          usage: { input: 300, output: 10, cost: null },
        },
      ],
    });
  });

  it("retries once with exact field issues when validation fails, then succeeds", async () => {
    const badEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Done",
        verdictHeadline: "Updated `src/app.ts`",
        lead: "Raw <subagent-id> angle brackets outside code.",
        modules: [
          {
            type: "list",
            title: "Details",
            items: ["Raw <subagent-id> angle brackets outside code."],
          },
        ],
      },
    };
    const { model, calls } = scripted([
      {
        text: JSON.stringify(badEnvelope),
        usage: { input: 500, output: 100, cost: 0.0004 },
      },
      {
        text: JSON.stringify(VALID_ENVELOPE),
        usage: { input: 700, output: 110, cost: 0.0006 },
      },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    expect(outcome.usage).toEqual({
      input: 1200,
      output: 210,
      cost: 0.001,
    });
    expect(calls).toHaveLength(2);
    // Retry message quotes the offending HTML match so the model can fix it,
    // without appending length-overrun guidance.
    const retryPrompt = calls[1]!.messages.at(-1)!.content;
    expect(retryPrompt).toContain("<subagent-id>");
    expect(retryPrompt).not.toContain("Length fixes");
  });

  it("includes per-field headroom targets and visible-text guidance on Text length-overrun retries", async () => {
    const overDetail = "a".repeat(ENHANCED_RESPONSE_LIMITS.rowDetail + 19);
    const overEnhancedResponse = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Git-backed diffs keep brief output compact",
        lead: "Hydrating diffs from git avoids adding patches to brief JSON.",
        leadPoints: [],
        modules: [
          {
            type: "rows",
            title: "Options",
            items: [
              {
                label: "Git-backed",
                text: "Hydrate a collapsed diff for a referenced file.",
                detail: overDetail,
              },
            ],
          },
        ],
      },
    };
    const fixedEnhancedResponse = {
      ...overEnhancedResponse,
      brief: {
        ...overEnhancedResponse.brief,
        modules: [
          {
            type: "rows",
            title: "Options",
            items: [
              {
                label: "Git-backed",
                text: "Hydrate a collapsed diff for a referenced file.",
                detail: "a".repeat(300),
              },
            ],
          },
        ],
      },
    };
    const { model, calls } = scripted([
      { text: JSON.stringify(overEnhancedResponse) },
      { text: JSON.stringify(fixedEnhancedResponse) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    const retryPrompt = calls[1]!.messages.at(-1)!.content;
    const expectedTarget = Math.floor(
      ENHANCED_RESPONSE_LIMITS.rowDetail * 0.85,
    );
    expect(retryPrompt).toContain("Length fixes");
    expect(retryPrompt).toContain(
      `- modules[0].items[0].detail: ${(ENHANCED_RESPONSE_LIMITS.rowDetail + 19).toLocaleString("en-US")} chars (19 over ${ENHANCED_RESPONSE_LIMITS.rowDetail.toLocaleString("en-US")}) -> tighten to <= ${expectedTarget.toLocaleString("en-US")} chars.`,
    );
    expect(retryPrompt).toContain("rendered visible characters");
    expect(retryPrompt).toContain("`discussion`");
  });

  it("guides plan length and span retries toward splitting plan.steps rather than discussion", async () => {
    const overSpansAndLength = Array.from(
      { length: 140 },
      (_, i) => `Update \`symbol_${i}\` across phase ${i} with full details. `,
    ).join("");
    const overPlan = {
      kind: "plan",
      brief: null,
      plan: {
        title: "Migrate job queue to Postgres",
        summary: "Move scheduled work onto transactional storage.",
        steps: [
          {
            title: "Roll out transactional lease claims",
            detail: overSpansAndLength,
          },
        ],
        risks: [],
        notes: [],
        replies: [],
      },
    };
    const fixedPlan = {
      ...overPlan,
      plan: {
        ...overPlan.plan,
        steps: [
          {
            title: "Add lease table",
            detail: "Create lease schema migration.",
          },
          { title: "Switch worker claims", detail: "Claim jobs in Postgres." },
        ],
      },
    };
    const { model, calls } = scripted([
      { text: JSON.stringify(overPlan) },
      { text: JSON.stringify(fixedPlan) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    const retryPrompt = calls[1]!.messages.at(-1)!.content;
    expect(retryPrompt).toContain("plan.steps[0].detail");
    expect(retryPrompt).toContain(
      "split long phases into separate sequential `plan.steps`",
    );
    expect(retryPrompt).toContain("Span limit fix");
    expect(retryPrompt).not.toContain("`discussion`");
  });

  it("keeps surface editorial targets within hard validator caps and leaves disclosed fields uncapped in prompt targets", () => {
    for (const [key, target] of Object.entries(ENHANCED_RESPONSE_TARGETS)) {
      const hardCap =
        ENHANCED_RESPONSE_LIMITS[key as keyof typeof ENHANCED_RESPONSE_TARGETS];
      expect(target, `ENHANCED_RESPONSE_TARGETS.${key}`).toBeLessThanOrEqual(
        hardCap,
      );
    }
    expect("excerptCode" in ENHANCED_RESPONSE_TARGETS).toBe(false);
    expect("proseParagraph" in ENHANCED_RESPONSE_TARGETS).toBe(false);
    expect("findingDetail" in ENHANCED_RESPONSE_TARGETS).toBe(false);
    expect("discussionParagraph" in ENHANCED_RESPONSE_TARGETS).toBe(false);
    expect(PLAN_TARGETS.title).toBeLessThanOrEqual(DOCUMENT_LIMITS.title);
    expect(PLAN_TARGETS.stepTitle).toBeLessThanOrEqual(DOCUMENT_LIMITS.title);
    expect(PLAN_TARGETS.stepDetail).toBeLessThanOrEqual(DOCUMENT_LIMITS.text);
    expect(PRESENTATION_SYSTEM_PROMPT).toContain(
      `<= ${ENHANCED_RESPONSE_TARGETS.rowDetail}`,
    );
    expect(PRESENTATION_SYSTEM_PROMPT).toContain(
      `<= ${ENHANCED_RESPONSE_TARGETS.findingSummary}`,
    );
    expect(PRESENTATION_SYSTEM_PROMPT).toContain(
      `<= ${ENHANCED_RESPONSE_TARGETS.checkDetail}`,
    );
    expect(PRESENTATION_SYSTEM_PROMPT).toContain("codeRef");
    expect(PRESENTATION_SYSTEM_PROMPT).toContain(
      `<= ${PLAN_TARGETS.stepDetail.toLocaleString("en-US")} chars`,
    );
  });

  it("omits the rendered-text note when only non-Text fields exceed length limits", async () => {
    const overLabel = "L".repeat(ENHANCED_RESPONSE_LIMITS.findingLabel + 6);
    const overEnhancedResponse = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Audit found one blocking issue",
        lead: "The worker skipped cleanup on exit.",
        leadPoints: [],
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Findings",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    kind: "bug",
                    severity: "",
                    label: overLabel,
                    summary: "Worker leaks temp directories on exit",
                    glance: "Exit handler skips cleanup.",
                    detail: "Confirmed in `src/worker.ts`.",
                    blocks: [],
                    action: "Remove temp directory in `finally`.",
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
    const { model, calls } = scripted([
      { text: JSON.stringify(overEnhancedResponse) },
      { text: JSON.stringify(VALID_ENVELOPE) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(outcome.kind).toBe("document");
    const retryPrompt = calls[1]!.messages.at(-1)!.content;
    const expectedTarget = Math.floor(
      ENHANCED_RESPONSE_LIMITS.findingLabel * 0.85,
    );
    expect(retryPrompt).toContain(
      `- modules[0].sections[0].items[0].label: ${ENHANCED_RESPONSE_LIMITS.findingLabel + 6} chars (6 over ${ENHANCED_RESPONSE_LIMITS.findingLabel}) -> tighten to <= ${expectedTarget} chars.`,
    );
    expect(retryPrompt).not.toContain("rendered visible characters");
  });

  it("marks the outcome invalid after exhausting the retry budget", async () => {
    const badEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Done",
        verdictHeadline: "Updated `src/app.ts`",
        lead: "See [bad](javascript:alert(1)).",
        modules: [
          {
            type: "list",
            title: "Links",
            items: ["See [bad](javascript:alert(1))."],
          },
        ],
      },
    };
    const { model } = scripted([
      { text: JSON.stringify(badEnvelope) },
      { text: JSON.stringify(badEnvelope) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      invalid: true,
      modelCalls: 2,
    });
  });

  it("stops immediately without retrying when truncated at max_tokens / length", async () => {
    const { model, calls } = scripted([
      { text: '{"kind":"brief","brief":{', stopReason: "length" },
      { text: JSON.stringify(VALID_ENVELOPE) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      invalid: true,
      modelCalls: 1,
      reason: "The model's answer was cut off at its token limit.",
    });
    expect(calls).toHaveLength(1);
  });

  it("returns Cancelled when the caller aborts", async () => {
    const controller = new AbortController();
    const model: PresentationModel = vi.fn(async ({ signal }) => {
      controller.abort();
      await new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
      throw new Error("unreachable");
    });
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: controller.signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      reason: "Cancelled.",
      modelCalls: 1,
    });
    expect("invalid" in outcome && outcome.invalid).toBeFalsy();
  });

  it("normalizes kind='brief', carries threadGoal, preserves review steps & artifacts, and strips duplicate recap links", async () => {
    const recap = {
      state: "complete" as const,
      headline: "Fixed retry ordering",
      latest: ["Moved clear() ahead of resume"],
      review: ["Confirm reconnect behavior"],
      unblock: [],
      links: [
        { title: "Report", location: "/tmp/report.md" },
        { title: "PR", location: "https://github.com/org/repo/pull/5" },
      ],
      next: ["Merge PR"],
    };
    const enhancedResponseEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Ready for review",
        verdictHeadline:
          "Reconnect now clears stale cache entries before resolving",
        lead: "To explain stale reads after fast reconnects, the agent audited the sync client and moved cache clearing ahead of resume.",
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Root causes",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    kind: "bug",
                    severity: "",
                    label: "",
                    summary: "Socket resume bypassed cache reset",
                    glance:
                      "Fast reconnects resolved before clearing cached state",
                    detail:
                      "Affected reconnects under 500ms in `src/client.ts`.",
                    blocks: [],
                    action: "Call `clear()` before resolving.",
                    sources: [
                      {
                        file: "src/client.ts",
                        line: 42,
                        endLine: 48,
                        url: "",
                        label: "client.ts:42-48",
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
            type: "links",
            title: "Artifacts",
            items: [
              {
                label: "Duplicate report",
                file: "/tmp/report.md",
                line: 0,
                endLine: 0,
                url: "",
              },
              {
                label: "Extra screenshot",
                file: "/tmp/extra.png",
                line: 0,
                endLine: 0,
                url: "",
              },
            ],
          },
          {
            type: "discussion",
            title: "",
            paragraphs: [
              "Multi-tab offline recovery was outside the scope of this change.",
            ],
          },
        ],
      },
    };
    const { model, calls } = scripted([
      { text: JSON.stringify(enhancedResponseEnvelope) },
    ]);
    const outcome = await runPresentation({
      input: {
        ...input,
        goal: "Keep reconnect state consistent across short network drops.",
        userPrompt: "Why did reconnect keep stale entries?",
        recap,
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (outcome.kind !== "document") throw new Error("expected document");
    expect(outcome.document).toMatchObject({
      version: 2,
      kind: "brief",
      verdict: {
        label: "Ready for review",
        headline: "Reconnect now clears stale cache entries before resolving",
      },
      lead: "To explain stale reads after fast reconnects, the agent audited the sync client and moved cache clearing ahead of resume.",
      artifacts: [
        { label: "Report", file: "/tmp/report.md" },
        { label: "PR", url: "https://github.com/org/repo/pull/5" },
      ],
    });
    expect(
      (outcome.document as { verdict?: { state?: unknown } }).verdict?.state,
    ).toBeUndefined();
    if (!isEnhancedResponseDocument(outcome.document))
      throw new Error("expected brief");
    // Missing review steps from recap.review are inserted right before Discussion.
    expect(outcome.document.modules.map((m) => m.type)).toEqual([
      "findings",
      "links",
      "review",
      "discussion",
    ]);
    expect(outcome.document.modules[1]).toEqual({
      type: "links",
      title: "Artifacts",
      items: [{ label: "Extra screenshot", file: "/tmp/extra.png" }],
    });
    expect(outcome.document.modules[2]).toEqual({
      type: "review",
      items: ["Confirm reconnect behavior"],
    });
    const userMsg = calls[0]!.messages[1]!.content as string;
    expect(userMsg).toContain(
      "Keep reconnect state consistent across short network drops.",
    );
    expect(userMsg).toContain("Why did reconnect keep stale entries?");
    expect(userMsg).toContain("Fixed retry ordering");
  });

  it("records Call 1 validation issues and Call 2 output on attempts when retrying", async () => {
    const badEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Done",
        verdictHeadline: "Updated `src/app.ts`",
        lead: "Raw <subagent-id> angle brackets outside code.",
        modules: [
          {
            type: "list",
            title: "Details",
            items: ["Raw <subagent-id> angle brackets outside code."],
          },
        ],
      },
    };
    const { model } = scripted([
      {
        text: JSON.stringify(badEnvelope),
        usage: { input: 500, output: 100, cost: 0.0004 },
      },
      {
        text: JSON.stringify(VALID_ENVELOPE),
        usage: { input: 700, output: 110, cost: 0.0006 },
      },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.attempts).toHaveLength(2);
    expect(outcome.attempts[0]!.issue).toContain("The document is invalid:");
    expect(outcome.attempts[0]!.validationIssues?.length).toBeGreaterThan(0);
    expect(outcome.attempts[1]!.issue).toBeNull();
  });

  it("retries when a brief collapses a long multi-section response into a single stub module", async () => {
    const longResponse = [
      "### 1. Policy",
      "a".repeat(1_200),
      "### 2. Tiers",
      "b".repeat(1_200),
      "### 3. Simulation",
      "c".repeat(1_200),
      "### 4. Decisions",
      "d".repeat(1_200),
    ].join("\n\n");

    const stubEnhancedResponse = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Shared policy summary",
        lead: "Only mentions section one.",
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Policy",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    kind: "note",
                    severity: "",
                    label: "",
                    summary: "One policy point",
                    glance: "Brief explanation",
                    detail: "Short detail.",
                    blocks: [],
                    action: "",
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
    const completeEnhancedResponse = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Shared policy covers all four sections",
        lead: "Covers policy, tiers, simulation, and open decisions.",
        modules: [
          ...stubEnhancedResponse.brief.modules,
          {
            type: "comparison",
            title: "Tiers",
            columns: ["Tier", "Wait"],
            rows: [
              { cells: ["Colleague waiting", "15m"], recommended: false },
              { cells: ["Staged handoff", "30m"], recommended: false },
            ],
            note: "All tiers expire after 7 days.",
          },
          {
            type: "caveat",
            tone: "info",
            title: "Open decisions",
            text: "Confirm the 15-minute wait timer and recency rule.",
          },
        ],
      },
    };

    const { model, calls } = scripted([
      { text: JSON.stringify(stubEnhancedResponse) },
      { text: JSON.stringify(completeEnhancedResponse) },
    ]);
    const outcome = await runPresentation({
      input: { ...input, response: longResponse },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    expect(outcome.attempts).toHaveLength(2);
    expect(outcome.attempts[0]!.issue).toMatch(/collapsed a \d+-character/);
    expect(outcome.attempts[1]!.issue).toBeNull();
    expect(calls[1]!.messages.at(-1)!.content).toContain(
      "dropped most of the response",
    );
  });

  it("fails invalid when both calls collapse a long multi-section response", async () => {
    const longResponse = [
      "### 1. Policy",
      "a".repeat(1_200),
      "### 2. Tiers",
      "b".repeat(1_200),
      "### 3. Simulation",
      "c".repeat(1_200),
      "### 4. Decisions",
      "d".repeat(1_200),
    ].join("\n\n");

    const stubEnhancedResponse = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Shared policy summary",
        lead: "Only mentions section one.",
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Policy",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    kind: "note",
                    severity: "",
                    label: "",
                    summary: "One policy point",
                    glance: "Brief explanation",
                    detail: "Short detail.",
                    blocks: [],
                    action: "",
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
    const { model } = scripted([
      { text: JSON.stringify(stubEnhancedResponse) },
      { text: JSON.stringify(stubEnhancedResponse) },
    ]);
    const outcome = await runPresentation({
      input: { ...input, response: longResponse },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      invalid: true,
      modelCalls: 2,
    });
    expect(outcome.attempts).toHaveLength(2);
    expect(outcome.attempts[0]!.issue).toMatch(/collapsed a \d+-character/);
    expect(outcome.attempts[1]!.issue).toMatch(/collapsed a \d+-character/);
  });

  it("normalizes annotated code, diff, and quote excerpt wire envelopes", async () => {
    const enhancedResponseEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Excerpt wire modes normalize cleanly",
        lead: "",
        modules: [
          {
            type: "excerpt",
            format: "code",
            label: "Reconnect handler",
            language: "ts",
            startLine: 79,
            code: "return client.cache.snapshot();",
            before: "",
            after: "",
            paragraphs: [],
            annotations: [
              {
                line: 79,
                endLine: 0,
                tone: "bug",
                text: "Returns before `clear()`.",
              },
            ],
            sourceFile: "src/sync/client.ts",
            sourceLine: 79,
            sourceEndLine: 79,
            sourceUrl: "",
            sourceLabel: "client.ts:79",
          },
          {
            type: "excerpt",
            format: "diff",
            label: "Header card diff",
            language: "tsx",
            startLine: 1495,
            code: "",
            before: '<section className="ws-enhanced-card">',
            after: "<section>",
            paragraphs: [],
            annotations: [
              {
                line: 1495,
                endLine: 0,
                tone: "win",
                text: "Removes outer card wrapper.",
              },
            ],
            sourceFile: "",
            sourceLine: 0,
            sourceEndLine: 0,
            sourceUrl: "",
            sourceLabel: "",
            collapsed: true,
          },
          {
            type: "excerpt",
            format: "quote",
            label: "Draft review comment",
            language: "",
            startLine: 0,
            code: "",
            before: "",
            after: "",
            paragraphs: ["Keep `429` forwarded through `api-agent`."],
            annotations: [],
            sourceFile: "",
            sourceLine: 0,
            sourceEndLine: 0,
            sourceUrl: "https://github.com/org/repo/pull/42",
            sourceLabel: "org/repo#42",
            collapsed: false,
          },
        ],
      },
    };
    const { model } = scripted([
      { text: JSON.stringify(enhancedResponseEnvelope) },
    ]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.modules).toEqual([
      {
        type: "excerpt",
        label: "Reconnect handler",
        language: "ts",
        startLine: 79,
        code: "return client.cache.snapshot();",
        annotations: [
          {
            line: 79,
            tone: "bug",
            text: ["Returns before ", { code: "clear()" }, "."],
          },
        ],
        source: {
          file: "src/sync/client.ts",
          label: "client.ts:79",
          line: 79,
          endLine: 79,
        },
      },
      {
        type: "excerpt",
        format: "diff",
        label: "Header card diff",
        language: "tsx",
        startLine: 1495,
        before: '<section className="ws-enhanced-card">',
        after: "<section>",
        annotations: [
          {
            line: 1495,
            tone: "win",
            text: "Removes outer card wrapper.",
          },
        ],
        collapsed: true,
      },
      {
        type: "excerpt",
        format: "quote",
        label: "Draft review comment",
        paragraphs: [
          [
            "Keep ",
            { code: "429" },
            " forwarded through ",
            { code: "api-agent" },
            ".",
          ],
        ],
        source: {
          url: "https://github.com/org/repo/pull/42",
          label: "org/repo#42",
        },
      },
    ]);
  });

  it("keeps review steps ahead of discussion and retains only destinations hidden in the discussion", async () => {
    const visible = "https://example.org/spec";
    const hidden = "https://example.org/notes";
    const { model } = scripted([
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictHeadline: "Check the indexing proposal",
            lead: "The proposed index covers both fields.",
            modules: [
              {
                type: "excerpt",
                format: "quote",
                label: "Proposal",
                paragraphs: ["Index both fields."],
                sourceUrl: visible,
                sourceLabel: "Spec",
              },
              {
                type: "discussion",
                paragraphs: [`Read the [notes](${hidden}).`],
              },
              { type: "review", items: ["Check the query plan."] },
            ],
          },
        }),
      },
    ]);
    const outcome = await runPresentation({
      input: {
        ...input,
        recap: {
          state: "complete",
          headline: "Check the proposal",
          latest: [],
          review: [],
          unblock: [],
          next: [],
          links: [
            { title: "Spec", location: visible },
            { title: "Notes", location: hidden },
          ],
        },
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "document",
      document: {
        modules: [
          { type: "excerpt" },
          { type: "review" },
          { type: "discussion" },
        ],
        artifacts: [{ label: "Notes", url: hidden }],
      },
    });
  });

  it("normalizes images modules and strips duplicate screenshot targets from links", async () => {
    const enhancedResponseEnvelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "UI verification screenshots captured",
        lead: "See [the chart](https://example.org/chart).",
        modules: [
          {
            type: "images",
            title: "Verification screenshots",
            items: [
              {
                file: "/tmp/dark.png",
                caption: "Dark desktop",
                alt: "Dark capture",
              },
              {
                file: "/tmp/not-an-image.svg",
                caption: "Ignored SVG",
                alt: "",
              },
            ],
          },
          {
            type: "links",
            title: "Files",
            items: [
              {
                label: "Dark screenshot duplicate",
                file: "/tmp/dark.png",
                line: 0,
                endLine: 0,
                url: "",
              },
              {
                label: "Preview HTML",
                file: "/tmp/preview.html",
                line: 0,
                endLine: 0,
                url: "",
              },
            ],
          },
        ],
      },
    };
    const { model } = scripted([
      { text: JSON.stringify(enhancedResponseEnvelope) },
    ]);
    const outcome = await runPresentation({
      input: {
        ...input,
        recap: {
          state: "complete",
          headline: "Checked both themes",
          latest: [],
          review: [],
          unblock: [],
          next: [],
          links: [
            { title: "Dark view", location: "/tmp/dark.png" },
            { title: "Chart", location: "https://example.org/chart" },
            { title: "Note", location: "https://example.org/chart#note" },
            { title: "Same note", location: "https://example.org/chart#note" },
          ],
        },
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.artifacts).toEqual([
      { label: "Note", url: "https://example.org/chart#note" },
    ]);
    expect(outcome.document.modules).toEqual([
      {
        type: "images",
        title: "Verification screenshots",
        items: [
          {
            file: "/tmp/dark.png",
            caption: "Dark desktop",
            alt: "Dark capture",
          },
        ],
      },
      {
        type: "links",
        title: "Files",
        items: [{ label: "Preview HTML", file: "/tmp/preview.html" }],
      },
    ]);
  });

  it("serializes orientation context in presentationRequest and normalizes leadPoints", async () => {
    const reqText = presentationRequest({
      response: "Completed review of acme/api#88.",
      title: "Reviewing frontend PR",
      goal: "Check acme/web#41 for merge safety.",
      digest: "Approved acme/web#41 and moved to companion acme/api#88.",
      recentRequests: [
        "Review https://github.com/acme/web/pull/41",
        "Review https://github.com/acme/api/pull/88",
      ],
      priorEnhancedResponses: [
        {
          headline: "Approved frontend PR acme/web#41",
          lead: "Submitted eight inline comments.",
          label: "PR review",
        },
      ],
      pullRequests: [
        {
          url: "https://github.com/acme/api/pull/88",
          ref: "acme/api#88",
          title: "Add feature request endpoint",
          draft: true,
          role: "review",
        },
      ],
      workstream: { name: "Platform", color: null },
      userPrompt: "Walk through the findings",
    });
    const parsed = JSON.parse(
      reqText.replace(/^The finished turn as JSON data:\n/, ""),
    );
    expect(parsed.threadDigest).toBe(
      "Approved acme/web#41 and moved to companion acme/api#88.",
    );
    expect(parsed.recentUserRequests).toEqual([
      "Review https://github.com/acme/web/pull/41",
      "Review https://github.com/acme/api/pull/88",
    ]);
    expect(parsed.priorEnhancedResponses).toHaveLength(1);
    expect(parsed.linkedPullRequests[0]).toMatchObject({
      ref: "acme/api#88",
      title: "Add feature request endpoint",
      draft: true,
    });

    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "No blockers found on the feature-request API PR",
        lead: "Companion backend review for [acme/api#88](https://github.com/acme/api/pull/88).",
        leadPoints: [
          "Approved [acme/web#41](https://github.com/acme/web/pull/41) earlier in this thread.",
          "Two should-fix items remain in `src/handler.ts`.",
          "   ",
        ],
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Should-fix items",
                severity: "",
                ordered: false,
                groups: [],
                items: [
                  {
                    kind: "risk",
                    severity: "",
                    label: "",
                    summary: "Add an explicit permission check.",
                    glance:
                      "Blocks restricted API keys from triggering alerts.",
                    detail: "Call `auth.can` right after authentication.",
                    blocks: [],
                    action: "",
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
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.leadPoints).toEqual([
      [
        "Approved ",
        { label: "acme/web#41", url: "https://github.com/acme/web/pull/41" },
        " earlier in this thread.",
      ],
      ["Two should-fix items remain in ", { code: "src/handler.ts" }, "."],
    ]);
  });

  it("includes first-turn Slack flags in presentationRequest and normalizes model-emitted slack modules", async () => {
    const promptText = presentationRequest({
      ...input,
      isFirstTurn: true,
      hasSlackTrigger: true,
    });
    const parsedPrompt = JSON.parse(
      promptText.slice(promptText.indexOf("{")),
    ) as Record<string, unknown>;
    expect(parsedPrompt.isFirstTurn).toBe(true);
    expect(parsedPrompt.slackTriggerIncluded).toBe(true);

    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Confirmed why staging mentions routed to support",
        lead: "The alias table maps the handle to the support bot first.",
        leadPoints: [],
        modules: [
          {
            type: "slack",
            channel: "#eng-tools",
            channelKind: "channel",
            isThread: true,
            url: "https://example.slack.com/archives/C1/p100",
            selfHandles: ["@alex", "  "],
            messages: [
              {
                author: "Jordan Park",
                bot: false,
                timestamp: "Dec 4, 1:29 PM",
                url: "https://example.slack.com/archives/C1/p100",
                reply: false,
                text: "Hey @alex, why is @bot routing to support?",
              },
              {
                author: "Jordan Park",
                bot: false,
                timestamp: "Dec 4, 1:30 PM",
                url: "https://example.slack.com/archives/C1/p101",
                reply: true,
                text: "Adding trace details in thread.",
              },
            ],
          },
        ],
      },
    };
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input: { ...input, isFirstTurn: true },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.modules).toEqual([
      {
        type: "slack",
        channel: "#eng-tools",
        channelKind: "channel",
        isThread: true,
        url: "https://example.slack.com/archives/C1/p100",
        selfHandles: ["alex"],
        messages: [
          {
            author: "Jordan Park",
            timestamp: "Dec 4, 1:29 PM",
            url: "https://example.slack.com/archives/C1/p100",
            text: "Hey @alex, why is @bot routing to support?",
          },
          {
            author: "Jordan Park",
            timestamp: "Dec 4, 1:30 PM",
            url: "https://example.slack.com/archives/C1/p101",
            reply: true,
            text: "Adding trace details in thread.",
          },
        ],
      },
    ]);
  });

  it("normalizes brief list modules, titleless rows, and finding semantic labels/order", async () => {
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Persisted queued deliveries across restarts",
        lead: "Pending jobs survive worker restarts and drain in FIFO order.",
        leadPoints: [],
        modules: [
          {
            type: "list",
            title: "What changed",
            ordered: true,
            items: [
              { text: "1. Added `pending_deliveries` table.", detail: "" },
              {
                text: "2. Drained rows on startup.",
                detail: "Runs before polling.",
              },
            ],
          },
          {
            type: "rows",
            title: "",
            items: [
              { label: "Commit", text: "a1b2c3d4", detail: "" },
              { label: "Owner", text: "Platform", detail: "" },
            ],
          },
          {
            type: "findings",
            distributionHigh: 1,
            distributionMedium: 2,
            distributionLow: 4,
            sections: [
              {
                title: "Audit",
                severity: "high",
                ordered: true,
                groups: [],
                items: [
                  {
                    kind: "gap",
                    severity: "high",
                    label: "  Test gap ",
                    summary: "Concurrent retries lack coverage.",
                    glance: "Add a race test in queue.test.ts.",
                    detail: "Add a race test in `queue.test.ts`.",
                    blocks: [
                      {
                        type: "excerpt",
                        format: "diff",
                        label: "Suggested diff",
                        language: "ts",
                        startLine: 12,
                        code: "",
                        before: "await retry();",
                        after: "await Promise.all([retry(), retry()]);",
                        paragraphs: [],
                        annotations: [],
                        sourceFile: "tests/queue.test.ts",
                        sourceLine: 12,
                        sourceEndLine: 14,
                        sourceUrl: "",
                        sourceLabel: "",
                        collapsed: false,
                        text: "",
                        ordered: false,
                        items: [],
                      },
                    ],
                    action: "Run two retries concurrently.",
                    sources: [
                      {
                        file: "tests/queue.test.ts",
                        line: 12,
                        endLine: 14,
                        url: "",
                        label: "",
                      },
                    ],
                    verificationFlag: "Static proof",
                    verificationNote:
                      "Confirmed from source without live writes.",
                    verificationSummary: "Found by both model families",
                    verificationProof: "",
                  },
                ],
              },
              {
                title: "Medium by area",
                severity: "medium",
                ordered: false,
                items: [],
                groups: [
                  {
                    title: "Retry queue",
                    summary: "Duplicate scheduling on reconnect.",
                    collapsed: true,
                    items: [
                      {
                        kind: "risk",
                        severity: "medium",
                        label: "",
                        summary: "Queued retries skip backoff jitter.",
                        glance: "",
                        detail: "",
                        blocks: [],
                        action: "",
                        sources: [],
                        verificationFlag: "",
                        verificationNote: "",
                        verificationSummary: "",
                        verificationProof: "",
                      },
                    ],
                  },
                ],
              },
            ],
            appendices: [
              {
                label: "4 Low findings",
                summary: "Deferred cleanups.",
                items: [
                  {
                    text: "Unused helper exported.",
                    detail: "",
                    file: "",
                    line: 0,
                    endLine: 0,
                    url: "",
                    sourceLabel: "",
                  },
                ],
                paragraphs: [],
              },
            ],
          },
        ],
      },
    };
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input,
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.modules).toEqual([
      {
        type: "list",
        title: "What changed",
        ordered: true,
        items: [
          ["Added ", { code: "pending_deliveries" }, " table."],
          {
            text: "Drained rows on startup.",
            detail: "Runs before polling.",
          },
        ],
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
        distribution: { high: 1, medium: 2, low: 4 },
        sections: [
          {
            title: "Audit",
            severity: "high",
            ordered: true,
            items: [
              {
                kind: "gap",
                severity: "high",
                label: "Test gap",
                summary: "Concurrent retries lack coverage.",
                glance: "Add a race test in queue.test.ts.",
                detail: ["Add a race test in ", { code: "queue.test.ts" }, "."],
                blocks: [
                  {
                    type: "excerpt",
                    format: "diff",
                    label: "Suggested diff",
                    language: "ts",
                    startLine: 12,
                    before: "await retry();",
                    after: "await Promise.all([retry(), retry()]);",
                    source: {
                      file: "tests/queue.test.ts",
                      line: 12,
                      endLine: 14,
                    },
                  },
                ],
                action: "Run two retries concurrently.",
                sources: [
                  {
                    file: "tests/queue.test.ts",
                    line: 12,
                    endLine: 14,
                  },
                ],
                verification: {
                  flag: "Static proof",
                  note: "Confirmed from source without live writes.",
                  summary: "Found by both model families",
                },
              },
            ],
          },
          {
            title: "Medium by area",
            severity: "medium",
            groups: [
              {
                title: "Retry queue",
                summary: "Duplicate scheduling on reconnect.",
                items: [
                  {
                    kind: "risk",
                    severity: "medium",
                    summary: "Queued retries skip backoff jitter.",
                  },
                ],
              },
            ],
          },
        ],
        appendices: [
          {
            label: "4 Low findings",
            summary: "Deferred cleanups.",
            items: [{ text: "Unused helper exported." }],
          },
        ],
      },
    ]);
  });

  it("instructs canonical owner/repo#number PR notation and normalizes shorthand PR refs using linkedPullRequests", async () => {
    expect(PRESENTATION_SYSTEM_PROMPT).toContain(
      "[owner/repo#number](https://github.com/owner/repo/pull/number)",
    );
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Webhook retry PR #482 has no blocker",
        lead: "PR #482 adds idempotent retries to webhook delivery.",
        leadPoints: [],
        modules: [
          {
            type: "rows",
            title: "Summary",
            items: [
              {
                label: "PR",
                text: "Reviewed #482 with 28 passing tests.",
                detail: "",
              },
            ],
          },
        ],
      },
    };
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input: {
        ...input,
        response:
          "Reviewed [acme/billing#482](https://github.com/acme/billing/pull/482). All 28 tests passed.",
        pullRequests: [
          {
            url: "https://github.com/acme/billing/pull/482",
            ref: "acme/billing#482",
            title: "Add idempotent retries to webhook delivery",
            status: "running",
          },
        ],
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    const prSpan = {
      url: "https://github.com/acme/billing/pull/482",
      label: "acme/billing#482",
    };
    expect(outcome.document.verdict?.headline).toEqual([
      "Webhook retry ",
      prSpan,
      " has no blocker",
    ]);
    expect(outcome.document.lead).toEqual([
      prSpan,
      " adds idempotent retries to webhook delivery.",
    ]);
    expect(documentText(outcome.document)).toContain(
      "[acme/billing#482](https://github.com/acme/billing/pull/482)",
    );
  });

  it("normalizes model-emitted pull_request modules and passes pullRequestTriggerIncluded in the prompt", async () => {
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictHeadline: "Reviewed invoice index pull request",
        lead: "The partial index looks solid.",
        leadPoints: [],
        modules: [
          {
            type: "pull_request",
            repository: "northstar/ledger-db",
            number: 4812,
            url: "https://github.com/northstar/ledger-db/pull/4812/files",
            title: "Add partial created_at index",
            state: "open",
            author: "@nina-cho",
            baseBranch: "main",
            headBranch: "nina/invoice-index",
            additions: 64,
            deletions: 12,
            changedFiles: 5,
            labels: ["database", ""],
            createdAt: "Dec 4, 2026",
            body: "Speeds up invoice lookups.\n<!-- hidden -->",
            collapsed: true,
          },
          {
            type: "pull_request",
            repository: "northstar/webhooks",
            number: 918,
            url: "https://github.com/northstar/webhooks/pull/918",
            title: "Isolate slow webhook destinations",
            state: "merged",
            author: "devon-wu",
            baseBranch: "main",
            headBranch: "devon/backoff",
            additions: -1,
            deletions: -1,
            changedFiles: -1,
            labels: [],
            createdAt: "",
            body: "",
            collapsed: false,
          },
        ],
      },
    };
    const { model, calls } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input: {
        ...input,
        isFirstTurn: true,
        hasPullRequestTrigger: true,
        response: "Reviewed the invoice index pull request.",
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(calls[0]!.messages[1]!.content).toContain(
      '"pullRequestTriggerIncluded": true',
    );
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.modules[0]).toEqual({
      type: "pull_request",
      repository: "northstar/ledger-db",
      number: 4812,
      url: "https://github.com/northstar/ledger-db/pull/4812",
      title: "Add partial created_at index",
      state: "open",
      author: "nina-cho",
      baseBranch: "main",
      headBranch: "nina/invoice-index",
      additions: 64,
      deletions: 12,
      changedFiles: 5,
      labels: ["database"],
      createdAt: "Dec 4, 2026",
      body: "Speeds up invoice lookups.",
      collapsed: true,
    });
    expect(outcome.document.modules[1]).toEqual({
      type: "pull_request",
      repository: "northstar/webhooks",
      number: 918,
      url: "https://github.com/northstar/webhooks/pull/918",
      title: "Isolate slow webhook destinations",
      state: "merged",
      author: "devon-wu",
      baseBranch: "main",
      headBranch: "devon/backoff",
    });
  });

  it("resolves shorthand PR mentions from Slack mrkdwn links in userPrompt and recentRequests", async () => {
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "PR review",
        verdictHeadline: "Proxy reuse check needs formatting and a guard fix",
        lead: "PR #3215 changes proxy reuse, but service#3215 is not ready to approve.",
        leadPoints: [],
        modules: [
          {
            type: "review",
            title: "",
            items: ["Request changes on service#3215."],
          },
        ],
      },
    };
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input: {
        ...input,
        userPrompt: "Please check this update.",
        recentRequests: [
          "Bot tagged you about <https://github.com/acme/service/pull/3215|service#3215>.",
        ],
        response: "Found two blockers on PR #3215.",
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    const canonicalSpan = {
      url: "https://github.com/acme/service/pull/3215",
      label: "acme/service#3215",
    };
    expect(outcome.document.lead).toEqual([
      canonicalSpan,
      " changes proxy reuse, but ",
      canonicalSpan,
      " is not ready to approve.",
    ]);
    expect(outcome.document.modules[0]).toEqual({
      type: "review",
      items: [["Request changes on ", canonicalSpan, "."]],
    });
  });

  it("normalizes structured prose modules, strips empty blocks and list prefixes, and canonicalizes PR mentions", async () => {
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Proposal",
        verdictHeadline: "Consolidate webhook verification into one backend PR",
        lead: "One authoritative backend PR avoids overlapping edits.",
        leadPoints: [],
        modules: [
          {
            type: "prose",
            title: "Why consolidate",
            blocks: [
              {
                type: "paragraph",
                text: "All patches edit `verify.ts` alongside PR #3215.",
                ordered: false,
                items: [],
              },
              {
                type: "paragraph",
                text: "   ",
                ordered: false,
                items: [],
              },
              {
                type: "list",
                text: "",
                ordered: true,
                items: [
                  {
                    text: "1. First step",
                    detail: "Keep `300s` replay window.",
                  },
                  { text: "   ", detail: "Ignored empty item" },
                  { text: "2. Second step", detail: "" },
                ],
              },
            ],
          },
          {
            type: "prose",
            title: "Empty module",
            blocks: [
              { type: "paragraph", text: "   ", ordered: false, items: [] },
            ],
          },
        ],
      },
    };
    const { model } = scripted([{ text: JSON.stringify(envelope) }]);
    const outcome = await runPresentation({
      input: {
        ...input,
        pullRequests: [
          {
            url: "https://github.com/acme/service/pull/3215",
            ref: "acme/service#3215",
            title: "Verify webhook signatures centrally",
            status: "ready",
            draft: false,
          },
        ],
      },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(outcome.document.modules).toEqual([
      {
        type: "prose",
        title: "Why consolidate",
        blocks: [
          {
            type: "paragraph",
            text: [
              "All patches edit ",
              { code: "verify.ts" },
              " alongside ",
              {
                url: "https://github.com/acme/service/pull/3215",
                label: "acme/service#3215",
              },
              ".",
            ],
          },
          {
            type: "list",
            ordered: true,
            items: [
              {
                text: "First step",
                detail: ["Keep ", { code: "300s" }, " replay window."],
              },
              "Second step",
            ],
          },
        ],
      },
    ]);
  });

  it("strips decisions modules when interactiveForm is active and preserves them when absent", async () => {
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "Proposal",
        verdictHeadline: "Protected slots keep waiting reviews visible",
        lead: "Two choices settle the ranking policy.",
        leadPoints: [],
        modules: [
          {
            type: "prose",
            title: "Opening a review once hides it",
            blocks: [
              {
                type: "paragraph",
                text: "Waiting reviews stay visible in two reserved slots.",
                ordered: false,
                items: [],
              },
            ],
          },
          {
            type: "decisions",
            title: "Confirm before coding",
            intro: "",
            items: [
              {
                prompt: "Wait timer",
                options: [
                  {
                    label: "Wait 15 min",
                    description: "",
                    recommended: true,
                    replyText: "Use the 15-minute wait window.",
                  },
                  {
                    label: "Immediate #1",
                    description: "",
                    recommended: false,
                    replyText: "Always place waiting reviews at #1.",
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const withForm = await runPresentation({
      input: {
        ...input,
        interactiveForm: {
          kind: "question",
          summary: "Which wait window should colleague reviews use?",
        },
      },
      model: scripted([{ text: JSON.stringify(envelope) }]).model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(withForm.kind).toBe("document");
    if (
      withForm.kind !== "document" ||
      !isEnhancedResponseDocument(withForm.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(withForm.document.modules.map((m) => m.type)).toEqual(["prose"]);

    const withoutForm = await runPresentation({
      input,
      model: scripted([{ text: JSON.stringify(envelope) }]).model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(withoutForm.kind).toBe("document");
    if (
      withoutForm.kind !== "document" ||
      !isEnhancedResponseDocument(withoutForm.document)
    ) {
      throw new Error("expected brief document");
    }
    expect(withoutForm.document.modules.map((m) => m.type)).toEqual([
      "prose",
      "decisions",
    ]);
  });

  it("emits a codeBlocks manifest and deterministically hydrates codeRef excerpts including line slices", async () => {
    const longScript = Array.from(
      { length: 40 },
      (_, i) => `export const line_${i + 1} = ${i + 1};`,
    ).join("\n");
    const response = [
      "### Default router: `src/sync/event-router.ts`",
      "",
      "```ts",
      longScript,
      "```",
      "",
      "### Customization snippet",
      "",
      "```ts",
      "if (job.name === 'flaky') continue;",
      "```",
    ].join("\n");

    const { model, calls } = scripted([
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictLabel: "Architecture sketch",
            verdictHeadline: "Event router script forwards webhook payloads",
            lead: "The sketch routes incoming CI failures into a work queue.",
            leadPoints: [],
            modules: [
              {
                type: "excerpt",
                format: "code",
                label: "src/sync/event-router.ts",
                language: "",
                codeRef: "code_1",
                startLine: 0,
                endLine: 0,
                code: "",
                before: "",
                after: "",
                paragraphs: [],
                annotations: [],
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
                label: "Focused slice",
                language: "",
                codeRef: "code_1",
                startLine: 5,
                endLine: 7,
                code: "",
                before: "",
                after: "",
                paragraphs: [],
                annotations: [],
                sourceFile: "",
                sourceLine: 0,
                sourceEndLine: 0,
                sourceUrl: "",
                sourceLabel: "",
                collapsed: false,
              },
            ],
          },
        }),
      },
    ]);

    const outcome = await runPresentation({
      input: { ...input, response },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(1);
    const userPayload = calls[0]!.messages[1]!.content;
    expect(userPayload).toContain('"codeBlocks"');
    expect(userPayload).toContain('"id": "code_1"');
    expect(userPayload).toContain('"lines": 40');

    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    const [fullMod, sliceMod] = outcome.document.modules;
    expect(fullMod).toMatchObject({
      type: "excerpt",
      label: "src/sync/event-router.ts",
      language: "ts",
      code: longScript,
    });
    expect(sliceMod).toMatchObject({
      type: "excerpt",
      label: "Focused slice",
      language: "ts",
      startLine: 5,
      code: [
        "export const line_5 = 5;",
        "export const line_6 = 6;",
        "export const line_7 = 7;",
      ].join("\n"),
    });
  });

  it("retries when a brief drops a substantial fenced code block or uses an unknown codeRef", async () => {
    const longScript = Array.from(
      { length: 60 },
      (_, i) => `export function step_${i + 1}() { return "step_${i + 1}"; }`,
    ).join("\n");
    const response = `### Proposed script\n\n\`\`\`ts\n${longScript}\n\`\`\``;

    const { model, calls } = scripted([
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictLabel: "Sketch",
            verdictHeadline: "Router script forwards CI events",
            lead: "Summarizes the script without attaching it.",
            leadPoints: [],
            modules: [
              {
                type: "prose",
                title: "Behavior",
                blocks: [
                  {
                    type: "paragraph",
                    text: "Handles CI runs and posts updates.",
                    ordered: false,
                    items: [],
                  },
                ],
              },
            ],
          },
        }),
      },
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictLabel: "Sketch",
            verdictHeadline: "Router script forwards CI events",
            lead: "Includes the full script via codeRef.",
            leadPoints: [],
            modules: [
              {
                type: "excerpt",
                format: "code",
                label: "Proposed script",
                language: "",
                codeRef: "code_1",
                startLine: 0,
                endLine: 0,
                code: "",
                before: "",
                after: "",
                paragraphs: [],
                annotations: [],
                sourceFile: "",
                sourceLine: 0,
                sourceEndLine: 0,
                sourceUrl: "",
                sourceLabel: "",
                collapsed: false,
              },
            ],
          },
        }),
      },
    ]);

    const outcome = await runPresentation({
      input: { ...input, response },
      model,
      outputSchema,
      signal: new AbortController().signal,
    });

    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(2);
    expect(calls[1]!.messages.at(-1)!.content).toContain('codeRef: "code_1"');

    // Unknown codeRef also triggers a clear retry listing available ids.
    const unknownRun = scripted([
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictLabel: "",
            verdictHeadline: "Router script forwards CI events",
            lead: "References a missing code block id.",
            leadPoints: [],
            modules: [
              {
                type: "excerpt",
                format: "code",
                label: "Proposed script",
                language: "",
                codeRef: "code_99",
                startLine: 0,
                endLine: 0,
                code: "",
                before: "",
                after: "",
                paragraphs: [],
                annotations: [],
                sourceFile: "",
                sourceLine: 0,
                sourceEndLine: 0,
                sourceUrl: "",
                sourceLabel: "",
                collapsed: false,
              },
            ],
          },
        }),
      },
      {
        text: JSON.stringify({
          kind: "brief",
          plan: null,
          brief: {
            verdictLabel: "",
            verdictHeadline: "Router script forwards CI events",
            lead: "References the real code block id.",
            leadPoints: [],
            modules: [
              {
                type: "excerpt",
                format: "code",
                label: "Proposed script",
                language: "",
                codeRef: "code_1",
                startLine: 0,
                endLine: 0,
                code: "",
                before: "",
                after: "",
                paragraphs: [],
                annotations: [],
                sourceFile: "",
                sourceLine: 0,
                sourceEndLine: 0,
                sourceUrl: "",
                sourceLabel: "",
                collapsed: false,
              },
            ],
          },
        }),
      },
    ]);
    const unknownOutcome = await runPresentation({
      input: { ...input, response },
      model: unknownRun.model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(unknownOutcome.kind).toBe("document");
    expect(unknownOutcome.modelCalls).toBe(2);
    expect(unknownRun.calls[1]!.messages.at(-1)!.content).toContain(
      'Unknown codeRef "code_99". Available codeBlocks: code_1.',
    );
  });

  it("drops colliding custom finding labels that span multiple color-tone groups while preserving single-tone labels", async () => {
    const makeItem = (kind: string, label: string, summary: string) => ({
      kind,
      severity: "",
      label,
      summary,
      glance: "",
      detail: "",
      blocks: [],
      action: "",
      sources: [],
      verificationFlag: "",
      verificationNote: "",
      verificationSummary: "",
      verificationProof: "",
    });
    const envelope = {
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "PR review",
        verdictHeadline:
          "Non-blocking review comments cover guard edge cases and tests",
        lead: "Several follow-up comments apply across risk, test gap, and docs items.",
        leadPoints: [],
        modules: [
          {
            type: "findings",
            distributionHigh: -1,
            distributionMedium: -1,
            distributionLow: -1,
            sections: [
              {
                title: "Review comments",
                severity: "",
                ordered: true,
                groups: [],
                items: [
                  makeItem("risk", "Non-blocking", "Trailing slash edge case"),
                  makeItem("gap", "Non-blocking", "Missing rejection test"),
                  makeItem(
                    "note",
                    "Risk",
                    "Collides with risk default once Non-blocking clears",
                  ),
                  makeItem(
                    "question",
                    "Open question",
                    "Windows junction behavior",
                  ),
                ],
              },
              {
                title: "Same-tone group",
                severity: "",
                ordered: false,
                items: [],
                groups: [
                  {
                    title: "Follow-ups",
                    summary: "Muted items sharing one label stay intact.",
                    collapsed: true,
                    items: [
                      makeItem(
                        "gap",
                        "Docs & tests",
                        "Update extraction policy",
                      ),
                      makeItem(
                        "note",
                        "Docs & tests",
                        "Clarify fallback comment",
                      ),
                    ],
                  },
                ],
              },
            ],
            appendices: [],
          },
        ],
      },
    };

    const outcome = await runPresentation({
      input,
      model: scripted([{ text: JSON.stringify(envelope) }]).model,
      outputSchema,
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("document");
    expect(outcome.modelCalls).toBe(1);
    if (
      outcome.kind !== "document" ||
      !isEnhancedResponseDocument(outcome.document)
    ) {
      throw new Error("expected brief document");
    }
    const findingsMod = outcome.document.modules[0];
    if (!findingsMod || findingsMod.type !== "findings") {
      throw new Error("expected findings module");
    }
    const firstItems = findingsMod.sections[0]!.items!;
    // Mixed-tone "Non-blocking" (risk=amber, gap=muted) cleared on both;
    // cascading collision where note had custom "Risk" also cleared.
    expect(firstItems[0]!.label).toBeUndefined();
    expect(firstItems[1]!.label).toBeUndefined();
    expect(firstItems[2]!.label).toBeUndefined();
    // Single-tone custom label preserved.
    expect(firstItems[3]!.label).toBe("Open question");

    // Two muted kinds sharing one custom label stay in one tone group and keep the label.
    const groupedItems = findingsMod.sections[1]!.groups![0]!.items;
    expect(groupedItems[0]!.label).toBe("Docs & tests");
    expect(groupedItems[1]!.label).toBe("Docs & tests");
  });
});
