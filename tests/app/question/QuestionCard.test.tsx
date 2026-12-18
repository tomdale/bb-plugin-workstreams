// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  experimental_useSidebarThreads,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  QuestionAnchor,
  QuestionInteraction,
} from "../../../src/app/question/QuestionCard.tsx";
import { sidebarThread } from "../fixtures.ts";
import { hintText } from "../hints.ts";
import type {
  InteractionPayload,
  InteractionResponse,
} from "../../../src/server/questions/contracts.ts";

const mockUpload = vi.fn(async (args: any) => {
  const clientFile = args.clientFile as File;
  return {
    type: clientFile.type.startsWith("image/")
      ? ("localImage" as const)
      : ("localFile" as const),
    path: `uploaded/${clientFile.name}`,
    name: clientFile.name,
    sizeBytes: clientFile.size,
    mimeType: clientFile.type,
  };
});

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(cleanup);

const singleSelect: InteractionPayload = {
  questions: [
    {
      id: "q0",
      prompt: "Which database should we use?",
      shortLabel: "Database",
      multiSelect: false,
      allowFreeText: true,
      options: [
        {
          value: "q0o0",
          label: "Postgres",
          description: "Relational, needs a server.",
          preview: "CREATE TABLE users (id uuid primary key);",
        },
        {
          value: "q0o1",
          label: "SQLite",
          description: "Embedded, zero setup.",
        },
      ],
    },
  ],
};

function render(
  payload: InteractionPayload,
  handlers: {
    submit?: (value: unknown) => Promise<void>;
    cancel?: () => Promise<void>;
  } = {},
  options: { projectId?: string | null } = {},
) {
  const context =
    options.projectId === null
      ? { threadId: "thr_test" }
      : {
          projectId: options.projectId ?? "project-test",
          threadId: "thr_test",
        };
  return renderSlot(
    { component: QuestionInteraction },
    {
      interaction: {
        id: "pint_test",
        threadId: "thr_test",
        title: "Database",
        payload: payload as never,
        createdAt: 0,
        expiresAt: null,
      },
      submit: handlers.submit ?? (async () => undefined),
      cancel: handlers.cancel ?? (async () => undefined),
    },
    {
      context,
      sdk: { projects: { attachments: { upload: mockUpload } } },
    },
  );
}

/** The banner plus a host send button, which submits the way Enter does. */
function AnchorWithHostSend() {
  const composer = useComposer();
  return (
    <>
      <QuestionAnchor />
      <button
        type="button"
        onClick={() => void composer.submit({ experimental_data: null })}
      >
        Host send
      </button>
    </>
  );
}

function getButtonByText(
  slot: ReturnType<typeof render>,
  text: string,
): HTMLButtonElement {
  const button = slot.getByText(text).closest("button");
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`${text} is not rendered inside a button`);
  }
  return button;
}

