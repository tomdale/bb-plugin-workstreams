import { describe, expect, it } from "vitest";
import {
  interactionResponseSchema,
  toolInputSchema,
} from "../../../src/server/questions/contracts.ts";
import { NOT_UNIQUE_MESSAGE } from "../../../src/server/questions/tool-definition.ts";
import {
  MAX_INTERACTION_PAYLOAD_BYTES,
  PreviewTooLargeError,
  assertInteractionPayloadFits,
  buildInteractionPayload,
  buildToolResult,
  validateToolInput,
} from "../../../src/server/questions/translate.ts";

function parseInput(input: unknown) {
  const parsed = toolInputSchema.safeParse(input);
  if (!parsed.success) throw new Error(`invalid fixture: ${parsed.error}`);
  return parsed.data;
}

const twoOptions = [
  { label: "Postgres", description: "Relational, needs a server." },
  { label: "SQLite", description: "Embedded, zero setup." },
];

describe("tool input validation", () => {
  it("accepts options without descriptions and roundtrips through toolInputSchema", () => {
    const parsed = parseInput({
      questions: [
        {
          question: "Which layout?",
          header: "Layout",
          options: [
            { label: "Docked (Recommended)" },
            { label: "Inline", description: "Below the message." },
          ],
        },
      ],
    });
    const payload = buildInteractionPayload(parsed);
    expect(payload.questions[0]?.options).toEqual([
      { value: "q0o0", label: "Docked (Recommended)" },
      { value: "q0o1", label: "Inline", description: "Below the message." },
    ]);
    const result = buildToolResult(payload, {
      answers: { q0: { selected: ["q0o0"] } },
    });
    expect(result.questions[0]?.options).toEqual([
      { label: "Docked (Recommended)" },
      { label: "Inline", description: "Below the message." },
    ]);
    expect(
      toolInputSchema.safeParse({ questions: result.questions }).success,
    ).toBe(true);
  });

  it("defaults multiSelect so a model that omits it gets single-select", () => {
    const parsed = parseInput({
      questions: [{ question: "Which DB?", header: "DB", options: twoOptions }],
    });
    expect(parsed.questions[0]?.multiSelect).toBe(false);
  });

  it("accepts always-visible details alongside a question", () => {
    const parsed = parseInput({
      questions: [
        {
          question: "Apply these renames?",
          header: "Rename",
          details: "Old title → New title",
          options: [{ label: "Apply", description: "Rename the threads." }],
        },
      ],
    });
    const payload = buildInteractionPayload(parsed);
    expect(payload.questions[0]?.details).toBe("Old title → New title");
  });

  it("accepts a valid call", () => {
    expect(
      validateToolInput(
        parseInput({
          questions: [
            { question: "Which DB?", header: "DB", options: twoOptions },
          ],
        }),
      ),
    ).toBeNull();
  });

  it("rejects duplicate prompts, which would collapse into one answer key", () => {
    expect(
      validateToolInput(
        parseInput({
          questions: [
            { question: "Same?", header: "A", options: twoOptions },
            { question: "Same?", header: "B", options: twoOptions },
          ],
        }),
      ),
    ).toBe(NOT_UNIQUE_MESSAGE);
  });

  it("rejects duplicate option labels within one question", () => {
    expect(
      validateToolInput(
        parseInput({
          questions: [
            {
              question: "Which DB?",
              header: "DB",
              options: [
                { label: "Postgres", description: "Managed." },
                { label: "Postgres", description: "Self-hosted." },
              ],
            },
          ],
        }),
      ),
    ).toBe(NOT_UNIQUE_MESSAGE);
  });
});

