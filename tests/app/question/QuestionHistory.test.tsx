// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QuestionHistoryInline } from "../../../src/app/question/QuestionHistory.tsx";
import { sidebarThread } from "../fixtures.ts";
afterEach(cleanup);
it("renders the saved Q&A at the form row", async () => {
  const payload = {
    questions: [
      {
        id: "q0",
        prompt: "Which database?",
        details: "Compare **managed** and local options.",
        shortLabel: "Database",
        multiSelect: false,
        allowFreeText: true,
        options: [
          {
            value: "q0o0",
            label: "SQLite",
            description: "Embedded",
            preview: "CREATE TABLE test;",
          },
        ],
      },
    ],
  };
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:interaction",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: null,
      },
      payload: null,
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original: () => <p>Original row</p>,
    },
    {
      rpc: {
        question_at: () => ({
          id: "saved",
          at: 123,
          status: "answered",
          payload,
          result: {
            questions: [
              {
                question: "Which database?",
                details: "Compare **managed** and local options.",
                header: "Database",
                multiSelect: false,
                options: [],
              },
            ],
            answers: { "Which database?": "SQLite with replicas" },
          },
        }),
      },
    },
  );
  await slot.findByText("SQLite with replicas");
  expect(slot.getByText("Which database?")).toBeTruthy();
  const disclosure = slot.getByRole("button", { expanded: false });
  expect(slot.queryByText("CREATE TABLE test;")).toBeNull();
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  expect(slot.getByText("Compare **managed** and local options.")).toBeTruthy();
  expect(slot.getByRole("list", { name: "Options offered" })).toBeTruthy();
  expect(slot.getByText("CREATE TABLE test;")).toBeTruthy();
  expect(slot.queryByText("Original row")).toBeNull();
});

it("reads a known-final direct record once, across signals and remounts", async () => {
  const result = {
    questions: [
      {
        question: "Keep this answer?",
        header: "Answer",
        options: [],
        multiSelect: false,
      },
    ],
    answers: { "Keep this answer?": "Keep it" },
  };
  const questionAt = vi.fn(() => ({
    id: "stored",
    at: 123,
    status: "answered",
    payload: {
      questions: [
        {
          id: "q0",
          prompt: "Keep this answer?",
          shortLabel: "Answer",
          multiSelect: false,
          allowFreeText: true,
          options: [],
        },
      ],
    },
    result,
  }));
  const props = {
    row: {
      id: "thread:form:final",
      threadId: "thread",
      turnId: null,
      kind: "workstreams/ask-user-question",
      toolName: null,
      status: "completed" as const,
      startedAt: 123,
      completedAt: 124,
    },
    payload: result,
    presentation: null,
    thread: { id: "thread", providerId: "pi" },
    Original: () => <p>Original row</p>,
  };
  let mounted = true;
  function Host(slotProps: typeof props) {
    return mounted ? <QuestionHistoryInline {...slotProps} /> : null;
  }
  const slot = renderSlot({ component: Host as never }, props, {
    rpc: { question_at: questionAt },
  });
  await slot.findByText("Keep it");
  // The first mount confirms the stored record, which the row then shows.
  await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(1));
  await slot.behavior.emitRealtime("question:thread", {});
  await slot.behavior.emitRealtime("question:thread", {});
  expect(questionAt).toHaveBeenCalledTimes(1);
  mounted = false;
  slot.rerender(<Host {...props} />);
  expect(slot.queryByText("Keep it")).toBeNull();
  mounted = true;
  slot.rerender(<Host {...props} />);
  expect(slot.getByText("Keep it")).toBeTruthy();
  await act(async () => {});
  expect(questionAt).toHaveBeenCalledTimes(1);
});

