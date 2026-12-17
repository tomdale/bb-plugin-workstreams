// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  DocumentInteractionsContext,
  DocumentView,
  type DocumentInteractions,
} from "../../src/app/postTurn/DocumentView.tsx";
import type {
  EnhancedResponseDocument,
  EnhancedResponseModule,
  PlanDocument,
  RichText,
} from "../../src/domain/postTurn/document.ts";
import { normalizePresentationOutput } from "../../src/server/inference/presentation/prompt.ts";

afterEach(cleanup);

const PR_URL = "https://github.com/acme/billing/pull/482";
const PR_REF = "acme/billing#482";
const THREAD_ID = "thr_demo123";
const COMMIT_SHA = "a1b2c3d";

const RICH_TOKENS_RAW = `Line one \`fn()\` @thread:${THREAD_ID} [${PR_REF}](${PR_URL}) ${COMMIT_SHA}\nLine two [file.ts](src/a.ts#L10) [docs](https://example.com/docs)`;

const RICH_TOKENS: RichText = [
  `Line one `,
  { code: "fn()" },
  ` @thread:${THREAD_ID} `,
  { url: PR_URL, label: PR_REF },
  ` ${COMMIT_SHA}\nLine two `,
  { file: "src/a.ts", line: 10, label: "file.ts" },
  " ",
  { url: "https://example.com/docs", label: "docs" },
];

const MULTI_PARA_TOKENS: RichText = [
  "Para one ",
  { code: "alpha()" },
  ` @thread:${THREAD_ID} `,
  { url: PR_URL, label: PR_REF },
  ` ${COMMIT_SHA}\n\nPara two\nLine B `,
  { file: "src/a.ts", line: 10, label: "file.ts" },
  " ",
  { url: "https://example.com/docs", label: "docs" },
];

const INTERACTIONS: DocumentInteractions = {
  thread: (threadId) => (
    <span data-test-thread-pill={threadId}>@{threadId}</span>
  ),
  pr: ({ pr }) => <span data-test-pr-pill={pr.ref}>{pr.ref}</span>,
  sha: ({ sha }) => <span data-test-sha={sha}>{sha}</span>,
  file: ({ file, label }) => (
    <a href={`#${file}`} data-test-file={file}>
      {label}
    </a>
  ),
  url: ({ url, label }) => (
    <a href={url} data-test-url={url}>
      {label}
    </a>
  ),
  imageSrc: () => "data:image/png;base64,iVBORw0KGgo=",
  prLookup: {
    scoped: [
      {
        url: PR_URL,
        repository: "acme/billing",
        number: 482,
        ref: PR_REF,
      },
    ],
  },
};

function renderWithInteractions(
  document: EnhancedResponseDocument | PlanDocument,
) {
  return render(
    <DocumentInteractionsContext.Provider value={INTERACTIONS}>
      <DocumentView
        document={document}
        workstream={null}
        copy={{ label: "Copy", icon: null }}
      />
    </DocumentInteractionsContext.Provider>,
  );
}

function assertInlineContract(
  root: Element,
  opts?: {
    expectBr?: boolean;
    expectFile?: boolean;
    expectUrl?: boolean;
    expectCode?: boolean;
  },
) {
  const {
    expectBr = true,
    expectFile = true,
    expectUrl = true,
    expectCode = true,
  } = opts ?? {};
  if (expectCode) {
    expect(root.querySelector("code")).not.toBeNull();
  }
  expect(
    root.querySelector(`[data-test-thread-pill="${THREAD_ID}"]`),
  ).not.toBeNull();
  expect(root.querySelector(`[data-test-pr-pill="${PR_REF}"]`)).not.toBeNull();
  expect(root.querySelector(`[data-test-sha="${COMMIT_SHA}"]`)).not.toBeNull();
  if (expectFile) {
    expect(root.querySelector('[data-test-file="src/a.ts"]')).not.toBeNull();
  }
  if (expectUrl) {
    expect(
      root.querySelector('[data-test-url="https://example.com/docs"]'),
    ).not.toBeNull();
  }
  if (expectBr) {
    expect(root.querySelector("br")).not.toBeNull();
  }
}

