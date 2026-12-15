// @vitest-environment jsdom
import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  deliveredCardRecord,
  DeliveredQuestionCards,
} from "../../../src/app/question/DeliveredQuestion.tsx";
import { DELIVERED_PR_REVIEW_PREFIX } from "../../../src/server/prReview/history.ts";
import type { QuestionHistory } from "../../../src/server/questions/history.ts";
import { DELIVERED_REVIEW_TRIAGE_PREFIX } from "../../../src/server/reviewTriage/history.ts";
afterEach(cleanup);
const result = {
  questions: [
    {
      question: "What should we test?",
      header: "Test",
      options: [
        { label: "Theme", description: "Pick a theme", preview: "Dark\nLight" },
      ],
      multiSelect: false,
    },
  ],
  answers: { "What should we test?": "Theme" },
};
const prefix =
  "Your earlier AskUserQuestion tool call has finished. Its result:";
it("replaces the delivered message's raw JSON with inline Q&A and restores host DOM on unmount", async () => {
  const message = render(
    <div data-timeline-row-id="thread:delivery">
      <div>
        <p>{prefix}</p>
        <p>{JSON.stringify(result)}</p>
      </div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeTruthy(),
  );
  expect(message.getByText("What should we test?")).toBeTruthy();
  fireEvent.click(message.getByRole("button", { expanded: false }));
  expect(message.getByText("Your answer")).toBeTruthy();
  expect(
    message.container
      .querySelector("[data-ws-question-history]")
      ?.hasAttribute("data-bb-plugin-root"),
  ).toBe(true);
  expect(
    message.container.querySelector(".ws-delivered-question-source"),
  ).toBeTruthy();
  expect(
    message.container.querySelectorAll("[data-ws-delivered-anchor]"),
  ).toHaveLength(1);
  overlay.lifecycle.unmount();
  expect(
    message.container.querySelector("[data-ws-question-history]"),
  ).toBeNull();
  expect(
    message.container.querySelector(".ws-delivered-question-source"),
  ).toBeNull();
  expect(message.getByText(JSON.stringify(result))).toBeTruthy();
});
it("replaces BB's clipped generated-message preview with an expansion hint", async () => {
  const message = render(
    <div data-timeline-row-id="thread:delivery">
      <div>
        <div>Delivered AskUserQuestion result</div>
        <div>
          <div>
            <div>
              Your earlier AskUserQuestion tool call has finished. Its
              result:...
            </div>
          </div>
        </div>
      </div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeTruthy(),
  );
  expect(
    message.getByText("Expand to view the question and answer"),
  ).toBeTruthy();
  overlay.lifecycle.unmount();
  expect(
    message.container.querySelector(".ws-delivered-question-preview"),
  ).toBeNull();
});
it("replaces direct text-node results as well as nested markup", async () => {
  const raw = `${prefix}\n\n${JSON.stringify(result)}`;
  const message = render(
    <div data-timeline-row-id="thread:direct-text">
      <div>Delivered AskUserQuestion result</div>
      <div>{raw}</div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});

  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeTruthy(),
  );
  expect(message.getByText("What should we test?")).toBeTruthy();
  expect(
    message.container.querySelector(".ws-delivered-question-source"),
  ).toBeTruthy();
  expect(
    message.container.querySelector("[data-ws-delivered-anchor]"),
  ).toBeTruthy();
  expect(
    message.container.querySelector(".ws-delivered-question-source")
      ?.textContent,
  ).toBe(raw);

  overlay.lifecycle.unmount();
  expect(
    message.container.querySelector(".ws-delivered-question-source"),
  ).toBeNull();
  expect(
    message.container.querySelector("[data-timeline-row-id]")?.textContent,
  ).toContain(raw);
});
it("does not convert malformed transport data or unrelated text", () => {
  expect(deliveredCardRecord("ordinary message")).toBeNull();
  expect(deliveredCardRecord(prefix + "\n{invalid")).toBeNull();
  expect(deliveredCardRecord(prefix + "\n{}")).toBeNull();
});

const recoveredPrefix =
  "My answer to your question (recovered after the question tool was interrupted):";
const recoveredSuffix =
  "Use this as my answer and resume the work that depended on it.";

it.each([prefix, recoveredPrefix])(
  "restores the same card for %s, including when paragraphs omit newline separators",
  async (lead) => {
    const { result: complete } = await import("./submission-fixture.ts");
    // Attachment retrieval is covered by the timeline test; use text-only here.
    const answer = {
      ...complete,
      submission: {
        answers: {
          ...complete.submission!.answers,
          q2: { selected: [], freeText: "More detail" },
        },
      },
      annotations: undefined,
    };
    const raw = `${lead}${JSON.stringify(answer)}${lead === recoveredPrefix ? recoveredSuffix : ""}`;
    const message = render(
      <div data-timeline-row-id="thread:delivery">
        <div style={{ maxHeight: 20, overflow: "hidden" }}>
          <div>{raw}</div>
          <button>Show more</button>
        </div>
      </div>,
    );
    for (let reload = 0; reload < 2; reload++) {
      const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
      await waitFor(() =>
        expect(
          message.container.querySelectorAll("[data-ws-question-history]"),
        ).toHaveLength(1),
      );
      expect(
        message.getByText("Cards · Keep the details visible."),
      ).toBeTruthy();
      const disclosure = message.getByRole("button", { expanded: false });
      fireEvent.click(disclosure);
      expect(message.getByText("Keep the details visible.")).toBeTruthy();
      expect(message.getByText("Compact rows")).toBeTruthy();
      expect(
        message.container.querySelector("[data-ws-delivered-anchor]")
          ?.parentElement?.dataset.timelineRowId,
      ).toBe("thread:delivery");
      expect(
        message.container.querySelector(
          "[data-ws-question-history] input, [data-ws-question-history] textarea, [data-ws-question-history] [role=radio], [data-ws-question-history] [role=checkbox]",
        ),
      ).toBeNull();
      overlay.lifecycle.unmount();
      expect(
        message.container.querySelector(".ws-delivered-question-row"),
      ).toBeNull();
    }
  },
);