it("stops reading a row whose question is settled without an answer or was never stored", async () => {
  const unknown = vi.fn(() => ({
    id: "stored",
    at: 123,
    status: "unknown",
    payload: {
      questions: [
        {
          id: "q0",
          prompt: "Lost?",
          shortLabel: "Lost",
          multiSelect: false,
          allowFreeText: true,
          options: [],
        },
      ],
    },
    result: null,
  }));
  const missing = vi.fn(() => null);
  const row = (id: string) => ({
    row: {
      id: `thread:form:${id}`,
      threadId: "thread",
      turnId: null,
      kind: "workstreams/ask-user-question",
      toolName: null,
      status: "completed" as const,
      startedAt: 123,
      completedAt: 124,
    },
    payload: null,
    presentation: null,
    thread: { id: "thread", providerId: "pi" },
    Original: () => <p>Original row</p>,
  });
  const settled = renderSlot(
    { component: QuestionHistoryInline },
    row("unknown"),
    { rpc: { question_at: unknown } },
  );
  await waitFor(() => expect(unknown).toHaveBeenCalledTimes(1));
  for (let n = 0; n < 4; n++)
    await settled.behavior.emitRealtime("question:thread", {});
  await act(async () => {});
  expect(unknown).toHaveBeenCalledTimes(1);
  settled.lifecycle.unmount();

  const absent = renderSlot(
    { component: QuestionHistoryInline },
    row("absent"),
    { rpc: { question_at: missing } },
  );
  await waitFor(() => expect(missing).toHaveBeenCalledTimes(1));
  for (let n = 0; n < 6; n++) {
    await absent.behavior.emitRealtime("question:thread", {});
    await act(async () => {});
  }
  expect(missing).toHaveBeenCalledTimes(3);
  expect(absent.getByText("Original row")).toBeTruthy();
});

it("coalesces pending realtime signals and preserves a late durable answer", async () => {
  const payload = {
    questions: [
      {
        id: "q0",
        prompt: "Choose an answer",
        shortLabel: "Answer",
        multiSelect: false,
        allowFreeText: true,
        options: [],
      },
    ],
  };
  let answerFirst!: (value: unknown) => void;
  let answerSecond!: (value: unknown) => void;
  const questionAt = vi
    .fn()
    .mockImplementationOnce(
      () => new Promise((resolve) => (answerFirst = resolve)),
    )
    .mockImplementationOnce(
      () => new Promise((resolve) => (answerSecond = resolve)),
    );
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:pending",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: 124,
      },
      payload: null,
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original: () => <p>Original row</p>,
    },
    { rpc: { question_at: questionAt } },
  );
  await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(1));
  await slot.behavior.emitRealtime("question:thread", {});
  await slot.behavior.emitRealtime("question:thread", {});
  await slot.behavior.emitRealtime("question:thread", {});
  expect(questionAt).toHaveBeenCalledTimes(1);

  answerFirst({
    id: "saved",
    at: 123,
    status: "pending",
    payload,
    result: null,
  });
  await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(2));
  answerSecond({
    id: "saved",
    at: 123,
    status: "answered",
    payload,
    result: {
      questions: [
        {
          question: "Choose an answer",
          header: "Answer",
          options: [],
          multiSelect: false,
        },
      ],
      answers: { "Choose an answer": "Late answer" },
    },
  });
  await slot.findByText("Late answer");
  await slot.behavior.emitRealtime("question:thread", {});
  expect(questionAt).toHaveBeenCalledTimes(2);
});

it("does not publish a deep-equal missing result", async () => {
  const questionAt = vi.fn(() => null);
  const Original = vi.fn(() => <p>Original row</p>);
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:missing",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: 124,
      },
      payload: null,
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original,
    },
    { rpc: { question_at: questionAt } },
  );
  await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(1));
  await act(async () => {});
  Original.mockClear();

  await slot.behavior.emitRealtime("question:thread", {});
  await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(Original).not.toHaveBeenCalled();
});