describe("buildInteractionPayload", () => {
  it("assigns stable ids, keeps option order, and always allows free text", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Which DB?",
            header: "DB",
            details: "- Old title → New title",
            options: twoOptions,
          },
          {
            question: "Which cache?",
            header: "Cache",
            multiSelect: true,
            options: [
              { label: "Redis", description: "In-memory." },
              { label: "None", description: "Skip caching." },
            ],
          },
        ],
      }),
    );

    expect(payload.questions.map((question) => question.id)).toEqual([
      "q0",
      "q1",
    ]);
    expect(payload.questions[0]).toMatchObject({
      prompt: "Which DB?",
      shortLabel: "DB",
      multiSelect: false,
      allowFreeText: true,
    });
    expect(payload.questions[0]?.options.map((option) => option.value)).toEqual(
      ["q0o0", "q0o1"],
    );
    const result = buildToolResult(payload, {
      answers: { q0: { selected: ["q0o0"] } },
    });
    expect(result.questions[0]?.details).toBe("- Old title → New title");
    expect(payload.questions[1]?.multiSelect).toBe(true);
    expect(payload.questions[1]?.options[0]?.value).toBe("q1o0");
  });

  it("drops previews on multiSelect questions, which do not support them", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Which extras?",
            header: "Extras",
            multiSelect: true,
            options: [
              { label: "Metrics", description: "Prometheus.", preview: "up{}" },
              { label: "Tracing", description: "OTel.", preview: "span" },
            ],
          },
        ],
      }),
    );
    expect(
      payload.questions[0]?.options.map((option) => option.preview),
    ).toEqual([undefined, undefined]);
  });

  it("drops blank previews instead of forwarding empty preview blocks", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Which layout?",
            header: "Layout",
            options: [
              { label: "Grid", description: "Cards.", preview: "   \n  " },
              { label: "List", description: "Rows.", preview: "  a | b  " },
            ],
          },
        ],
      }),
    );
    expect(payload.questions[0]?.options[0]?.preview).toBeUndefined();
    expect(payload.questions[0]?.options[1]?.preview).toBe("a | b");
  });
});

describe("artifacts", () => {
  const approval = {
    question: "Open this PR as written?",
    header: "PR",
    artifacts: [
      {
        title: "Body",
        format: "markdown",
        content: "## Story\n\n  Ships it.  ",
      },
      {
        title: "Change",
        format: "diff",
        path: "  src/a.ts  ",
        content: "@@ -1 +1 @@\n-a\n+b\n",
      },
    ],
    options: [{ label: "Open it", description: "Push and open the PR." }],
  };

  it("carries artifacts to the card exactly as written", () => {
    const payload = buildInteractionPayload(
      parseInput({ questions: [approval] }),
    );
    expect(payload.questions[0]?.artifacts).toEqual([
      {
        title: "Body",
        format: "markdown",
        content: "## Story\n\n  Ships it.  ",
      },
      {
        title: "Change",
        format: "diff",
        path: "src/a.ts",
        content: "@@ -1 +1 @@\n-a\n+b\n",
      },
    ]);
  });

  it("returns the artifacts with the answer, as the record of what was approved", () => {
    const payload = buildInteractionPayload(
      parseInput({ questions: [approval] }),
    );
    const result = buildToolResult(payload, {
      answers: { q0: { selected: ["q0o0"] } },
    });
    expect(result.questions[0]?.artifacts).toEqual(
      payload.questions[0]?.artifacts,
    );
    // The stored history rebuilds the card from the result.
    expect(
      toolInputSchema.safeParse({ questions: result.questions }).success,
    ).toBe(true);
  });

  it("rejects unknown formats, blank content, and more than four artifacts", () => {
    const withArtifacts = (artifacts: unknown[]) =>
      toolInputSchema.safeParse({ questions: [{ ...approval, artifacts }] })
        .success;
    const text = { title: "T", format: "text", content: "x" };
    expect(withArtifacts([{ ...text, format: "html" }])).toBe(false);
    expect(withArtifacts([{ ...text, content: "  " }])).toBe(false);
    expect(withArtifacts(Array.from({ length: 5 }, () => text))).toBe(false);
    expect(withArtifacts(Array.from({ length: 4 }, () => text))).toBe(true);
  });

  it("leaves questions without artifacts unchanged", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          { question: "Which DB?", header: "DB", options: twoOptions },
        ],
      }),
    );
    expect(payload.questions[0]).not.toHaveProperty("artifacts");
  });

  it("records inline artifact edits in annotations while keeping original artifacts on questions", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Post this update?",
            header: "Update",
            artifacts: [
              {
                title: "Slack draft",
                format: "markdown",
                content: "Original draft text.",
              },
              {
                title: "Patch",
                format: "diff",
                path: "src/a.ts",
                content: "@@ -1 +1 @@\n-a\n+b\n",
              },
              {
                title: "Config",
                format: "code",
                path: "config.json",
                content: '{"enabled": false}',
              },
            ],
            options: [{ label: "Post now" }, { label: "Revise" }],
          },
        ],
      }),
    );

    const result = buildToolResult(payload, {
      answers: {
        q0: {
          selected: ["q0o0"],
          artifactEdits: [
            { index: 2, content: '{"enabled": true}' },
            { index: 0, content: "First edit" },
            { index: 0, content: "Tighter rephrased draft." },
            // Diff edits and out-of-range indices are ignored.
            { index: 1, content: "not a valid patch" },
            { index: 3, content: "out of range" },
          ],
        },
      },
    });

    expect(result.questions[0]?.artifacts?.[0]?.content).toBe(
      "Original draft text.",
    );
    expect(result.annotations?.["Post this update?"]?.editedArtifacts).toEqual([
      {
        index: 0,
        title: "Slack draft",
        format: "markdown",
        content: "Tighter rephrased draft.",
        originalContent: "Original draft text.",
      },
      {
        index: 2,
        title: "Config",
        format: "code",
        path: "config.json",
        content: '{"enabled": true}',
        originalContent: '{"enabled": false}',
      },
    ]);
    expect(
      toolInputSchema.safeParse({ questions: result.questions }).success,
    ).toBe(true);
  });

  it("drops no-op artifact edits and allows artifact-edit-only answers on freeform questions", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Tweak this copy?",
            header: "Copy",
            artifacts: [{ title: "Copy", format: "text", content: "Ship it." }],
            options: [],
          },
        ],
      }),
    );

    const noop = buildToolResult(payload, {
      answers: {
        q0: {
          selected: [],
          artifactEdits: [{ index: 0, content: "Ship it." }],
        },
      },
    });
    expect(noop.answers).toEqual({});
    expect(noop.annotations).toBeUndefined();

    const edited = buildToolResult(payload, {
      answers: {
        q0: {
          selected: [],
          artifactEdits: [{ index: 0, content: "Ship it tomorrow." }],
        },
      },
    });
    expect(edited.answers).toEqual({ "Tweak this copy?": "" });
    expect(edited.annotations?.["Tweak this copy?"]?.editedArtifacts).toEqual([
      {
        index: 0,
        title: "Copy",
        format: "text",
        content: "Ship it tomorrow.",
        originalContent: "Ship it.",
      },
    ]);
  });

  it("rejects blank artifact edits in interactionResponseSchema", () => {
    expect(
      interactionResponseSchema.safeParse({
        answers: {
          q0: {
            selected: ["q0o0"],
            artifactEdits: [{ index: 0, content: "   \n  " }],
          },
        },
      }).success,
    ).toBe(false);
  });
});