it("reconciles duplicate answers when an existing form gains or loses its result", async () => {
  const raw = `${recoveredPrefix}\n${JSON.stringify(result)}\n${recoveredSuffix}`;
  const record = deliveredCardRecord(raw) as QuestionHistory;
  const { QuestionHistoryCard } =
    await import("../../../src/app/question/QuestionHistory.tsx");
  const pending = { ...record, status: "pending" as const, result: null };
  const view = (answered: boolean) => (
    <div data-timeline-row-list="normal">
      <div data-timeline-row-id="thread:form:one">
        <QuestionHistoryCard record={answered ? record : pending} />
      </div>
      <div data-timeline-row-id="thread:delivery">
        <p>{raw}</p>
      </div>
    </div>
  );
  const message = render(view(false));
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector(
        "[data-ws-delivered-anchor] [data-ws-question-history]",
      ),
    ).not.toBeNull(),
  );
  const originalCard = message.container.querySelector(
    '[data-timeline-row-id="thread:form:one"] [data-ws-question-history]',
  );
  message.rerender(view(true));
  await waitFor(() =>
    expect(
      message.container.querySelector(".ws-delivered-question-duplicate"),
    ).not.toBeNull(),
  );
  expect(
    message.container.querySelector(
      '[data-timeline-row-id="thread:form:one"] [data-ws-question-history]',
    ),
  ).toBe(originalCard);
  await waitFor(() =>
    expect(
      message.container.querySelector(
        "[data-ws-delivered-anchor] [data-ws-question-history]",
      ),
    ).toBeNull(),
  );
  message.rerender(view(false));
  await waitFor(() =>
    expect(
      message.container.querySelector(".ws-delivered-question-duplicate"),
    ).toBeNull(),
  );
  await waitFor(() =>
    expect(
      message.container.querySelector(
        "[data-ws-delivered-anchor] [data-ws-question-history]",
      ),
    ).not.toBeNull(),
  );
  overlay.lifecycle.unmount();
});

it("keeps one answer when the original form and a delivery are both mounted, and restores it as rows unmount", async () => {
  const raw = `${recoveredPrefix}\n${JSON.stringify(result)}\n${recoveredSuffix}`;
  const record = deliveredCardRecord(raw) as QuestionHistory;
  const { QuestionHistoryCard } =
    await import("../../../src/app/question/QuestionHistory.tsx");
  const message = render(
    <div data-timeline-row-list="normal">
      <div data-timeline-row-id="thread:form:one">
        <QuestionHistoryCard record={record} />
      </div>
      <div data-timeline-row-id="thread:delivery">
        <p>{raw}</p>
      </div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector(".ws-delivered-question-duplicate"),
    ).toBeTruthy(),
  );
  expect(
    message.container.querySelectorAll("[data-ws-question-history]"),
  ).toHaveLength(1);
  message.rerender(
    <div data-timeline-row-list="normal">
      <div data-timeline-row-id="thread:delivery">
        <p>{raw}</p>
      </div>
    </div>,
  );
  await waitFor(() =>
    expect(
      message.container.querySelectorAll("[data-ws-question-history]"),
    ).toHaveLength(1),
  );
  expect(
    message.container.querySelector(".ws-delivered-question-duplicate"),
  ).toBeNull();
  message.rerender(
    <div data-timeline-row-list="normal">
      <div data-timeline-row-id="thread:delivery">
        <p>Ordinary message</p>
      </div>
    </div>,
  );
  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeNull(),
  );
  expect(
    message.container.querySelector(".ws-delivered-question-row"),
  ).toBeNull();
  overlay.lifecycle.unmount();
});

it("loads the exact retained event instead of reconstructing Markdown-altered or clipped JSON", async () => {
  const { vi } = await import("vitest");
  const read = vi.fn(
    async () =>
      [
        {
          type: "client/turn/requested",
          seq: 42,
          data: {
            input: [
              {
                type: "text",
                text: `${recoveredPrefix}\n${JSON.stringify({ ...result, questions: result.questions.map((q) => ({ ...q, details: "Keep **literal** Markdown and <tags>." })) })}\n${recoveredSuffix}`,
              },
            ],
          },
        },
      ] as unknown as Awaited<
        ReturnType<PluginBrowserBbSdk["threads"]["events"]["list"]>
      >,
  );
  const message = render(
    <div data-timeline-row-id="thread:user-seed:42">
      <div>{recoveredPrefix}...</div>
    </div>,
  );
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );
  await waitFor(() =>
    expect(message.getByRole("button", { expanded: false })).toBeTruthy(),
  );
  fireEvent.click(message.getByRole("button", { expanded: false }));
  expect(
    message.getByText("Keep **literal** Markdown and <tags>."),
  ).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({
      threadId: "thread",
      afterSeq: "41",
      beforeSeq: "43",
      limit: "1",
    }),
  );
  expect(
    message.queryByText("Expand to view the question and answer"),
  ).toBeNull();
  overlay.lifecycle.unmount();
});