it("reconstructs every input and output as read-only content from the persisted form payload", async () => {
  const { result } = await import("./submission-fixture.ts");
  const { vi } = await import("vitest");
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:attachment"),
      revokeObjectURL: vi.fn(),
    }),
  );
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:restored",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: 124,
      },
      payload: JSON.parse(JSON.stringify(result)),
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original: () => <p>Original row</p>,
    },
    {
      rpc: { question_at: () => null },
      sdk: {
        projects: {
          attachments: {
            read: async ({ path }) => ({
              bytes: new TextEncoder().encode(path),
              mimeType: path.endsWith("png") ? "image/png" : "text/plain",
              sizeBytes: 6,
            }),
          },
        },
      },
    },
  );
  expect(slot.getByText("Which layout?")).toBeTruthy();
  expect(slot.getByText("Cards · Keep the details visible.")).toBeTruthy();
  expect(slot.getByText("Types, build · Tests")).toBeTruthy();
  expect(
    slot.getByText("Use the attached sample. · sample.txt · sample.png"),
  ).toBeTruthy();
  expect(slot.queryByText("Room for details")).toBeNull();
  const disclosure = slot.getByRole("button", { expanded: false });
  fireEvent.click(disclosure);
  await slot.findByRole("link", { name: "sample.txt" });
  expect(
    slot.getByRole("link", { name: "sample.txt" }).getAttribute("download"),
  ).toBe("sample.txt");
  expect(slot.getByRole("img", { name: "sample.png" })).toBeTruthy();
  expect(slot.getByText("Compare **both** designs.")).toBeTruthy();
  expect(slot.getByText("Room for details")).toBeTruthy();
  expect(slot.getByText("[ card ] [ card ]")).toBeTruthy();
  expect(slot.getByText("[ row one ] [ row two ]")).toBeTruthy();
  expect(slot.getByText("Keep the details visible.")).toBeTruthy();
  expect(slot.getByText("Use the attached sample.")).toBeTruthy();
  expect(slot.container.querySelectorAll(".sr-only")).toHaveLength(3);
  expect(
    slot.container.querySelector(
      "input, textarea, [role=radio], [role=checkbox], [contenteditable=true]",
    ),
  ).toBeNull();
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");
  expect(slot.queryByText("Room for details")).toBeNull();
  slot.lifecycle.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});

it.each(["pending", "unknown"] as const)(
  "keeps the submitted form payload when the durable outcome is %s without a result",
  async (status) => {
    const { payload } = await import("./submission-fixture.ts");
    const result = {
      questions: [
        {
          question: "Keep my input?",
          header: "Input",
          options: [],
          multiSelect: false,
        },
      ],
      answers: { "Keep my input?": "Keep this answer" },
    };
    const slot = renderSlot(
      { component: QuestionHistoryInline },
      {
        row: {
          id: "thread:form:input",
          threadId: "thread",
          turnId: null,
          kind: "workstreams/ask-user-question",
          toolName: null,
          status: "completed",
          startedAt: 123,
          completedAt: 124,
        },
        payload: result,
        presentation: null,
        thread: { id: "thread", providerId: "pi" },
        Original: () => <p>Original row</p>,
      },
      {
        rpc: {
          question_at: () => ({
            id: "saved",
            at: 123,
            status,
            payload,
            result: null,
          }),
        },
      },
    );
    await waitFor(() =>
      expect(
        slot.inspection.rpcCalls.some((call) => call.method === "question_at"),
      ).toBe(true),
    );
    expect(slot.getByText("Keep this answer")).toBeTruthy();
    expect(slot.queryByText("No answer was retained")).toBeNull();
  },
);

it("renders a superseded question as read-only and transitions from pending on realtime updates", async () => {
  const payload = {
    questions: [
      {
        id: "q0",
        prompt: "Which default status?",
        shortLabel: "Status",
        multiSelect: false,
        allowFreeText: true,
        options: [
          {
            value: "q0o0",
            label: "Draft",
            description: "Hidden until published.",
          },
        ],
      },
    ],
  };
  let status: "pending" | "superseded" = "pending";
  const questionAt = vi.fn(() => ({
    id: "saved",
    at: 123,
    status,
    payload,
    result: null,
  }));
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:superseded",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: 124,
      },
      payload: null,
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original: () => <p>Original row</p>,
    },
    { rpc: { question_at: questionAt } },
  );

  await slot.findByText("Awaiting your answer");
  status = "superseded";
  await slot.behavior.emitRealtime("question:thread", {});
  await slot.findByText("Superseded by a newer turn");
  expect(slot.getByText(/Question · superseded/)).toBeTruthy();

  // Settled: further signals do not re-query.
  const callsAfterSettled = questionAt.mock.calls.length;
  await slot.behavior.emitRealtime("question:thread", {});
  await act(async () => {});
  expect(questionAt).toHaveBeenCalledTimes(callsAfterSettled);

  // Expanding shows read-only original options and the superseded notice.
  fireEvent.click(slot.getByRole("button", { expanded: false }));
  expect(slot.getByText("Draft")).toBeTruthy();
  expect(
    slot.getAllByText("Superseded by a newer turn").length,
  ).toBeGreaterThanOrEqual(1);
  expect(
    slot.container.querySelector(
      "input, textarea, [role=radio], [role=checkbox], [contenteditable=true]",
    ),
  ).toBeNull();
});