describe("question interaction adapter", () => {
  it("restores a durable question and its draft after the native interaction unmounts", async () => {
    sessionStorage.clear();
    const slot = render({
      ...singleSelect,
      durableId: "durable-test",
    } as InteractionPayload);
    fireEvent.click(getButtonByText(slot, "SQLite"));
    slot.lifecycle.unmount();
    const banner = { component: QuestionAnchor };
    const answer = vi.fn(async () => ({ ok: true }));
    const composer = renderSlot(
      banner,
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: {
          question_pending: () => ({
            id: "durable-test",
            turnId: null,
            recoverable: true,
            hidden: false,
            payload: singleSelect,
          }),
          question_answer: answer,
        },
      },
    );
    expect(
      await composer.findByRole("region", {
        name: "Question needs your answer",
      }),
    ).toBeTruthy();
    expect(
      getButtonByText(composer, "SQLite").getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(getButtonByText(composer, "Submit"));
    await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
    expect(answer.mock.calls[0]).toEqual([
      expect.objectContaining({
        id: "durable-test",
        value: { answers: { q0: { selected: ["q0o1"] } } },
      }),
    ]);
    sessionStorage.clear();
  });

  it("dismisses a card without closing its question, and shows it again", async () => {
    sessionStorage.clear();
    let hidden = false;
    const hide = vi.fn(async (input: unknown) => {
      hidden = (input as { hidden: boolean }).hidden;
      return { ok: true } as const;
    });
    const recover = vi.fn(async () => ({ ok: true }) as const);
    const slot = renderSlot(
      { component: QuestionAnchor },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: {
          question_pending: () => ({
            id: "durable-hide",
            recoverable: true,
            hidden,
            payload: singleSelect,
          }),
          question_hide: hide,
          question_recover: recover,
        },
      },
    );
    await slot.findByRole("region", { name: "Question needs your answer" });
    fireEvent.click(getButtonByText(slot, "Dismiss"));
    await vi.waitFor(() =>
      expect(hide).toHaveBeenCalledWith(
        expect.objectContaining({ id: "durable-hide", hidden: true }),
      ),
    );
    // The question stays open: nothing answers or closes it.
    expect(recover).not.toHaveBeenCalled();
    slot.lifecycle.unmount();
    const reopened = renderSlot(
      { component: QuestionAnchor },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: {
          question_pending: () => ({
            id: "durable-hide",
            recoverable: true,
            hidden: true,
            payload: singleSelect,
          }),
          question_hide: hide,
          question_recover: recover,
        },
      },
    );
    fireEvent.click(
      await reopened.findByRole("button", { name: "Show question" }),
    );
    await vi.waitFor(() =>
      expect(hide).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: "durable-hide", hidden: false }),
      ),
    );
    expect(
      reopened.queryByRole("region", { name: "Question needs your answer" }),
    ).toBeNull();
    sessionStorage.clear();
  });

  it("closes a recovered question when the user sends their own message instead", async () => {
    sessionStorage.clear();
    let open: {
      id: string;
      recoverable: boolean;
      payload: InteractionPayload;
    } | null = {
      id: "passed-over",
      recoverable: true,
      payload: singleSelect,
    };
    const recover = vi.fn(async () => {
      open = null;
      return { ok: true } as const;
    });
    const slot = renderSlot(
      { component: AnchorWithHostSend },
      {},
      {
        composer: {
          text: "Use SQLite and move on",
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: { question_pending: () => open, question_recover: recover },
      },
    );
    expect(
      await slot.findByRole("region", { name: "Question needs your answer" }),
    ).toBeTruthy();

    fireEvent.click(slot.getByRole("button", { name: "Host send" }));

    await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
    expect(recover.mock.calls[0]).toEqual([
      {
        threadId: "thr_test",
        id: "passed-over",
        value: null,
        dismiss: true,
      },
    ]);
    await slot.emitRealtime("question:thr_test", {});
    await vi.waitFor(() =>
      expect(
        slot.queryByRole("region", { name: "Question needs your answer" }),
      ).toBeNull(),
    );
    sessionStorage.clear();
  });

  it("leaves a question alone while its own interaction holds the composer", async () => {
    sessionStorage.clear();
    const recover = vi.fn(async () => ({ ok: true }));
    const slot = renderSlot(
      { component: AnchorWithHostSend },
      {},
      {
        composer: {
          text: "Use SQLite and move on",
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        sidebarThreads: {
          threads: [sidebarThread("thr_test", { hasPendingInteraction: true })],
        },
        rpc: {
          question_pending: () => ({
            id: "still-live",
            recoverable: true,
            payload: singleSelect,
          }),
          question_recover: recover,
        },
      },
    );
    fireEvent.click(await slot.findByRole("button", { name: "Host send" }));
    await Promise.resolve();
    expect(recover).not.toHaveBeenCalled();
    sessionStorage.clear();
  });

  it("waits for a dismissed live question to be released before closing it on send", async () => {
    sessionStorage.clear();
    const recover = vi.fn(async () => ({ ok: true }) as const);
    const answer = vi.fn(async () => ({ ok: true }) as const);
    const slot = renderSlot(
      { component: AnchorWithHostSend },
      {},
      {
        composer: {
          text: "Use SQLite and move on",
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: {
          // Dismissed, and its native waiter has not ended yet.
          question_pending: () => ({
            id: "dismissing",
            recoverable: false,
            hidden: true,
            payload: singleSelect,
          }),
          question_recover: recover,
          question_answer: answer,
        },
      },
    );
    await slot.findByRole("button", { name: "Show question" });
    fireEvent.click(slot.getByRole("button", { name: "Host send" }));
    await Promise.resolve();
    expect(recover).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
    sessionStorage.clear();
  });

  it("refreshes a PR approval card into recoverable mode when BB drops the native interaction", async () => {
    sessionStorage.clear();
    let recoverable = false;
    const prPayload = {
      kind: "pull-request-approval" as const,
      pullRequests: [
        {
          id: "pr0",
          action: "update" as const,
          repository: "acme/app",
          head: "fix/status-comment",
          base: "main",
          number: 42,
          title: "Update PR description",
          body: "Updated body.",
          draft: false,
        },
      ],
    };
    const questionPending = vi.fn(() => ({
      id: "pr-reload-1",
      recoverable,
      hidden: false,
      payload: prPayload,
    }));
    let currentThreads = [
      sidebarThread("thr_test", { hasPendingInteraction: true }),
    ];
    function AnchorWithSidebar() {
      experimental_useSidebarThreads().threads = currentThreads;
      return <QuestionAnchor />;
    }
    const slot = renderSlot(
      { component: AnchorWithSidebar },
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        sidebarThreads: { threads: currentThreads },
        rpc: {
          question_pending: questionPending,
          question_recover: vi.fn(async () => ({ ok: true })),
        },
      },
    );
    await vi.waitFor(() => expect(questionPending).toHaveBeenCalledTimes(1));
    expect(
      slot.queryByRole("region", { name: "Pull request needs your approval" }),
    ).toBeNull();

    // Simulate plugin reload: BB clears the native pending interaction and the
    // new plugin generation reports the durable card as recoverable.
    recoverable = true;
    currentThreads = [
      sidebarThread("thr_test", { hasPendingInteraction: false }),
    ];
    slot.rerender(<AnchorWithSidebar />);
    expect(
      await slot.findByRole("region", {
        name: "Pull request needs your approval",
      }),
    ).toBeTruthy();
    expect(questionPending.mock.calls.length).toBeGreaterThanOrEqual(2);
    sessionStorage.clear();
  });

  it("flushes typed free text on unmount before draft debounce", async () => {
    sessionStorage.clear();
    const slot = render({
      ...singleSelect,
      durableId: "unmount-draft-test",
    } as InteractionPayload);
    fireEvent.click(getButtonByText(slot, "Other…"));
    fireEvent.change(slot.getByRole("textbox", { name: "Database answer" }), {
      target: { value: "typed immediately before interruption" },
    });
    slot.lifecycle.unmount();

    const banner = { component: QuestionAnchor };
    const recover = vi.fn(async () => ({ ok: true }));
    const composer = renderSlot(
      banner,
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
        rpc: {
          question_pending: () => ({
            id: "unmount-draft-test",
            recoverable: true,
            payload: singleSelect,
          }),
          question_recover: recover,
        },
      },
    );
    const restored = await composer.findByRole("textbox", {
      name: "Database answer",
    });
    expect((restored as HTMLTextAreaElement).value).toBe(
      "typed immediately before interruption",
    );
    composer.lifecycle.unmount();
    sessionStorage.clear();
  });

  it("keeps each question's displayed draft without rewriting its initial value", () => {
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(
      {
        questions: [
          { ...singleSelect.questions[0]!, options: [] },
          {
            ...singleSelect.questions[0]!,
            id: "q1",
            shortLabel: "Hosting",
            options: [],
          },
        ],
      },
      { submit },
    );
    const first = slot.getByLabelText("Database answer") as HTMLTextAreaElement;
    fireEvent.change(first, { target: { value: "first draft" } });
    expect(first.value).toBe("first draft");
    expect(first.defaultValue).toBe("");

    fireEvent.click(getButtonByText(slot, "Hosting"));
    const second = slot.getByLabelText("Hosting answer") as HTMLTextAreaElement;
    expect(second.value).toBe("");
    fireEvent.change(second, { target: { value: "second draft" } });
    expect(second.defaultValue).toBe("");

    fireEvent.click(getButtonByText(slot, "Database"));
    const restored = slot.getByLabelText(
      "Database answer",
    ) as HTMLTextAreaElement;
    expect(restored.value).toBe("first draft");
    fireEvent.change(restored, { target: { value: "edited draft" } });
    expect(restored.defaultValue).toBe("");
    fireEvent.click(getButtonByText(slot, "Hosting"));
    expect(
      (slot.getByLabelText("Hosting answer") as HTMLTextAreaElement).value,
    ).toBe("second draft");
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: {
        q0: { selected: [], freeText: "edited draft" },
        q1: { selected: [], freeText: "second draft" },
      },
    });
  });

  it("submits the selected option value", () => {
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(singleSelect, { submit });

    expect(slot.getAllByText("Which database should we use?")).toHaveLength(2);
    fireEvent.click(getButtonByText(slot, "SQLite"));
    fireEvent.click(getButtonByText(slot, "Submit"));

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: { q0: { selected: ["q0o1"] } },
    } satisfies InteractionResponse);
  });

  it("offers optional notes once a single-select option is chosen", () => {
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(singleSelect, { submit });

    expect(slot.queryByLabelText("Database notes")).toBeNull();
    fireEvent.click(getButtonByText(slot, "Postgres"));
    const postgres = getButtonByText(slot, "Postgres");
    expect(
      postgres.parentElement!.contains(slot.getByLabelText("Database notes")),
    ).toBe(true);
    const notes = slot.getByLabelText("Database notes") as HTMLTextAreaElement;
    fireEvent.change(notes, {
      target: { value: "  with pgbouncer  " },
    });
    expect(notes.defaultValue).toBe("");
    fireEvent.click(getButtonByText(slot, "SQLite"));
    expect(
      (slot.getByLabelText("Database notes") as HTMLTextAreaElement).value,
    ).toBe("  with pgbouncer  ");
    fireEvent.click(getButtonByText(slot, "Submit"));

    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: { q0: { selected: ["q0o1"], freeText: "with pgbouncer" } },
    } satisfies InteractionResponse);
  });

  it("drops notes when Other becomes the answer and for multi-select", () => {
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(singleSelect, { submit });
    fireEvent.click(getButtonByText(slot, "Postgres"));
    fireEvent.change(slot.getByLabelText("Database notes"), {
      target: { value: "kept for Postgres only" },
    });
    fireEvent.click(getButtonByText(slot, "Other…"));
    expect(slot.queryByLabelText("Database notes")).toBeNull();
    fireEvent.change(slot.getByLabelText("Database answer"), {
      target: { value: "DuckDB" },
    });
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: { q0: { selected: [], freeText: "DuckDB" } },
    });

    cleanup();
    const multi = render({
      questions: [{ ...singleSelect.questions[0]!, multiSelect: true }],
    });
    fireEvent.click(getButtonByText(multi, "Postgres"));
    expect(multi.queryByLabelText("Database notes")).toBeNull();
  });

  it("shows always-visible details before the answer options", () => {
    const details = "- Old title → New title";
    const slot = render({
      questions: [
        {
          ...singleSelect.questions[0]!,
          details,
        },
      ],
    });
    const prompt = slot.getByRole("heading", {
      name: "Which database should we use?",
    });
    const detailsText = slot.getAllByTestId("bb-markdown")[1]!.parentElement!;
    const option = slot.getByText("Postgres");
    expect(
      prompt.compareDocumentPosition(detailsText) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      detailsText.compareDocumentPosition(option) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("restores the line structure of plain-text details for the host renderer", () => {
    const slot = render({
      questions: [
        {
          ...singleSelect.questions[0]!,
          details: "What I found:\n• first\n• second",
        },
      ],
    });
    expect(slot.getAllByTestId("bb-markdown")[1]!.textContent).toBe(
      "What I found:\n\n- first\n- second",
    );
  });

  it("passes heading Markdown to the host renderer and keeps the legend readable", () => {
    const prompt =
      "Can you **retry** `vc login` using [the guide](https://example.com)?";
    const slot = render({
      questions: [{ ...singleSelect.questions[0]!, prompt }],
    });
    const heading = slot.getByRole("heading", { level: 2 });
    expect(
      heading.querySelector('[data-testid="bb-markdown"]')?.textContent,
    ).toBe(prompt);
    expect(slot.container.querySelector("legend")?.textContent).toBe(
      "Can you retry vc login using the guide?",
    );
  });

  it("keeps Markdown syntax out of question tab tooltips", async () => {
    const first = {
      ...singleSelect.questions[0]!,
      prompt: "Can you **retry** `vc login`?",
    };
    const slot = render({
      questions: [first, { ...first, id: "q1", shortLabel: "Hosting" }],
    });
    const tab = getButtonByText(slot, "Database");
    expect(tab.getAttribute("title")).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      expect(await hintText(tab)).toBe("Can you retry vc login?");
    } finally {
      vi.useRealTimers();
    }
  });

  it("debounces draft persistence while typing and saves the latest text", async () => {
    sessionStorage.clear();
    const slot = render({
      ...singleSelect,
      durableId: "debounced-draft-test",
    } as InteractionPayload);
    fireEvent.click(getButtonByText(slot, "Other…"));
    const answer = slot.getByRole("textbox", { name: "Database answer" });
    fireEvent.change(answer, { target: { value: "first" } });
    fireEvent.change(answer, { target: { value: "latest answer" } });

    expect(sessionStorage.length).toBe(0);
    await vi.waitFor(() => {
      const value = sessionStorage.getItem(
        "ws-question-draft:debounced-draft-test",
      );
      expect(value).not.toBeNull();
      expect(JSON.parse(value!).q0.otherText).toBe("latest answer");
    });
    sessionStorage.clear();
  });

  it("renders the question heading in foreground text without a redundant state label", () => {
    const slot = render(singleSelect);
    expect(slot.queryByRole("status")).toBeNull();
    expect(slot.queryByText("Needs your answer")).toBeNull();
    const heading = slot.getByRole("heading", { level: 2 });
    expect(heading.className).toContain("text-foreground");
    expect(heading.className).not.toContain("text-(--ws-needs-input-text)");
  });

  it("uses a tighter height cap unless the current question carries artifacts", () => {
    const plain = render(singleSelect);
    const plainForm = plain.container.querySelector("[tabindex='-1']")!;
    expect(plainForm.className).toContain("max-h-[min(24rem,46dvh)]");
    cleanup();
    const withArtifact = render({
      questions: [
        {
          ...singleSelect.questions[0]!,
          artifacts: [
            { title: "Issue body", format: "text", content: "Details." },
          ],
        },
      ],
    });
    const artifactForm =
      withArtifact.container.querySelector("[tabindex='-1']")!;
    expect(artifactForm.className).toContain("max-h-[min(30rem,56dvh)]");
  });

  it("accepts freeform text in the compact answer field", () => {
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(
      { questions: [{ ...singleSelect.questions[0]!, options: [] }] },
      { submit },
    );
    fireEvent.change(slot.getByLabelText("Database answer"), {
      target: { value: "Use our managed service" },
    });
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: { q0: { selected: [], freeText: "Use our managed service" } },
    });
  });

  it("limits freeform answers and explains disabled attachments without a project", () => {
    const slot = render(
      { questions: [{ ...singleSelect.questions[0]!, options: [] }] },
      {},
      { projectId: null },
    );
    const answer = slot.getByLabelText(
      "Database answer",
    ) as HTMLTextAreaElement;
    expect(answer.maxLength).toBe(4096);
    // The count appears only as the answer nears its limit.
    expect(slot.queryByText("0/4096")).toBeNull();
    fireEvent.change(answer, { target: { value: "x".repeat(3300) } });
    expect(slot.getByText("3300/4096")).toBeTruthy();
    expect(
      slot.getByRole("button", { name: "Attach files or images" }),
    ).toHaveProperty("disabled", true);
    expect(slot.getByText("Attachments need a project.")).toBeTruthy();
  });

  it("pastes images and attaches files from the plus control", async () => {
    mockUpload.mockClear();
    const slot = render({
      questions: [{ ...singleSelect.questions[0]!, options: [] }],
    });
    const input = slot.container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const inputClick = vi.spyOn(input, "click");
    const image = new File(["image"], "screenshot.png", { type: "image/png" });
    fireEvent.click(
      slot.getByRole("button", { name: "Attach files or images" }),
    );
    expect(inputClick).toHaveBeenCalledOnce();
    const user = userEvent.setup();
    await user.upload(input, image);
    await vi.waitFor(() => expect(mockUpload).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(slot.getByText("screenshot.png")).toBeTruthy(),
    );
    const answer = slot.getByRole("textbox", { name: "Database answer" });
    answer.focus();
    const clipboard = {
      files: [image],
      types: ["Files"],
      getData: () => "",
      items: [{ kind: "file", type: image.type, getAsFile: () => image }],
    };
    await user.paste(clipboard as never);
    await vi.waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(slot.getAllByText("screenshot.png")).toHaveLength(2),
    );
    expect(
      slot.getByRole("button", { name: "Attach files or images" }),
    ).toBeTruthy();
    expect(
      slot.container.querySelector("[data-testid='bb-new-thread-composer']"),
    ).toBeNull();
  });

  it("keeps Submit pending after a successful response until the interaction closes", async () => {
    let resolveSubmit!: () => void;
    const submit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    const slot = render(singleSelect, { submit });
    fireEvent.click(getButtonByText(slot, "SQLite"));
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect(getButtonByText(slot, "Submitting…").disabled).toBe(true);
    resolveSubmit();
    await Promise.resolve();
    expect(getButtonByText(slot, "Submitting…").disabled).toBe(true);
  });

  it("preserves the answer and displays submission failures", async () => {
    const submit = vi.fn(async () => {
      throw new Error("offline");
    });
    const slot = render(singleSelect, { submit });
    fireEvent.click(getButtonByText(slot, "SQLite"));
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect((await slot.findByRole("alert")).textContent).toContain(
      "Couldn't send your answer",
    );
    expect(getButtonByText(slot, "SQLite").getAttribute("aria-checked")).toBe(
      "true",
    );
    fireEvent.click(getButtonByText(slot, "Submit"));
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("dismisses with no open question by cancelling the request", () => {
    const cancel = vi.fn(async () => undefined);
    const slot = render(singleSelect, { cancel });

    fireEvent.click(getButtonByText(slot, "Dismiss"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("offers a Dismiss escape rather than blocking the composer", () => {
    const cancel = vi.fn(async () => undefined);
    const slot = renderSlot(
      { component: QuestionInteraction },
      {
        interaction: {
          id: "pint_test",
          threadId: "thr_test",
          title: "Database",
          payload: { questions: "not an array" } as never,
          createdAt: 0,
          expiresAt: null,
        },
        submit: async () => undefined,
        cancel,
      },
    );

    expect(
      slot.getByText("This question could not be displayed."),
    ).toBeTruthy();
    fireEvent.click(getButtonByText(slot, "Dismiss"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("portals each legacy question only to a live anchor in its own pane", async () => {
    const panes = [
      document.createElement("div"),
      document.createElement("div"),
    ];
    const slots = panes.map((pane) => {
      pane.setAttribute("data-thread-window", "");
      document.body.append(pane);
      const composer = renderSlot(
        { component: QuestionAnchor },
        {},
        {
          composer: {
            scope: {
              kind: "thread",
              projectId: "proj_1",
              environmentId: null,
              threadId: "thr_test",
            },
          },
        },
      );
      pane.append(composer.container);
      const question = render(singleSelect);
      pane.append(question.container);
      return { composer, question };
    });
    const check = (i: number, portaled: boolean) => {
      const { composer, question } = slots[i]!;
      expect(
        !!composer.container.querySelector("[data-ws-question-card]"),
      ).toBe(portaled);
      expect(!!question.container.querySelector(".ws-question-portaled")).toBe(
        portaled,
      );
      expect(!!question.container.querySelector('[role="radio"]')).toBe(
        !portaled,
      );
    };
    await vi.waitFor(() => {
      check(0, true);
      check(1, true);
    });
    slots[1]!.composer.container.remove();
    await vi.waitFor(() => {
      check(0, true);
      check(1, false);
    });
    slots[1]!.composer.unmount();
    check(0, true);
  });

  it("draws the card in the composer banner and leaves the shell a marker", async () => {
    const banner = { component: QuestionAnchor };
    const composer = renderSlot(
      banner,
      {},
      {
        composer: {
          scope: {
            kind: "thread",
            projectId: "proj_1",
            environmentId: null,
            threadId: "thr_test",
          },
        },
      },
    );
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(singleSelect, { submit });

    const card = await vi.waitFor(() => {
      const found = composer.container.querySelector("[data-ws-question-card]");
      if (!found) throw new Error("card not portaled");
      return found;
    });
    expect(card.textContent).toContain("Which database should we use?");
    expect(slot.container.querySelector(".ws-question-portaled")).toBeTruthy();
    fireEvent.click(getButtonByText(composer, "SQLite"));
    fireEvent.click(getButtonByText(composer, "Submit"));
    expect(submit.mock.calls[0]?.[0]).toEqual({
      answers: { q0: { selected: ["q0o1"] } },
    });
  });
  it("exposes single-select options as one radio group with a single tab stop", () => {
    const slot = render(singleSelect);
    const group = slot.getByRole("radiogroup");
    const rows = Array.from(group.querySelectorAll('[role="radio"]'));
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Postgres"),
      expect.stringContaining("SQLite"),
      expect.stringContaining("Other…"),
    ]);
    expect(rows.map((row) => row.getAttribute("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
    ]);
    fireEvent.click(getButtonByText(slot, "SQLite"));
    expect(rows.map((row) => row.getAttribute("tabindex"))).toEqual([
      "-1",
      "0",
      "-1",
    ]);
  });

  it("moves the choice with the arrow keys, wrapping around", () => {
    const slot = render(singleSelect);
    const postgres = getButtonByText(slot, "Postgres");
    postgres.focus();
    fireEvent.keyDown(postgres, { key: "ArrowDown" });
    expect(getButtonByText(slot, "SQLite").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(getButtonByText(slot, "SQLite"));
    fireEvent.keyDown(getButtonByText(slot, "SQLite"), { key: "ArrowUp" });
    fireEvent.keyDown(getButtonByText(slot, "Postgres"), { key: "ArrowUp" });
    expect(getButtonByText(slot, "Other…").getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("exposes multi-select options as checkboxes that are all tabbable", () => {
    const slot = render({
      questions: [{ ...singleSelect.questions[0]!, multiSelect: true }],
    });
    const rows = slot.getAllByRole("checkbox");
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.getAttribute("tabindex") === "0")).toBe(
      true,
    );
  });

  it("shows number hints and binds the digit keys where BB hosts none", () => {
    const slot = render(singleSelect);
    expect(
      Array.from(slot.container.querySelectorAll("kbd")).map(
        (hint) => hint.textContent,
      ),
    ).toEqual(["1", "2", "3"]);
    const postgres = getButtonByText(slot, "Postgres");
    fireEvent.keyDown(postgres, { key: "2" });
    expect(getButtonByText(slot, "SQLite").getAttribute("aria-checked")).toBe(
      "true",
    );
    fireEvent.keyDown(postgres, { key: "3" });
    expect(getButtonByText(slot, "Other…").getAttribute("aria-checked")).toBe(
      "true",
    );
    fireEvent.keyDown(postgres, { key: "9" });
    expect(getButtonByText(slot, "Other…").getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("leaves digits to the answer field", () => {
    const slot = render(singleSelect);
    fireEvent.click(getButtonByText(slot, "Other…"));
    const answer = slot.getByRole("textbox", { name: "Database answer" });
    fireEvent.keyDown(answer, { key: "1" });
    expect(getButtonByText(slot, "Postgres").getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(getButtonByText(slot, "Other…").getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("shows a failed submit in the footer beside the buttons", async () => {
    const submit = vi.fn(async () => {
      throw new Error("offline");
    });
    const slot = render(singleSelect, { submit });
    fireEvent.click(getButtonByText(slot, "SQLite"));
    fireEvent.click(getButtonByText(slot, "Submit"));
    const alert = await slot.findByRole("alert");
    expect(
      alert.parentElement?.contains(getButtonByText(slot, "Dismiss")),
    ).toBe(true);
    expect(alert.parentElement?.contains(getButtonByText(slot, "Submit"))).toBe(
      true,
    );
  });

  it("says what Enter does in the answer field", () => {
    const first = {
      ...singleSelect.questions[0]!,
      options: [],
    };
    const slot = render({
      questions: [
        first,
        { ...first, id: "q1", prompt: "Which host?", shortLabel: "Host" },
      ],
    });
    expect(slot.getByText(/Enter for next/)).toBeTruthy();
    fireEvent.click(getButtonByText(slot, "Host"));
    expect(slot.getByText(/Enter to submit/)).toBeTruthy();
  });

  it("fades the edges of a scroll area with content beyond them", () => {
    const slot = render(singleSelect);
    const scroller =
      slot.container.querySelector<HTMLElement>(".overflow-y-auto")!;
    expect(slot.container.querySelector("[data-ws-question-fade]")).toBeNull();
    const metrics = { scrollTop: 0, clientHeight: 200, scrollHeight: 500 };
    for (const [key, value] of Object.entries(metrics))
      Object.defineProperty(scroller, key, { configurable: true, value });
    fireEvent.scroll(scroller);
    expect(
      slot.container.querySelector("[data-ws-question-fade='bottom']"),
    ).not.toBeNull();
    expect(
      slot.container.querySelector("[data-ws-question-fade='top']"),
    ).toBeNull();
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      value: 300,
    });
    fireEvent.scroll(scroller);
    expect(
      slot.container.querySelector("[data-ws-question-fade='bottom']"),
    ).toBeNull();
    expect(
      slot.container.querySelector("[data-ws-question-fade='top']"),
    ).not.toBeNull();

    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(scroller, "scrollHeight", {
      configurable: true,
      value: 200,
    });
    fireEvent.scroll(scroller);
    expect(slot.container.querySelector("[data-ws-question-fade]")).toBeNull();
  });

  it("does not read scroll geometry on each freeform edit", () => {
    const slot = render({
      questions: [{ ...singleSelect.questions[0]!, options: [] }],
    });
    const scroller =
      slot.container.querySelector<HTMLElement>(".overflow-y-auto")!;
    const reads = { scrollTop: 0, clientHeight: 0, scrollHeight: 0 };
    for (const key of Object.keys(reads) as (keyof typeof reads)[]) {
      Object.defineProperty(scroller, key, {
        configurable: true,
        get: () => {
          reads[key] += 1;
          return 0;
        },
      });
    }
    const answer = slot.getByRole("textbox", { name: "Database answer" });
    for (let index = 1; index <= 60; index++) {
      fireEvent.change(answer, { target: { value: "x".repeat(index) } });
    }
    expect(reads).toEqual({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 });
  });

  it("keeps Enter for a newline on a phone's soft keyboard", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    const submit = vi.fn(async (_value: unknown) => undefined);
    const slot = render(
      { questions: [{ ...singleSelect.questions[0]!, options: [] }] },
      { submit },
    );
    const answer = slot.getByRole("textbox", { name: "Database answer" });
    fireEvent.change(answer, { target: { value: "SQLite" } });
    fireEvent.keyDown(answer, { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    expect(slot.queryByText(/Shift\+Enter/)).toBeNull();
  });
  describe("question navigation", () => {
    const second = {
      id: "q1",
      prompt: "Which host?",
      shortLabel: "Hosting",
      multiSelect: false,
      allowFreeText: true,
      options: [
        { value: "q1o0", label: "Vercel", description: "Managed." },
        { value: "q1o1", label: "Fly", description: "Machines." },
      ],
    };
    const two = { questions: [singleSelect.questions[0]!, second] };
    const mockMedia = (matches: boolean) =>
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn((query: string) => ({
          matches,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });

    it("shows every label as underline tabs and moves between questions", () => {
      const slot = render(two);
      expect(
        getButtonByText(slot, "Database").getAttribute("aria-current"),
      ).toBe("step");
      expect(
        getButtonByText(slot, "Hosting").getAttribute("aria-current"),
      ).toBe(null);
      expect(slot.queryByText("1 of 2")).toBeNull();
      fireEvent.click(getButtonByText(slot, "Hosting"));
      expect(
        getButtonByText(slot, "Hosting").getAttribute("aria-current"),
      ).toBe("step");
      expect(slot.getByText("Vercel")).toBeTruthy();
    });

    it("announces which tabs are answered", () => {
      const slot = render(two);
      fireEvent.click(getButtonByText(slot, "SQLite"));
      expect(getButtonByText(slot, "Database").textContent).toContain(
        ", answered",
      );
      expect(getButtonByText(slot, "Hosting").textContent).not.toContain(
        "answered",
      );
    });

    it("renders @thread references as interactive chips across prompts, details, and options", async () => {
      const submit = vi.fn(async () => undefined);
      const threads = [
        sidebarThread("thr_alpha", { title: "Rollup coordinator" }),
        sidebarThread("thr_beta", { title: "Migration worker" }),
        sidebarThread("thr_gamma", { title: "Audit follow-up" }),
      ];
      const payload: InteractionPayload = {
        questions: [
          {
            id: "q0",
            prompt: "Promote @thread:thr_alpha as the manager?",
            details: [
              "Related threads:",
              "• @thread:thr_beta — active work",
              "",
              "```bash",
              "bb thread show @thread:thr_gamma",
              "```",
            ].join("\n"),
            shortLabel: "Manager",
            multiSelect: false,
            allowFreeText: true,
            options: [
              {
                value: "q0o0",
                label: "Promote @thread:thr_alpha (Recommended)",
                description: "Replaces `@thread:thr_beta` as parent",
              },
              {
                value: "q0o1",
                label: "Start a fresh thread",
                description: "Clean coordinator",
              },
            ],
          },
          {
            id: "q1",
            prompt: "Notify @thread:thr_gamma?",
            shortLabel: "Notify",
            multiSelect: false,
            allowFreeText: true,
            options: [{ value: "q1o0", label: "Yes" }],
          },
        ],
      };
      const slot = renderSlot(
        { component: QuestionInteraction },
        {
          interaction: {
            id: "pint_mentions",
            threadId: "thr_test",
            title: "Manager",
            payload: payload as never,
            createdAt: 0,
            expiresAt: null,
          },
          submit,
          cancel: async () => undefined,
        },
        {
          context: { projectId: "proj_1", threadId: "thr_test" },
          sidebarThreads: {
            status: "ready",
            threads,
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

      // Prompt renders a ThreadChip and legend resolves the thread title.
      const heading = slot.getByRole("heading", { level: 2 });
      const headingChip = heading.querySelector<HTMLAnchorElement>(
        'a.ws-thread-chip[data-doc-thread="thr_alpha"]',
      );
      expect(headingChip).not.toBeNull();
      expect(headingChip?.getAttribute("href")).toBe(
        "/projects/proj_1/threads/thr_alpha",
      );
      expect(headingChip?.textContent).toContain("Rollup coordinator");
      expect(slot.container.querySelector("legend")?.textContent).toBe(
        "Promote Rollup coordinator as the manager?",
      );

      // Details list renders a ThreadChip while fenced code keeps raw @thread text.
      const details = slot.container.querySelector("#q0-details")!;
      const detailsChip = details.querySelector<HTMLAnchorElement>(
        'a.ws-thread-chip[data-doc-thread="thr_beta"]',
      );
      expect(detailsChip?.textContent).toContain("Migration worker");
      expect(
        details.querySelector('a.ws-thread-chip[data-doc-thread="thr_gamma"]'),
      ).toBeNull();
      expect(details.textContent).toContain("bb thread show @thread:thr_gamma");

      // Option label and description render ThreadChips without nesting <a> inside <button>.
      const radios = slot.getAllByRole("radio");
      const firstRadio = radios[0]!;
      const secondRadio = radios[1]!;
      expect(firstRadio.tagName).toBe("DIV");
      expect(secondRadio.tagName).toBe("BUTTON");
      const labelChip = firstRadio.querySelector<HTMLAnchorElement>(
        'a.ws-thread-chip[data-doc-thread="thr_alpha"]',
      );
      const descChip = firstRadio.querySelector<HTMLAnchorElement>(
        'a.ws-thread-chip[data-doc-thread="thr_beta"]',
      );
      expect(labelChip?.closest("button")).toBeNull();
      expect(labelChip?.textContent).toContain("Rollup coordinator");
      expect(descChip?.textContent).toContain("Migration worker");

      // Clicking the chip inside the option navigates without selecting the option.
      fireEvent.click(labelChip!);
      expect(slot.inspection.navigateCalls).toContainEqual({
        method: "openUrl",
        url: "/projects/proj_1/threads/thr_alpha",
      });
      expect(firstRadio.getAttribute("aria-checked")).toBe("false");

      fireEvent.focus(labelChip!);
      const popover = await vi.waitFor(() => {
        const tip = document.querySelector('[role="tooltip"].ws-pr-popover');
        expect(tip).not.toBeNull();
        return tip!;
      });
      fireEvent.click(popover);
      expect(firstRadio.getAttribute("aria-checked")).toBe("false");

      // Pressing Enter while focused on the chip link does not select the option.
      labelChip!.focus();
      fireEvent.keyDown(labelChip!, { key: "Enter" });
      expect(firstRadio.getAttribute("aria-checked")).toBe("false");

      // Clicking the option text outside the chip selects it.
      fireEvent.click(firstRadio);
      expect(firstRadio.getAttribute("aria-checked")).toBe("true");

      // Arrow keys move seamlessly between <div> and <button> radio rows.
      firstRadio.focus();
      fireEvent.keyDown(firstRadio, { key: "ArrowDown" });
      expect(secondRadio.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(secondRadio);
      fireEvent.keyDown(secondRadio, { key: "ArrowUp" });
      expect(firstRadio.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(firstRadio);

      // Space selects the <div> radio directly.
      fireEvent.click(secondRadio);
      expect(firstRadio.getAttribute("aria-checked")).toBe("false");
      firstRadio.focus();
      fireEvent.keyDown(firstRadio, { key: " " });
      expect(firstRadio.getAttribute("aria-checked")).toBe("true");

      // Tab tooltip resolves the thread title instead of showing raw @thread:<id>.
      const notifyTab = getButtonByText(slot, "Notify");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        expect(await hintText(notifyTab)).toBe("Notify Audit follow-up?");
      } finally {
        vi.useRealTimers();
      }
    });

    it("renders bare 10-char BB thread ids as interactive chips in options, details, and markdown artifacts", () => {
      const threads = [
        sidebarThread("thr_aaaa1111bb", { title: "Primary CLI thread" }),
        sidebarThread("thr_bbbb2222cc", { title: "Shipping CLI follow-up" }),
        sidebarThread("thr_cccc3333dd", { title: "Completed review thread" }),
      ];
      const payload: InteractionPayload = {
        questions: [
          {
            id: "q0",
            prompt: "How should we consolidate this cluster?",
            details: "Keep thr_aaaa1111bb as parent.",
            shortLabel: "Cluster",
            multiSelect: false,
            allowFreeText: true,
            artifacts: [
              {
                title: "Consolidation plan",
                format: "markdown",
                content:
                  "## Plan\n\nNest thr_bbbb2222cc under thr_aaaa1111bb and archive @thread:thr_cccc3333dd#msg=12.",
              },
            ],
            options: [
              {
                value: "q0o0",
                label: "Reuse thr_aaaa1111bb + archive 1 (Recommended)",
                description:
                  "Nest thr_bbbb2222cc under thr_aaaa1111bb; archive thr_cccc3333dd",
              },
              {
                value: "q0o1",
                label: "Keep separate",
              },
            ],
          },
        ],
      };
      const slot = renderSlot(
        { component: QuestionInteraction },
        {
          interaction: {
            id: "pint_bare_ids",
            threadId: "thr_test",
            title: "Cluster",
            payload: payload as never,
            createdAt: 0,
            expiresAt: null,
          },
          submit: vi.fn(async () => undefined),
          cancel: async () => undefined,
        },
        {
          context: { projectId: "proj_1", threadId: "thr_test" },
          sidebarThreads: {
            status: "ready",
            threads,
            sections: [],
            projects: [],
          },
        },
      );

      // Details renders bare thr_ id as chip.
      const details = slot.container.querySelector("#q0-details")!;
      expect(
        details.querySelector(
          'a.ws-thread-chip[data-doc-thread="thr_aaaa1111bb"]',
        )?.textContent,
      ).toContain("Primary CLI thread");

      // Markdown artifact renders both bare thr_ ids and #msg= hash links as chips.
      const artifact = slot.container.querySelector(
        '[data-ws-question-artifact="markdown"]',
      )!;
      expect(
        artifact.querySelector(
          'a.ws-thread-chip[data-doc-thread="thr_bbbb2222cc"]',
        )?.textContent,
      ).toContain("Shipping CLI follow-up");
      const hashChip = artifact.querySelector<HTMLAnchorElement>(
        'a.ws-thread-chip[data-doc-thread="thr_cccc3333dd"]',
      );
      expect(hashChip?.getAttribute("href")).toBe(
        "/projects/proj_1/threads/thr_cccc3333dd#msg=12",
      );

      // Option label and description render all bare thr_ ids as chips inside ARIA radio div.
      const firstRadio = slot.getAllByRole("radio")[0]!;
      expect(firstRadio.tagName).toBe("DIV");
      const chips = firstRadio.querySelectorAll("a.ws-thread-chip");
      expect(chips.length).toBe(4);
      expect(
        firstRadio.querySelector(
          'a.ws-thread-chip[data-doc-thread="thr_cccc3333dd"]',
        )?.textContent,
      ).toContain("Completed review thread");
      fireEvent.click(chips[0]!);
      expect(slot.inspection.navigateCalls).toContainEqual({
        method: "openUrl",
        url: "/projects/proj_1/threads/thr_aaaa1111bb",
      });
      expect(firstRadio.getAttribute("aria-checked")).toBe("false");
    });

    it("collapses to dots and the current label in a compact viewport", () => {
      mockMedia(true);
      const slot = render(two);
      const dots = slot
        .getAllByRole("button")
        .filter(
          (button) =>
            button.hasAttribute("aria-label") &&
            /^(Database|Hosting)/.test(button.getAttribute("aria-label")!),
        );
      expect(dots.map((dot) => dot.getAttribute("aria-label"))).toEqual([
        "Database",
        "Hosting",
      ]);
      expect(dots[0]!.getAttribute("aria-current")).toBe("step");
      expect(slot.getByText("1 of 2")).toBeTruthy();
      fireEvent.click(getButtonByText(slot, "SQLite"));
      expect(
        slot.getByRole("button", { name: "Database, answered" }),
      ).toBeTruthy();
      fireEvent.click(slot.getByRole("button", { name: "Hosting" }));
      expect(slot.getByText("2 of 2")).toBeTruthy();
      expect(slot.getByText("Vercel")).toBeTruthy();
    });

    it("submits inline artifact edits alongside the chosen option and resets cleanly", () => {
      const submit = vi.fn(async (_value: unknown) => undefined);
      const payload: InteractionPayload = {
        questions: [
          {
            id: "q0",
            prompt: "How would you like to proceed with this draft?",
            shortLabel: "Draft",
            multiSelect: false,
            allowFreeText: true,
            artifacts: [
              {
                title: "Draft post",
                format: "markdown",
                content: "Original post body.",
              },
            ],
            options: [
              { value: "q0o0", label: "Post now (Recommended)" },
              { value: "q0o1", label: "Hold off" },
            ],
          },
        ],
      };
      const slot = render(payload, { submit });
      fireEvent.click(slot.getByRole("button", { name: "Edit" }));
      const editor = slot.getByLabelText(
        "Edit Draft post",
      ) as HTMLTextAreaElement;

      // Digit keys and Enter stay inside the artifact editor instead of choosing options or submitting.
      fireEvent.keyDown(editor, { key: "1" });
      fireEvent.keyDown(editor, { key: "Enter" });
      expect(submit).not.toHaveBeenCalled();

      // Emptying the artifact disables Submit even after selecting an option.
      fireEvent.click(getButtonByText(slot, "Post now (Recommended)"));
      fireEvent.change(editor, { target: { value: "   " } });
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", true);
      expect(slot.getByRole("alert").textContent).toContain(
        "Artifact cannot be blank",
      );

      // Typing a real tweak (multiple keystrokes, including ref-buffered ones) re-enables Submit.
      fireEvent.change(editor, { target: { value: "Tweaked post" } });
      fireEvent.change(editor, { target: { value: "Tweaked post body." } });
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", false);

      fireEvent.click(getButtonByText(slot, "Submit"));
      expect(submit).toHaveBeenCalledWith({
        answers: {
          q0: {
            selected: ["q0o0"],
            artifactEdits: [{ index: 0, content: "Tweaked post body." }],
          },
        },
      });
    });

    it("omits artifactEdits when reset to original and allows submitting freeform artifact edits alone", () => {
      const submit = vi.fn(async (_value: unknown) => undefined);
      const payload: InteractionPayload = {
        questions: [
          {
            id: "q0",
            prompt: "Adjust the release note if needed.",
            shortLabel: "Release note",
            multiSelect: false,
            allowFreeText: true,
            artifacts: [
              {
                title: "Release note",
                format: "text",
                content: "Initial note.",
              },
            ],
            options: [],
          },
        ],
      };
      const slot = render(payload, { submit });
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", true);

      fireEvent.click(slot.getByRole("button", { name: "Edit" }));
      const editor = slot.getByLabelText("Edit Release note");
      fireEvent.change(editor, { target: { value: "Polished note." } });
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", false);

      // Resetting returns to unedited and disables Submit again.
      fireEvent.click(slot.getByRole("button", { name: "Reset" }));
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", true);

      // Editing again and submitting sends only artifactEdits.
      fireEvent.change(editor, { target: { value: "Polished final note." } });
      fireEvent.click(getButtonByText(slot, "Submit"));
      expect(submit).toHaveBeenCalledWith({
        answers: {
          q0: {
            selected: [],
            artifactEdits: [{ index: 0, content: "Polished final note." }],
          },
        },
      });
    });

    it("disables Submit while an attachment upload is in flight", async () => {
      let resolveUpload!: (attachment: {
        type: "localImage";
        path: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
      }) => void;
      const uploadPromise = new Promise<{
        type: "localImage";
        path: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
      }>((resolve) => {
        resolveUpload = resolve;
      });
      mockUpload.mockImplementationOnce(() => uploadPromise);
      const submit = vi.fn(async (_value: unknown) => undefined);
      const payload: InteractionPayload = {
        questions: [
          {
            id: "q0",
            prompt: "Add any context.",
            shortLabel: "Context",
            multiSelect: false,
            allowFreeText: true,
            options: [],
          },
        ],
      };
      const slot = render(payload, { submit });

      const answer = slot.getByLabelText("Context answer");
      fireEvent.change(answer, { target: { value: "See screenshot" } });
      expect(getButtonByText(slot, "Submit")).toHaveProperty("disabled", false);

      const fileInput =
        slot.container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File(["png"], "shot.png", { type: "image/png" });
      fireEvent.change(fileInput, { target: { files: [file] } });

      const uploadingBtn = getButtonByText(slot, "Uploading…");
      expect(uploadingBtn).toHaveProperty("disabled", true);
      expect(submit).not.toHaveBeenCalled();

      resolveUpload({
        type: "localImage",
        path: "uploaded/shot.png",
        name: "shot.png",
        mimeType: "image/png",
        sizeBytes: 3,
      });

      await waitFor(() =>
        expect(getButtonByText(slot, "Submit")).toHaveProperty(
          "disabled",
          false,
        ),
      );
      fireEvent.click(getButtonByText(slot, "Submit"));
      expect(submit).toHaveBeenCalledWith({
        answers: {
          q0: {
            selected: [],
            freeText: "See screenshot",
            attachments: [
              {
                type: "localImage",
                path: "uploaded/shot.png",
                name: "shot.png",
                projectId: "project-test",
                mimeType: "image/png",
                sizeBytes: 3,
              },
            ],
          },
        },
      });
    });
  });
});