const markdownAnswer = {
  ...result,
  answers: { "What should we test?": '"Theme" → keep the literal arrow' },
};

function renderMarkdownRewrittenAnswer() {
  return render(
    <div data-timeline-row-id="thread:user-seed:670-1">
      <div data-message-column="">
        <div>
          <div data-image-gallery-clipped="">
            <div data-markdown-preview="">
              <p>{`${recoveredPrefix}\n${JSON.stringify(markdownAnswer).replaceAll("→", "->").replaceAll('\\"', '"')}\n${recoveredSuffix}`}</p>
            </div>
          </div>
          <button>Show more</button>
        </div>
      </div>
    </div>,
  );
}

it("recovers the exact retained input group when Markdown rewrites its visible JSON", async () => {
  const { vi } = await import("vitest");
  const retainedPart = (value: unknown) => ({
    type: "text",
    text: `${recoveredPrefix}\n${JSON.stringify(value)}\n${recoveredSuffix}`,
  });
  const other = retainedPart({
    ...result,
    answers: { "What should we test?": "Another input's answer" },
  });
  const retained = retainedPart(markdownAnswer);
  const hidden = {
    ...retainedPart({
      ...result,
      answers: { "What should we test?": "Agent-only answer" },
    }),
    visibility: "agent-only",
  };
  const read = vi.fn(
    async () =>
      [
        {
          type: "client/turn/requested",
          seq: 670,
          data: {
            input: [hidden, other, retained],
            inputGroups: [[hidden], [], [other], [retained]],
          },
        },
      ] as unknown as Awaited<
        ReturnType<PluginBrowserBbSdk["threads"]["events"]["list"]>
      >,
  );
  const message = renderMarkdownRewrittenAnswer();
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );

  await waitFor(() =>
    expect(message.getByRole("button", { expanded: false })).toBeTruthy(),
  );
  fireEvent.click(message.getByRole("button", { expanded: false }));
  expect(message.getAllByText('"Theme" → keep the literal arrow')).toHaveLength(
    2,
  );
  expect(message.queryByText("Another input's answer")).toBeNull();
  expect(message.queryByText("Agent-only answer")).toBeNull();
  expect(read).toHaveBeenCalledOnce();
  expect(
    message.container
      .querySelector("[data-timeline-row-id]")
      ?.classList.contains("ws-delivered-question-row"),
  ).toBe(true);
  overlay.lifecycle.unmount();
});

it.each(["rejects", "returns no question"])(
  "keeps the original message visible when retained recovery %s",
  async (mode) => {
    const { vi } = await import("vitest");
    const read = vi.fn(async () => {
      if (mode === "rejects") throw new Error("Events unavailable");
      return [];
    });
    const message = renderMarkdownRewrittenAnswer();
    const overlay = renderSlot(
      { component: DeliveredQuestionCards },
      {},
      { sdk: { threads: { events: { list: read } } } },
    );

    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(
      message.container.querySelector(".ws-delivered-question-source"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-row"),
    ).toBeNull();
    expect(
      message.queryByText("Expand to view the question and answer"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-markdown-preview] p")?.textContent,
    ).toContain(recoveredPrefix);
    overlay.lifecycle.unmount();
  },
);

it("replaces only the delivery row inside a turn and leaves unrelated content visible", async () => {
  const message = render(
    <div data-timeline-row-id="thread:turn">
      <p>Work before the answer</p>
      <div data-timeline-row-list="nested">
        <div data-timeline-row-id="thread:delivery">
          <p>{`${prefix}\n${JSON.stringify(result)}`}</p>
        </div>
      </div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeTruthy(),
  );
  expect(
    message.container
      .querySelector("[data-timeline-row-id='thread:turn']")
      ?.classList.contains("ws-delivered-question-row"),
  ).toBe(false);
  expect(
    message.container.querySelectorAll(".ws-delivered-question-row"),
  ).toHaveLength(1);
  overlay.lifecycle.unmount();
});

it("detects a delivered result streamed into an existing generated row", async () => {
  const message = render(
    <div data-timeline-row-id="thread:assistant">
      <p />
    </div>,
  );
  const stream = message.container.querySelector("p")!;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  for (const chunk of [prefix, "\n", JSON.stringify(result)]) {
    stream.append(document.createTextNode(chunk));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }

  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).not.toBeNull(),
  );
  expect(message.getByText("What should we test?")).toBeTruthy();
  overlay.lifecycle.unmount();
});

it("cleans up a delivered row reported through removed mutation nodes", async () => {
  const raw = `${prefix}\n${JSON.stringify(result)}`;
  const message = render(
    <div data-timeline-row-id="thread:delivery">
      <p>{raw}</p>
    </div>,
  );
  const row = message.container.querySelector<HTMLElement>(
    "[data-timeline-row-id]",
  )!;
  const host = row.querySelector<HTMLElement>("p")!;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(row.querySelector("[data-ws-delivered-anchor]")).not.toBeNull(),
  );

  message.unmount();

  await waitFor(() => {
    expect(row.querySelector("[data-ws-delivered-anchor]")).toBeNull();
    expect(host.classList.contains("ws-delivered-question-source")).toBe(false);
    expect(row.classList.contains("ws-delivered-question-row")).toBe(false);
  });
  overlay.lifecycle.unmount();
});