it("renders @thread references in collapsed summaries and expanded history cards", async () => {
  const payload = {
    questions: [
      {
        id: "q0",
        prompt: "Which thread should lead @thread:thr_lead?",
        details: "Comparing @thread:thr_lead with `@thread:thr_side`.",
        shortLabel: "Lead",
        multiSelect: false,
        allowFreeText: true,
        options: [
          {
            value: "q0o0",
            label: "Promote @thread:thr_lead (Recommended)",
            description: "Keeps @thread:thr_side attached",
          },
        ],
      },
    ],
  };
  const slot = renderSlot(
    { component: QuestionHistoryInline },
    {
      row: {
        id: "thread:form:mentions",
        threadId: "thread",
        turnId: null,
        kind: "workstreams/ask-user-question",
        toolName: null,
        status: "completed",
        startedAt: 123,
        completedAt: 124,
      },
      payload: null,
      presentation: null,
      thread: { id: "thread", providerId: "pi" },
      Original: () => <p>Original row</p>,
    },
    {
      rpc: {
        question_at: () => ({
          id: "saved-mentions",
          at: 123,
          status: "answered",
          payload,
          result: {
            questions: [
              {
                question: payload.questions[0]!.prompt,
                details: payload.questions[0]!.details,
                header: "Lead",
                multiSelect: false,
                options: payload.questions[0]!.options,
              },
            ],
            answers: {
              [payload.questions[0]!.prompt]:
                "Promote @thread:thr_lead (Recommended)",
            },
            submission: {
              answers: {
                q0: {
                  selected: ["q0o0"],
                  freeText: "Also notify @thread:thr_side",
                },
              },
            },
          },
        }),
      },
      sidebarThreads: {
        status: "ready",
        threads: [
          sidebarThread("thr_lead", { title: "Primary rollout" }),
          sidebarThread("thr_side", { title: "Side investigation" }),
        ],
        sections: [],
        projects: [
          {
            id: "proj_1",
            name: "demo",
            isPersonal: false,
            href: "/projects/proj_1",
            settingsHref: "/projects/proj_1/settings",
          },
        ],
      },
    },
  );

  await slot.findAllByText(/Primary rollout/);
  // Collapsed summary stays inside the toggle button without nesting <a> tags.
  const toggle = slot.getByRole("button", { expanded: false });
  expect(toggle.querySelector("a")).toBeNull();
  expect(toggle.textContent).toContain(
    "Which thread should lead Primary rollout?",
  );
  expect(toggle.textContent).toContain("Promote Primary rollout (Recommended)");
  expect(toggle.textContent).toContain("Also notify Side investigation");

  // Expanding renders interactive ThreadChip links across prompt, details, options, and answer.
  fireEvent.click(toggle);
  const details = slot.container.querySelector("[data-ws-question-details]")!;
  const leadChips = details.querySelectorAll<HTMLAnchorElement>(
    'a.ws-thread-chip[data-doc-thread="thr_lead"]',
  );
  const sideChips = details.querySelectorAll<HTMLAnchorElement>(
    'a.ws-thread-chip[data-doc-thread="thr_side"]',
  );
  // Prompt + details + option label + selected answer = 4 lead chips.
  expect(leadChips).toHaveLength(4);
  // Details + option description + freeText note = 3 side chips.
  expect(sideChips).toHaveLength(3);
  expect(leadChips[0]!.getAttribute("href")).toBe(
    "/projects/proj_1/threads/thr_lead",
  );
  expect(sideChips[0]!.getAttribute("href")).toBe(
    "/projects/proj_1/threads/thr_side",
  );
});