describe("assertInteractionPayloadFits", () => {
  it("rejects oversized total question content with actionable guidance", () => {
    const preview = "x".repeat(4096);
    const questions = Array.from({ length: 4 }, (_unused, index) => ({
      question: `Question ${index}?`,
      header: `Q${index}`,
      options: Array.from({ length: 4 }, (_option, optionIndex) => ({
        label: `Option ${optionIndex}`,
        description: "Detail.",
        preview,
      })),
    }));
    const payload = buildInteractionPayload(parseInput({ questions }));

    expect(() => assertInteractionPayloadFits(payload)).toThrow(
      PreviewTooLargeError,
    );
    expect(() => assertInteractionPayloadFits(payload)).toThrow(
      "question details, artifacts, or option previews",
    );
  });

  it("accepts a realistic payload", () => {
    const payload = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "Which DB?",
            header: "DB",
            options: [
              {
                label: "Postgres",
                description: "Server.",
                preview: "x".repeat(2000),
              },
              { label: "SQLite", description: "Embedded." },
            ],
          },
        ],
      }),
    );
    expect(() => assertInteractionPayloadFits(payload)).not.toThrow();
    expect(
      new TextEncoder().encode(JSON.stringify(payload)).length,
    ).toBeLessThan(MAX_INTERACTION_PAYLOAD_BYTES);
  });
});