it("does not scan the full timeline for unrelated DOM updates", async () => {
  const raw = `${prefix}\n${JSON.stringify(result)}`;
  const message = render(
    <div data-timeline-row-id="thread:delivery">
      <p>{raw}</p>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  await waitFor(() =>
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).not.toBeNull(),
  );
  const composer = document.createElement("div");
  composer.dataset.appComposer = "";
  const composerText = document.createElement("div");
  composer.append(composerText);
  const sidebar = document.createElement("aside");
  const assistant = document.createElement("div");
  assistant.dataset.timelineRowId = "thread:assistant";
  const stream = document.createElement("p");
  assistant.append(stream);
  message.container.append(composer, sidebar, assistant);
  const queries = vi.spyOn(document, "querySelectorAll");
  const scans = () =>
    queries.mock.calls.filter(
      ([selector]) => selector === "[data-timeline-row-id]",
    ).length;
  const flush = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await flush();
  queries.mockClear();

  try {
    for (const value of ["H", "He", "Hel"]) {
      composerText.textContent = value;
      await flush();
    }
    const composerScans = scans();
    for (const label of ["One", "Two"]) {
      sidebar.append(document.createTextNode(label));
      await flush();
    }
    const sidebarScans = scans() - composerScans;
    const beforeStreaming = scans();
    for (const chunk of ["Working", " on", " the", " answer"]) {
      stream.append(document.createTextNode(chunk));
      await flush();
    }
    const streamingScans = scans() - beforeStreaming;
    const beforeTimeline = scans();
    const deliveryRow = message.container.querySelector<HTMLElement>(
      '[data-timeline-row-id="thread:delivery"]',
    )!;
    const metadata = document.createElement("span");
    deliveryRow.append(metadata);
    await flush();
    metadata.textContent = "Unrelated timeline metadata";
    await flush();
    const timelineScans = scans() - beforeTimeline;

    expect({
      composerScans,
      sidebarScans,
      streamingScans,
      timelineScans,
    }).toEqual({
      composerScans: 0,
      sidebarScans: 0,
      streamingScans: 0,
      timelineScans: 0,
    });
    expect(
      message.container.querySelectorAll("[data-ws-question-history]"),
    ).toHaveLength(1);
  } finally {
    queries.mockRestore();
    overlay.lifecycle.unmount();
  }
});

/** Count reads of `node.textContent`, which serializes the node's subtree. */
function countTextReads(node: Node) {
  const descriptor = Object.getOwnPropertyDescriptor(
    Node.prototype,
    "textContent",
  )!;
  let reads = 0;
  Object.defineProperty(node, "textContent", {
    configurable: true,
    get() {
      reads++;
      return descriptor.get!.call(this);
    },
    set(value) {
      descriptor.set!.call(this, value);
    },
  });
  return {
    reads: () => reads,
    restore: () => delete (node as { textContent?: unknown }).textContent,
  };
}

it("reads a streaming row's text once per delivery, not once per record", async () => {
  const message = render(
    <div data-timeline-row-id="thread:assistant">
      <p>Working</p>
    </div>,
  );
  const row = message.container.querySelector<HTMLElement>(
    "[data-timeline-row-id]",
  )!;
  const stream = row.querySelector("p")!;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  const flush = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await flush();
  const text = countTextReads(row);
  try {
    // One host commit appends many chunks: one observer delivery, one record
    // per chunk.
    await act(async () => {
      for (let chunk = 0; chunk < 20; chunk++)
        stream.append(document.createTextNode(` chunk ${chunk}`));
    });
    await flush();
    expect(text.reads()).toBe(1);
  } finally {
    text.restore();
    overlay.lifecycle.unmount();
  }
});

