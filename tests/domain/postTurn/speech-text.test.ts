import { describe, expect, it } from "vitest";
import {
  ENHANCED_RESPONSE_VERSION,
  DOCUMENT_VERSION,
  type EnhancedResponseDocument,
  type BlocksDocument,
  type PlanDocument,
} from "../../../src/domain/postTurn/document.ts";
import { documentSpeechText } from "../../../src/domain/postTurn/speechText.ts";

describe("documentSpeechText", () => {
  it("turns an enhanced response into natural spoken prose and skips noise", () => {
    const brief: EnhancedResponseDocument = {
      version: ENHANCED_RESPONSE_VERSION,
      kind: "brief",
      verdict: {
        label: "Done",
        headline: [
          "Wired Read Aloud for ",
          { file: "src/app/postTurn/PostTurnDocuments.tsx", line: 42 },
        ],
      },
      lead: [
        "Added a frontend bridge so enhanced responses stay readable in ",
        {
          url: "https://github.com/tomdale/bb-plugin-workstreams/pull/88",
          label: "https://github.com/tomdale/bb-plugin-workstreams/pull/88",
        },
        ".",
      ],
      leadPoints: [
        "Works across enhanced responses, Plans, and legacy documents",
      ],
      modules: [
        {
          type: "rows",
          title: "What changed",
          items: [
            {
              label: "Bridge",
              text: [
                "Published controller at commit ",
                { code: "04f1968f1234567890abcdef" },
              ],
              detail: "Re-parents the player when the message column hides",
            },
          ],
        },
        {
          type: "checks",
          items: [
            { name: "typecheck", result: "passed" },
            { name: "vitest", result: "passed" },
          ],
        },
        {
          type: "comparison",
          title: "Options",
          columns: ["Approach", "Trade-off"],
          rows: [
            { cells: ["Frontend bridge", "Zero DOM hacks"], recommended: true },
            { cells: ["Keep action row", "Fragile against host markup"] },
          ],
        },
        {
          type: "findings",
          sections: [
            {
              title: "Issues",
              items: [
                {
                  kind: "bug",
                  summary: "Player disappeared inside hidden column",
                  glance: "Moving mount to the player host keeps it visible",
                  detail:
                    "Longer technical detail not repeated when glance exists",
                  action:
                    "Prefer data-tts-player-host over data-message-column",
                  sources: [{ file: "bb-plugin-tts/app.tsx", line: 120 }],
                  verification: {
                    summary: "Verified in vitest",
                    proof:
                      "Collapsed proof block that should not be read aloud",
                  },
                },
              ],
            },
          ],
          appendices: [
            {
              label: "Appendix",
              paragraphs: ["Collapsed appendix text"],
            },
          ],
        },
        {
          type: "excerpt",
          format: "code",
          label: "Helper snippet",
          code: "function rawCodeThatShouldBeSkipped() { return 42; }",
        },
        {
          type: "links",
          title: "References",
          items: [{ label: "Docs", url: "https://example.com/docs" }],
        },
      ],
      artifacts: [{ label: "Spec", file: "docs/spec.md" }],
    };

    const spoken = documentSpeechText(brief);
    expect(spoken).toContain(
      "Done. Wired Read Aloud for PostTurnDocuments.tsx.",
    );
    expect(spoken).toContain("pull request 88");
    expect(spoken).toContain("04f1968");
    expect(spoken).not.toContain("04f1968f1234567890abcdef");
    expect(spoken).toContain("All two checks passed.");
    expect(spoken).not.toContain("typecheck");
    expect(spoken).toContain(
      "Frontend bridge (recommended), Trade-off: Zero DOM hacks.",
    );
    expect(spoken).not.toContain("|");
    expect(spoken).toContain("Player disappeared inside hidden column.");
    expect(spoken).toContain(
      "Moving mount to the player host keeps it visible.",
    );
    expect(spoken).toContain(
      "Prefer data-tts-player-host over data-message-column.",
    );
    expect(spoken).not.toContain("Longer technical detail");
    expect(spoken).not.toContain("Collapsed proof block");
    expect(spoken).not.toContain("Collapsed appendix text");
    expect(spoken).not.toContain("rawCodeThatShouldBeSkipped");
    expect(spoken).not.toContain("https://example.com/docs");
  });

  it("expands failing checks and handles Slack, pull_request, quote excerpts, and fallbacks", () => {
    const brief: EnhancedResponseDocument = {
      version: ENHANCED_RESPONSE_VERSION,
      kind: "brief",
      modules: [
        {
          type: "checks",
          items: [
            { name: "lint", result: "passed" },
            {
              name: "unit tests",
              result: "failed",
              detail: "2 assertions failed in speech-text.test.ts",
            },
          ],
        },
        {
          type: "slack",
          channel: "#engineering",
          isThread: true,
          url: "https://example.slack.com/archives/C1/p1",
          messages: [
            {
              author: "Alice",
              text: "Shipped <https://example.com|the fix> with *zero* regressions.",
            },
          ],
        },
        {
          type: "pull_request",
          repository: "tomdale/bb-plugins",
          number: 42,
          url: "https://github.com/tomdale/bb-plugins/pull/42",
          title: "Add Read Aloud bridge",
          state: "open",
          author: "tomdale",
          additions: 120,
          deletions: 5,
        },
        {
          type: "excerpt",
          format: "quote",
          label: "User note",
          code: "Make it sound natural.",
        },
      ],
    };

    const spoken = documentSpeechText(brief);
    expect(spoken).toContain(
      "unit tests failed: 2 assertions failed in speech-text.test.ts.",
    );
    expect(spoken).toContain(
      "Thread in #engineering. Alice wrote: Shipped the fix with zero regressions.",
    );
    expect(spoken).not.toContain("Open in Slack");
    expect(spoken).toContain("Pull request 42 (open): Add Read Aloud bridge.");
    expect(spoken).toContain("Opened by tomdale.");
    expect(spoken).not.toContain("+120");
    expect(spoken).toContain("User note. Make it sound natural.");

    // Link-only brief falls back to labels instead of returning empty text.
    const linkOnly: EnhancedResponseDocument = {
      version: ENHANCED_RESPONSE_VERSION,
      kind: "brief",
      modules: [
        {
          type: "links",
          title: "Artifacts",
          items: [{ label: "Design doc", url: "https://example.com/design" }],
        },
      ],
    };
    expect(documentSpeechText(linkOnly)).toBe("Artifacts. Design doc.");
  });

  it("serializes Plans cleanly without suggested reply buttons", () => {
    const planDoc: PlanDocument = {
      version: DOCUMENT_VERSION,
      plan: {
        title: "Bridge Read Aloud",
        summary: "Coordinate playback between both plugins.",
        steps: [
          {
            title: "Expose frontend bridge",
            detail: "Register on window with a Symbol key.",
            blocks: [
              {
                type: "list",
                items: [
                  {
                    text: "Attach play hook",
                    detail: "Expose speakDocument on the shared slot.",
                  },
                ],
              },
              {
                type: "paragraph",
                text: [
                  { bold: "Fallback:" },
                  " skip playback when ",
                  { italic: "Read Aloud" },
                  " is absent.",
                ],
              },
            ],
          },
          { title: "Add button to briefs" },
        ],
        risks: ["Reload order between plugins"],
        notes: [{ label: "Scope", text: "Two repositories" }],
        replies: ["Looks good", "Skip Plans"],
      },
    };

    const spoken = documentSpeechText(planDoc);
    expect(spoken).toBe(
      "Plan: Bridge Read Aloud. Coordinate playback between both plugins. Step 1: Expose frontend bridge. Register on window with a Symbol key. Attach play hook. Expose speakDocument on the shared slot. Fallback: skip playback when Read Aloud is absent. Step 2: Add button to briefs. Risks. Reload order between plugins. Notes. Scope: Two repositories.",
    );
    expect(spoken).not.toContain("Looks good");
  });

  it("serializes legacy BlocksDocuments without code dumps", () => {
    const doc: BlocksDocument = {
      version: DOCUMENT_VERSION,
      blocks: [
        {
          type: "section",
          title: "Summary",
          blocks: [
            { type: "paragraph", text: "Updated the handler." },
            { type: "code", code: "const ignored = true;" },
            {
              type: "table",
              columns: ["File", "Change"],
              rows: [["app.tsx", "Added bridge"]],
            },
          ],
        },
      ],
    };

    const spoken = documentSpeechText(doc);
    expect(spoken).toBe(
      "Summary. Updated the handler. app.tsx, Change: Added bridge.",
    );
  });

  it("serializes decisions and structured discussion items for speech", () => {
    const doc: EnhancedResponseDocument = {
      version: ENHANCED_RESPONSE_VERSION,
      kind: "brief",
      modules: [
        {
          type: "decisions",
          title: "Open decisions",
          intro: "Pick your preference.",
          items: [
            {
              prompt: "Wait timer",
              options: [
                {
                  label: "15 minutes",
                  description: "Lets you clear urgent work first.",
                  recommended: true,
                  replyText: "Use 15 minutes.",
                },
                {
                  label: "Immediate",
                  replyText: "Promote immediately.",
                },
              ],
            },
          ],
        },
        {
          type: "discussion",
          title: "Formulas",
          items: [
            {
              label: "Slot floor",
              text: "Up to two reserved slots",
              detail: "Protects waiting reviews.",
            },
          ],
        },
      ],
    };

    const spoken = documentSpeechText(doc);
    expect(spoken).toContain("Open decisions. Pick your preference.");
    expect(spoken).toContain(
      "Wait timer. 15 minutes (recommended): Lets you clear urgent work first. Immediate.",
    );
    expect(spoken).toContain(
      "Formulas. Slot floor: Up to two reserved slots. Protects waiting reviews.",
    );
  });

  it("serializes flow and bars modules for speech", () => {
    const doc: EnhancedResponseDocument = {
      version: ENHANCED_RESPONSE_VERSION,
      kind: "brief",
      modules: [
        {
          type: "flow",
          title: "Read lifecycle",
          lanes: [
            {
              label: "Protected thread",
              tone: "attention",
              steps: ["Turn finishes", "Open and read", "Stays on list"],
              exits: [{ label: "Reply" }, { label: "Archive" }],
            },
          ],
        },
        {
          type: "bars",
          title: "Slot caps",
          items: [
            {
              label: "Protected floor",
              summary: "2 of 5 slots",
              segments: [
                { label: "Active", count: 3 },
                { label: "Reserved", count: 2, tone: "attention" },
              ],
            },
          ],
        },
      ],
    };

    const spoken = documentSpeechText(doc);
    expect(spoken).toContain(
      "Read lifecycle. Protected thread: Turn finishes, then Open and read, then Stays on list. Exits: Reply; Archive.",
    );
    expect(spoken).toContain(
      "Slot caps. Protected floor (2 of 5 slots): Active 60%, Reserved 40%.",
    );
  });
});