describe("buildToolResult", () => {
  const payload = buildInteractionPayload(
    parseInput({
      questions: [
        {
          question: "Which DB?",
          header: "DB",
          options: [
            {
              label: "Postgres",
              description: "Server.",
              preview: "CREATE TABLE t();",
            },
            { label: "SQLite", description: "Embedded." },
          ],
        },
        {
          question: "Which extras?",
          header: "Extras",
          multiSelect: true,
          options: [
            { label: "Metrics", description: "Prometheus." },
            { label: "Tracing", description: "OTel." },
          ],
        },
      ],
    }),
  );

  it("keys answers by question text, matching the native Claude result", () => {
    const result = buildToolResult(payload, {
      answers: {
        q0: { selected: ["q0o1"] },
        q1: { selected: ["q1o0", "q1o1"] },
      },
    });

    expect(result.answers).toEqual({
      "Which DB?": "SQLite",
      "Which extras?": "Metrics, Tracing",
    });
    expect(result.annotations).toBeUndefined();
    expect(result.questions[0]).toEqual({
      question: "Which DB?",
      header: "DB",
      multiSelect: false,
      options: [
        {
          label: "Postgres",
          description: "Server.",
          preview: "CREATE TABLE t();",
        },
        { label: "SQLite", description: "Embedded." },
      ],
    });
  });

  it("appends free text after a selection and records it as a note", () => {
    const result = buildToolResult(payload, {
      answers: {
        q0: { selected: ["q0o0"], freeText: "but shard it" },
        q1: { selected: [] },
      },
    });

    expect(result.answers["Which DB?"]).toBe("Postgres; but shard it");
    expect(result.annotations?.["Which DB?"]).toEqual({
      preview: "CREATE TABLE t();",
      notes: "but shard it",
    });
    expect(result.answers).not.toHaveProperty("Which extras?");
  });

  it("returns free text alone as the whole answer, with no redundant note", () => {
    const result = buildToolResult(payload, {
      answers: {
        q0: { selected: [], freeText: "DuckDB" },
        q1: { selected: [] },
      },
    });

    expect(result.answers["Which DB?"]).toBe("DuckDB");
    expect(result.annotations).toBeUndefined();
    expect(result.response).toBeUndefined();
  });

  it("describes attachment-only answers as answered", () => {
    const single = buildInteractionPayload(
      parseInput({
        questions: [
          {
            question: "What should I inspect?",
            header: "Inspect",
            options: [],
          },
        ],
      }),
    );
    const result = buildToolResult(single, {
      answers: {
        q0: {
          selected: [],
          attachments: [
            {
              type: "localFile",
              projectId: "proj_test",
              path: "files/trace.log",
              name: "trace.log",
            },
          ],
        },
      },
    });

    expect(result.answers).toEqual({ "What should I inspect?": "" });
    expect(
      result.annotations?.["What should I inspect?"]?.attachments,
    ).toHaveLength(1);
  });

  it("retains freeform attachments in the structured result", () => {
    const result = buildToolResult(payload, {
      answers: {
        q0: {
          selected: [],
          attachments: [
            {
              type: "localImage",
              projectId: "proj_test",
              path: "attachments/screenshot.png",
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 42,
            },
          ],
        },
        q1: { selected: [] },
      },
    });

    expect(result.answers["Which DB?"]).toBe("");
    expect(result.annotations?.["Which DB?"]?.attachments).toEqual([
      {
        type: "localImage",
        projectId: "proj_test",
        path: "attachments/screenshot.png",
        name: "screenshot.png",
        mimeType: "image/png",
        sizeBytes: 42,
      },
    ]);
  });

  it("sets `response` when a lone question is answered with free text only", () => {
    const single = buildInteractionPayload(
      parseInput({
        questions: [
          { question: "Which DB?", header: "DB", options: twoOptions },
        ],
      }),
    );
    const result = buildToolResult(single, {
      answers: { q0: { selected: [], freeText: "DuckDB" } },
    });

    expect(result.response).toBe("DuckDB");
    expect(result.answers["Which DB?"]).toBe("DuckDB");
  });

  it("ignores selections that do not match any option value", () => {
    const result = buildToolResult(payload, {
      answers: { q0: { selected: ["bogus"] }, q1: { selected: ["q1o1"] } },
    });

    expect(result.answers).not.toHaveProperty("Which DB?");
    expect(result.answers["Which extras?"]).toBe("Tracing");
  });
});