describe("Enhanced response component text-rendering invariants", () => {
  it("renders newlines, inline code, thread pills, PR pills, commit hashes, and links across every brief module", () => {
    const modules: EnhancedResponseModule[] = [
      {
        type: "prose",
        title: "Prose",
        blocks: [
          { type: "paragraph", text: MULTI_PARA_TOKENS },
          {
            type: "list",
            items: [{ text: "Lead", detail: MULTI_PARA_TOKENS }],
          },
        ],
      },
      {
        type: "rows",
        title: "Rows",
        items: [{ label: "Key", text: RICH_TOKENS, detail: MULTI_PARA_TOKENS }],
      },
      {
        type: "list",
        title: "List",
        items: [{ text: RICH_TOKENS, detail: MULTI_PARA_TOKENS }],
      },
      {
        type: "findings",
        sections: [
          {
            title: "Findings",
            items: [
              {
                kind: "risk",
                summary: "Summary",
                detail: MULTI_PARA_TOKENS,
                blocks: [
                  {
                    type: "paragraph",
                    title: "Extra",
                    text: MULTI_PARA_TOKENS,
                  },
                  {
                    type: "rows",
                    title: "Tickets",
                    items: [
                      {
                        label: "Row",
                        text: RICH_TOKENS,
                        detail: MULTI_PARA_TOKENS,
                      },
                    ],
                  },
                  {
                    type: "list",
                    title: "Paths",
                    items: [{ text: RICH_TOKENS, detail: MULTI_PARA_TOKENS }],
                  },
                ],
                action: MULTI_PARA_TOKENS,
              },
            ],
          },
        ],
      },
      {
        type: "checks",
        items: [{ name: "Suite", result: "failed", detail: MULTI_PARA_TOKENS }],
      },
      {
        type: "comparison",
        columns: ["Option", "Notes"],
        rows: [{ cells: ["A", RICH_TOKENS] }],
        note: MULTI_PARA_TOKENS,
      },
      {
        type: "review",
        items: [RICH_TOKENS],
      },
      {
        type: "discussion",
        paragraphs: [MULTI_PARA_TOKENS],
        items: [
          { label: "Spec", text: RICH_TOKENS, detail: MULTI_PARA_TOKENS },
        ],
      },
      {
        type: "decisions",
        intro: MULTI_PARA_TOKENS,
        items: [
          {
            prompt: "Choose",
            options: [
              {
                label: RICH_TOKENS,
                description: RICH_TOKENS,
                replyText: "Use option A",
              },
              { label: "Option B", replyText: "Use option B" },
            ],
          },
        ],
      },
      {
        type: "flow",
        intro: MULTI_PARA_TOKENS,
        lanes: [
          {
            label: RICH_TOKENS,
            steps: [RICH_TOKENS, "Done"],
            exits: [{ label: RICH_TOKENS, detail: RICH_TOKENS }],
          },
        ],
      },
      {
        type: "bars",
        intro: MULTI_PARA_TOKENS,
        items: [
          {
            label: RICH_TOKENS,
            summary: RICH_TOKENS,
            caption: MULTI_PARA_TOKENS,
            segments: [
              { label: RICH_TOKENS, count: 20 },
              { label: "Rest", count: 80 },
            ],
          },
        ],
      },
      {
        type: "caveat",
        tone: "warning",
        title: "Heads up",
        text: MULTI_PARA_TOKENS,
      },
      {
        type: "caveat",
        tone: "info",
        title: "Scope",
        text: MULTI_PARA_TOKENS,
      },
      {
        type: "excerpt",
        format: "code",
        label: "Code",
        language: "ts",
        startLine: 1,
        code: "const x = 1;",
        annotations: [{ line: 1, text: RICH_TOKENS }],
      },
      {
        type: "images",
        items: [
          {
            file: "shot.png",
            caption: `View @thread:${THREAD_ID} ${PR_REF} ${COMMIT_SHA}`,
          },
        ],
      },
      {
        type: "slack",
        channel: "#eng",
        messages: [
          {
            author: "Alex",
            text: `Check \`fn()\` @thread:${THREAD_ID} ${PR_REF} ${COMMIT_SHA}\nNext line https://example.com/docs`,
          },
        ],
      },
      {
        type: "pull_request",
        repository: "acme/billing",
        number: 482,
        url: PR_URL,
        title: "Fix retries",
        collapsed: false,
        body: `See \`fn()\` @thread:${THREAD_ID} ${PR_REF} ${COMMIT_SHA} and [docs](https://example.com/docs)\n\nSecond paragraph`,
      },
    ];

    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: RICH_TOKENS },
      lead: MULTI_PARA_TOKENS,
      leadPoints: [RICH_TOKENS],
      modules,
    };

    const { container } = renderWithInteractions(doc);

    // Header
    assertInlineContract(container.querySelector("[data-doc-headline]")!);
    const leadEl = container.querySelector("[data-doc-lead]")!;
    expect(leadEl.querySelectorAll("p").length).toBe(2);
    assertInlineContract(leadEl);
    assertInlineContract(container.querySelector("[data-doc-lead-points]")!);

    // Prose (paragraph + list detail both split on blank lines)
    const proseEl = container.querySelector("[data-doc-prose]")!;
    expect(proseEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(4);
    assertInlineContract(proseEl);

    // Rows & List
    const rowsEl = container.querySelector("[data-doc-rows]")!;
    expect(rowsEl.querySelectorAll(".ws-enhanced-row-detail p").length).toBe(2);
    assertInlineContract(rowsEl);
    const listEl = container.querySelector("[data-doc-list]")!;
    expect(listEl.querySelectorAll("li p").length).toBe(2);
    assertInlineContract(listEl);

    // Findings
    const sheetEl = container.querySelector("[data-doc-finding-sheet]")!;
    expect(sheetEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(8);
    assertInlineContract(sheetEl);

    // Checks, Comparison, Review, Discussion
    const checksEl = container.querySelector("[data-doc-checks]")!;
    expect(checksEl.querySelectorAll("p").length).toBe(2);
    assertInlineContract(checksEl);
    const compEl = container.querySelector("[data-doc-comparison]")!;
    expect(compEl.querySelectorAll("p").length).toBe(2);
    assertInlineContract(compEl);
    assertInlineContract(container.querySelector("[data-doc-review]")!);
    const discEl = container.querySelector("[data-doc-discussion]")!;
    expect(discEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(4);
    assertInlineContract(discEl);

    // Decisions (option label + intro + description)
    const decEl = container.querySelector("[data-doc-decisions]")!;
    expect(decEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(3);
    assertInlineContract(decEl.querySelector("[data-doc-decision-option]")!);

    // Flow (compact HTML renders full rich tokens; SVG strips raw backticks via plainText)
    const flowEl = container.querySelector("[data-doc-flow]")!;
    assertInlineContract(flowEl.querySelector(".ws-enhanced-flow-compact")!);
    expect(flowEl.querySelector("svg")?.textContent).not.toContain("`");

    // Bars (label, summary, segment, caption)
    const barsEl = container.querySelector("[data-doc-bars]")!;
    expect(barsEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(4);
    assertInlineContract(barsEl.querySelector("[data-doc-bar-item]")!);

    // Caveats (warning & info both split blank-line paragraphs)
    const warnEl = container.querySelector('[data-doc-caveat="warning"]')!;
    expect(warnEl.querySelectorAll("p").length).toBeGreaterThanOrEqual(3);
    assertInlineContract(warnEl);
    const infoEl = container.querySelector('[data-doc-caveat="info"]')!;
    expect(infoEl.querySelectorAll("p").length).toBe(2);
    assertInlineContract(infoEl);

    // Excerpt annotation
    assertInlineContract(container.querySelector("[data-doc-code]")!);

    // Images figcaption
    const imagesEl = container.querySelector("[data-doc-images]")!;
    assertInlineContract(imagesEl, {
      expectBr: false,
      expectCode: false,
      expectFile: false,
      expectUrl: false,
    });

    // Slack & Pull Request (text nodes preserve @thread pills, PR pills, SHAs, code)
    const slackEl = container.querySelector("[data-doc-slack]")!;
    assertInlineContract(slackEl, { expectFile: false });
    expect(slackEl.querySelector("[data-slack-mention]")).toBeNull();

    const prEl = container.querySelector("[data-doc-pull-request]")!;
    assertInlineContract(prEl, { expectBr: false, expectFile: false });
    expect(prEl.querySelector(".ws-ghpr-mention")).toBeNull();
  });

  it("renders newlines and rich tokens in Plan views and parses rich labels in flow, bars, and decisions normalization", () => {
    const planDoc: PlanDocument = {
      version: 1,
      plan: {
        title: RICH_TOKENS,
        summary: MULTI_PARA_TOKENS,
        steps: [
          {
            title: RICH_TOKENS,
            detail: MULTI_PARA_TOKENS,
            blocks: [
              {
                type: "paragraph",
                text: [
                  { bold: `Bold @thread:${THREAD_ID} ${COMMIT_SHA}` },
                  " ",
                  { italic: `Italic ${PR_REF}` },
                  "\n\n",
                  ...RICH_TOKENS,
                ],
              },
              {
                type: "list",
                items: [{ text: RICH_TOKENS, detail: MULTI_PARA_TOKENS }],
              },
            ],
          },
        ],
        risks: [RICH_TOKENS],
        notes: [{ label: "Note", text: RICH_TOKENS }],
      },
    };
    const { container } = renderWithInteractions(planDoc);
    expect(
      container
        .querySelector('[data-doc-path="plan.summary"]')
        ?.querySelectorAll("p").length,
    ).toBe(2);
    const stepParaBlock = container.querySelector(
      '[data-doc-path="plan.steps[0].blocks[0]"]',
    )!;
    expect(stepParaBlock.querySelectorAll("p").length).toBe(2);
    expect(
      stepParaBlock.querySelector("strong [data-test-thread-pill]"),
    ).not.toBeNull();
    expect(
      stepParaBlock.querySelector("strong [data-test-sha]"),
    ).not.toBeNull();
    expect(
      stepParaBlock.querySelector("em [data-test-pr-pill]"),
    ).not.toBeNull();
    assertInlineContract(
      container.querySelector('[data-doc-path="plan.steps[0].blocks[1]"]')!,
    );
    assertInlineContract(container);

    // Normalizer parses inline Markdown in decision option labels, flow lanes/steps/exits, and bar labels/summaries/segments.
    const normalized = normalizePresentationOutput({
      kind: "brief",
      plan: null,
      brief: {
        verdictLabel: "",
        verdictHeadline: "Normalized rich labels",
        lead: "",
        leadPoints: [],
        modules: [
          {
            type: "decisions",
            title: "",
            intro: "",
            items: [
              {
                prompt: "Pick",
                options: [
                  {
                    label: RICH_TOKENS_RAW,
                    description: "",
                    recommended: false,
                    replyText: "Option A",
                  },
                  {
                    label: "Plain",
                    description: "",
                    recommended: false,
                    replyText: "Option B",
                  },
                ],
              },
            ],
          },
          {
            type: "flow",
            title: "",
            intro: "",
            lanes: [
              {
                label: "Lane `one`",
                tone: "",
                steps: ["Step `a`", "Step `b`"],
                exits: [{ label: "Exit `x`", detail: "See `y`" }],
              },
            ],
          },
          {
            type: "bars",
            title: "",
            intro: "",
            items: [
              {
                label: "Bar `one`",
                summary: "`10ms`",
                caption: "",
                segments: [
                  { label: "Seg `a`", count: 5, tone: "" },
                  { label: "Seg `b`", count: 5, tone: "" },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(normalized.kind).toBe("document");
    if (normalized.kind !== "document") return;
    const mods = (normalized.candidate as EnhancedResponseDocument).modules;
    const decMod = mods[0];
    const flowMod = mods[1];
    const barsMod = mods[2];
    expect(
      decMod?.type === "decisions" &&
        Array.isArray(decMod.items[0]?.options[0]?.label),
    ).toBe(true);
    expect(
      flowMod?.type === "flow" && Array.isArray(flowMod.lanes[0]?.label),
    ).toBe(true);
    expect(
      flowMod?.type === "flow" && Array.isArray(flowMod.lanes[0]?.steps[0]),
    ).toBe(true);
    expect(
      barsMod?.type === "bars" && Array.isArray(barsMod.items[0]?.label),
    ).toBe(true);
    expect(
      barsMod?.type === "bars" && Array.isArray(barsMod.items[0]?.summary),
    ).toBe(true);
    expect(
      barsMod?.type === "bars" &&
        Array.isArray(barsMod.items[0]?.segments[0]?.label),
    ).toBe(true);
  });
});