it("searches a row that only quotes the transport prefix again only when its text changes", async () => {
  const quote = `Agents see "${prefix}" before the JSON.`;
  const message = render(
    <div data-timeline-row-id="thread:assistant">
      <div data-test="body">
        <p>{quote}</p>
      </div>
    </div>,
  );
  const row = message.container.querySelector<HTMLElement>(
    "[data-timeline-row-id]",
  )!;
  const body = row.querySelector<HTMLElement>('[data-test="body"]')!;
  const searches = vi.spyOn(row, "querySelectorAll");
  const descendantSearches = () =>
    searches.mock.calls.filter(([selector]) => selector === "*").length;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  const flush = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  try {
    await flush();
    expect(descendantSearches()).toBe(1);
    // Re-rendering the same text (a highlighter wrapping its words, say)
    // cannot create a card host.
    for (let pass = 0; pass < 3; pass++) {
      const copy = document.createElement("p");
      copy.append(document.createTextNode(quote));
      body.replaceChildren(copy);
      await flush();
    }
    expect(descendantSearches()).toBe(1);
    body.append(document.createTextNode(" More."));
    await flush();
    expect(descendantSearches()).toBe(2);
    expect(row.querySelector("[data-ws-delivered-anchor]")).toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("never hides an assistant row that quotes the transport prefix with an ellipsis or full payload", async () => {
  const flush = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:assistant:kind:assistant|turn:t1|parent:root|item:i1">
        <div>
          <p>
            Answering a card triggers a synthetic turn starting with{" "}
            <code>{`${prefix}...`}</code>.
          </p>
        </div>
        <div data-ws-post-turn-anchor="">Enhanced response</div>
      </div>
      <div data-timeline-row-id="thr_p:delegation:call_1:child:thr_1:assistant:kind:assistant|turn:t2|parent:root|item:i2">
        <div>
          <p>{`${prefix}\n${JSON.stringify(result)}`}</p>
        </div>
      </div>
    </div>,
  );
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  try {
    await flush();
    expect(
      message.container.querySelector(".ws-delivered-question-row"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-ws-delivered-anchor]"),
    ).toBeNull();
    expect(message.getByText("Enhanced response")).toBeTruthy();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("never hides a user row that quotes the transport prefix in code, a blockquote, or surrounding prose", async () => {
  const flush = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:user-seed:10">
        <div data-markdown-preview="">
          <p>
            Why did <code>{`${prefix}...`}</code> hide the reply?
          </p>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:11">
        <div data-markdown-preview="">
          <pre>
            <code>{`${prefix}\n${JSON.stringify(result)}`}</code>
          </pre>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:12">
        <div data-markdown-preview="">
          <blockquote>
            <p>{`${prefix}...`}</p>
          </blockquote>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:13">
        <div data-markdown-preview="">
          <p>I saw this line:</p>
          <p>{`${prefix}...`}</p>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:14">
        <div data-markdown-preview="">
          <p>{`${prefix}...`}</p>
          <p>Why did my message collapse?</p>
        </div>
      </div>
    </div>,
  );
  const read = vi.fn(async () => []);
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );
  try {
    await flush();
    expect(
      message.container.querySelector(".ws-delivered-question-row"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("unconceals a user-seed row whose exact retained event is plain prose ending in an ellipsis", async () => {
  const read = vi.fn(
    async () =>
      [
        {
          type: "client/turn/requested",
          seq: 88,
          data: {
            input: [{ type: "text", text: `${prefix}...` }],
          },
        },
      ] as unknown as Awaited<
        ReturnType<PluginBrowserBbSdk["threads"]["events"]["list"]>
      >,
  );
  const message = render(
    <div data-timeline-row-id="thr_1:user-seed:88">
      <div data-markdown-preview="">
        <p>{`${prefix}...`}</p>
      </div>
    </div>,
  );
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );
  try {
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        message.container.querySelector(".ws-delivered-question-row"),
      ).toBeNull(),
    );
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-ws-delivered-anchor]"),
    ).toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("still matches a two-paragraph user-seed delivery and a span-wrapped clipped preview", async () => {
  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:user-seed:90">
        <div data-markdown-preview="">
          <p>{prefix}</p>
          <p>{JSON.stringify(result)}</p>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:delivery">
        <div>
          <div>Delivered AskUserQuestion result</div>
          <div>
            <span>{`${prefix}...`}</span>
          </div>
        </div>
      </div>
    </div>,
  );
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: vi.fn(async () => []) } } } },
  );
  try {
    await waitFor(() =>
      expect(
        message.container.querySelector("[data-ws-question-history]"),
      ).not.toBeNull(),
    );
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).not.toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("hydrates compact delivered card messages (including clipped previews) via question_record RPC", async () => {
  const questionRecord: QuestionHistory = {
    id: "card-q-1",
    at: 1700000000000,
    status: "answered",
    payload: {
      questions: [
        {
          id: "q0",
          prompt: "What should we test?",
          shortLabel: "Test",
          multiSelect: false,
          options: [
            { value: "q0o0", label: "Theme", description: "Pick a theme" },
          ],
          allowFreeText: true,
        },
      ],
    },
    result,
  };
  const reviewRecord = {
    kind: "pull-request-review" as const,
    status: "submitted" as const,
    session: "sess-rpc-1",
    pullRequest: {
      repository: "acme/web",
      number: 99,
      headSha: "abcdef1",
    },
    review: {
      event: "COMMENT" as const,
      body: "Good overall.",
      commitId: "abcdef1",
    },
    findings: [
      {
        id: "f-1",
        title: "Missing null check",
        disposition: "blocking" as const,
        decision: "post" as const,
        edited: false,
        path: "src/index.ts",
        line: 12,
        targetKind: "line" as const,
        commentBody: "Guard against null here.",
      },
    ],
  };
  const rpcCall = vi.fn(async (input: unknown) => {
    const { id } = input as { id: string };
    if (id === "card-q-1") return questionRecord;
    if (id === "card-rev-1") return reviewRecord;
    return null;
  });

  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:user-seed:10">
        <div data-markdown-preview="">
          <p>Answered AskUserQuestion (card card-q-1)</p>
          <ul>
            <li>Test: Theme</li>
          </ul>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:delivery-rev">
        <div>
          <span>
            Answered RequestPullRequestReviewApproval (card card-rev-1)…
          </span>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:12">
        <div>
          <p>Answered AskUserQuestion (card fake-missing)</p>
        </div>
      </div>
    </div>,
  );
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { rpc: { question_record: rpcCall } },
  );
  try {
    await waitFor(() => {
      expect(
        message.container.querySelector("[data-ws-question-history]"),
      ).not.toBeNull();
      expect(
        message.container.querySelector("[data-ws-pr-review-history]"),
      ).not.toBeNull();
    });
    expect(message.getByText("What should we test?")).toBeTruthy();
    expect(message.getByText(/Review comments for acme\/web#99/)).toBeTruthy();
    // Expanding shows the finding title hydrated from ws_question.review_history.
    const revToggle = message.container.querySelector<HTMLButtonElement>(
      "[data-ws-pr-review-history] button",
    );
    fireEvent.click(revToggle!);
    expect(message.getByText("Missing null check")).toBeTruthy();
    // Clipped compact card hydrated directly instead of showing an expand stub.
    expect(
      message.queryByText("Expand to view the question and answer"),
    ).toBeNull();
    // Missing/fake card ID was not concealed and its source text stayed visible.
    await waitFor(() =>
      expect(rpcCall).toHaveBeenCalledWith({ id: "fake-missing" }),
    );
    const fakeRow = message.container.querySelector(
      '[data-timeline-row-id="thr_1:user-seed:12"]',
    );
    await waitFor(() =>
      expect(fakeRow?.classList.contains("ws-delivered-question-row")).toBe(
        false,
      ),
    );
    expect(fakeRow?.textContent).toContain("card fake-missing");
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("keeps an expanded delivered receipt open when its content renders prose blocks", async () => {
  const withArtifact: QuestionHistory = {
    id: "card-art-open",
    at: 1700000000000,
    status: "answered",
    payload: {
      questions: [
        {
          id: "q0",
          prompt: "Approve this artifact?",
          shortLabel: "Artifact",
          multiSelect: false,
          artifacts: [
            {
              title: "Draft",
              format: "markdown",
              content: "# Heading\n\nParagraph inside the expanded receipt.",
            },
          ],
          options: [{ value: "q0o0", label: "Approve" }],
          allowFreeText: true,
        },
      ],
    },
    result: {
      questions: [
        {
          question: "Approve this artifact?",
          header: "Artifact",
          artifacts: [
            {
              title: "Draft",
              format: "markdown",
              content: "# Heading\n\nParagraph inside the expanded receipt.",
            },
          ],
          options: [{ label: "Approve" }],
          multiSelect: false,
        },
      ],
      answers: { "Approve this artifact?": "Approve" },
    },
  };
  const rpcCall = vi.fn(async () => withArtifact);
  const message = render(
    <div data-timeline-row-id="thr_1:user-seed:99">
      <div>
        <p>Answered AskUserQuestion (card card-art-open)</p>
        <ul>
          <li>Artifact: Approve</li>
        </ul>
      </div>
    </div>,
  );
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { rpc: { question_record: rpcCall } },
  );
  try {
    await waitFor(() =>
      expect(
        message.container.querySelector("[data-ws-question-history]"),
      ).not.toBeNull(),
    );
    const toggle = message.container.querySelector<HTMLButtonElement>(
      "[data-ws-question-history] button",
    )!;
    fireEvent.click(toggle);
    // Flush MutationObserver + queueMicrotask scan to confirm the expanded
    // receipt's own prose elements do not tear down and remount the card.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(
      message.container
        .querySelector("[data-ws-question-history] button")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(message.getByText("Draft")).toBeTruthy();
  } finally {
    overlay.lifecycle.unmount();
  }
});

type RetainedEvents = Awaited<
  ReturnType<PluginBrowserBbSdk["threads"]["events"]["list"]>
>;

/** One retained `client/turn/requested` event holding `text` as its input. */
function retainedInput(seq: number, text: string) {
  return [
    {
      type: "client/turn/requested",
      seq,
      data: { input: [{ type: "text", text }] },
    },
  ] as unknown as RetainedEvents;
}

/** Whether `element` ever carries `className`, including between scans. */
function watchClass(element: Element, className: string) {
  let seen = false;
  const check = (records: MutationRecord[]) => {
    seen ||=
      element.classList.contains(className) ||
      records.some((record) =>
        record.oldValue?.split(/\s+/).includes(className),
      );
  };
  const observer = new MutationObserver(check);
  observer.observe(element, {
    attributes: true,
    attributeFilter: ["class"],
    attributeOldValue: true,
  });
  return {
    seen() {
      check(observer.takeRecords());
      return seen;
    },
    stop: () => observer.disconnect(),
  };
}

const flushScans = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

it.each([
  ["its exact JSON", `${prefix}\n${JSON.stringify(result)}`],
  ["a collapsed preview", `${prefix}...`],
])(
  "never conceals a parent row holding only a nested row list whose first row is a delivery with %s",
  async (_label, raw) => {
    const message = render(
      <div data-timeline-row-list="top-level">
        <div data-timeline-row-id="thread:turn_1:turn">
          <div data-timeline-row-list="nested">
            <div data-timeline-row-id="thread:delivery">
              <div>{raw}</div>
            </div>
          </div>
        </div>
      </div>,
    );
    const parent = message.container.querySelector<HTMLElement>(
      '[data-timeline-row-id="thread:turn_1:turn"]',
    )!;
    const nested = message.container.querySelector<HTMLElement>(
      '[data-timeline-row-id="thread:delivery"]',
    )!;
    const concealed = watchClass(parent, "ws-delivered-question-row");
    const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
    try {
      await waitFor(() =>
        expect(
          nested.querySelector(
            raw.endsWith("...")
              ? ".ws-delivered-question-preview"
              : "[data-ws-question-history]",
          ),
        ).not.toBeNull(),
      );
      await flushScans();
      expect(nested.classList.contains("ws-delivered-question-row")).toBe(true);
      expect(concealed.seen()).toBe(false);
      expect(
        parent.querySelector(":scope > [data-ws-delivered-anchor]"),
      ).toBeNull();
      expect(
        parent
          .querySelector("[data-timeline-row-list]")
          ?.classList.contains("ws-delivered-question-source"),
      ).toBe(false);
      expect(
        message.container.querySelectorAll("[data-ws-delivered-anchor]"),
      ).toHaveLength(1);
    } finally {
      concealed.stop();
      overlay.lifecycle.unmount();
    }
  },
);

it("releases a parent row when its matched host re-renders as a nested row", async () => {
  const message = render(
    <div data-timeline-row-id="thread:turn_1:turn">
      <div data-timeline-row-list="nested">{`${prefix}...`}</div>
    </div>,
  );
  const parent = message.container.querySelector<HTMLElement>(
    "[data-timeline-row-id]",
  )!;
  const list = parent.querySelector<HTMLElement>("[data-timeline-row-list]")!;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  try {
    await waitFor(() =>
      expect(parent.classList.contains("ws-delivered-question-row")).toBe(true),
    );
    const nested = document.createElement("div");
    nested.dataset.timelineRowId = "thread:delivery";
    const body = document.createElement("div");
    body.textContent = `${prefix}...`;
    nested.append(body);
    list.replaceChildren(nested);

    await waitFor(() =>
      expect(nested.classList.contains("ws-delivered-question-row")).toBe(true),
    );
    expect(parent.classList.contains("ws-delivered-question-row")).toBe(false);
    expect(list.classList.contains("ws-delivered-question-source")).toBe(false);
    expect(
      parent.querySelector(":scope > [data-ws-delivered-anchor]"),
    ).toBeNull();
    expect(
      nested.querySelector(".ws-delivered-question-preview"),
    ).not.toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

const prReviewResult = {
  kind: "pull-request-review",
  session: "sess-delivered-1",
  outcome: "submit",
  pullRequest: { repository: "acme/web", number: 99, headSha: "abcdef1" },
  findings: [],
  review: { event: "COMMENT", body: "Good overall.", commitId: "abcdef1" },
  instruction: "Post the approved review.",
};
const reviewTriageResult = {
  kind: "review-triage",
  session: "triage-delivered-1",
  outcome: "confirm",
  title: "Triage review comments",
  items: [],
  counts: { fix: 0, reply: 0, resolve: 0, defer: 0, skip: 0, discuss: 0 },
  instruction: "Apply the confirmed decisions.",
};
const blankLinePrefixes = [
  [
    "pull request review",
    DELIVERED_PR_REVIEW_PREFIX,
    prReviewResult,
    "[data-ws-pr-review-history]",
  ],
  [
    "review triage",
    DELIVERED_REVIEW_TRIAGE_PREFIX,
    reviewTriageResult,
    "[data-ws-review-triage-history]",
  ],
] as const;

it.each(blankLinePrefixes)(
  "reads a delivered %s whether or not its text kept the blank line after the prefix",
  (_label, lead, delivered) => {
    const firstLine = lead.trimEnd();
    expect(lead).not.toBe(firstLine);
    const exact = deliveredCardRecord(`${lead}${JSON.stringify(delivered)}`);
    expect(exact).toMatchObject({
      kind: delivered.kind,
      session: delivered.session,
    });
    for (const text of [
      `${firstLine}${JSON.stringify(delivered)}`,
      `${firstLine}\n${JSON.stringify(delivered, null, 2)}`,
    ])
      expect(deliveredCardRecord(text)).toMatchObject({
        kind: delivered.kind,
        session: delivered.session,
      });
    expect(deliveredCardRecord(firstLine)).toBeNull();
    expect(deliveredCardRecord(`${firstLine}...`)).toBeNull();
    expect(deliveredCardRecord(`${firstLine}{invalid`)).toBeNull();
    expect(deliveredCardRecord(`${firstLine}{}`)).toBeNull();
  },
);

it.each(blankLinePrefixes)(
  "matches a delivered %s as a collapsed preview and as a full card",
  async (_label, lead, delivered, card) => {
    const firstLine = lead.trimEnd();
    const read = vi.fn(async () =>
      retainedInput(7, `${lead}${JSON.stringify(delivered, null, 2)}`),
    );
    const message = render(
      <div>
        <div data-timeline-row-id="thr_1:collapsed">
          <div>
            <div>Delivered result</div>
            <div>
              <span>{`${firstLine}...`}</span>
            </div>
          </div>
        </div>
        <div data-timeline-row-id="thr_1:markdown">
          <div data-markdown-preview="">
            <p>{firstLine}</p>
            <p>{JSON.stringify(delivered)}</p>
          </div>
        </div>
        <div data-timeline-row-id="thr_1:plain">
          <div>{`${lead}${JSON.stringify(delivered, null, 2)}`}</div>
        </div>
        <div data-timeline-row-id="thr_1:user-seed:7">
          <div>
            <span>{`${firstLine}...`}</span>
          </div>
        </div>
      </div>,
    );
    const row = (id: string) =>
      message.container.querySelector<HTMLElement>(
        `[data-timeline-row-id="thr_1:${id}"]`,
      )!;
    const overlay = renderSlot(
      { component: DeliveredQuestionCards },
      {},
      { sdk: { threads: { events: { list: read } } } },
    );
    try {
      await waitFor(() => {
        expect(
          row("collapsed").querySelector(".ws-delivered-question-preview"),
        ).not.toBeNull();
        for (const id of ["markdown", "plain", "user-seed:7"])
          expect(row(id).querySelector(card)).not.toBeNull();
      });
      expect(row("collapsed").querySelector(card)).toBeNull();
      for (const id of ["collapsed", "markdown", "plain", "user-seed:7"])
        expect(row(id).classList.contains("ws-delivered-question-row")).toBe(
          true,
        );
      expect(read).toHaveBeenCalledOnce();
      expect(
        message.container.querySelectorAll(".ws-delivered-question-preview"),
      ).toHaveLength(1);
    } finally {
      overlay.lifecycle.unmount();
    }
  },
);

it("never hides a message that quotes the transport prefix in a bulleted or numbered list", async () => {
  const quote = `${prefix}...`;
  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:user-seed:20">
        <div data-markdown-preview="">
          <ul>
            <li>{quote}</li>
          </ul>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:user-seed:21">
        <div data-markdown-preview="">
          <ol>
            <li>
              <p>{quote}</p>
            </li>
          </ol>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:provider-input:item_1">
        <div data-markdown-preview="">
          <ul>
            <li>{quote}</li>
            <li>{`${recoveredPrefix}...`}</li>
          </ul>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:provider-input:item_2">
        <div data-markdown-preview="">
          <ol>
            <li>{`${DELIVERED_PR_REVIEW_PREFIX.trimEnd()}...`}</li>
          </ol>
        </div>
      </div>
    </div>,
  );
  const rows = [
    ...message.container.querySelectorAll<HTMLElement>(
      "[data-timeline-row-id]",
    ),
  ];
  const watches = rows.map((row) =>
    watchClass(row, "ws-delivered-question-row"),
  );
  const read = vi.fn(async () => {
    throw new Error("Events unavailable");
  });
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );
  try {
    await flushScans();
    await flushScans();
    expect(watches.map((watch) => watch.seen())).toEqual(rows.map(() => false));
    expect(read).not.toHaveBeenCalled();
    expect(
      message.container.querySelector("[data-ws-delivered-anchor]"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-source"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeNull();
  } finally {
    for (const watch of watches) watch.stop();
    overlay.lifecycle.unmount();
  }
});

it.each(["rejects", "returns no events"])(
  "keeps a retained row showing only a clipped prefix visible when its event lookup %s",
  async (mode) => {
    const read = vi.fn(async () => {
      if (mode === "rejects") throw new Error("Events unavailable");
      return [];
    });
    const message = render(
      <div data-timeline-row-id="thr_1:user-seed:30">
        <div data-markdown-preview="">
          <p>{`${prefix}...`}</p>
        </div>
      </div>,
    );
    const row = message.container.querySelector<HTMLElement>(
      "[data-timeline-row-id]",
    )!;
    const concealed = watchClass(row, "ws-delivered-question-row");
    const overlay = renderSlot(
      { component: DeliveredQuestionCards },
      {},
      { sdk: { threads: { events: { list: read } } } },
    );
    try {
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      await flushScans();
      expect(concealed.seen()).toBe(false);
      expect(row.querySelector(".ws-delivered-question-source")).toBeNull();
      expect(
        message.queryByText("Expand to view the question and answer"),
      ).toBeNull();
      expect(message.getByText(`${prefix}...`)).toBeTruthy();
    } finally {
      concealed.stop();
      overlay.lifecycle.unmount();
    }
  },
);

it("shows a retained row's card without first hiding it behind the expansion hint", async () => {
  let deliver!: (events: RetainedEvents) => void;
  const read = vi.fn(
    () => new Promise<RetainedEvents>((resolve) => (deliver = resolve)),
  );
  const message = render(
    <div data-timeline-row-id="thr_1:user-seed:31">
      <div>{`${prefix}...`}</div>
    </div>,
  );
  const row = message.container.querySelector<HTMLElement>(
    "[data-timeline-row-id]",
  )!;
  const overlay = renderSlot(
    { component: DeliveredQuestionCards },
    {},
    { sdk: { threads: { events: { list: read } } } },
  );
  try {
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    await flushScans();
    expect(row.classList.contains("ws-delivered-question-row")).toBe(false);
    expect(row.querySelector(".ws-delivered-question-preview")).toBeNull();

    deliver(retainedInput(31, `${prefix}\n${JSON.stringify(result)}`));
    await waitFor(() =>
      expect(row.querySelector("[data-ws-question-history]")).not.toBeNull(),
    );
    expect(row.classList.contains("ws-delivered-question-row")).toBe(true);
    expect(row.querySelector(".ws-delivered-question-preview")).toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});

it("never hides a BB reasoning or operation row that quotes the transport prefix", async () => {
  const message = render(
    <div>
      <div data-timeline-row-id="thr_1:op:reasoning:item_1">
        <div>Thought for 4s</div>
        <div>
          <div data-markdown-preview="">
            <p>{`${prefix}...`}</p>
          </div>
        </div>
      </div>
      <div data-timeline-row-id="thr_p:delegation:call_1:child:thr_1:op:reasoning:item_2">
        <div data-markdown-preview="">
          <p>{`${prefix}\n${JSON.stringify(result)}`}</p>
        </div>
      </div>
      <div data-timeline-row-id="thr_1:op:provider-unhandled:12">
        <div>{`${recoveredPrefix}...`}</div>
      </div>
      <div data-timeline-row-id="thr_1:op:reasoning:item_3">
        <div data-markdown-preview="">
          <p data-test="stream" />
        </div>
      </div>
    </div>,
  );
  const stream = message.container.querySelector('[data-test="stream"]')!;
  const overlay = renderSlot({ component: DeliveredQuestionCards }, {});
  try {
    await flushScans();
    for (const chunk of [prefix, "..."]) {
      stream.append(document.createTextNode(chunk));
      await flushScans();
    }
    expect(
      message.container.querySelector(".ws-delivered-question-row"),
    ).toBeNull();
    expect(
      message.container.querySelector(".ws-delivered-question-preview"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-ws-question-history]"),
    ).toBeNull();
    expect(
      message.container.querySelector("[data-ws-delivered-anchor]"),
    ).toBeNull();
  } finally {
    overlay.lifecycle.unmount();
  }
});
