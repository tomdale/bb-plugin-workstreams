import { createTestPluginHost } from "../test-host.ts";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type FakePluginHost,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import { openDatabase } from "../../../src/server/db.ts";
import {
  AWAITING_USER_RESULT_TEXT,
  QuestionStore,
} from "../../../src/server/questions/store.ts";
import { deliveredCardId } from "../../../src/domain/deliveredCard.ts";
import {
  TOOL_NAME,
  questionConfig,
  registerQuestionTool,
} from "../../../src/server/questions/tool.ts";
import { QUESTION_INSTRUCTIONS } from "../../../src/server/questions/tool-definition.ts";
import {
  toolInputSchema,
  type InteractionPayload,
  type ToolResult,
} from "../../../src/server/questions/contracts.ts";

/** The question tool alone, configured the way Workstreams configures it. */
function plugin(bb: Parameters<typeof registerQuestionTool>[0]) {
  const store = new QuestionStore(openDatabase(bb), bb);
  registerQuestionTool(bb, store);
  bb.agents.configure((context) => ({
    ...questionConfig(context.provider.capabilities.supportsNativeUserQuestion),
    skills: [],
  }));
  return store;
}

type SentMessage = {
  threadId: string;
  input: Array<{ type: string; text?: string }>;
};

function createHost() {
  const send = vi.fn(async (_args: SentMessage) => ({}));
  const host = createTestPluginHost({
    pluginId: "workstreams",
    sdk: {
      threads: {
        get: async () => ({ projectId: "project-test" }),
        send,
      },
      projects: { attachments: { copy: async () => undefined } },
    },
  });
  const store = plugin(host.bb as unknown as Parameters<typeof plugin>[0]);
  return { host, store, send };
}

function delivered(
  store: QuestionStore,
  send: ReturnType<typeof vi.fn>,
): { text: string; result: ToolResult } {
  const sent = send.mock.calls.at(-1)?.[0] as SentMessage | undefined;
  const text = sent?.input[0]?.text ?? "";
  const card = deliveredCardId(text);
  if (!card || card.tool !== "AskUserQuestion") {
    throw new Error(`expected a delivered question card header, got: ${text}`);
  }
  const record = store.recordById(card.id);
  if (!record || "kind" in record || !record.result) {
    throw new Error("expected a stored question result");
  }
  return { text, result: record.result };
}

function configurationContext(
  providerId: string,
  supportsNativeUserQuestion = false,
) {
  return makePluginAgentConfigurationContext({
    provider: {
      id: providerId,
      capabilities: { supportsNativeUserQuestion },
    },
  });
}

const questions = [
  {
    question: "Which database should we use?",
    header: "Database",
    multiSelect: false,
    options: [
      {
        label: "Postgres (Recommended)",
        description: "Relational, needs a server.",
        preview: "CREATE TABLE users (id uuid primary key);",
      },
      { label: "SQLite", description: "Embedded, zero setup." },
    ],
  },
];

async function resultText(
  result: Awaited<ReturnType<FakePluginHost["harness"]["callAgentTool"]>>,
): Promise<string> {
  if (typeof result === "string") return result;
  const [part] = result.content;
  if (part?.type !== "text") throw new Error("expected a text result");
  return part.text;
}

describe("provider gating", () => {
  it.each(["claude-code", "some-plugin-provider"])(
    "withholds the tool from %s, which declares it natively",
    async (providerId) => {
      const { host } = createHost();
      const resolved = await host.harness.resolveAgentConfiguration(
        configurationContext(providerId, true),
      );
      expect(resolved.tools).toEqual([]);
      expect(resolved.instructions).toContain(QUESTION_INSTRUCTIONS);
      expect(resolved.instructions).toContain("provider's native tool");
      expect(resolved.instructions).toContain(
        "Follow the available tool's name and schema",
      );
      expect(resolved.instructions).toContain("when supported");
      expect(resolved.instructions).not.toMatch(
        /call AskUserQuestion|always offers freeform|including image and file attachments/,
      );
    },
  );

  it.each(["codex", "pi", "acp-cursor"])(
    "registers the tool for %s with the schema generated from its input parser",
    async (providerId) => {
      const { host } = createHost();
      const resolved = await host.harness.resolveAgentConfiguration(
        configurationContext(providerId),
      );
      expect(resolved.tools).toHaveLength(1);
      const [tool] = resolved.tools;
      expect(tool?.name).toBe(TOOL_NAME);
      expect(resolved.instructions).toContain(QUESTION_INSTRUCTIONS);
      expect(tool?.inputSchema).toEqual(
        z.toJSONSchema(toolInputSchema, { io: "input" }),
      );
    },
  );

  it.each(["codex", "pi", "acp-cursor"])(
    "does not prescribe provider-specific plan tools to %s",
    async (providerId) => {
      const { host } = createHost();
      const resolved = await host.harness.resolveAgentConfiguration(
        configurationContext(providerId),
      );
      expect(resolved.tools).toHaveLength(1);
      expect(resolved.tools[0]?.description).not.toMatch(
        /EnterPlanMode|ExitPlanMode/,
      );
    },
  );

  it("advertises multiSelect as optional and defaults it during execution", async () => {
    const { host, store, send } = createHost();
    const resolved = await host.harness.resolveAgentConfiguration(
      configurationContext("codex"),
    );
    expect(resolved.tools[0]?.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["questions"],
      properties: {
        questions: {
          minItems: 1,
          maxItems: 4,
          items: {
            additionalProperties: false,
            required: ["question", "header", "options"],
            properties: {
              question: { minLength: 1, description: expect.any(String) },
              header: { minLength: 1, description: expect.any(String) },
              multiSelect: { type: "boolean", default: false },
              options: {
                maxItems: 4,
                items: {
                  additionalProperties: false,
                  required: ["label"],
                  properties: {
                    label: { minLength: 1, description: expect.any(String) },
                    description: {
                      minLength: 1,
                      description: expect.any(String),
                    },
                    preview: {
                      maxLength: 4096,
                      description: expect.any(String),
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const answered = await host.harness.callAgentTool(TOOL_NAME, {
      questions: [{ ...questions[0], multiSelect: undefined }],
    });
    expect(await resultText(answered)).toBe(AWAITING_USER_RESULT_TEXT);
    expect(host.harness.pendingInteractions).toHaveLength(0);
    const pending = store.pending("thread-test")!;
    expect(pending).not.toBeNull();
    await store.answer("thread-test", pending.id, {
      answers: { q0: { selected: ["q0o1"] } },
    });
    expect(send).toHaveBeenCalledTimes(1);
    const { text, result } = delivered(store, send);
    expect(text).toContain("- Database: SQLite");
    expect(text).not.toContain("CREATE TABLE users");
    expect(result.questions[0]?.multiSelect).toBe(false);
  });

  it("accepts options both with and without descriptions", async () => {
    const { host, store, send } = createHost();
    const call = await host.harness.callAgentTool(TOOL_NAME, {
      questions: [
        {
          question: "Which layout should we use?",
          header: "Layout",
          options: [
            { label: "Calmer docked card (Recommended)" },
            {
              label: "Inline in timeline",
              description: "Scrolls below the explanation.",
            },
          ],
        },
      ],
    });
    expect(await resultText(call)).toBe(AWAITING_USER_RESULT_TEXT);
    expect(host.harness.pendingInteractions).toHaveLength(0);
    const pending = store.pending("thread-test")!;
    const payload = pending.payload as InteractionPayload;
    expect(payload.questions[0]?.options).toEqual([
      { value: "q0o0", label: "Calmer docked card (Recommended)" },
      {
        value: "q0o1",
        label: "Inline in timeline",
        description: "Scrolls below the explanation.",
      },
    ]);
    await store.answer("thread-test", pending.id, {
      answers: { q0: { selected: ["q0o0"] } },
    });
    expect(send).toHaveBeenCalledTimes(1);
    const { text, result } = delivered(store, send);
    expect(text).toContain("- Layout: Calmer docked card (Recommended)");
    expect(text).not.toContain("Scrolls below the explanation.");
    expect(result.questions[0]?.options).toEqual([
      { label: "Calmer docked card (Recommended)" },
      {
        label: "Inline in timeline",
        description: "Scrolls below the explanation.",
      },
    ]);
  });
});

describe("asking a question", () => {
  it.each([
    ["root", { questions, extra: true }],
    [
      "question",
      {
        questions: questions.map((question) => ({ ...question, extra: true })),
      },
    ],
    [
      "option",
      {
        questions: questions.map((question) => ({
          ...question,
          options: question.options.map((option) => ({
            ...option,
            extra: true,
          })),
        })),
      },
    ],
  ])("rejects unknown fields on the %s object", async (_level, input) => {
    const { host } = createHost();
    await expect(host.harness.callAgentTool(TOOL_NAME, input)).rejects.toThrow(
      'Unrecognized key: "extra"',
    );
    expect(host.harness.pendingInteractions).toHaveLength(0);
  });

  it.each([0, 1])(
    "accepts %i meaningful suggestions with freeform input",
    async (optionCount) => {
      const { host, store, send } = createHost();
      const call = await host.harness.callAgentTool(TOOL_NAME, {
        questions: [
          {
            ...questions[0],
            options: questions[0]!.options.slice(0, optionCount),
          },
        ],
      });
      expect(await resultText(call)).toBe(AWAITING_USER_RESULT_TEXT);
      expect(host.harness.pendingInteractions).toHaveLength(0);
      const pending = store.pending("thread-test")!;
      expect(
        (pending.payload as InteractionPayload).questions[0],
      ).toMatchObject({
        options: expect.any(Array),
        allowFreeText: true,
      });
      expect(
        (pending.payload as InteractionPayload).questions[0]?.options,
      ).toHaveLength(optionCount);
      await store.answer("thread-test", pending.id, {
        answers: { q0: { selected: [], freeText: "My required input" } },
      });
      expect(send).toHaveBeenCalledTimes(1);
      const { text, result } = delivered(store, send);
      expect(text).toContain("- Database: My required input");
      expect(result.answers).toEqual({
        "Which database should we use?": "My required input",
      });
    },
  );

  it("opens a durable form without locking the composer and delivers the answer as a message", async () => {
    const { host, store, send } = createHost();
    const call = await host.harness.callAgentTool(TOOL_NAME, { questions });
    expect(await resultText(call)).toBe(AWAITING_USER_RESULT_TEXT);
    expect(host.harness.pendingInteractions).toHaveLength(0);

    const pending = store.pending("thread-test")!;
    expect(pending.recoverable).toBe(true);
    const payload = pending.payload as InteractionPayload;
    expect(payload.questions[0]).toMatchObject({
      id: "q0",
      prompt: "Which database should we use?",
      shortLabel: "Database",
      allowFreeText: true,
    });

    await store.answer("thread-test", pending.id, {
      answers: { q0: { selected: ["q0o0"], freeText: "with pgbouncer" } },
    });

    expect(send).toHaveBeenCalledTimes(1);
    const { text, result: parsed } = delivered(store, send);
    expect(text).toContain("- Database: Postgres (Recommended)");
    expect(text).toContain("Notes: with pgbouncer");
    expect(text).not.toContain("CREATE TABLE users");
    expect(parsed.answers).toEqual({
      "Which database should we use?": "Postgres (Recommended); with pgbouncer",
    });
    expect(parsed.annotations?.["Which database should we use?"]).toEqual({
      preview: "CREATE TABLE users (id uuid primary key);",
      notes: "with pgbouncer",
    });
  });

  it("keeps the decision unresolved when the user hides the form", async () => {
    const { host, store, send } = createHost();
    await host.harness.callAgentTool(TOOL_NAME, { questions });
    const pending = store.pending("thread-test")!;
    await store.setHidden("thread-test", pending.id, true);

    expect(store.pending("thread-test")).toMatchObject({
      id: pending.id,
      hidden: true,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the form open instead of delivering a blank answer", async () => {
    const { host, store, send } = createHost();
    await host.harness.callAgentTool(TOOL_NAME, { questions });
    const pending = store.pending("thread-test")!;
    await expect(
      store.answer("thread-test", pending.id, {
        answers: { q0: { selected: [] } },
      }),
    ).rejects.toThrow("Please answer at least one question");

    expect(store.pending("thread-test")).toMatchObject({
      id: pending.id,
      recoverable: true,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("supersedes an earlier pending question when a second question is asked", async () => {
    const { host, store } = createHost();
    await host.harness.callAgentTool(TOOL_NAME, { questions });
    const first = store.pending("thread-test")!;
    const result = await host.harness.callAgentTool(TOOL_NAME, { questions });

    expect(await resultText(result)).toBe(AWAITING_USER_RESULT_TEXT);
    const second = store.pending("thread-test")!;
    expect(second.id).not.toBe(first.id);
  });

  it("rejects oversized previews before opening an interaction", async () => {
    const { host } = createHost();
    const preview = "x".repeat(4096);
    const result = await host.harness.callAgentTool(TOOL_NAME, {
      questions: Array.from({ length: 4 }, (_unused, index) => ({
        question: `Question ${index}?`,
        header: `Q${index}`,
        multiSelect: false,
        options: Array.from({ length: 4 }, (_option, optionIndex) => ({
          label: `Option ${optionIndex}`,
          description: "Detail.",
          preview,
        })),
      })),
    });

    expect(result).toMatchObject({ isError: true });
    expect(await resultText(result)).toContain("too large to display");
    expect(host.harness.pendingInteractions).toHaveLength(0);
  });

  it("persists and delivers inline artifact edits", async () => {
    const { host, store, send } = createHost();
    await host.harness.callAgentTool(TOOL_NAME, {
      questions: [
        {
          question: "Post this Slack draft?",
          header: "Draft",
          multiSelect: false,
          artifacts: [
            {
              title: "Draft post",
              format: "markdown",
              content: "Original Slack message.",
            },
          ],
          options: [{ label: "Post now (Recommended)" }, { label: "Hold off" }],
        },
      ],
    });
    const pending = store.pending("thread-test")!;
    await store.answer("thread-test", pending.id, {
      answers: {
        q0: {
          selected: ["q0o0"],
          artifactEdits: [
            { index: 0, content: "Tweaked Slack message with clearer ask." },
          ],
        },
      },
    });

    const { text, result } = delivered(store, send);
    expect(text).toContain(
      'Edited artifact "Draft post" (use this exact text):',
    );
    expect(text).toContain("Tweaked Slack message with clearer ask.");
    expect(
      result.annotations?.["Post this Slack draft?"]?.editedArtifacts,
    ).toEqual([
      {
        index: 0,
        title: "Draft post",
        format: "markdown",
        content: "Tweaked Slack message with clearer ask.",
        originalContent: "Original Slack message.",
      },
    ]);
  });
});
