// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import type {
  ComposerDraftReplacement,
  ComposerDraftSnapshot,
  PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import { FixedClock } from "../../src/app/clock.ts";
import {
  DocumentInteractionsContext,
  DocumentView,
  formatDocumentAge,
  formatDocumentExactTime,
} from "../../src/app/postTurn/DocumentView.tsx";
import { PostTurnDocuments } from "../../src/app/postTurn/PostTurnDocuments.tsx";
import {
  applyDecisionDraft,
  draftThreadComposerReply,
  useRegisterThreadComposer,
  useRegisterThreadPanel,
} from "../../src/app/commit/panel.ts";
import type {
  EnhancedResponseDocument,
  PlanDocument,
} from "../../src/domain/postTurn/document.ts";
import { assistantMessageId } from "../../src/domain/postTurn/message.ts";
import {
  DOCUMENT_VERSION,
  documentText,
} from "../../src/domain/postTurn/document.ts";
import {
  CORRECTION,
  DEPLOYED_CHANGE,
  SETTINGS_PLAN,
} from "../fixtures/postTurn.ts";
import { link, trackedPullRequest } from "./pull-request-fixtures.ts";

import { resetActiveEnhancedResponsesForTest } from "../../src/app/postTurn/activeEnhancedResponses.ts";

afterEach(() => {
  cleanup();
  resetActiveEnhancedResponsesForTest();
  document.body.innerHTML = "";
});

const T1 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t1",
  itemId: "m1",
});
const T2 = assistantMessageId({
  threadId: "thr_a",
  turnId: "t2",
  itemId: "m2",
});
const ORIGINAL = "<p>Presets sync between windows now.</p>";

/** A timeline row as BB draws it: the wrapper, then the message column. */
function row(id: string, parent: HTMLElement = document.body, column = true) {
  const element = document.createElement("div");
  element.dataset.timelineRowId = id;
  if (column) {
    const message = document.createElement("div");
    message.setAttribute("data-message-column", "");
    message.innerHTML = ORIGINAL;
    element.append(message);
  }
  parent.append(element);
  return element;
}

function mount(
  items: () => {
    messageId: string;
    document: unknown;
    createdAt?: number;
    workstream?: {
      name: string;
      color: { hue: number; level: -1 | 0 | 1 } | null;
    } | null;
  }[],
  enabled = () => true,
) {
  const presentations = vi.fn(async ({ threadId }: { threadId: string }) => ({
    enabled: enabled(),
    items:
      threadId === "thr_a"
        ? items().map((item) => ({
            workstream: { name: "Snooze", color: null },
            ...item,
          }))
        : [],
  }));
  const slot = renderSlot(
    { component: PostTurnDocuments },
    {},
    { rpc: { presentations } as never },
  );
  return { slot, presentations };
}
const drawn = (element: ParentNode) =>
  element.querySelectorAll(
    ":scope > [data-ws-post-turn-anchor] [data-ws-document]",
  );

describe("PostTurnDocuments", () => {
  it("restores the original when BB removes the anchor and remounts the document", async () => {
    const target = row(T1);
    const host = target.firstElementChild as HTMLElement;
    host.style.display = "grid";
    const { slot } = mount(() => [{ messageId: T1, document: CORRECTION }]);
    await waitFor(() => expect(host.style.display).toBe("none"));
    const old = target.querySelector("[data-ws-post-turn-anchor]")!;
    old.remove();
    await Promise.resolve();
    expect(host.style.display).toBe("grid");
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    expect(old.isConnected).toBe(false);
    slot.unmount();
    expect(host.style.display).toBe("grid");
  });

  it("restores absorbed rows in the old pane when BB moves the brief row", async () => {
    const panes = [
      document.createElement("div"),
      document.createElement("div"),
    ] as const;
    for (const pane of panes) {
      pane.className = "thread-scrollbar";
      document.body.append(pane);
    }
    const oldAbsorbed = row(T1, panes[0]);
    const target = row(T2, panes[0]);
    const newAbsorbed = row(T1, panes[1]);
    const { slot } = mount(() => [
      { messageId: T2, document: CORRECTION, absorbedMessageIds: [T1] },
    ]);
    await waitFor(() => expect(oldAbsorbed.style.display).toBe("none"));
    const anchor = target.querySelector("[data-ws-post-turn-anchor]")!;
    panes[1].append(target);
    await waitFor(() => expect(newAbsorbed.style.display).toBe("none"));
    expect(oldAbsorbed.style.display).toBe("");
    expect(anchor.isConnected).toBe(false);
    expect(drawn(target)).toHaveLength(1);
    slot.unmount();
    expect(newAbsorbed.style.display).toBe("");
  });
  it("shows working-tree diffs on both copies of the latest stored brief", async () => {
    const panes = [
      document.createElement("div"),
      document.createElement("div"),
    ] as const;
    document.body.append(...panes);
    const current = [row(T2, panes[0]), row(T2, panes[1])];
    const older = row(T1, panes[1]);
    const documentBody = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Updated a file" },
      modules: [
        {
          type: "list",
          items: [{ text: ["Changed ", { file: "src/index.ts" }] }],
        },
      ],
    };
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        sdk: {
          threads: {
            get: async () => ({
              environment: { id: "env_1", path: "/repo", hostId: "host_1" },
            }),
          },
        } as never,
        rpc: {
          presentations: () => ({
            enabled: true,
            items: [
              { messageId: T2, createdAt: 2, document: documentBody },
              { messageId: T1, createdAt: 1, document: documentBody },
            ],
          }),
          files: () => ({
            outcome: "available",
            files: [
              {
                path: "src/index.ts",
                changeKind: "modified",
                additions: 1,
                deletions: 0,
                origin: "tracked",
                loadMode: "auto",
              },
            ],
            initialPatches: [],
          }),
        } as never,
      },
    );
    const toggle = "[data-ws-inline-diff-toggle]";
    await waitFor(() => {
      for (const copy of current)
        expect(copy.querySelector(toggle)).not.toBeNull();
    });
    expect(older.querySelector(toggle)).toBeNull();
    await act(async () => current.forEach((copy) => copy.remove()));
    expect(older.querySelector(toggle)).toBeNull();
    slot.unmount();
  });

  it.each([
    "live",
    "cold",
    "remount",
    "replaced host",
    "failed read",
    "offscreen",
    "hidden",
  ] as const)(
    "checks physical row and snapshot eligibility: %s",
    async (scenario) => {
      let target = row(T1);
      const brief = {
        version: 2,
        kind: "brief",
        verdict: { headline: "Turn finished" },
        lead: "Stored response.",
        modules: [
          {
            type: "list",
            title: "Details",
            items: ["Generated after the reply."],
          },
        ],
      };
      let stored = scenario === "cold",
        enabled = true,
        fail = false;
      const presentations = vi.fn(async () => {
        if (fail) throw new Error("offline");
        return {
          enabled,
          items: stored
            ? [
                {
                  messageId: T1,
                  document: brief,
                  workstream: null,
                  outcome: null,
                },
              ]
            : [],
        };
      });
      const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }));
      const old = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
      Object.defineProperty(Element.prototype, "animate", {
        value: animate,
        configurable: true,
      });
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue(scenario === "hidden" ? "hidden" : "visible");
      const rect = () =>
        new DOMRect(0, scenario === "offscreen" ? 5000 : 20, 300, 80);
      target.getBoundingClientRect = rect;
      try {
        const slot = renderSlot(
          { component: PostTurnDocuments },
          {},
          { rpc: { presentations } as never },
        );
        await act(async () => {});
        if (scenario === "failed read") {
          fail = true;
          await act(async () => {
            await slot.emitRealtime("presentations", { threadId: "thr_a" });
          });
          fail = false;
        }
        stored = true;
        await act(async () => {
          if (scenario === "remount") {
            target.remove();
            target = row(T1);
            target.getBoundingClientRect = rect;
          }
          if (scenario === "replaced host")
            target.firstElementChild!.replaceWith(
              target.firstElementChild!.cloneNode(true),
            );
          await slot.emitRealtime("presentations", { threadId: "thr_a" });
        });
        await waitFor(() =>
          expect(
            target.querySelector("[data-ws-enhanced-response]"),
          ).not.toBeNull(),
        );
        expect(Boolean(target.querySelector('[data-ws-swap="pending"]'))).toBe(
          scenario === "live",
        );
        expect(animate.mock.calls.length > 0).toBe(scenario === "live");
        if (scenario === "cold") {
          brief.verdict.headline = "Updated headline";
          await act(async () => {
            await slot.emitRealtime("presentations", { threadId: "thr_a" });
          });
          expect(target.textContent).toContain("Updated headline");
          expect(animate).not.toHaveBeenCalled();
        }
        if (scenario === "live") {
          enabled = false;
          await act(async () => {
            await slot.emitRealtime("presentationPrefs", {
              prefs: { enabled: false },
            });
          });
          expect(animate.mock.results[0]!.value.cancel).toHaveBeenCalled();
          expect(
            target.querySelector(
              "[data-ws-post-turn-anchor], [data-ws-replaced-original]",
            ),
          ).toBeNull();
        }
      } finally {
        visibility.mockRestore();
        if (old) Object.defineProperty(Element.prototype, "animate", old);
        else Reflect.deleteProperty(Element.prototype, "animate");
      }
    },
  );
  it("draws below the exact row and leaves the original response untouched", async () => {
    const target = row(T1);
    const userRow = row("thr_a:user-seed:4");
    const nested = row(`thr_p:delegation:call_1:child:${T1}`);
    const other = row(T2);
    const { presentations } = mount(() => [
      { messageId: T1, document: DEPLOYED_CHANGE },
    ]);
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    const column = target.querySelector("[data-message-column]")!;
    expect(column.innerHTML).toBe(ORIGINAL);
    expect(
      column.nextElementSibling?.hasAttribute("data-ws-post-turn-anchor"),
    ).toBe(true);
    for (const element of [userRow, nested, other])
      expect(element.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
    expect(target.textContent).toContain("All four local checks passed");
    expect(target.textContent).toContain("1 test skipped");
    // One read for the thread, however many of its rows are on screen.
    expect(presentations).toHaveBeenCalledTimes(1);
  });

  it("draws a thread mention in the document as a thread chip", async () => {
    const target = row(T1);
    mount(() => [
      {
        messageId: T1,
        document: {
          version: 1,
          blocks: [
            {
              type: "paragraph",
              text: [
                "@thread:thr_ahqvgud24k runs ",
                { code: "dormant-path" },
                " and guides ",
                { code: "@thread:thr_worker9" },
              ],
            },
          ],
        },
      },
    ]);
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    const firstChip = target.querySelector<HTMLAnchorElement>(
      'a.ws-thread-chip[data-doc-thread="thr_ahqvgud24k"]',
    );
    const secondChip = target.querySelector<HTMLAnchorElement>(
      'a.ws-thread-chip[data-doc-thread="thr_worker9"]',
    );
    expect(firstChip?.getAttribute("href")).toMatch(
      /\/threads\/thr_ahqvgud24k$/,
    );
    expect(firstChip?.hasAttribute("data-inline")).toBe(true);
    expect(secondChip?.getAttribute("href")).toMatch(/\/threads\/thr_worker9$/);
    expect(secondChip?.hasAttribute("data-inline")).toBe(true);
    expect(target.textContent).not.toContain("@thread:");
    expect(target.textContent).toContain("dormant-path");
  });

  it("draws file links, URL links, commit hashes, rows, and copyable code blocks interactively", async () => {
    const target = row(T1);
    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: T1,
          workstream: { name: "Docs", color: null },
          outcome: null,
          document: {
            version: 1,
            blocks: [
              {
                type: "rows",
                title: "Changes",
                items: [
                  {
                    label: "Spec",
                    text: [
                      "Updated ",
                      { file: "README.md", label: "README.md", line: 10 },
                      " in ",
                      { code: "a1b2c3d4e5" },
                      " and synced ",
                      { url: "https://example.com/spec", label: "Sync spec" },
                      ".",
                    ],
                    detail: "Also see https://example.com/notes and 4d5e6f7.",
                  },
                ],
              },
              {
                type: "links",
                title: "Outputs",
                items: [
                  {
                    label: "Settings preview (dark)",
                    file: "/tmp/storage/settings-dark.png",
                  },
                  {
                    label: "Handbook PDF",
                    file: "/work/repo/docs/guide.pdf",
                  },
                  {
                    label: "Live PR",
                    url: "https://github.com/org/repo/pull/1",
                  },
                ],
              },
              {
                type: "code",
                label: "Check output",
                code: "clean (64 sentences)",
              },
            ],
          },
        },
      ],
    }));
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: { presentations } as never,
        experimental_panel: { openTab: () => true },
        sdk: {
          threads: {
            get: async () => ({
              id: "thr_a",
              environmentId: "env_1",
              environment: {
                id: "env_1",
                path: "/work/repo",
                hostId: "host_1",
              },
            }),
          },
        } as never,
      },
    );
    await waitFor(() =>
      expect(
        target.querySelector("[data-doc-links] a, [data-doc-links] button"),
      ).not.toBeNull(),
    );
    // Commit hashes render shortened as commit chips opening BB's Commit tab.
    const shaButton = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Open commit a1b2c3d4e5"]',
    )!;
    expect(shaButton).not.toBeNull();
    expect(shaButton.classList.contains("ws-sha-chip")).toBe(true);
    expect(shaButton.dataset.docSha).toBe("a1b2c3d4e5");
    expect(shaButton.textContent).toBe("a1b2c3d");
    fireEvent.click(shaButton);
    expect(slot.inspection.experimental_panelCalls).toContainEqual({
      method: "openTab",
      options: {
        tab: {
          id: "commit",
          context: { kind: "thread" },
          availability: "action",
        },
        params: { sha: "a1b2c3d4e5", environmentId: "env_1" },
        title: "a1b2c3d",
      },
    });
    expect(
      target.querySelector('button[aria-label="Open commit 4d5e6f7"]'),
    ).not.toBeNull();

    // URL links (inline, bare, and chip) render as links with exact hrefs.
    expect(
      target.querySelector('a[href="https://example.com/spec"]')?.textContent,
    ).toBe("Sync spec");
    expect(
      target.querySelector('a[href="https://example.com/notes"]'),
    ).not.toBeNull();
    expect(
      target.querySelector('a[href="https://github.com/org/repo/pull/1"]')
        ?.textContent,
    ).toContain("Live PR");

    // File links (workspace-relative, workspace-absolute, and external host) render as interactive links/buttons.
    expect(target.querySelector('[title="README.md"]')).not.toBeNull();
    expect(
      target.querySelector('[title="/tmp/storage/settings-dark.png"]'),
    ).not.toBeNull();
    expect(
      target.querySelector('[title="/work/repo/docs/guide.pdf"]'),
    ).not.toBeNull();

    // Code block copy button writes its code text.
    const codeCopy = target.querySelector<HTMLButtonElement>(
      "[data-doc-code] button",
    )!;
    expect(codeCopy).not.toBeNull();
    fireEvent.click(codeCopy);
    await waitFor(() =>
      expect(slot.inspection.experimental_clipboardWrites).toEqual([
        { text: "clean (64 sentences)" },
      ]),
    );
  });

  it("renders GitHub commit URLs (inline, bare, and links block) as SHA chips", async () => {
    const target = row(T1);
    const commitUrl = "https://github.com/acme/web/commit/e2b460a1b5cd";
    const prCommitUrl = "https://github.com/acme/web/pull/9/commits/4d5e6f7a";
    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: T1,
          workstream: { name: "Docs", color: null },
          outcome: null,
          document: {
            version: 1,
            blocks: [
              {
                type: "rows",
                title: "Commits",
                items: [
                  {
                    label: "Landed",
                    text: [
                      "Merged ",
                      { url: commitUrl, label: "e2b460a" },
                      " and ",
                      { url: prCommitUrl, label: "Follow-up fix" },
                      ".",
                    ],
                    detail: `Bare link ${commitUrl}.`,
                  },
                ],
              },
              {
                type: "links",
                title: "Refs",
                items: [{ label: "Shipped commit", url: commitUrl }],
              },
            ],
          },
        },
      ],
    }));

    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: { presentations } as never,
        experimental_panel: { openTab: () => true },
        sdk: {
          threads: {
            get: async () => ({
              id: "thr_a",
              environmentId: "env_1",
              environment: {
                id: "env_1",
                path: "/work/repo",
                hostId: "host_1",
              },
            }),
          },
        } as never,
      },
    );

    await waitFor(() =>
      expect(target.querySelector("a.ws-sha-chip")).not.toBeNull(),
    );
    const chips = [
      ...target.querySelectorAll<HTMLAnchorElement>("a.ws-sha-chip"),
    ];
    expect(chips).toHaveLength(4);
    expect(chips[0]!.textContent).toBe("e2b460a");
    expect(chips[0]!.getAttribute("href")).toBe(commitUrl);
    expect(chips[1]!.textContent).toBe("4d5e6f7Follow-up fix");
    expect(chips[1]!.getAttribute("href")).toBe(prCommitUrl);
    expect(chips[2]!.textContent).toBe("e2b460a");
    expect(chips[3]!.textContent).toBe("e2b460aShipped commit");

    fireEvent.click(chips[0]!);
    expect(slot.inspection.experimental_panelCalls).toContainEqual({
      method: "openTab",
      options: {
        tab: {
          id: "commit",
          context: { kind: "thread" },
          availability: "action",
        },
        params: { sha: "e2b460a1b5cd", environmentId: "env_1" },
        title: "e2b460a",
      },
    });
  });

  it("draws one copy per pane and never doubles one", async () => {
    const left = document.createElement("section");
    const right = document.createElement("section");
    document.body.append(left, right);
    const a = row(T1, left);
    const b = row(T1, right);
    mount(() => [{ messageId: T1, document: CORRECTION }]);
    await waitFor(() => {
      expect(drawn(a)).toHaveLength(1);
      expect(drawn(b)).toHaveLength(1);
    });
    // A later mutation in the row rescans it without adding another.
    act(() => {
      a.querySelector("[data-message-column]")!.append(
        document.createElement("span"),
      );
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(a.querySelectorAll("[data-ws-post-turn-anchor]")).toHaveLength(1);
    expect(b.querySelectorAll("[data-ws-post-turn-anchor]")).toHaveLength(1);
  });

  it("restores the document when a virtualized row returns, without reading again", async () => {
    const first = row(T1);
    const { presentations } = mount(() => [
      { messageId: T1, document: CORRECTION },
    ]);
    await waitFor(() => expect(drawn(first)).toHaveLength(1));
    act(() => first.remove());
    const returned = row(T1);
    await waitFor(() => expect(drawn(returned)).toHaveLength(1));
    expect(presentations).toHaveBeenCalledTimes(1);
  });

  it("skips a row whose message column is missing", async () => {
    const bare = row(T1, document.body, false);
    mount(() => [{ messageId: T1, document: CORRECTION }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bare.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
  });

  it("draws nothing while the experiment is off, or for an invalid document", async () => {
    const target = row(T1);
    const other = row(T2);
    let on = false;
    const { slot } = mount(
      () => [
        { messageId: T1, document: CORRECTION },
        { messageId: T2, document: { version: 1, blocks: [{ type: "html" }] } },
      ],
      () => on,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(target.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
    on = true;
    await slot.emitRealtime("presentationPrefs", { prefs: { enabled: true } });
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    expect(other.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
    on = false;
    await slot.emitRealtime("presentationPrefs", { prefs: { enabled: false } });
    await waitFor(() =>
      expect(target.querySelector("[data-ws-post-turn-anchor]")).toBeNull(),
    );
  });

  it("draws a document stored after the row appeared", async () => {
    const target = row(T1);
    let items: { messageId: string; document: unknown }[] = [];
    const { slot } = mount(() => items);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(target.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
    items = [{ messageId: T1, document: CORRECTION }];
    await slot.emitRealtime("presentations", { threadId: "thr_a" });
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
  });

  it("ignores a list that was replaced while it loaded", async () => {
    const target = row(T1);
    let on = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const presentations = vi.fn(async () => {
      const enabled = on;
      await gate;
      return {
        enabled,
        items: [{ messageId: T1, workstream: null, document: CORRECTION }],
      };
    });
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );
    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));
    on = false;
    await slot.emitRealtime("presentationPrefs", { prefs: { enabled: false } });
    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(2));
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(target.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
  });

  it("copies the complete text form, folded rows included", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const target = row(T1);
    mount(() => [{ messageId: T1, document: DEPLOYED_CHANGE }]);
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    const copy = [...target.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Copy"),
    )!;
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(documentText(DEPLOYED_CHANGE));
    expect(writeText.mock.calls[0]![0]).toContain(
      "Test suite: passed (2,104 passed, 0 failed, 1 skipped)",
    );
    await waitFor(() => expect(copy.textContent).toContain("Copied"));
  });

  it("removes its anchors when it unmounts", async () => {
    const target = row(T1);
    const { slot } = mount(() => [{ messageId: T1, document: CORRECTION }]);
    await waitFor(() => expect(drawn(target)).toHaveLength(1));
    slot.unmount();
    expect(target.querySelector("[data-ws-post-turn-anchor]")).toBeNull();
    expect(target.querySelector("[data-message-column]")!.innerHTML).toBe(
      ORIGINAL,
    );
  });
});

describe("plan documents", () => {
  type Outcome =
    | { kind: "approved" }
    | { kind: "replied"; message: string }
    | { kind: "superseded" }
    | null;

  /** A plan below T1, with a server that records answers like the plugin's. */
  function mountPlan(
    options: {
      outcome?: Outcome;
      refuse?: string;
      color?: { hue: number; level: number } | null;
      document?: typeof SETTINGS_PLAN;
    } = {},
  ) {
    let outcome: Outcome = options.outcome ?? null;
    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: T1,
          workstream: { name: "Workstreams", color: options.color ?? null },
          document: options.document ?? SETTINGS_PLAN,
          outcome,
        },
      ],
    }));
    const presentation_answer = vi.fn(
      async ({
        answer,
      }: {
        answer: { kind: "approve" } | { kind: "reply"; message: string };
      }) => {
        if (options.refuse) throw new Error(options.refuse);
        outcome =
          answer.kind === "approve"
            ? { kind: "approved" }
            : { kind: "replied", message: answer.message };
        return { outcome };
      },
    );
    const target = row(T1);
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations, presentation_answer } as never },
    );
    return { target, slot, presentations, presentation_answer };
  }
  const plan = (target: HTMLElement) =>
    target.querySelector<HTMLElement>("[data-ws-plan]");
  const approve = (target: HTMLElement) =>
    target.querySelector<HTMLButtonElement>("[data-plan-approve]");
  const replies = (target: HTMLElement) => [
    ...target.querySelectorAll<HTMLButtonElement>("[data-plan-reply]"),
  ];

  it("draws the plan form without the document surface", async () => {
    const { target } = mountPlan();
    await waitFor(() => expect(plan(target)).not.toBeNull());
    const view = plan(target)!;
    expect(view.querySelector("[data-doc-body]")).toBeNull();
    expect(view.querySelector("header")!.textContent).toContain("Plan");
    expect(view.querySelector("h3")!.textContent).toBe(
      "Move settings from JSON to SQLite",
    );
    const steps = [...view.querySelectorAll("ol > li")].map((li) =>
      li.textContent?.trim(),
    );
    expect(steps).toEqual([
      "1Add SQLite storageCreate the ws_setting table, then write settings to SQLite and JSON for one release.",
      "2Switch reads to SQLiteOn the next release's first launch, copy the JSON values into SQLite.",
      "3Keep the JSON fallbackLeave the blob unchanged for two releases, then delete it.",
      "4Remove dual writesDelete the code that writes to both stores.",
    ]);
    const headings = [...view.querySelectorAll("h4")].map((h) => h.textContent);
    expect(headings).toEqual(["Risks", "Notes"]);
    expect(view.querySelectorAll("ul > li")).toHaveLength(2);
    expect(view.textContent).toContain(
      "Versioned JSON: less work, but two windows saving at once could still overwrite each other.",
    );
    expect(approve(target)!.textContent).toBe("Approve");
    expect(approve(target)!.disabled).toBe(false);
    expect(view.textContent).not.toMatch(/approve this/i);
    const group = view.querySelector('[role="group"]')!;
    expect(group.getAttribute("aria-label")).toBe("Suggested replies");
    // The replies sit outside the plan's reading measure.
    expect(group.parentElement).toBe(view);
    expect(replies(target).map((button) => button.textContent)).toEqual(
      SETTINGS_PLAN.plan.replies,
    );
  });

  it("styles the plan masthead, step sequence, and sections with enhanced response typography and workstream accent", async () => {
    const { target } = mountPlan({ color: { hue: 47, level: 0 } });
    await waitFor(() => expect(plan(target)).not.toBeNull());
    const view = plan(target)!;
    expect(view.hasAttribute("data-ws-accented")).toBe(true);
    expect(view.className).toContain("ws-t-body");
    expect(view.querySelector("[data-doc-plan-label]")?.className).toContain(
      "ws-t-eyebrow",
    );
    expect(view.querySelector("[data-doc-plan-label]")?.className).toContain(
      "--ws-accent-eyebrow",
    );
    expect(view.querySelector("h3")?.className).toContain("ws-t-h1");
    expect(view.querySelector("h3")?.className).toContain("--ws-enhanced-ws");
    expect(
      view.querySelector('[data-doc-path="plan.summary"]')?.className,
    ).toContain("ws-t-lead");
    expect(
      view.querySelector('[data-doc-path="plan.summary"]')?.className,
    ).toContain("text-foreground");
    const firstStep = view.querySelector('[data-doc-path="plan.steps[0]"]')!;
    expect(firstStep.querySelector("p.ws-t-h3")?.textContent).toBe(
      "Add SQLite storage",
    );
    expect(firstStep.querySelector("p.ws-t-detail")?.textContent).toContain(
      "ws_setting",
    );
    expect(firstStep.querySelector("p.ws-t-detail")?.className).not.toContain(
      "leading-4",
    );
    expect(firstStep.querySelector("div")?.className).toContain("max-w-[58ch]");
    expect(view.querySelector("h4")?.className).toContain("ws-t-h2");
  });

  it("renders structured paragraph and list blocks inside plan steps", async () => {
    const structuredPlan: PlanDocument = {
      version: DOCUMENT_VERSION,
      plan: {
        title: "Roll out structured plan steps",
        summary: "Break dense phases into paragraphs and sub-lists.",
        steps: [
          {
            title: "Prepare storage",
            detail: "Start with durable writes.\n\nKeep the old reader intact.",
            blocks: [
              {
                type: "list",
                items: [
                  {
                    text: "Create migration",
                    detail: [
                      "Add ",
                      { code: "ws_setting" },
                      " table.\n\nInclude monotonic timestamps.",
                    ],
                  },
                  "Mirror updates for one release",
                ],
              },
              {
                type: "paragraph",
                text: [
                  { bold: "Guardrail:" },
                  " verify backfill ",
                  { italic: "idempotency" },
                  " before switching reads.",
                ],
              },
            ],
          },
          {
            title: "Verify rollout",
            blocks: [
              {
                type: "list",
                ordered: true,
                items: ["Run concurrent writer test", "Check zero lost keys"],
              },
            ],
          },
        ],
      },
    };
    const { target } = mountPlan({ document: structuredPlan });
    await waitFor(() =>
      expect(
        target.querySelector('[data-doc-path="plan.steps[0].blocks[0]"]'),
      ).not.toBeNull(),
    );
    const step0 = target.querySelector('[data-doc-path="plan.steps[0]"]')!;
    expect(
      step0
        .querySelector('[data-doc-path="plan.steps[0].detail"]')
        ?.querySelectorAll("p").length,
    ).toBe(2);
    const list0 = step0.querySelector(
      '[data-doc-path="plan.steps[0].blocks[0]"]',
    )!;
    expect(list0.tagName).toBe("UL");
    const firstItem = list0.querySelector(
      '[data-doc-path="plan.steps[0].blocks[0].items[0]"]',
    )!;
    expect(firstItem.querySelector("span.font-medium")?.textContent).toBe(
      "Create migration",
    );
    expect(firstItem.querySelectorAll("p").length).toBe(2);
    expect(firstItem.querySelector("code")?.textContent).toBe("ws_setting");
    const paraBlock = step0.querySelector(
      '[data-doc-path="plan.steps[0].blocks[1]"]',
    )!;
    expect(paraBlock.querySelector("strong")?.textContent).toBe("Guardrail:");
    expect(paraBlock.querySelector("em")?.textContent).toBe("idempotency");
    const list1 = target.querySelector(
      '[data-doc-path="plan.steps[1].blocks[0]"]',
    )!;
    expect(list1.tagName).toBe("OL");
    expect(list1.querySelectorAll("li").length).toBe(2);
  });

  it("approves through the server and removes the replies", async () => {
    const { target, presentation_answer } = mountPlan();
    await waitFor(() => expect(approve(target)).not.toBeNull());
    fireEvent.click(approve(target)!);
    expect(replies(target)).toHaveLength(0);
    await waitFor(() =>
      expect(target.querySelector("[data-plan-approved]")).not.toBeNull(),
    );
    expect(presentation_answer).toHaveBeenCalledTimes(1);
    expect(presentation_answer.mock.calls[0]![0]).toEqual({
      threadId: "thr_a",
      messageId: T1,
      answer: { kind: "approve" },
    });
    expect(approve(target)).toBeNull();
    expect(replies(target)).toHaveLength(0);
  });

  it.each(SETTINGS_PLAN.plan.replies!.map((reply) => [reply]))(
    "sends %s and hides Approve and suggested replies without a duplicate sent bubble",
    async (reply) => {
      const { target, presentation_answer } = mountPlan();
      await waitFor(() => expect(replies(target)).toHaveLength(4));
      fireEvent.click(replies(target).find((b) => b.textContent === reply)!);
      await waitFor(() =>
        expect(presentation_answer).toHaveBeenCalledWith(
          expect.objectContaining({
            messageId: T1,
            answer: { kind: "reply", message: reply },
          }),
        ),
      );
      expect(target.querySelector("[data-plan-sent]")).toBeNull();
      expect(replies(target)).toHaveLength(0);
      expect(approve(target)).toBeNull();
      expect(presentation_answer).toHaveBeenCalledTimes(1);
    },
  );

  it("renders inline code spans in suggested replies while sending the exact original text", async () => {
    const replyWithCode =
      "Keep `ws_setting` dual-writes for two releases instead.";
    const { target, presentation_answer } = mountPlan({
      document: {
        version: 1,
        plan: {
          ...SETTINGS_PLAN.plan,
          replies: [replyWithCode],
        },
      },
    });
    await waitFor(() => expect(replies(target)).toHaveLength(1));
    const button = replies(target)[0]!;
    expect(button.textContent).toBe(
      "Keep ws_setting dual-writes for two releases instead.",
    );
    expect(button.textContent).not.toContain("`");
    const code = button.querySelector("code");
    expect(code).not.toBeNull();
    expect(code!.textContent).toBe("ws_setting");

    fireEvent.click(button);
    await waitFor(() =>
      expect(presentation_answer).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: T1,
          answer: { kind: "reply", message: replyWithCode },
        }),
      ),
    );
    expect(target.querySelector("[data-plan-sent]")).toBeNull();
    expect(approve(target)).toBeNull();
    expect(replies(target)).toHaveLength(0);
  });

  it("draws a stored outcome after a reload", async () => {
    const replied = mountPlan({
      outcome: { kind: "replied", message: "What if the copy fails?" },
    });
    await waitFor(() => expect(plan(replied.target)).not.toBeNull());
    expect(replied.target.querySelector("[data-plan-sent]")).toBeNull();
    expect(approve(replied.target)).toBeNull();
    expect(replies(replied.target)).toHaveLength(0);
    cleanup();
    document.body.innerHTML = "";
    const passed = mountPlan({ outcome: { kind: "superseded" } });
    await waitFor(() => expect(plan(passed.target)).not.toBeNull());
    expect(approve(passed.target)).toBeNull();
    expect(replies(passed.target)).toHaveLength(0);
    expect(passed.target.querySelector("[data-plan-sent]")).toBeNull();
  });

  it("restores the open plan with the server's reason when it refuses", async () => {
    const { target } = mountPlan({
      refuse: "A newer turn has replaced this plan.",
    });
    await waitFor(() => expect(replies(target)).toHaveLength(4));
    fireEvent.click(replies(target)[1]!);
    await waitFor(() =>
      expect(target.querySelector('[role="alert"]')!.textContent).toBe(
        "A newer turn has replaced this plan.",
      ),
    );
    expect(target.querySelector("[data-plan-sent]")).toBeNull();
    expect(replies(target)).toHaveLength(4);
    expect(approve(target)!.disabled).toBe(false);
  });

  it("copies the plan's text form", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { target } = mountPlan();
    await waitFor(() => expect(plan(target)).not.toBeNull());
    fireEvent.click(
      [...target.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Copy"),
      )!,
    );
    expect(writeText).toHaveBeenCalledWith(documentText(SETTINGS_PLAN));
  });
});

describe("Enhanced response (version 2) and in-place Original toggle", () => {
  it("replaces the original message column in-place and toggles cleanly between Original and Brief", async () => {
    const target = row(T1);
    const column = target.querySelector<HTMLElement>("[data-message-column]")!;
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Diagnosed stale reconnect cache",
      },
      lead: "Fast reconnect returned before clearing cached rows.",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Root causes",
              items: [
                {
                  kind: "bug",
                  summary: "Early return skipped cache reset",
                  sources: [
                    {
                      file: "src/sync/client.ts",
                      label: "client.ts:88",
                      line: 88,
                    },
                  ],
                  detail: "Triggered whenever reconnect finished under 500ms.",
                  action: "Invoke clear() before resolving resume.",
                },
              ],
            },
          ],
        },
        {
          type: "comparison",
          title: "Options",
          columns: ["Approach", "Trade-off"],
          rows: [
            { cells: ["Reset on resume", "Simple, 2ms"], recommended: true },
            { cells: ["TTL expiry", "Leaves stale window"] },
          ],
          note: "Benchmarked locally.",
        },
        {
          type: "excerpt",
          label: "Reconnect log",
          code: "cleared 3 entries",
          source: { file: "src/sync/client.ts", line: 91 },
        },
        {
          type: "caveat",
          tone: "warning",
          title: "Not tested",
          text: "Multi-tab offline recovery.",
        },
        {
          type: "caveat",
          tone: "info",
          title: "Scope note",
          text: "Benchmarked on macOS only; container memory limits remain to check.",
        },
      ],
    };
    const { slot } = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    // Original column stays untouched in DOM but hidden while Brief is active.
    expect(column.innerHTML).toBe(ORIGINAL);
    expect(column.hasAttribute("data-ws-replaced-original")).toBe(true);
    expect(column.style.display).toBe("none");

    // All brief modules render cleanly.
    expect(target.querySelector("[data-doc-lead]")?.textContent).toContain(
      "Fast reconnect returned",
    );
    expect(target.querySelector("[data-doc-findings]")?.textContent).toContain(
      "Early return skipped cache reset",
    );
    expect(
      target.querySelector("[data-doc-comparison] tr[data-recommended]"),
    ).not.toBeNull();
    expect(target.querySelector("[data-doc-excerpt]")?.textContent).toContain(
      "cleared 3 entries",
    );
    const warningCaveat = target.querySelector('[data-doc-caveat="warning"]');
    expect(warningCaveat?.textContent).toContain("Multi-tab offline recovery");
    expect(warningCaveat?.hasAttribute("data-enhanced-boxed")).toBe(true);
    expect(warningCaveat?.className).toContain(
      "border-(--ws-needs-input-border)",
    );
    expect(warningCaveat?.className).toContain("bg-(--ws-needs-input-surface)");

    const infoCaveat = target.querySelector('[data-doc-caveat="info"]');
    expect(infoCaveat?.textContent).toBe(
      "Scope note. Benchmarked on macOS only; container memory limits remain to check.",
    );
    expect(infoCaveat?.querySelector("svg")).toBeNull();
    expect(infoCaveat?.hasAttribute("data-enhanced-boxed")).toBe(false);
    expect(infoCaveat?.className).toContain("text-muted-foreground");
    expect(infoCaveat?.className).not.toContain("border");
    expect(infoCaveat?.className).not.toContain("bg-(--ws-");

    // Brief body uses Stack gap="module" and PostTurnDocuments separates the
    // brief from Show agent response via Stack gap="block".
    const enhancedResponseBody = target.querySelector(
      "[data-doc-enhanced-body]",
    );
    expect(enhancedResponseBody?.getAttribute("data-ws-stack")).toBe("");
    expect(enhancedResponseBody?.getAttribute("data-gap")).toBe("module");
    const postTurnStack = target.querySelector(
      "[data-ws-post-turn] > [data-ws-stack]",
    );
    expect(postTurnStack?.getAttribute("data-gap")).toBe("block");

    // Brief header omits both Copy and Original buttons; code excerpts keep
    // their own copy button, and a subtle toggle below expands BB's original
    // response directly beneath the brief without hiding it.
    expect(
      target.querySelectorAll("[data-doc-enhanced-header] button"),
    ).toHaveLength(0);
    expect(target.querySelectorAll("[data-doc-excerpt] button")).toHaveLength(
      1,
    );
    expect(
      [...target.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Original",
      ),
    ).toBeUndefined();
    const toggleButton = target.querySelector<HTMLButtonElement>(
      "[data-ws-toggle-original]",
    )!;
    expect(toggleButton.textContent).toContain("Show agent response");
    expect(toggleButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggleButton);
    expect(column.hasAttribute("data-ws-replaced-original")).toBe(false);
    expect(column.hasAttribute("data-ws-expanded-original")).toBe(true);
    expect(column.style.display).toBe("");
    // Brief stays visible above the expanded original column.
    expect(target.querySelector("[data-ws-enhanced-response]")).not.toBeNull();
    expect(
      target.querySelector("[data-ws-post-turn-anchor]")?.nextElementSibling,
    ).toBe(column);
    expect(toggleButton.textContent).toContain("Hide agent response");
    expect(toggleButton.getAttribute("aria-expanded")).toBe("true");

    // Clicking Hide agent response collapses the original column again.
    fireEvent.click(toggleButton);
    expect(column.hasAttribute("data-ws-replaced-original")).toBe(true);
    expect(column.hasAttribute("data-ws-expanded-original")).toBe(false);
    expect(column.style.display).toBe("none");
    expect(target.querySelector("[data-ws-enhanced-response]")).not.toBeNull();

    // Unmounting always restores the original column.
    slot.unmount();
    expect(column.hasAttribute("data-ws-replaced-original")).toBe(false);
    expect(column.hasAttribute("data-ws-expanded-original")).toBe(false);
    expect(column.style.display).toBe("");
  });

  it("keeps CI totals on their PRs without counting PRs as checks or checks as tests", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "CI",
        headline: "The second pull request needs attention",
      },
      lead: "Both builds finished.",
      modules: [
        {
          type: "checks",
          scope: "CI",
          items: [
            {
              name: "Parser",
              result: "passed",
              totals: { passed: 107, failed: 0 },
              detail: "107/107 checks passed.",
            },
            {
              name: "Formatter",
              result: "failed",
              totals: { passed: 111, failed: 2 },
              detail: "111/113 checks passed.",
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-checks]")).not.toBeNull(),
    );
    const checks =
      target.querySelector<HTMLDetailsElement>("[data-doc-checks]")!;
    expect(checks.open).toBe(true);
    expect(checks.querySelector("summary")?.textContent).toBe(
      "CI reported failures",
    );
    expect(checks.textContent).not.toMatch(/2 CI checks|2 tests failed/);
    const rows = checks.querySelectorAll("li");
    expect(rows[0]?.textContent).toContain("107/107 checks passed");
    expect(rows[1]?.textContent).toContain("111/113 checks passed");
  });

  it("renders a borderless Canvas brief with V1 stacked findings, before/after, single-encoding checks, and Discussion collapsed by default", async () => {
    const target = row(T1);
    const canvasEnhancedResponse = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Ready for review",
        headline: "Reconnect clears stale cache entries before resolving",
      },
      lead: "The agent moved cache clearing ahead of reconnect resolution and verified the suite.",
      modules: [
        {
          type: "checks",
          items: [
            {
              name: "tests/sync/client.test.ts",
              result: "failed",
              detail: "Timed out after 3s",
            },
            { name: "Typecheck", result: "passed", detail: "0 errors" },
          ],
        },
        {
          type: "findings",
          sections: [
            {
              title: "Root causes",
              items: [
                {
                  kind: "bug",
                  summary: "Socket resume bypassed cache reset",
                  glance:
                    "Fast reconnects returned before clearing stored state",
                  detail: [
                    "Returned early before calling ",
                    { code: "clear()" },
                    ".",
                  ],
                  action: "Clear cache before resolving resume.",
                  sources: [{ file: "src/sync/client.ts", line: 88 }],
                },
              ],
            },
          ],
        },
        {
          type: "review",
          items: ["1. Verify reconnect traces in staging"],
        },
        {
          type: "discussion",
          paragraphs: [
            "Multi-tab offline recovery uses a separate broadcast channel.",
          ],
        },
      ],
      artifacts: [
        { label: "Reconnect report", url: "https://example.com/report" },
      ],
    };
    mount(() => [{ messageId: T1, document: canvasEnhancedResponse }]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    const enhancedResponseEl = target.querySelector(
      "[data-ws-enhanced-response]",
    )!;
    // Enhanced response renders canvas-native with a top-ruled document header
    // (optional plain dynamic label, headline, lead) and no card chrome or
    // fixed status badge.
    expect(enhancedResponseEl.className).not.toContain("ws-enhanced-card");
    const header = enhancedResponseEl.querySelector(
      "[data-doc-enhanced-header]",
    )!;
    expect(header).not.toBeNull();
    expect(header.className).toContain("ws-enhanced-header");
    expect(header.className).not.toContain("ws-enhanced-header-card");
    expect(header.hasAttribute("data-has-body")).toBe(true);
    expect(header.hasAttribute("data-has-eyebrow")).toBe(true);
    expect(header.querySelector(".ws-enhanced-top-rule")).not.toBeNull();
    expect(header.querySelector(".ws-enhanced-state-dot")).toBeNull();
    expect(header.querySelector("[data-doc-verdict]")).toBeNull();
    expect(header.querySelector("[data-doc-verdict-label]")?.textContent).toBe(
      "Ready for review",
    );
    expect(header.querySelector("[data-doc-headline]")?.textContent).toBe(
      "Reconnect clears stale cache entries before resolving",
    );
    expect(header.querySelector("[data-doc-lead]")?.textContent).toContain(
      "The agent moved cache clearing",
    );
    expect(
      enhancedResponseEl.querySelector("[data-doc-enhanced-body]"),
    ).not.toBeNull();
    expect(header.querySelector("[data-doc-checks]")).toBeNull();
    // Failing checks auto-open with neutral outer border (no redundant red border).
    const checks =
      enhancedResponseEl.querySelector<HTMLDetailsElement>(
        "[data-doc-checks]",
      )!;
    expect(checks.open).toBe(true);
    expect(checks.className).toContain("border-border");
    expect(checks.className).not.toContain("ws-failed-border");
    // V1 stacked finding starts collapsed behind native <details> with summary + glance visible.
    const findingDetails = enhancedResponseEl.querySelector<HTMLDetailsElement>(
      "[data-doc-findings] details",
    )!;
    expect(findingDetails.open).toBe(false);
    expect(findingDetails.querySelector("summary")?.textContent).toContain(
      "Socket resume bypassed cache reset",
    );
    expect(findingDetails.querySelector("summary")?.textContent).toContain(
      "Fast reconnects returned before clearing stored state",
    );
    // Review steps render cleanly without double numbering.
    const reviewText =
      enhancedResponseEl.querySelector("[data-doc-review]")?.textContent;
    expect(reviewText).toContain("Verify reconnect traces in staging");
    expect(reviewText).not.toContain("1. Verify");
    // Discussion MUST be collapsed by default.
    const discussion = enhancedResponseEl.querySelector<HTMLDetailsElement>(
      "[data-doc-discussion]",
    )!;
    expect(discussion).not.toBeNull();
    expect(discussion.open).toBe(false);
    expect(discussion.querySelector("summary")?.textContent).toContain(
      "Discussion",
    );
  });

  it("opens file and URL links inside a brief through the thread surface navigator", async () => {
    const target = row(T1);
    function ThreadSurface({ threadId }: { threadId: string }) {
      useRegisterThreadPanel(threadId);
      return null;
    }
    const surface = renderSlot(
      { component: ThreadSurface },
      { threadId: "thr_a" },
      {
        openFilePreview: () => true,
        openUrl: () => true,
      },
    );
    const presentations = vi.fn(async () => ({
      enabled: true,
      items: [
        {
          messageId: T1,
          workstream: null,
          outcome: null,
          document: {
            version: 2,
            kind: "brief",
            verdict: {
              state: "complete",
              headline: "Listed design round mockups",
            },
            modules: [
              {
                type: "links",
                title: "Design rounds",
                items: [
                  {
                    label: "Round 1 mockup",
                    file: "/tmp/design-rounds/round-1.html",
                  },
                  {
                    label: "README excerpt",
                    file: "README.md",
                    line: 10,
                    endLine: 12,
                  },
                  {
                    label: "Design spec",
                    url: "https://example.com/spec",
                  },
                ],
              },
            ],
          },
        },
      ],
    }));
    const overlay = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        rpc: { presentations } as never,
        openFilePreview: () => false,
        openUrl: () => false,
        sdk: {
          threads: {
            get: async () => ({
              id: "thr_a",
              environmentId: "env_1",
              environment: {
                id: "env_1",
                path: "/work/repo",
                hostId: "host_1",
              },
            }),
          },
        } as never,
      },
    );
    await waitFor(() =>
      expect(
        target.querySelector<HTMLAnchorElement>(
          '[title="/tmp/design-rounds/round-1.html"]',
        ),
      ).not.toBeNull(),
    );

    const hostLink = target.querySelector<HTMLAnchorElement>(
      '[title="/tmp/design-rounds/round-1.html"]',
    )!;
    expect(hostLink.getAttribute("href")).toBeTruthy();
    fireEvent.click(hostLink);

    const workspaceLink = target.querySelector<HTMLAnchorElement>(
      '[title="README.md"]',
    )!;
    expect(workspaceLink.getAttribute("href")).toBeTruthy();
    fireEvent.click(workspaceLink);

    const urlLink = target.querySelector<HTMLAnchorElement>(
      'a[href="https://example.com/spec"]',
    )!;
    fireEvent.click(urlLink);

    expect(surface.inspection.navigateCalls).toEqual([
      {
        method: "experimental_openFilePreview",
        options: {
          target: {
            kind: "host",
            hostId: "host_1",
            path: "/tmp/design-rounds/round-1.html",
          },
          location: null,
        },
      },
      {
        method: "experimental_openFilePreview",
        options: {
          target: {
            kind: "workspace",
            environmentId: "env_1",
            path: "README.md",
          },
          location: { kind: "range", startLine: 10, endLine: 12 },
        },
      },
      {
        method: "openUrl",
        url: "https://example.com/spec",
      },
    ]);
    // Because the thread surface handled each click and prevented default, the
    // overlay's own no-op host was not invoked.
    expect(overlay.inspection.navigateCalls).toEqual([]);
  });

  it("renders syntax-highlighted annotated code, diffs, and quoted prose excerpts", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { state: "complete", headline: "Excerpt modes" },
      modules: [
        {
          type: "excerpt",
          format: "code",
          label: "Early return on fast reconnect",
          language: "ts",
          startLine: 79,
          code: "const elapsed = 5_000;\nreturn client.cache.snapshot();",
          annotations: [
            {
              line: 80,
              tone: "bug",
              text: ["Returns before ", { code: "clear()" }, "."],
            },
          ],
          source: { file: "src/sync/client.ts", line: 79, endLine: 80 },
        },
        {
          type: "excerpt",
          format: "diff",
          label: "Header-only brief card",
          language: "tsx",
          startLine: 1495,
          before: '<section className="ws-enhanced-card">',
          after: "<section>",
          annotations: [
            {
              line: 1495,
              tone: "win",
              text: "Moves card chrome onto the header only.",
            },
          ],
        },
        {
          type: "excerpt",
          format: "quote",
          label: "Draft review comment",
          paragraphs: [
            ["Looks good to merge; keep ", { code: "429" }, " forwarded."],
          ],
          source: {
            url: "https://github.com/org/repo/pull/42",
            label: "org/repo#42",
          },
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-excerpt]").length).toBe(3),
    );

    const codeExcerpt = target.querySelector(
      '[data-doc-excerpt-format="code"]',
    )!;
    expect(codeExcerpt.querySelector('[data-syn="kw"]')?.textContent).toBe(
      "const",
    );
    expect(codeExcerpt.querySelector('[data-syn="num"]')?.textContent).toBe(
      "5_000",
    );
    expect(
      codeExcerpt.querySelector('[data-doc-annotation="bug"]')?.textContent,
    ).toContain("Returns before clear().");

    const diffExcerpt = target.querySelector(
      '[data-doc-excerpt-format="diff"]',
    )!;
    expect(
      diffExcerpt.querySelector('[data-diff-line="remove"]')?.textContent,
    ).toContain("ws-enhanced-card");
    expect(
      diffExcerpt.querySelector('[data-diff-line="add"]')?.textContent,
    ).toContain("<section>");
    expect(
      diffExcerpt.querySelector('[data-doc-annotation="win"]')?.textContent,
    ).toContain("Moves card chrome onto the header only.");

    const quoteExcerpt = target.querySelector(
      '[data-doc-excerpt-format="quote"]',
    )!;
    expect(
      quoteExcerpt.querySelector("[data-doc-excerpt-quote]")?.textContent,
    ).toContain("Looks good to merge; keep 429 forwarded.");
    expect(
      quoteExcerpt.querySelector(
        'a[href="https://github.com/org/repo/pull/42"]',
      ),
    ).not.toBeNull();
  });

  it("renders collapsed excerpts inside a closed details disclosure with diffstats for diff excerpts", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Updated prompt rules" },
      modules: [
        {
          type: "excerpt",
          format: "diff",
          label: "Presentation prompt",
          language: "ts",
          before: "Keep every substantive truth.",
          after: "Preserve concrete specifics.\nNever use vague umbrellas.",
          collapsed: true,
        },
        {
          type: "excerpt",
          format: "diff",
          label: "Expanded diff",
          language: "ts",
          before: "old",
          after: "new",
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-excerpt]").length).toBe(2),
    );
    const collapsed = target.querySelector<HTMLDetailsElement>(
      "details[data-doc-excerpt-collapsed]",
    );
    expect(collapsed).not.toBeNull();
    expect(collapsed?.open).toBe(false);
    const summary = collapsed?.querySelector("summary");
    expect(summary?.textContent).toContain("Presentation prompt");
    expect(summary?.textContent).toContain("+2");
    expect(summary?.textContent).toContain("\u22121");

    // Pressing Escape inside an open collapsed excerpt closes it and returns focus to summary.
    if (collapsed) collapsed.open = true;
    fireEvent.keyDown(collapsed!, { key: "Escape" });
    expect(collapsed?.open).toBe(false);
    expect(document.activeElement).toBe(summary);

    const openDiff = target.querySelector(
      'div[data-doc-excerpt-format="diff"]:not([data-doc-excerpt-collapsed])',
    );
    expect(openDiff).not.toBeNull();
  });

  it("shows a 9-line faded peek with a Show all N lines toggle for long open code excerpts while copying full code", async () => {
    const target = row(T1);
    const longLines = Array.from(
      { length: 24 },
      (_, i) => `export const line_${i + 1} = ${i + 1};`,
    );
    const longCode = longLines.join("\n");
    const shortCode = Array.from(
      { length: 6 },
      (_, i) => `const short_${i + 1} = ${i + 1};`,
    ).join("\n");
    const plainLongCode = Array.from(
      { length: 18 },
      (_, i) => `plain output line ${i + 1}`,
    ).join("\n");

    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Sketched the event router script" },
      modules: [
        {
          type: "excerpt",
          label: "src/sync/event-router.ts",
          language: "ts",
          startLine: 1,
          code: longCode,
          annotations: [
            { line: 2, tone: "info", text: "Visible while peeking" },
            { line: 20, tone: "warning", text: "Hidden until expanded" },
          ],
        },
        {
          type: "excerpt",
          label: "Short customization",
          language: "ts",
          code: shortCode,
        },
        {
          type: "excerpt",
          label: "Plain output",
          code: plainLongCode,
        },
        {
          type: "excerpt",
          label: "Collapsed reference",
          language: "ts",
          code: longCode,
          collapsed: true,
        },
      ],
    };

    const { slot } = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-excerpt]").length).toBe(4),
    );

    const excerpts = target.querySelectorAll("[data-doc-excerpt]");
    const longExcerpt = excerpts[0]!;
    const shortExcerpt = excerpts[1]!;
    const plainExcerpt = excerpts[2]!;
    const collapsedExcerpt = excerpts[3]!;

    // Long open code starts peeking at 9 lines with fade, line count, and toggle button.
    expect(longExcerpt.hasAttribute("data-doc-excerpt-peek")).toBe(true);
    expect(longExcerpt.textContent).toContain("24 lines");
    expect(longExcerpt.textContent).toContain("line_1");
    expect(longExcerpt.textContent).toContain("line_9");
    expect(longExcerpt.textContent).not.toContain("line_10");
    expect(longExcerpt.textContent).toContain("Visible while peeking");
    expect(longExcerpt.textContent).not.toContain("Hidden until expanded");
    expect(longExcerpt.querySelector("[data-doc-excerpt-fade]")).not.toBeNull();

    // Copy copies the full 24-line script even while peeking.
    const copyBtn = longExcerpt.querySelector<HTMLButtonElement>(
      "button:not([data-doc-excerpt-toggle])",
    );
    expect(copyBtn).not.toBeNull();
    fireEvent.click(copyBtn!);
    await waitFor(() =>
      expect(slot.inspection.experimental_clipboardWrites).toEqual([
        { text: longCode },
      ]),
    );

    // Expanding reveals all lines and later annotations, removes the fade, and flips the toggle.
    const toggle = longExcerpt.querySelector<HTMLButtonElement>(
      "[data-doc-excerpt-toggle]",
    );
    expect(toggle?.textContent).toContain("Show all 24 lines");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle!);

    expect(longExcerpt.hasAttribute("data-doc-excerpt-peek")).toBe(false);
    expect(longExcerpt.querySelector("[data-doc-excerpt-fade]")).toBeNull();
    expect(longExcerpt.textContent).toContain("line_24");
    expect(longExcerpt.textContent).toContain("Hidden until expanded");
    expect(toggle?.textContent).toContain("Show fewer lines");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");

    // Clicking again returns to the 9-line peek.
    fireEvent.click(toggle!);
    expect(longExcerpt.hasAttribute("data-doc-excerpt-peek")).toBe(true);
    expect(longExcerpt.textContent).not.toContain("line_10");

    // Short code renders openly without peek or toggle.
    expect(shortExcerpt.hasAttribute("data-doc-excerpt-peek")).toBe(false);
    expect(shortExcerpt.querySelector("[data-doc-excerpt-toggle]")).toBeNull();
    expect(shortExcerpt.textContent).toContain("short_6");

    // Long plain-text code also peeks cleanly and expands.
    expect(plainExcerpt.hasAttribute("data-doc-excerpt-peek")).toBe(true);
    expect(plainExcerpt.textContent).toContain("plain output line 9");
    expect(plainExcerpt.textContent).not.toContain("plain output line 10");
    fireEvent.click(
      plainExcerpt.querySelector<HTMLButtonElement>(
        "[data-doc-excerpt-toggle]",
      )!,
    );
    expect(plainExcerpt.textContent).toContain("plain output line 18");

    // Explicitly collapsed code keeps the closed details disclosure and shows line count.
    expect(collapsedExcerpt.tagName).toBe("DETAILS");
    expect(collapsedExcerpt.querySelector("summary")?.textContent).toContain(
      "24 lines",
    );
  });

  it("preserves single newlines in quote excerpts and copies clean multi-line text", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { state: "review", headline: "Drafted multi-line Slack reply" },
      modules: [
        {
          type: "excerpt",
          format: "quote",
          label: "Draft Slack reply in #ops",
          paragraphs: [
            [
              "Quick status update:\n• Shipped ",
              { code: "retry()" },
              "\n  • Backoff capped at 30s\n• Watching metrics",
            ],
            "Ping me if anything looks off.",
          ],
        },
      ],
    };
    const { slot } = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(
        target.querySelector('[data-doc-excerpt-format="quote"]'),
      ).not.toBeNull(),
    );

    const quoteExcerpt = target.querySelector(
      '[data-doc-excerpt-format="quote"]',
    )!;
    const paragraphs = quoteExcerpt.querySelectorAll(
      "[data-doc-excerpt-quote] p",
    );
    expect(paragraphs).toHaveLength(2);
    for (const p of paragraphs) {
      expect(p.classList.contains("whitespace-pre-wrap")).toBe(true);
    }
    expect(paragraphs[0]!.textContent).toBe(
      "Quick status update:\n• Shipped retry()\n  • Backoff capped at 30s\n• Watching metrics",
    );
    expect(paragraphs[0]!.querySelector("code")?.textContent).toBe("retry()");
    expect(paragraphs[1]!.textContent).toBe("Ping me if anything looks off.");

    const copyButton = quoteExcerpt.querySelector<HTMLButtonElement>("button");
    expect(copyButton).not.toBeNull();
    fireEvent.click(copyButton!);
    await waitFor(() =>
      expect(slot.inspection.experimental_clipboardWrites).toEqual([
        {
          text: [
            "Quick status update:",
            "• Shipped `retry()`",
            "  • Backoff capped at 30s",
            "• Watching metrics",
            "",
            "Ping me if anything looks off.",
          ].join("\n"),
        },
      ]),
    );
  });

  it("renders inline verification images strip with lightbox and error fallback", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { state: "review", headline: "Captured verification shots" },
      modules: [
        {
          type: "images",
          title: "Verification screenshots",
          items: [
            {
              file: "shots/dark.png",
              caption: "Dark desktop",
              alt: "Dark capture",
            },
            {
              file: "shots/light.png",
              caption: "Light desktop",
              alt: "Light capture",
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-images]")).not.toBeNull(),
    );

    const imgs = target.querySelectorAll<HTMLImageElement>(
      "[data-doc-images] img",
    );
    expect(imgs.length).toBe(2);
    expect(imgs[0]!.getAttribute("src")).toContain(
      "/api/v1/plugins/workstreams/http/enhanced-response-image?",
    );
    expect(imgs[0]!.getAttribute("src")).toContain("shots%2Fdark.png");

    // Clicking a thumbnail opens the lightbox; Next switches images; Escape closes it.
    fireEvent.click(imgs[0]!.closest("button")!);
    const dialog = target.querySelector("[data-doc-image-lightbox]")!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Dark desktop");
    const nextBtn = [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === "Next",
    )!;
    fireEvent.click(nextBtn);
    expect(dialog.textContent).toContain("Light desktop");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(target.querySelector("[data-doc-image-lightbox]")).toBeNull();

    // A broken image degrades to a clickable file fallback chip.
    fireEvent.error(imgs[1]!);
    expect(target.querySelectorAll("[data-doc-image-fallback]").length).toBe(1);
  });

  it("portals the media preview into the content pane instead of fixing it to the window", async () => {
    const contentPane = document.createElement("main");
    contentPane.dataset.sidebar = "inset";
    document.body.append(contentPane);
    const target = row(T1, contentPane);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { state: "review", headline: "Captured verification shots" },
      modules: [
        {
          type: "images",
          items: [
            {
              file: "shots/dark.png",
              caption: "Dark desktop",
              alt: "Dark capture",
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-images]")).not.toBeNull(),
    );

    fireEvent.click(target.querySelector("[data-doc-images] button")!);
    const dialog = contentPane.querySelector<HTMLElement>(
      ":scope > [data-doc-image-lightbox]",
    );
    expect(dialog).not.toBeNull();
    expect(target.querySelector("[data-doc-image-lightbox]")).toBeNull();
    expect(dialog!.classList.contains("absolute")).toBe(true);
    expect(dialog!.classList.contains("inset-0")).toBe(true);
    expect(dialog!.classList.contains("fixed")).toBe(false);
    expect(dialog!.hasAttribute("data-bb-portaled-overlay")).toBe(true);
    expect(dialog!.hasAttribute("data-bb-plugin-root")).toBe(true);

    fireEvent.click(dialog!);
    expect(contentPane.querySelector("[data-doc-image-lightbox]")).toBeNull();
  });

  it("applies the enhanced response typography roles without 700 bold or subtle-foreground text", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { label: "Draft ready", headline: "Light display brief title" },
      lead: "Standfirst context using the reading lead role.",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "What worked",
              items: [
                {
                  kind: "win",
                  summary: "Stacked finding lead-in",
                  glance: "Muted detail glance line",
                  detail: ["Uses ", { code: "ws-t-code" }, " inline."],
                },
              ],
            },
          ],
        },
        {
          type: "excerpt",
          format: "diff",
          label: "Compact diff",
          language: "ts",
          before: "const a = 1;",
          after: "const a = 2;",
        },
        {
          type: "discussion",
          paragraphs: ["Comfortable reading body prose."],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    const enhancedResponseEl = target.querySelector(
      "[data-ws-enhanced-response]",
    )!;
    expect(enhancedResponseEl.className).toContain("ws-t-body");
    expect(
      enhancedResponseEl.querySelector("[data-doc-verdict-label]")?.className,
    ).toContain("ws-t-eyebrow");
    expect(
      enhancedResponseEl.querySelector("[data-doc-verdict-label]")?.className,
    ).toContain("--ws-accent-eyebrow");
    expect(
      enhancedResponseEl.querySelector("[data-doc-headline]")?.className,
    ).toContain("ws-t-h1");
    expect(
      enhancedResponseEl.querySelector("[data-doc-lead]")?.className,
    ).toContain("ws-t-lead");
    expect(
      enhancedResponseEl.querySelector("[data-doc-findings] .ws-t-h2")
        ?.className,
    ).toContain("ws-t-h2");
    expect(
      enhancedResponseEl.querySelector("[data-doc-discussion] summary")
        ?.className,
    ).toContain("ws-t-h3");
    expect(
      enhancedResponseEl.querySelector("[data-doc-diff]")?.className,
    ).toContain("ws-t-code-dense");
    expect(enhancedResponseEl.querySelector(".ws-t-micro")).not.toBeNull();
    // Enforce 400/500/600 weight discipline and WCAG AA ink tokens (no bold/700 or subtle-foreground text).
    expect(enhancedResponseEl.innerHTML).not.toContain("font-bold");
    expect(enhancedResponseEl.innerHTML).not.toContain("subtle-foreground");
  });

  it("omits the brief header top row and status badge when verdict.label is absent, even on legacy briefs with verdict.state", async () => {
    const target = row(T1);
    const legacyEnhancedResponse = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "complete",
        headline: "Legacy stored brief starts straight on its headline",
      },
      lead: "No fixed status badge or colored dot appears above the headline.",
      modules: [
        {
          type: "list",
          items: ["Headline sits directly at the top of the header card."],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: legacyEnhancedResponse }]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    const header = target.querySelector("[data-doc-enhanced-header]")!;
    expect(header.querySelector("[data-doc-verdict]")).toBeNull();
    expect(header.querySelector("[data-doc-verdict-label]")).toBeNull();
    expect(header.querySelector(".ws-enhanced-state-dot")).toBeNull();
    expect(header.firstElementChild?.hasAttribute("data-doc-headline")).toBe(
      true,
    );
  });

  it("renders optional leadPoints as a bullet list inside the brief header", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "No blocking issues found on the companion API PR",
      },
      lead: "Reviewing the backend endpoint after approving the frontend PR.",
      leadPoints: [
        [
          "Approved ",
          { url: "https://github.com/acme/web/pull/41", label: "acme/web#41" },
          " earlier in this thread.",
        ],
        ["Two non-blocking fixes remain in ", { code: "src/handler.ts" }, "."],
      ],
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Should-fix items",
              items: [
                {
                  kind: "risk",
                  summary: "Add an explicit read gate on scoped API keys.",
                },
              ],
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-lead-points]")).not.toBeNull(),
    );
    const list = target.querySelector("[data-doc-lead-points]")!;
    expect(list.closest("[data-doc-enhanced-header]")).not.toBeNull();
    const items = list.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain("Approved web#41");
    expect(
      items[0]?.querySelector('[data-doc-pr="acme/web#41"]'),
    ).not.toBeNull();
    expect(items[1]?.textContent).toContain("src/handler.ts");
  });

  it("renders a Slack brief module with avatars, APP badge, grouped messages, mentions, and quotes", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Webhook relay PR misses the shared proxy route",
      },
      lead: "The patch strips cookies on one route and leaves the shared helper exposed.",
      modules: [
        {
          type: "slack",
          channel: "#security-triage",
          channelKind: "channel",
          isThread: true,
          url: "https://example.slack.com/archives/C01/p1796409616000100",
          selfHandles: ["alex"],
          messages: [
            {
              author: "Release Bot",
              bot: true,
              timestamp: "Dec 4, 1:40 PM",
              url: "https://example.slack.com/archives/C01/p1796409616000100",
              text: "CI green on PR #482; assigned @alex and @jordan in #security-triage",
            },
            {
              author: "Release Bot",
              bot: true,
              timestamp: "Dec 4, 1:41 PM",
              text: "> Check `forwardRequest` in [diff](https://example.com/diff)",
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-slack]")).not.toBeNull(),
    );
    const slack = target.querySelector("[data-doc-slack]")!;
    expect(slack.querySelector("[data-slack-mark]")).not.toBeNull();
    expect(slack.textContent).toContain("Thread in #security-triage");
    expect(slack.textContent).toContain("Open in Slack");
    expect(slack.querySelector("[data-slack-app-badge]")?.textContent).toBe(
      "APP",
    );
    expect(slack.querySelector("[data-avatar-tone]")?.textContent).toBe("RB");
    expect(
      slack.querySelector('[data-slack-mention="self"]')?.textContent,
    ).toBe("@alex");
    expect(
      slack.querySelector('[data-slack-mention="other"]')?.textContent,
    ).toBe("@jordan");
    expect(slack.querySelector("[data-slack-channel]")?.textContent).toBe(
      "#security-triage",
    );
    const rows = slack.querySelectorAll("[data-slack-message]");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.hasAttribute("data-slack-grouped")).toBe(false);
    expect(rows[1]?.hasAttribute("data-slack-grouped")).toBe(true);
    // Grouped message omits duplicate author header and avatar.
    expect(rows[1]?.querySelector("[data-slack-author]")).toBeNull();
    expect(rows[1]?.querySelector("blockquote")?.textContent).toContain(
      "forwardRequest",
    );
  });

  it("renders a Slack thread reply divider and keeps the first reply ungrouped from the parent", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Drafted checklist additions for the release sync thread",
      },
      lead: "A reply adding missing release checklist items is ready for review.",
      modules: [
        {
          type: "slack",
          channel: "#release-sync",
          channelKind: "channel",
          isThread: true,
          url: "https://example.slack.com/archives/C01/p1796400100000100?thread_ts=1796400100.000100",
          messages: [
            {
              author: "Maya Chen",
              timestamp: "Dec 4, 4:48 PM",
              text: "Release checklist: confirm migration scripts and update status page.",
            },
            {
              author: "Maya Chen",
              timestamp: "Dec 4, 4:48 PM",
              reply: true,
              text: "Please add any missing items before 5pm.",
            },
            {
              author: "Maya Chen",
              timestamp: "Dec 4, 4:49 PM",
              reply: true,
              text: "Also ping if dates need to shift.",
            },
            {
              author: "Samira Patel",
              timestamp: "Dec 4, 4:50 PM",
              reply: true,
              text: "I can take the status page update.",
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-slack]")).not.toBeNull(),
    );
    const slack = target.querySelector("[data-doc-slack]")!;
    const divider = slack.querySelector("[data-slack-thread-divider]");
    expect(divider?.textContent).toContain("3 replies");

    const rows = slack.querySelectorAll("[data-slack-message]");
    expect(rows).toHaveLength(4);
    // Parent message
    expect(rows[0]?.hasAttribute("data-slack-reply")).toBe(false);
    expect(rows[0]?.hasAttribute("data-slack-grouped")).toBe(false);
    // First reply is by the same author as the parent, yet stays ungrouped below the divider.
    expect(rows[1]?.hasAttribute("data-slack-reply")).toBe(true);
    expect(rows[1]?.hasAttribute("data-slack-grouped")).toBe(false);
    expect(rows[1]?.querySelector("[data-slack-author]")?.textContent).toBe(
      "Maya Chen",
    );
    // Second consecutive reply by the same author on the same day groups cleanly.
    expect(rows[2]?.hasAttribute("data-slack-reply")).toBe(true);
    expect(rows[2]?.hasAttribute("data-slack-grouped")).toBe(true);
    expect(rows[2]?.querySelector("[data-slack-author]")).toBeNull();
    // Third reply by a different author starts a new ungrouped row.
    expect(rows[3]?.hasAttribute("data-slack-reply")).toBe(true);
    expect(rows[3]?.hasAttribute("data-slack-grouped")).toBe(false);
    expect(rows[3]?.querySelector("[data-slack-author]")?.textContent).toBe(
      "Samira Patel",
    );
  });

  it("inherits the workstream accent color across brief title and headings without dimming the subtitle", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "complete",
        headline: "Updated enhanced response heading hierarchy and accents",
      },
      lead: "The subtitle renders at full foreground contrast instead of dimmed muted text.",
      leadPoints: ["Bullet points stay full contrast with accented markers."],
      modules: [
        {
          type: "rows",
          title: "Summary",
          items: [{ label: "Scope", text: "Brief header and modules" }],
        },
        {
          type: "findings",
          sections: [
            {
              title: "Key findings",
              items: [{ kind: "win", summary: "Contrast verified" }],
            },
          ],
        },
        {
          type: "comparison",
          title: "Options",
          columns: ["Option", "Notes"],
          rows: [
            { cells: ["Workstream accent", "Unified"], recommended: true },
          ],
        },
        {
          type: "review",
          items: ["Inspect the header card in dark and light themes."],
        },
        {
          type: "discussion",
          title: "Background",
          paragraphs: ["Details stay tucked under the disclosure."],
        },
      ],
    };
    mount(() => [
      {
        messageId: T1,
        workstream: { name: "Workstreams", color: { hue: 215, level: 0 } },
        document: brief,
      },
    ]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );

    const enhancedResponseEl = target.querySelector<HTMLElement>(
      "[data-ws-enhanced-response]",
    )!;
    expect(enhancedResponseEl.hasAttribute("data-ws-accented")).toBe(true);
    expect(
      enhancedResponseEl.style.getPropertyValue("--ws-color-light"),
    ).toContain("oklch(");
    expect(
      enhancedResponseEl.style.getPropertyValue("--ws-color-dark"),
    ).toContain("oklch(");

    const headline = enhancedResponseEl.querySelector("[data-doc-headline]")!;
    expect(headline.className).toContain("ws-t-h1");
    expect(headline.className).toContain("--ws-enhanced-ws");

    const lead = enhancedResponseEl.querySelector("[data-doc-lead]")!;
    expect(lead.className).toContain("text-foreground");
    expect(lead.className).not.toContain("text-muted-foreground");

    const leadPoints = enhancedResponseEl.querySelector(
      "[data-doc-lead-points]",
    )!;
    expect(leadPoints.className).toContain("text-foreground");
    expect(leadPoints.className).not.toContain("text-muted-foreground");
    expect(leadPoints.className).toContain("--ws-enhanced-ws");

    // Module headings hang in the margin with the muted workstream accent,
    // while rows keep right-aligned labels and review aligns its margin
    // heading beside its numbered steps.
    expect(
      enhancedResponseEl.querySelector("[data-doc-rows] .ws-t-h2")?.className,
    ).toContain("--ws-accent-muted");
    expect(
      enhancedResponseEl
        .querySelector("[data-doc-rows] dl[data-ws-kv]")
        ?.getAttribute("data-label-align"),
    ).toBe("end");
    expect(
      enhancedResponseEl.querySelector("[data-doc-rows] dt")?.className,
    ).not.toContain("--ws-enhanced-ws");
    expect(
      enhancedResponseEl.querySelector("[data-doc-findings] .ws-t-h2")
        ?.className,
    ).toContain("--ws-accent-muted");
    expect(
      enhancedResponseEl.querySelector(
        "[data-doc-comparison] figcaption .ws-t-h2",
      )?.className,
    ).toContain("--ws-accent-muted");
    const comparisonTable = enhancedResponseEl.querySelector(
      "[data-doc-comparison] table",
    );
    expect(comparisonTable?.className).toContain("border-separate");
    const comparisonHeader = enhancedResponseEl.querySelector(
      "[data-doc-comparison] th",
    );
    expect(comparisonHeader?.className).toContain("ws-t-label");
    expect(comparisonHeader?.className).toContain("bg-muted/60");
    expect(comparisonHeader?.className).toContain("font-semibold");
    expect(comparisonHeader?.className).toContain("text-foreground/85");
    expect(comparisonHeader?.className).toContain("first:rounded-tl-md");
    expect(comparisonHeader?.className).toContain("last:rounded-tr-md");
    expect(
      enhancedResponseEl.querySelector(
        "[data-doc-comparison] tr[data-recommended]",
      )?.className,
    ).toContain("--ws-accent-surface");
    expect(
      enhancedResponseEl.querySelector(
        "[data-doc-comparison] tr[data-recommended] td",
      )?.className,
    ).toContain("first:rounded-bl-md");
    const reviewEl = enhancedResponseEl.querySelector("[data-doc-review]");
    expect(reviewEl?.className).toContain("ws-enhanced-gutter-section");
    expect(reviewEl?.querySelector(".ws-enhanced-head")).toBeNull();
    expect(
      reviewEl?.querySelector(".ws-enhanced-gutter-title")?.className,
    ).toContain("--ws-accent-muted");
    expect(reviewEl?.querySelector("ol")?.className).toContain(
      "ws-enhanced-steps",
    );
    expect(
      enhancedResponseEl.querySelector("[data-doc-discussion] summary")
        ?.className,
    ).toContain("--ws-enhanced-ws");
  });

  it("keeps short inline code tokens intact in comparison cells and rounds only bottom corners on the last recommended row", async () => {
    const target = row(T1);
    mount(() => [
      {
        messageId: T1,
        workstream: { name: "Workstreams", color: { hue: 215, level: 0 } },
        document: {
          version: 2,
          kind: "brief",
          verdict: { state: "complete", headline: "Comparison cell rules" },
          lead: "Table cells preserve short identifiers and clean row corners.",
          modules: [
            {
              type: "comparison",
              title: "Plan approaches",
              columns: ["Approach", "Notes"],
              rows: [
                {
                  cells: [
                    ["Dedicated ", { code: "RequestPlanApproval" }, " tool"],
                    "Explicit tool call",
                  ],
                  recommended: true,
                },
                {
                  cells: [
                    [
                      "Long path ",
                      {
                        code: "src/server/postTurn/very-long-unbreakable-identifier-name.ts",
                      },
                    ],
                    "Allowed to break anywhere",
                  ],
                },
              ],
            },
            {
              type: "comparison",
              title: "Fallback choice",
              columns: ["Approach", "Notes"],
              rows: [
                { cells: ["Custom flow", "Extra maintenance"] },
                {
                  cells: [["Use ", { code: "AskUserQuestion" }], "Works today"],
                  recommended: true,
                },
              ],
            },
          ],
        },
      },
    ]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-comparison]")).toHaveLength(2),
    );

    const tables = [
      ...target.querySelectorAll<HTMLElement>("[data-doc-comparison]"),
    ];
    // Non-last recommended row keeps square corners against top/bottom dividers.
    const firstTableRecCells = [
      ...tables[0]!.querySelectorAll("tr[data-recommended] td"),
    ];
    expect(firstTableRecCells).toHaveLength(2);
    expect(firstTableRecCells[0]?.className).not.toContain("rounded-");
    expect(firstTableRecCells[1]?.className).not.toContain("rounded-");

    // Last recommended row rounds only bottom corners, never top corners.
    const secondTableRecCells = [
      ...tables[1]!.querySelectorAll("tr[data-recommended] td"),
    ];
    expect(secondTableRecCells).toHaveLength(2);
    expect(secondTableRecCells[0]?.className).toContain("first:rounded-bl-md");
    expect(secondTableRecCells[1]?.className).toContain("last:rounded-br-md");
    expect(secondTableRecCells[0]?.className).not.toContain("rounded-l-md");
    expect(secondTableRecCells[0]?.className).not.toContain("rounded-tl-md");

    // Short code tokens avoid overflow-wrap:anywhere inside table cells; long ones keep it.
    const codes = [
      ...target.querySelectorAll<HTMLElement>("[data-doc-comparison] td code"),
    ];
    expect(codes.map((el) => el.textContent)).toEqual([
      "RequestPlanApproval",
      "src/server/postTurn/very-long-unbreakable-identifier-name.ts",
      "AskUserQuestion",
    ]);
    expect(codes[0]?.className).toContain("[overflow-wrap:break-word]");
    expect(codes[0]?.className).not.toContain("[overflow-wrap:anywhere]");
    expect(codes[1]?.className).toContain("[overflow-wrap:anywhere]");
    expect(codes[2]?.className).toContain("[overflow-wrap:break-word]");
  });

  it("omits data-ws-accented when the thread has no workstream color", async () => {
    const target = row(T1);
    mount(() => [
      {
        messageId: T1,
        workstream: { name: "Other", color: null },
        document: {
          version: 2,
          kind: "brief",
          verdict: { state: "review", headline: "Neutral fallback brief" },
          lead: "Readable without a workstream color.",
          modules: [
            {
              type: "findings",
              sections: [
                {
                  title: "Notes",
                  items: [{ kind: "note", summary: "No workstream assigned." }],
                },
              ],
            },
          ],
        },
      },
    ]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    const enhancedResponseEl = target.querySelector<HTMLElement>(
      "[data-ws-enhanced-response]",
    )!;
    expect(enhancedResponseEl.hasAttribute("data-ws-accented")).toBe(false);
    expect(enhancedResponseEl.style.getPropertyValue("--ws-color-light")).toBe(
      "",
    );
  });

  it("renders brief list modules, semantic finding labels, heading deduplication, and numbered findings", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Audit surfaced one blocker and two follow-ups",
      },
      modules: [
        {
          type: "list",
          title: "What changed",
          items: [
            { text: "Added SQLite queue table.", detail: "Persists jobs." },
            "Drains pending items in FIFO order.",
          ],
        },
        {
          type: "list",
          ordered: true,
          items: ["1. Write row", "2. Claim slot"],
        },
        {
          type: "findings",
          distribution: { high: 1, medium: 2, low: 5 },
          sections: [
            {
              title: "Audit findings",
              items: [
                {
                  kind: "bug",
                  label: "Blocker",
                  summary: "Revocation skips child tokens.",
                  glance: "Delete by familyId.",
                  detail: "Deleting only the parent row leaves child rows.",
                  blocks: [
                    {
                      type: "excerpt",
                      format: "diff",
                      label: "Suggested diff",
                      language: "ts",
                      startLine: 10,
                      before: "where(id)",
                      after: "where(familyId)",
                    },
                  ],
                  action: "Delete by familyId inside one transaction.",
                  sources: [
                    { file: "src/oauth/refresh.ts", line: 10 },
                    { file: "src/oauth/store.ts", line: 42 },
                  ],
                  verification: {
                    flag: "Static proof",
                    note: "Confirmed from generated queries.",
                    summary: "Found by both model families",
                    proof: "Traced caller path.",
                  },
                },
                {
                  kind: "gap",
                  label: "Test gap",
                  summary: "Concurrent refreshes are untested.",
                  detail: "Only sequential exchanges run.",
                  action: "Send two exchanges concurrently.",
                },
                {
                  kind: "fixed",
                  summary: "Batch cleanup avoids table locks.",
                },
              ],
            },
            {
              title: "Root causes",
              items: [
                {
                  kind: "cause",
                  summary: "Parent-only delete left descendants active.",
                  detail: "Checked in refresh.ts.",
                },
              ],
            },
            {
              title: "Non-blocking suggestions",
              ordered: true,
              items: [
                {
                  kind: "note",
                  summary: "Client submits a rotated token.",
                },
                {
                  kind: "note",
                  summary: "Server revokes only the parent row.",
                  detail: "Descendants keep their TTL.",
                },
              ],
            },
            {
              title: "Medium by area",
              severity: "medium",
              groups: [
                {
                  title: "Token storage",
                  summary: "Stale cache rows and missing retries.",
                  items: [
                    {
                      kind: "bug",
                      summary: "Bot filter omits GraphQL typename.",
                    },
                  ],
                },
                {
                  title: "CLI rollout",
                  summary: "Legacy binaries need a flag.",
                  items: [
                    {
                      kind: "question",
                      summary: "Keep allowStaticRefresh during migration.",
                    },
                  ],
                },
              ],
            },
          ],
          appendices: [
            {
              label: "5 Low findings",
              items: [{ text: "Unused helper exported." }],
            },
            {
              label: "Method and limits",
              paragraphs: ["Read-only inspection."],
            },
          ],
        },
      ],
    };
    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-list]")).toHaveLength(2),
    );
    const lists = target.querySelectorAll("[data-doc-list]");
    expect(lists[0]?.querySelector("ul")).not.toBeNull();
    expect(lists[0]?.textContent).toContain("Added SQLite queue table.");
    expect(lists[0]?.textContent).toContain("Persists jobs.");
    expect(lists[1]?.querySelector("ol")).not.toBeNull();
    // Ordered list strips duplicated numeric prefixes.
    expect(lists[1]?.textContent).toContain("Write row");
    expect(lists[1]?.textContent).not.toContain("1. Write row");

    const findingsMod = target.querySelector("[data-doc-findings]")!;
    expect(
      findingsMod.querySelector("[data-doc-finding-distribution]"),
    ).not.toBeNull();
    const sections = findingsMod.querySelectorAll("[data-doc-finding-section]");
    expect(sections).toHaveLength(4);
    // Section 0 sits directly below the distribution bar, so its head rule is omitted.
    expect(sections[0]!.querySelector(".ws-enhanced-head-rule")).toBeNull();
    expect(sections[1]!.querySelector(".ws-enhanced-head-rule")).not.toBeNull();
    const mixedLabels = Array.from(
      sections[0]!.querySelectorAll("[data-doc-finding-label]"),
    ).map((el) => el.textContent);
    expect(mixedLabels).toEqual(["Blocker", "Test gap"]);
    expect(
      sections[0]!.querySelector("[data-doc-findings-settled]")?.textContent,
    ).toContain("Batch cleanup avoids table locks.");
    const firstSummary = sections[0]!.querySelector("details > summary")!;
    expect(firstSummary.textContent).not.toContain("refresh.ts");
    expect(
      firstSummary.querySelector("[data-doc-finding-flag]")?.textContent,
    ).toBe("Static proof");
    const firstSheet = sections[0]!.querySelector("[data-doc-finding-sheet]")!;
    expect(firstSheet.querySelector("[data-doc-diff]")).not.toBeNull();
    expect(
      firstSheet.querySelectorAll("[data-doc-finding-sources] > *"),
    ).toHaveLength(2);
    expect(
      firstSheet.querySelector("[data-doc-finding-proof]")?.textContent,
    ).toContain("Found by both model families");
    expect(
      sections[1]!.querySelectorAll("[data-doc-finding-label]"),
    ).toHaveLength(0);
    expect(sections[2]!.querySelector("ol")).not.toBeNull();
    expect(
      sections[2]!.querySelectorAll("[data-doc-finding-label]"),
    ).toHaveLength(0);
    const toggleAll = sections[3]!.querySelector<HTMLButtonElement>(
      "[data-doc-findings-toggle-all]",
    )!;
    expect(toggleAll.textContent).toBe("Expand all");
    fireEvent.click(toggleAll);
    expect(toggleAll.textContent).toBe("Collapse all");
    const lowBtn = findingsMod.querySelector<HTMLButtonElement>(
      '[data-doc-finding-appendix-trigger="0"]',
    )!;
    fireEvent.click(lowBtn);
    expect(
      findingsMod.querySelector("[data-doc-finding-appendix-panel]")
        ?.textContent,
    ).toContain("Unused helper exported.");
  });

  it("omits single-severity finding distribution bars and collapses stacked header/section horizontal rules", async () => {
    const T3 = assistantMessageId({
      threadId: "thr_a",
      turnId: "t3",
      itemId: "m3",
    });
    const row1 = row(T1);
    const row2 = row(T2);
    const row3 = row(T3);
    const singleLowFindings: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Audit review",
        headline: "Webhook relay skips a live channel check",
      },
      lead: "No data leak was found; a small defense-in-depth cleanup is recommended.",
      modules: [
        {
          type: "findings",
          distribution: { high: 0, medium: 0, low: 1 },
          sections: [
            {
              title: "Low severity",
              severity: "low",
              items: [
                {
                  kind: "question",
                  severity: "low",
                  label: "Decision",
                  summary: "Two relay paths skip the live channel check.",
                },
              ],
            },
          ],
        },
        {
          type: "rows",
          title: "Earlier items",
          items: [{ label: "Item 1", text: "Covered by ISSUE-42." }],
        },
      ],
    };

    const multiSeverity: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Audit summary" },
      lead: "One high and three low items.",
      modules: [
        {
          type: "findings",
          distribution: { high: 1, medium: 0, low: 3 },
          sections: [
            {
              title: "High severity",
              severity: "high",
              items: [{ kind: "bug", summary: "Missing auth check." }],
            },
            {
              title: "Low severity",
              severity: "low",
              items: [{ kind: "note", summary: "Stale helper." }],
            },
          ],
        },
      ],
    };

    const untitledRows: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Status" },
      lead: "Summary facts.",
      modules: [
        {
          type: "rows",
          items: [{ label: "Owner", text: "Alice" }],
        },
      ],
    };

    mount(() => [
      { messageId: T1, document: singleLowFindings },
      { messageId: T2, document: multiSeverity },
      { messageId: T3, document: untitledRows },
    ]);
    await waitFor(() => {
      expect(row1.querySelector("[data-doc-findings]")).not.toBeNull();
      expect(row2.querySelector("[data-doc-findings]")).not.toBeNull();
      expect(row3.querySelector("[data-doc-rows]")).not.toBeNull();
    });

    // Single-bucket distribution ({0, 0, 1}) is omitted so it never draws a thick gray rule.
    expect(row1.querySelector("[data-doc-finding-distribution]")).toBeNull();
    // Section 0's heading rule serves as the single divider below the header.
    expect(
      row1
        .querySelector("[data-doc-enhanced-header]")
        ?.getAttribute("data-body-opens-with-rule"),
    ).toBe("head");
    expect(
      row1.querySelector(
        "[data-doc-finding-section] .ws-enhanced-head-rule[data-leading-rule]",
      ),
    ).not.toBeNull();
    // Subsequent rows module keeps a normal (non-leading) section rule.
    const rowsRule = row1.querySelector(
      "[data-doc-rows] .ws-enhanced-head-rule",
    );
    expect(rowsRule).not.toBeNull();
    expect(rowsRule?.hasAttribute("data-leading-rule")).toBe(false);

    // Multi-severity distribution replaces the header bottom rule and suppresses section 0's head rule.
    expect(
      row2.querySelector("[data-doc-finding-distribution]"),
    ).not.toBeNull();
    expect(
      row2
        .querySelector("[data-doc-enhanced-header]")
        ?.getAttribute("data-body-opens-with-rule"),
    ).toBe("distribution");
    const multiSections = row2.querySelectorAll("[data-doc-finding-section]");
    expect(
      multiSections[0]?.querySelector(".ws-enhanced-head-rule"),
    ).toBeNull();
    expect(
      multiSections[1]?.querySelector(".ws-enhanced-head-rule"),
    ).not.toBeNull();

    // Leading untitled rows keep the header bottom divider.
    expect(
      row3
        .querySelector("[data-doc-enhanced-header]")
        ?.hasAttribute("data-body-opens-with-rule"),
    ).toBe(false);
  });

  it("renders PR references as consistent clickable PR chips across briefs with hover popovers and GitHub links", async () => {
    const target = row(T1);
    const trackedPr = trackedPullRequest({
      id: "pr_482",
      url: "https://github.com/acme/billing/pull/482",
      hostname: "github.com",
      repository: "acme/billing",
      number: 482,
      title: "Add idempotent retries to webhook delivery",
      status: "running",
      reason: "1 check running",
      links: [link("thr_a", { role: "review" })],
    });
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: [
          "Reviewed ",
          {
            url: "https://github.com/acme/billing/pull/482",
            label: "acme/billing#482",
          },
          ": no blocking defect",
        ],
      },
      // Stored brief with plain-text shorthand "PR #482" still resolves via linked PRs.
      lead: "PR #482 adds idempotent retries; companion PR acme/web#42 is untracked.",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Findings",
              items: [
                {
                  kind: "question",
                  summary: "Backoff ceiling in #482 needs confirmation.",
                  detail: [
                    "See ",
                    {
                      url: "https://github.com/acme/billing/pull/482#discussion_r99",
                      label: "review comment",
                    },
                    " and ",
                    { code: "acme/billing#482" },
                    ".",
                  ],
                  sources: [
                    {
                      url: "https://github.com/acme/billing/pull/482",
                      label: "PR #482",
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "links",
          title: "Pull requests",
          items: [
            {
              label: "acme/billing#482",
              url: "https://github.com/acme/billing/pull/482",
            },
            {
              label: "Companion frontend",
              url: "https://github.com/acme/web/pull/42",
            },
          ],
        },
      ],
      artifacts: [
        {
          label: "acme/billing#482",
          url: "https://github.com/acme/billing/pull/482",
        },
      ],
    };

    const presentations = vi.fn(async ({ threadId }: { threadId: string }) => ({
      enabled: true,
      items:
        threadId === "thr_a"
          ? [{ messageId: T1, document: brief, workstream: null }]
          : [],
    }));
    const pullRequests = vi.fn(async () => ({ items: [trackedPr] }));
    const openTab = vi.fn(() => true);
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        openUrl: () => true,
        experimental_panel: { openTab },
        rpc: { presentations, pullRequests } as never,
      },
    );

    await waitFor(() => {
      const trackedChips = target.querySelectorAll(
        'a.ws-enhanced-pr-chip[data-doc-pr="acme/billing#482"][data-status="running"]',
      );
      expect(trackedChips.length).toBeGreaterThanOrEqual(4);
    });

    // Headline, lead, finding summary, code-wrapped ref, sources, links, and artifacts
    // draw tinted PR chips with `#N` in-repo and `repo#N` cross-repo while keeping
    // canonical `owner/repo#N` in `data-doc-pr`.
    const headlineChip = target.querySelector<HTMLAnchorElement>(
      '[data-doc-headline] a.ws-enhanced-pr-chip[data-doc-pr="acme/billing#482"]',
    );
    expect(headlineChip?.textContent).toBe("#482");
    expect(headlineChip?.dataset.tone).toBe("running");

    const leadChips = Array.from(
      target.querySelectorAll<HTMLAnchorElement>(
        "[data-doc-lead] a.ws-enhanced-pr-chip",
      ),
    );
    expect(leadChips.map((el) => el.textContent)).toEqual(["#482", "web#42"]);

    // Deep comment link stays a normal inline link, not a PR chip.
    const commentLink = target.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/acme/billing/pull/482#discussion_r99"]',
    );
    expect(commentLink).not.toBeNull();
    expect(commentLink?.classList.contains("ws-enhanced-pr-chip")).toBe(false);

    // Custom link title on a links-module PR chip stays beside the compact ref.
    const customLinkChip = target.querySelector<HTMLAnchorElement>(
      '[data-doc-links] a.ws-enhanced-pr-chip[data-doc-pr="acme/web#42"]',
    );
    expect(customLinkChip?.textContent).toBe("web#42Companion frontend");

    // Focusing a tracked brief PR chip shows the shared lightweight PR popover.
    fireEvent.focus(headlineChip!);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain(
      "Add idempotent retries to webhook delivery",
    );
    expect(popover.textContent).toContain("Checks running");
    fireEvent.blur(headlineChip!);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Plain click on tracked or untracked PR chips opens GitHub directly, not a side-panel tab.
    fireEvent.click(headlineChip!);
    expect(openTab).not.toHaveBeenCalled();
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: trackedPr.url,
    });

    fireEvent.click(leadChips[1]!);
    expect(openTab).not.toHaveBeenCalled();
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: "https://github.com/acme/web/pull/42",
    });
  });

  it("renders shorthand PR mentions as PR chips for untracked PRs using document artifacts and sibling enhanced responses", async () => {
    const target1 = row(T1);
    const target2 = row(T2);
    const firstEnhancedResponse = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Tunnel proxy check has a failing lint job",
      },
      lead: "PR #3215 changes proxy reuse to account for protection exceptions, but it is not ready to approve.",
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Blocking findings",
              items: [
                {
                  kind: "bug",
                  summary: "Replacement leaves an exposure window.",
                  sources: [
                    {
                      url: "https://github.com/acme/service/pull/3215#discussion_r4661591276",
                      label: "Security review comment",
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "review",
          items: [
            "Decide whether to post a GitHub review requesting changes on service#3215",
          ],
        },
      ],
      artifacts: [
        {
          label: "acme/service#3215",
          url: "https://github.com/acme/service/pull/3215",
        },
      ],
    };
    const secondEnhancedResponse = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Posted Slack reply" },
      lead: "Flagged both blockers for PR #3215.",
      modules: [
        {
          type: "rows",
          title: "Status",
          items: [{ label: "Review", text: "No GitHub review posted yet." }],
        },
      ],
    };

    const presentations = vi.fn(async ({ threadId }: { threadId: string }) => ({
      enabled: true,
      items:
        threadId === "thr_a"
          ? [
              {
                messageId: T1,
                document: firstEnhancedResponse,
                workstream: null,
              },
              {
                messageId: T2,
                document: secondEnhancedResponse,
                workstream: null,
              },
            ]
          : [],
    }));
    const pullRequests = vi.fn(async () => ({ items: [] }));
    renderSlot(
      { component: PostTurnDocuments },
      {},
      {
        openUrl: () => true,
        rpc: { presentations, pullRequests } as never,
      },
    );

    await waitFor(() => {
      expect(
        target1.querySelector("[data-doc-lead] a.ws-enhanced-pr-chip"),
      ).not.toBeNull();
      expect(
        target2.querySelector("[data-doc-lead] a.ws-enhanced-pr-chip"),
      ).not.toBeNull();
    });

    const leadChip1 = target1.querySelector<HTMLAnchorElement>(
      '[data-doc-lead] a.ws-enhanced-pr-chip[data-doc-pr="acme/service#3215"]',
    );
    expect(leadChip1?.textContent).toBe("service#3215");
    expect(leadChip1?.getAttribute("href")).toBe(
      "https://github.com/acme/service/pull/3215",
    );

    const reviewChip1 = target1.querySelector<HTMLAnchorElement>(
      '[data-doc-review] a.ws-enhanced-pr-chip[data-doc-pr="acme/service#3215"]',
    );
    expect(reviewChip1?.textContent).toBe("service#3215");

    // Deep comment link in findings sources stays a normal link, not a PR chip.
    const commentLink = target1.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/acme/service/pull/3215#discussion_r4661591276"]',
    );
    expect(commentLink).not.toBeNull();
    expect(commentLink?.classList.contains("ws-enhanced-pr-chip")).toBe(false);

    // Follow-up brief on the same thread resolves PR #3215 from Turn 1's document PRs.
    const leadChip2 = target2.querySelector<HTMLAnchorElement>(
      '[data-doc-lead] a.ws-enhanced-pr-chip[data-doc-pr="acme/service#3215"]',
    );
    expect(leadChip2?.textContent).toBe("service#3215");
  });

  it("resolves shorthand PR mentions in standalone DocumentView from the document's own PR references", () => {
    const slot = renderSlot(
      {
        component: () => (
          <DocumentView
            workstream={null}
            copy={{ label: "Copy", icon: null, onClick: () => {} }}
            document={{
              version: 2,
              kind: "brief",
              verdict: { headline: "PR #3215 has a failing lint check" },
              lead: "PR #3215 updates proxy reuse.",
              modules: [
                {
                  type: "review",
                  items: ["Request changes on service#3215."],
                },
              ],
              artifacts: [
                {
                  label: "acme/service#3215",
                  url: "https://github.com/acme/service/pull/3215",
                },
              ],
            }}
          />
        ),
      },
      {},
    );
    const { container } = slot;
    const chips = container.querySelectorAll(
      '[data-doc-pr="acme/service#3215"].ws-enhanced-pr-chip',
    );
    // Headline, lead, and review step all resolve to static PR chips.
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(
      container.querySelector(
        '[data-doc-lead] [data-doc-pr="acme/service#3215"]',
      )?.textContent,
    ).toBe("service#3215");
  });

  it("uses the shared rotating BB ChevronRight across every brief disclosure", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Audit completed with unified disclosure chevrons" },
      lead: "Every collapsible module in an enhanced response uses DisclosureChevron.",
      modules: [
        {
          type: "pull_request",
          repository: "acme/web",
          number: 42,
          url: "https://github.com/acme/web/pull/42",
          title: "Unify chevrons",
          state: "open",
          collapsed: true,
        },
        {
          type: "findings",
          sections: [
            {
              title: "Issues",
              groups: [
                {
                  title: "UI consistency",
                  collapsed: false,
                  items: [
                    {
                      kind: "risk",
                      summary: "Mismatched disclosure arrows",
                      detail: "Checks used a raw text character.",
                      verification: {
                        summary: "Verified",
                        proof: "Inspected rendered brief.",
                      },
                    },
                  ],
                },
              ],
            },
          ],
          appendices: [{ label: "Method", paragraphs: ["Checked all files."] }],
        },
        {
          type: "excerpt",
          format: "code",
          label: "Collapsed snippet",
          code: "const x = 1;",
          collapsed: true,
        },
        {
          type: "checks",
          scope: "local",
          items: [{ name: "Unit tests", result: "passed" }],
        },
        {
          type: "discussion",
          paragraphs: ["Secondary context."],
        },
      ],
    };

    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelector("[data-doc-checks]")).not.toBeNull(),
    );

    const selectors = [
      "[data-ghpr-collapse-toggle]",
      "[data-doc-findings] summary.ws-finding-group-summary",
      "[data-doc-findings] summary.ws-finding-nested-row",
      "[data-doc-finding-proof] > summary",
      "[data-doc-finding-appendix-trigger]",
      "[data-doc-excerpt-collapsed] > summary",
      "[data-doc-checks] > summary",
      "[data-doc-discussion] > summary",
      "[data-ws-toggle-original]",
    ];

    for (const selector of selectors) {
      const trigger = target.querySelector<HTMLElement>(selector);
      expect(trigger, selector).not.toBeNull();
      const chevron = trigger!.querySelector<SVGElement>(
        'svg[data-icon="ChevronRight"]',
      );
      expect(
        chevron,
        `${selector} should render geometric DisclosureChevron`,
      ).not.toBeNull();
      expect(
        chevron!.getAttribute("class"),
        `${selector} transitions rotate`,
      ).toContain("transition-[color,rotate]");
      expect(
        trigger!.textContent ?? "",
        `${selector} has no text ›`,
      ).not.toContain("›");
    }
  });

  it("renders pull_request task-context modules with GitHub PR UI conventions and collapsible long descriptions", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        state: "review",
        headline: "Migration 0117 needs regeneration before merging",
      },
      modules: [
        {
          type: "pull_request",
          repository: "northstar/ledger-db",
          number: 4812,
          url: "https://github.com/northstar/ledger-db/pull/4812",
          title: "Add partial created_at index for recent invoice queries",
          state: "open",
          author: "nina-cho",
          headBranch: "nina/invoice-created-index",
          baseBranch: "main",
          additions: 64,
          deletions: 12,
          changedFiles: 5,
          labels: ["database", "performance"],
          createdAt: "Dec 4, 2026",
          body: [
            "## Why",
            "",
            "Speeds up `invoices` lookups for @devon-wu.",
            "",
            "## Checklist",
            "",
            "- [x] Verified query plan",
            "- [ ] Check production table size",
            "",
            "### Rollback",
            "",
            "Drop the index with `DROP INDEX CONCURRENTLY`.",
          ].join("\n"),
        },
        {
          type: "pull_request",
          repository: "northstar/webhooks",
          number: 918,
          url: "https://github.com/northstar/webhooks/pull/918",
          title: "Isolate slow webhook destinations",
          state: "merged",
          author: "devon-wu",
          headBranch: "devon/endpoint-backoff",
          baseBranch: "main",
          body: "Moves retry scheduling into a per-endpoint queue.",
        },
        {
          type: "pull_request",
          repository: "northstar/worker",
          number: 1204,
          url: "https://github.com/northstar/worker/pull/1204",
          title: "Bound background compaction batch size",
          state: "open",
          author: "sam-lee",
          headBranch: "sam/compaction-batches",
          baseBranch: "main",
          body: "Compaction currently scans every pending partition in a single transaction, which holds locks across slow disks and delays concurrent readers whenever a backlog builds up after a regional failover. This change breaks each compaction pass into fixed-size batches with a short yield between batches so foreground queries keep steady tail latency without delaying overall catch-up work.",
        },
      ],
    };

    const { slot } = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-pull-request]").length).toBe(3),
    );

    const [openCard, mergedCard, singleLongCard] = Array.from(
      target.querySelectorAll<HTMLElement>("[data-doc-pull-request]"),
    );

    expect(openCard!.querySelector("[data-ghpr-mark]")).not.toBeNull();
    expect(openCard!.textContent).toContain("northstar/ledger-db");
    expect(openCard!.textContent).toContain("#4812");
    expect(openCard!.querySelector("[data-ghpr-title]")?.textContent).toBe(
      "Add partial created_at index for recent invoice queries",
    );
    const stateBadge =
      openCard!.querySelector<HTMLElement>("[data-ghpr-state]");
    expect(stateBadge?.dataset.prState).toBe("open");
    expect(stateBadge?.textContent).toBe("Open");
    expect(openCard!.querySelector("[data-ghpr-meta]")?.textContent).toContain(
      "nina-cho",
    );
    expect(openCard!.querySelector("[data-ghpr-meta]")?.textContent).toContain(
      "wants to merge",
    );
    expect(openCard!.querySelector("[data-ghpr-meta]")?.textContent).toContain(
      "nina/invoice-created-index",
    );
    expect(
      openCard!.querySelector("[data-ghpr-diffstat]")?.textContent,
    ).toContain("+64");
    expect(
      openCard!.querySelector("[data-ghpr-diffstat]")?.textContent,
    ).toContain("−12");
    expect(
      openCard!.querySelector("[data-ghpr-diffstat]")?.textContent,
    ).toContain("5 files");
    expect(
      openCard!.querySelector("[data-ghpr-labels]")?.textContent,
    ).toContain("database");

    // Long description collapses initially with a gradient fade and expands on toggle.
    const toggle =
      openCard!.querySelector<HTMLButtonElement>("[data-ghpr-toggle]");
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(openCard!.querySelector("[data-ghpr-fade]")).not.toBeNull();
    expect(openCard!.textContent).not.toContain("DROP INDEX CONCURRENTLY");
    fireEvent.click(toggle!);
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(openCard!.querySelector("[data-ghpr-fade]")).toBeNull();
    expect(openCard!.textContent).toContain("DROP INDEX CONCURRENTLY");
    fireEvent.click(toggle!);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(openCard!.querySelector("[data-ghpr-fade]")).not.toBeNull();

    // Clicking Open on GitHub opens the canonical PR URL.
    const openLink = openCard!.querySelector<HTMLAnchorElement>(
      ".ws-ghpr-header-link a",
    );
    expect(openLink?.textContent).toBe("Open on GitHub");
    fireEvent.click(openLink!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: "https://github.com/northstar/ledger-db/pull/4812",
    });

    // Merged PR renders "Merged" state, "merged" verb, and no toggle for short description.
    const mergedState =
      mergedCard!.querySelector<HTMLElement>("[data-ghpr-state]");
    expect(mergedState?.dataset.prState).toBe("merged");
    expect(mergedState?.textContent).toBe("Merged");
    expect(
      mergedCard!.querySelector("[data-ghpr-meta]")?.textContent,
    ).toContain("merged");
    expect(mergedCard!.querySelector("[data-ghpr-toggle]")).toBeNull();
    expect(mergedCard!.querySelector("[data-ghpr-fade]")).toBeNull();

    // Long single-paragraph description also renders a fade while clamped.
    const singleToggle =
      singleLongCard!.querySelector<HTMLButtonElement>("[data-ghpr-toggle]");
    expect(singleToggle?.textContent).toBe("Show full description");
    expect(singleLongCard!.querySelector("[data-ghpr-fade]")).not.toBeNull();
    expect(singleLongCard!.querySelector(".line-clamp-4")).not.toBeNull();
    fireEvent.click(singleToggle!);
    expect(singleToggle?.textContent).toBe("Show less");
    expect(singleLongCard!.querySelector("[data-ghpr-fade]")).toBeNull();
    expect(singleLongCard!.querySelector(".line-clamp-4")).toBeNull();

    // Every PR card can be collapsed and re-expanded from its header toggle.
    const collapseToggle = openCard!.querySelector<HTMLButtonElement>(
      "[data-ghpr-collapse-toggle]",
    );
    expect(collapseToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(openCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      false,
    );
    fireEvent.click(collapseToggle!);
    expect(collapseToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(openCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      true,
    );
    expect(openCard!.querySelector("[data-ghpr-content]")).toBeNull();
    expect(
      openCard!.querySelector("[data-ghpr-collapsed-title]")?.textContent,
    ).toBe("Add partial created_at index for recent invoice queries");
    expect(
      openCard!.querySelector<HTMLElement>("[data-ghpr-state]")?.dataset
        .prState,
    ).toBe("open");
    fireEvent.click(collapseToggle!);
    expect(collapseToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(openCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      false,
    );
    expect(openCard!.querySelector("[data-ghpr-content]")).not.toBeNull();
  });

  it("respects collapsed as the default collapsed state on pull_request modules", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Segment footer check ready for review" },
      modules: [
        {
          type: "pull_request",
          repository: "northstar/search-index",
          number: 412,
          url: "https://github.com/northstar/search-index/pull/412",
          title: "Store prefix index snapshots as compressed segment files",
          state: "merged",
          author: "devon-wu",
          headBranch: "devon/compressed-segments",
          baseBranch: "main",
          additions: 348,
          deletions: 112,
          changedFiles: 9,
          createdAt: "Nov 30, 2026",
          collapsed: true,
          body: "Writes zstd-compressed segment files with a fixed CRC32 footer.",
        },
        {
          type: "pull_request",
          repository: "northstar/search-index",
          number: 419,
          url: "https://github.com/northstar/search-index/pull/419",
          title: "Skip corrupted segment footers during warm startup",
          state: "open",
          collapsed: false,
          body: "Rebuilds invalid segment footers before opening the shard.",
        },
      ],
    };

    const { slot } = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-pull-request]").length).toBe(2),
    );

    const [collapsedCard, expandedCard] = Array.from(
      target.querySelectorAll<HTMLElement>("[data-doc-pull-request]"),
    );

    // Card with collapsed: true starts collapsed showing summary in header.
    const collapsedToggle = collapsedCard!.querySelector<HTMLButtonElement>(
      "[data-ghpr-collapse-toggle]",
    );
    expect(collapsedCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      true,
    );
    expect(collapsedToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(collapsedCard!.querySelector("[data-ghpr-content]")).toBeNull();
    expect(collapsedCard!.textContent).toContain("northstar/search-index");
    expect(collapsedCard!.textContent).toContain("#412");
    expect(
      collapsedCard!.querySelector("[data-ghpr-collapsed-title]")?.textContent,
    ).toBe("Store prefix index snapshots as compressed segment files");
    expect(
      collapsedCard!.querySelector<HTMLElement>("[data-ghpr-state]")
        ?.textContent,
    ).toBe("Merged");
    expect(collapsedCard!.textContent).not.toContain(
      "Writes zstd-compressed segment files",
    );

    // Clicking Open on GitHub opens the URL without expanding the collapsed card.
    const openLink = collapsedCard!.querySelector<HTMLAnchorElement>(
      ".ws-ghpr-header-link a",
    );
    fireEvent.click(openLink!);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: "https://github.com/northstar/search-index/pull/412",
    });
    expect(collapsedCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      true,
    );

    // Clicking the header toggle expands the full PR card.
    fireEvent.click(collapsedToggle!);
    expect(collapsedCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      false,
    );
    expect(collapsedToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(collapsedCard!.querySelector("[data-ghpr-content]")).not.toBeNull();
    expect(collapsedCard!.textContent).toContain(
      "Writes zstd-compressed segment files",
    );

    // Card with collapsed: false starts expanded.
    const expandedToggle = expandedCard!.querySelector<HTMLButtonElement>(
      "[data-ghpr-collapse-toggle]",
    );
    expect(expandedCard!.hasAttribute("data-doc-pull-request-collapsed")).toBe(
      false,
    );
    expect(expandedToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(expandedCard!.querySelector("[data-ghpr-content]")).not.toBeNull();
    expect(expandedCard!.textContent).toContain(
      "Rebuilds invalid segment footers",
    );
  });

  it("retries failed presentation reads after a plugin reload and restores the brief without late-arrival gating", async () => {
    const target = row(T1);
    const column = target.querySelector<HTMLElement>("[data-message-column]")!;
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Reload recovery brief" },
      lead: "Restored automatically once the plugin server finished restarting.",
      modules: [
        {
          type: "list",
          title: "Recovered",
          items: ["Retried failed presentations read"],
        },
      ],
    };

    // Initial mount draws the brief before the plugin reloads.
    const first = mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(column.style.display).toBe("none");

    // Plugin reload unmounts the old overlay, restoring the original response.
    first.slot.unmount();
    expect(target.querySelector("[data-ws-enhanced-response]")).toBeNull();
    expect(column.style.display).toBe("");

    // New overlay mounts while the server is still starting and rejects the
    // first RPC, then succeeds on the automatic backoff retry.
    let attempts = 0;
    const presentations = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        throw new Error(
          'plugin "workstreams" is not running (status: starting)',
        );
      }
      return {
        enabled: true,
        items: [
          {
            messageId: T1,
            workstream: { name: "Workstreams", color: null },
            document: brief,
            outcome: null,
          },
        ],
      };
    });
    renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(
      () =>
        expect(
          target.querySelector("[data-ws-enhanced-response]"),
        ).not.toBeNull(),
      { timeout: 2_000 },
    );
    expect(presentations).toHaveBeenCalledTimes(2);
    expect(target.querySelector("[data-ws-original-bar]")).toBeNull();
    expect(column.style.display).toBe("none");
  });

  it("reconciles briefs on realtime reconnect and preserves already-drawn briefs if refresh fails", async () => {
    const target = row(T1);
    const column = target.querySelector<HTMLElement>("[data-message-column]")!;
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Reconnect brief" },
      lead: "Recovered when realtime reconnected.",
      modules: [
        {
          type: "list",
          title: "Checks",
          items: ["Realtime reconnect refreshes missing briefs"],
        },
      ],
    };

    let shouldFail = true;
    const presentations = vi.fn(async () => {
      if (shouldFail) throw new Error("server reloading");
      return {
        enabled: true,
        items: [
          {
            messageId: T1,
            workstream: { name: "Workstreams", color: null },
            document: brief,
            outcome: null,
          },
        ],
      };
    });
    const slot = renderSlot(
      { component: PostTurnDocuments },
      {},
      { rpc: { presentations } as never },
    );

    await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));
    expect(target.querySelector("[data-ws-enhanced-response]")).toBeNull();

    // Realtime reconnect triggers an immediate refresh without waiting on backoff.
    shouldFail = false;
    await slot.behavior.setRealtimeConnectionState("reconnecting");
    await slot.behavior.setRealtimeConnectionState("connected");
    await waitFor(() =>
      expect(
        target.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    expect(column.style.display).toBe("none");

    // Expand the original response, then simulate a failed realtime refresh:
    // the brief must stay visible and keep its local toggle state.
    const toggle = target.querySelector<HTMLButtonElement>(
      "[data-ws-toggle-original]",
    )!;
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    shouldFail = true;
    await slot.emitRealtime("presentations", { threadId: "thr_a" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(target.querySelector("[data-ws-enhanced-response]")).not.toBeNull();
    expect(
      target
        .querySelector<HTMLButtonElement>("[data-ws-toggle-original]")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("keeps the brief mounted when the message column is wrapped inside the timeline row", async () => {
    const element = document.createElement("div");
    element.dataset.timelineRowId = T1;
    const wrapper = document.createElement("div");
    wrapper.className = "row-wrapper";
    const column = document.createElement("div");
    column.setAttribute("data-message-column", "");
    column.innerHTML = ORIGINAL;
    wrapper.append(column);
    element.append(wrapper);
    document.body.append(element);

    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Wrapped host brief" },
      modules: [
        {
          type: "list",
          title: "Details",
          items: ["Stays attached when anchor moves inside wrapper"],
        },
      ],
    };

    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(
        element.querySelector("[data-ws-enhanced-response]"),
      ).not.toBeNull(),
    );
    // Let the MutationObserver microtask after DocumentPanel's insertBefore settle.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(element.querySelector("[data-ws-enhanced-response]")).not.toBeNull();
    expect(column.style.display).toBe("none");
  });

  it("shows a brief automatically even when it finishes composing long after the message row rendered", async () => {
    const target = row(T1);
    const column = target.querySelector<HTMLElement>("[data-message-column]")!;
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { headline: "Late-arriving brief renders automatically" },
      lead: "Composed 30 seconds after the assistant message appeared.",
      modules: [
        {
          type: "list",
          title: "Details",
          items: ["Swaps in automatically without manual reveal"],
        },
      ],
    };

    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      let items: {
        messageId: string;
        workstream: null;
        document: unknown;
        outcome: null;
      }[] = [];
      const presentations = vi.fn(async () => ({
        enabled: true,
        items,
      }));
      const slot = renderSlot(
        { component: PostTurnDocuments },
        {},
        { rpc: { presentations } as never },
      );

      await waitFor(() => expect(presentations).toHaveBeenCalledTimes(1));
      expect(target.querySelector("[data-ws-enhanced-response]")).toBeNull();
      expect(column.style.display).toBe("");

      // Simulate 30 seconds of composition time before realtime delivers the brief.
      now += 30_000;
      items = [
        {
          messageId: T1,
          workstream: null,
          document: brief,
          outcome: null,
        },
      ];
      await act(async () => {
        await slot.emitRealtime("presentations", { threadId: "thr_a" });
      });

      await waitFor(() =>
        expect(
          target.querySelector("[data-ws-enhanced-response]"),
        ).not.toBeNull(),
      );
      expect(target.querySelector("[data-ws-original-bar]")).toBeNull();
      expect(target.textContent).not.toContain("Show brief");
      expect(column.style.display).toBe("none");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("renders structured prose modules with margin headings, paragraphs, and inline lists", async () => {
    const target = row(T1);
    const brief = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Proposal",
        headline: "Consolidate webhook verification into one backend PR",
      },
      lead: "One authoritative backend PR avoids colliding edits across handlers.",
      modules: [
        {
          type: "prose",
          title: "Why consolidate",
          blocks: [
            {
              type: "paragraph",
              text: [
                "All three PRs edit ",
                { code: "services/webhooks/src/verify.ts" },
                ".",
              ],
            },
            {
              type: "list",
              items: [
                {
                  text: "Fold overlapping backend PRs",
                  detail:
                    "Close superseded patches once the consolidated PR opens.",
                },
                "Keep the retry helper separate.",
              ],
            },
          ],
        },
        {
          type: "prose",
          blocks: [
            {
              type: "paragraph",
              text: "Nothing has been closed on GitHub yet.",
            },
          ],
        },
      ],
    };

    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-prose]")).toHaveLength(2),
    );
    const [titled, untitled] = [
      ...target.querySelectorAll<HTMLElement>("[data-doc-prose]"),
    ];
    expect(titled!.hasAttribute("data-enhanced-gutter")).toBe(true);
    expect(titled!.querySelector(".ws-enhanced-prose-title")?.textContent).toBe(
      "Why consolidate",
    );
    expect(titled!.textContent).toContain("services/webhooks/src/verify.ts");
    expect(titled!.querySelectorAll("ul > li")).toHaveLength(2);
    expect(titled!.textContent).toContain("Fold overlapping backend PRs");
    expect(titled!.textContent).toContain(
      "Close superseded patches once the consolidated PR opens.",
    );
    expect(untitled!.hasAttribute("data-enhanced-gutter")).toBe(false);
    expect(untitled!.textContent).toContain(
      "Nothing has been closed on GitHub yet.",
    );
  });

  it("renders titled list, links, comparison, images, and prose modules as gutter sections", async () => {
    const target = row(T1);
    const brief = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: { headline: "Gutter section modules" },
      modules: [
        {
          type: "list" as const,
          title: "Proposed rules",
          items: [{ text: "Keep each change focused." }],
        },
        {
          type: "list" as const,
          items: [{ text: "Untitled list stays on the spine." }],
        },
        {
          type: "links" as const,
          title: "References",
          items: [{ label: "Docs", url: "https://example.com/docs" }],
        },
        {
          type: "comparison" as const,
          title: "Options",
          columns: ["Choice", "Cost"],
          rows: [{ cells: ["A", "Low"] }],
          note: "Measured on local build.",
        },
        {
          type: "images" as const,
          title: "Captures",
          items: [{ file: "shots/a.png", caption: "Before" }],
        },
        {
          type: "review" as const,
          items: ["Inspect the aligned review steps."],
        },
      ],
    };

    mount(() => [{ messageId: T1, document: brief }]);
    await waitFor(() =>
      expect(target.querySelectorAll("[data-doc-list]")).toHaveLength(2),
    );

    const [titledList, untitledList] = [
      ...target.querySelectorAll<HTMLElement>("[data-doc-list]"),
    ];
    expect(titledList!.classList.contains("ws-enhanced-gutter-section")).toBe(
      true,
    );
    expect(
      titledList!.querySelector(".ws-enhanced-gutter-title")?.textContent,
    ).toBe("Proposed rules");
    expect(
      titledList!.querySelector("ul")?.classList.contains("ws-enhanced-spine"),
    ).toBe(false);
    expect(untitledList!.classList.contains("ws-enhanced-gutter-section")).toBe(
      false,
    );
    expect(untitledList!.hasAttribute("data-enhanced-gutter")).toBe(false);

    const links = target.querySelector<HTMLElement>("[data-doc-links]");
    expect(links?.classList.contains("ws-enhanced-gutter-section")).toBe(true);
    expect(links?.querySelector(".ws-enhanced-gutter-title")?.textContent).toBe(
      "References",
    );

    const comparison = target.querySelector<HTMLElement>(
      "[data-doc-comparison]",
    );
    expect(comparison?.classList.contains("ws-enhanced-gutter-section")).toBe(
      true,
    );
    expect(comparison?.getAttribute("data-gutter-align")).toBe("start");
    expect(
      comparison?.querySelector("figcaption.ws-enhanced-gutter-title .ws-t-h2")
        ?.textContent,
    ).toBe("Options");

    const images = target.querySelector<HTMLElement>("[data-doc-images]");
    expect(images?.classList.contains("ws-enhanced-gutter-section")).toBe(true);
    expect(images?.getAttribute("data-gutter-align")).toBe("start");
    expect(
      images?.querySelector(".ws-enhanced-gutter-title")?.textContent,
    ).toBe("Captures");

    const review = target.querySelector<HTMLElement>("[data-doc-review]");
    expect(review?.classList.contains("ws-enhanced-gutter-section")).toBe(true);
    expect(review?.querySelector(".ws-enhanced-head")).toBeNull();
    expect(
      review?.querySelector(".ws-enhanced-gutter-title")?.textContent,
    ).toBe("Review");
    expect(
      review?.querySelector("ol")?.classList.contains("ws-enhanced-steps"),
    ).toBe(true);
  });

  it("applies overhanging margin alignment to the latest docked enhanced response", async () => {
    const scroller = document.createElement("div");
    scroller.className = "thread-scrollbar";
    document.body.append(scroller);
    const target = row(T1, scroller);

    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      x: 320,
      y: 0,
      left: 320,
      top: 0,
      right: 1920,
      bottom: 1000,
      width: 1600,
      height: 1000,
      toJSON: () => ({}),
    } as DOMRect);

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute("data-ws-post-turn")) {
          return {
            x: 756,
            y: 0,
            left: 756,
            top: 0,
            right: 1484,
            bottom: 200,
            width: 728,
            height: 200,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const presentations = vi.fn(
        async ({ threadId }: { threadId: string }) => ({
          enabled: true,
          items:
            threadId === "thr_a"
              ? [
                  {
                    messageId: T1,
                    workstream: { name: "Snooze", color: null },
                    document: {
                      version: 2,
                      kind: "brief",
                      verdict: { headline: "Latest docked reply" },
                      modules: [
                        {
                          type: "review",
                          items: ["Confirm alignment on the latest turn."],
                        },
                      ],
                      artifacts: [
                        {
                          label: "RFC",
                          url: "https://example.com/rfc",
                        },
                      ],
                    },
                  },
                ]
              : [],
        }),
      );
      const state = vi.fn(async () => ({
        recaps: {
          thr_a: {
            id: "recap_t1",
            turnId: "t1",
            state: "complete",
            headline: "Latest docked reply",
          },
        },
        dismissedRecaps: [],
        workstreams: [],
        assignments: {},
        goals: {},
        pendingSuggestions: 0,
      }));
      renderSlot(
        { component: PostTurnDocuments },
        {},
        { rpc: { presentations, state } as never },
      );

      await waitFor(() => {
        expect(state).toHaveBeenCalled();
        const host = target.querySelector<HTMLElement>(
          "[data-ws-post-turn][data-ws-has-enhanced-response]",
        );
        expect(host).not.toBeNull();
        // Artifacts stay hidden while the turn's recap card is docked,
        // confirming docked === true, while overhang still aligns the reply.
        expect(target.querySelector("[data-doc-artifacts]")).toBeNull();
        expect(host?.hasAttribute("data-ws-enhanced-overhang")).toBe(true);
        expect(host?.style.getPropertyValue("--ws-enhanced-margin")).toBe(
          "224px",
        );
      });
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("renders relative timestamps in enhanced responses (with and without eyebrow), Plans, and block documents", async () => {
    const now = Date.parse("2026-12-11T19:33:00.000Z");
    const generatedAt = now - 31 * 60_000;
    const oldAt = now - 35 * 24 * 60 * 60_000;

    expect(formatDocumentAge(now - 10_000, now)).toBe("just now");
    expect(formatDocumentAge(generatedAt, now)).toBe("31 minutes ago");
    expect(formatDocumentAge(now - 3 * 60 * 60_000, now)).toBe("3 hours ago");
    expect(formatDocumentAge(now - 4 * 24 * 60 * 60_000, now)).toBe(
      "4 days ago",
    );
    expect(formatDocumentAge(oldAt, now)).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
        new Date(oldAt),
      ),
    );

    const labeledEnhancedResponse = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: {
        label: "Ready for review",
        headline: "Updated cache invalidation before reconnect",
      },
      lead: "Stale entries clear before new reads.",
      modules: [
        {
          type: "list" as const,
          title: "Details",
          items: ["Added regression test."],
        },
      ],
    };
    const unlabeledEnhancedResponse = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: { headline: "Updated cache invalidation before reconnect" },
      lead: "Stale entries clear before new reads.",
      modules: [
        {
          type: "list" as const,
          title: "Details",
          items: ["Added regression test."],
        },
      ],
    };

    const { container, rerender } = render(
      <FixedClock.Provider value={now}>
        <DocumentView
          document={labeledEnhancedResponse}
          workstream={{ name: "Core Storage", color: { hue: 295, level: 0 } }}
          createdAt={generatedAt}
          copy={{ label: "Copy", icon: null }}
        />
      </FixedClock.Provider>,
    );

    const labeledTime = container.querySelector<HTMLElement>(
      "[data-doc-enhanced-header] .ws-enhanced-top-row time[data-doc-timestamp]",
    );
    expect(labeledTime?.textContent).toBe("31 minutes ago");
    expect(labeledTime?.getAttribute("dateTime")).toBe(
      new Date(generatedAt).toISOString(),
    );
    expect(labeledTime?.getAttribute("aria-label")).toBe(
      `Generated 31 minutes ago, ${formatDocumentExactTime(generatedAt)}`,
    );

    // Without an eyebrow, the top rule still draws inline alongside the timestamp.
    rerender(
      <FixedClock.Provider value={now}>
        <DocumentView
          document={unlabeledEnhancedResponse}
          workstream={{ name: "Core Storage", color: { hue: 295, level: 0 } }}
          createdAt={generatedAt}
          copy={{ label: "Copy", icon: null }}
        />
      </FixedClock.Provider>,
    );
    const unlabeledHeader = container.querySelector<HTMLElement>(
      "[data-doc-enhanced-header]",
    );
    expect(unlabeledHeader?.hasAttribute("data-has-eyebrow")).toBe(true);
    expect(
      unlabeledHeader?.querySelector(".ws-enhanced-top-rule"),
    ).not.toBeNull();
    expect(
      unlabeledHeader?.querySelector("time[data-doc-timestamp]")?.textContent,
    ).toBe("31 minutes ago");

    // Plans show the timestamp in the masthead top row beside plan actions.
    rerender(
      <FixedClock.Provider value={now}>
        <DocumentView
          document={SETTINGS_PLAN}
          workstream={{ name: "Core Storage", color: null }}
          createdAt={now - 2 * 60 * 60_000}
          copy={{ label: "Copy", icon: null }}
        />
      </FixedClock.Provider>,
    );
    expect(
      container.querySelector(
        "[data-doc-plan-header] .ws-enhanced-top-row time[data-doc-timestamp]",
      )?.textContent,
    ).toBe("2 hours ago");

    // Legacy block documents show the timestamp in their header bar.
    rerender(
      <FixedClock.Provider value={now}>
        <DocumentView
          document={DEPLOYED_CHANGE}
          workstream={{ name: "Core Storage", color: null }}
          createdAt={oldAt}
          copy={{ label: "Copy", icon: null }}
        />
      </FixedClock.Provider>,
    );
    expect(
      container.querySelector("header time[data-doc-timestamp]")?.textContent,
    ).toBe(formatDocumentAge(oldAt, now));
  });

  it("passes createdAt from the presentations RPC into mounted enhanced responses", async () => {
    const target = row(T1);
    const createdAt = Date.now() - 15 * 60_000;
    const brief = {
      version: 2,
      kind: "brief",
      verdict: { label: "Done", headline: "Finished the audit" },
      lead: "All checks passed.",
      modules: [
        { type: "list", title: "Summary", items: ["No blockers found."] },
      ],
    };

    mount(() => [{ messageId: T1, document: brief, createdAt }]);
    await waitFor(() =>
      expect(
        target.querySelector("time[data-doc-timestamp]")?.textContent,
      ).toBe("15 minutes ago"),
    );
  });

  it("keeps hook order stable when ThreadChip switches between interactions.thread and static fallback", () => {
    const brief = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: { label: "Done", headline: "Tracked @thread:thr_demo" },
      lead: "Follow-up in @thread:thr_demo.",
      modules: [
        {
          type: "list" as const,
          title: "Summary",
          items: ["See @thread:thr_demo."],
        },
      ],
    };
    const renderMention = (id: string) => (
      <span data-testid="interaction-mention">{`interaction:${id}`}</span>
    );

    const docProps = {
      document: brief,
      workstream: null,
      copy: { label: "Copy", icon: null },
    };

    const { container, rerender } = render(
      <DocumentInteractionsContext.Provider value={{ thread: renderMention }}>
        <DocumentView {...docProps} />
      </DocumentInteractionsContext.Provider>,
    );
    expect(
      container.querySelector("[data-testid='interaction-mention']")
        ?.textContent,
    ).toBe("interaction:thr_demo");

    // Switching interactions.thread off and back on must not throw a hook-order error.
    rerender(
      <DocumentInteractionsContext.Provider value={{}}>
        <DocumentView {...docProps} />
      </DocumentInteractionsContext.Provider>,
    );
    expect(
      container.querySelector("[data-doc-thread='thr_demo']")?.textContent,
    ).toContain("thr_demo");

    rerender(
      <DocumentInteractionsContext.Provider value={{ thread: renderMention }}>
        <DocumentView {...docProps} />
      </DocumentInteractionsContext.Provider>,
    );
    expect(
      container.querySelector("[data-testid='interaction-mention']")
        ?.textContent,
    ).toBe("interaction:thr_demo");
  });

  it("applyDecisionDraft writes, replaces in place while rebasing mentions, and never overwrites unrelated user text", () => {
    const empty: ComposerDraftSnapshot = {
      text: "",
      mentions: [],
      attachments: [],
    };
    expect(applyDecisionDraft(empty, "Use 15m wait.", null)).toEqual({
      text: "Use 15m wait.",
      mentions: [],
    });

    // Appends without overwriting unrelated text or mentions.
    const existingMention = {
      kind: "thread" as const,
      threadId: "thr_ref",
      from: 4,
      to: 12,
      label: "@thr_ref",
    };
    const withUserText: ComposerDraftSnapshot = {
      text: "See @thr_ref too.",
      mentions: [existingMention],
      attachments: [],
    };
    const appended = applyDecisionDraft(withUserText, "Use 15m wait.", null);
    expect(appended).toEqual({
      text: "See @thr_ref too.\n\nUse 15m wait.",
      mentions: [existingMention],
    });

    // Replaces previous drafted text in place and rebases any mention after it.
    const trailingMention = {
      kind: "thread" as const,
      threadId: "thr_after",
      from: 24,
      to: 34,
      label: "@thr_after",
    };
    const withTrailing: ComposerDraftSnapshot = {
      text: "Note.\n\nUse 15m wait.\n\ncc @thr_after",
      mentions: [trailingMention],
      attachments: [],
    };
    const replaced = applyDecisionDraft(
      withTrailing,
      "Always jump straight to #1.",
      "Use 15m wait.",
    );
    const delta = "Always jump straight to #1.".length - "Use 15m wait.".length;
    expect(replaced).toEqual({
      text: "Note.\n\nAlways jump straight to #1.\n\ncc @thr_after",
      mentions: [
        {
          ...trailingMention,
          from: trailingMention.from + delta,
          to: trailingMention.to + delta,
        },
      ],
    });
  });

  it("renders DecisionsModule with neutral RadioGroup, drafts via thread composer bridge, and renders discussion.items", () => {
    installTestPluginRuntime();
    let draft: ComposerDraftSnapshot = {
      text: "Keep mobile layout in mind.",
      mentions: [],
      attachments: [],
    };
    const submitSpy = vi.fn();
    const fakeComposer = {
      replace: vi.fn(
        (
          next:
            | ComposerDraftReplacement
            | ((current: ComposerDraftSnapshot) => ComposerDraftReplacement),
        ) => {
          const updated = typeof next === "function" ? next(draft) : next;
          draft = {
            text: updated.text,
            mentions: updated.mentions,
            attachments: updated.attachments ?? draft.attachments,
          };
        },
      ),
      submit: submitSpy,
    } as unknown as PluginComposerApi;

    function BridgeRegistrar({
      threadId,
      enabled = true,
    }: {
      threadId: string;
      enabled?: boolean;
    }) {
      useRegisterThreadComposer(threadId, fakeComposer, enabled);
      return null;
    }

    const proposalBrief = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: { label: "Proposal", headline: "Protect waiting reviews" },
      modules: [
        {
          type: "decisions" as const,
          title: "Confirm before coding",
          intro: "Choose your defaults below.",
          items: [
            {
              prompt: "Wait window",
              options: [
                {
                  label: "Wait 15 min",
                  description: "Keeps urgent work uninterrupted.",
                  recommended: true,
                  replyText: "Use the 15-minute wait window.",
                },
                {
                  label: "Immediate #1",
                  replyText: "Place waiting reviews at #1 immediately.",
                },
              ],
            },
            {
              prompt: "Recency rule",
              options: [
                {
                  label: "Overdue wins",
                  recommended: true,
                  replyText: "Let overdue reviews beat recency.",
                },
                {
                  label: "Recency wins",
                  replyText: "Let recency always win.",
                },
              ],
            },
          ],
        },
        {
          type: "discussion" as const,
          title: "Thresholds and fields",
          items: [
            {
              label: "Slot floor",
              text: ["Uses ", { code: "Math.min(2, Math.floor(shown / 2))" }],
              detail: "Keeps up to two rows visible.",
            },
          ],
        },
      ],
    };

    const { container } = render(
      <>
        <BridgeRegistrar threadId="thr_dec" />
        <DocumentInteractionsContext.Provider
          value={{
            draftReply: (next, prev) =>
              draftThreadComposerReply("thr_dec", next, prev),
          }}
        >
          <DocumentView
            document={proposalBrief}
            workstream={null}
            copy={{ label: "Copy", icon: null }}
          />
        </DocumentInteractionsContext.Provider>
      </>,
    );

    // Mount must not mutate the user's composer draft.
    expect(draft.text).toBe("Keep mobile layout in mind.");
    expect(submitSpy).not.toHaveBeenCalled();

    // Discussion disclosure renders structured KeyValueList items.
    const discussion = container.querySelector("[data-doc-discussion]");
    expect(discussion).not.toBeNull();
    expect(discussion?.querySelector("[data-ws-kv]")).not.toBeNull();
    expect(discussion?.textContent).toContain("Slot floor");
    expect(discussion?.textContent).toContain("Keeps up to two rows visible.");

    // DecisionsModule sits inside ws-enhanced-gutter-section with RadioGroup radios.
    const decisionsEl = container.querySelector("[data-doc-decisions]");
    expect(decisionsEl?.className).toContain("ws-enhanced-gutter-section");
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);

    // Selecting item 1 option 1 appends without overwriting user text and never submits.
    fireEvent.click(radios[0]!);
    expect(draft.text).toBe(
      "Keep mobile layout in mind.\n\nUse the 15-minute wait window.",
    );
    expect(submitSpy).not.toHaveBeenCalled();
    expect(
      container.querySelector("[data-doc-decisions-status]")?.textContent,
    ).toBe("Added to reply draft");

    // Selecting item 2 option 2 updates the drafted block in place.
    fireEvent.click(radios[3]!);
    expect(draft.text).toBe(
      "Keep mobile layout in mind.\n\nUse the 15-minute wait window.\nLet recency always win.",
    );

    // Switching item 1 to option 2 replaces only the drafted block, keeping prefix intact.
    fireEvent.click(radios[1]!);
    expect(draft.text).toBe(
      "Keep mobile layout in mind.\n\nPlace waiting reviews at #1 immediately.\nLet recency always win.",
    );
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it("renders FlowModule SVG with lanes/exits and BarsModule in both discrete-slot and proportional-strip modes", () => {
    const visualDoc = {
      version: 2 as const,
      kind: "brief" as const,
      verdict: { label: "Proposal", headline: "Queue lifecycle and slot caps" },
      modules: [
        {
          type: "flow" as const,
          title: "Read lifecycle",
          lanes: [
            {
              label: "Normal thread",
              tone: "neutral" as const,
              steps: ["Turn finishes", "Open and read", "Cleared"],
            },
            {
              label: "Protected thread",
              tone: "attention" as const,
              steps: ["Turn finishes", "Open and read", "Stays on list"],
              exits: [
                { label: "Reply" },
                { label: "Dismiss", detail: "Clears this turn" },
              ],
            },
          ],
        },
        {
          type: "bars" as const,
          title: "Slot guardrails",
          items: [
            {
              label: "Protected slot floor",
              summary: "2 of 5 slots",
              segments: [
                { label: "Active", count: 3, tone: "neutral" as const },
                { label: "Reserved", count: 2, tone: "attention" as const },
              ],
            },
            {
              label: "Tenant backfill",
              summary: "493 tenants",
              segments: [
                {
                  label: "Migrated (420)",
                  count: 420,
                  tone: "complete" as const,
                },
                { label: "Running (70)", count: 70, tone: "accent" as const },
                { label: "Failed (3)", count: 3, tone: "failed" as const },
              ],
            },
          ],
        },
      ],
    };

    const { container } = render(
      <DocumentView
        document={visualDoc}
        workstream={null}
        copy={{ label: "Copy", icon: null }}
      />,
    );

    const flowEl = container.querySelector("[data-doc-flow]");
    expect(flowEl?.className).toContain("ws-enhanced-gutter-section");
    expect(flowEl?.querySelectorAll("[data-doc-flow-lane]")).toHaveLength(2);
    expect(flowEl?.querySelector("svg")?.getAttribute("aria-label")).toContain(
      "Protected thread: Turn finishes -> Open and read -> Stays on list",
    );

    const barItems = container.querySelectorAll("[data-doc-bar-item]");
    expect(barItems).toHaveLength(2);
    // First bar has 5 discrete integer slots -> renders 5 labeled cells.
    expect(barItems[0]?.getAttribute("data-bar-mode")).toBe("slots");
    expect(barItems[0]?.querySelectorAll("[data-doc-bar-cell]")).toHaveLength(
      5,
    );
    // Second bar has 493 total -> renders continuous proportional strip + legend.
    expect(barItems[1]?.getAttribute("data-bar-mode")).toBe("strip");
    expect(
      barItems[1]?.querySelectorAll("[data-doc-bar-segment]"),
    ).toHaveLength(3);
    expect(barItems[1]?.textContent).toContain("Migrated (420)");
    expect(barItems[1]?.textContent).toContain("85%");
  });

  it("renders multi-paragraph finding detail and structured titled list, rows, and continuation blocks", () => {
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      verdict: {
        label: "Disposition review",
        headline: "Persistent sandboxes have no retention TTL",
      },
      modules: [
        {
          type: "findings",
          sections: [
            {
              title: "Retention gaps",
              items: [
                {
                  kind: "risk",
                  summary: "Persistent sandboxes outlive their sessions.",
                  detail: [
                    "First paragraph with ",
                    { code: "persistent: true" },
                    ".\n\nSecond paragraph with ",
                    { url: "https://example.com/t-101", label: "T-101" },
                    ".",
                  ],
                  blocks: [
                    {
                      type: "list",
                      items: [
                        {
                          text: "CLI sessions",
                          detail: "No delete endpoint.",
                        },
                        "Slack threads",
                      ],
                    },
                    {
                      type: "rows",
                      title: "Related tickets",
                      items: [
                        {
                          label: "T-101",
                          text: [
                            {
                              url: "https://example.com/t-101",
                              label: "Retention cascades",
                            },
                          ],
                          detail: "In Progress, misses sandboxes.",
                        },
                      ],
                    },
                    {
                      type: "list",
                      title: "Steps",
                      ordered: true,
                      items: ["1. Create sandbox", "2. Prune team"],
                    },
                  ],
                  action: "Fold cleanup into T-101.",
                },
                {
                  kind: "bug",
                  summary: "List-only finding without detail paragraph.",
                  blocks: [
                    {
                      type: "list",
                      items: ["Drops secondary rows."],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const { container } = render(
      <DocumentView
        document={doc}
        workstream={null}
        copy={{ label: "Copy", icon: null }}
      />,
    );

    const sheets = container.querySelectorAll("[data-doc-finding-sheet]");
    expect(sheets).toHaveLength(2);

    // Multi-paragraph detail splits on blank lines while preserving inline spans.
    const firstSheet = sheets[0]!;
    const detailParagraphs = firstSheet.querySelectorAll(
      ":scope > div > div > div.space-y-2 > p",
    );
    expect(detailParagraphs).toHaveLength(2);
    expect(detailParagraphs[0]?.textContent).toContain("persistent: true");
    expect(detailParagraphs[1]?.textContent).toContain("Second paragraph");
    expect(detailParagraphs[1]?.textContent).toContain("T-101");

    // Untitled list following detail renders as a continuation without a top divider.
    const continuationList = firstSheet.querySelector(
      '[data-doc-path="modules[0].sections[0].items[0].blocks[0]"]',
    );
    expect(continuationList?.className).not.toContain("border-t");
    expect(
      continuationList?.querySelector("span.font-medium")?.textContent,
    ).toBe("CLI sessions");

    // Titled rows block renders its heading and KeyValueList rows.
    const rowsBlock = firstSheet.querySelector("[data-doc-finding-rows]");
    expect(rowsBlock?.querySelector("h4")?.textContent).toBe("Related tickets");
    expect(rowsBlock?.querySelector("dt")?.textContent).toBe("T-101");
    expect(rowsBlock?.querySelector("dd")?.textContent).toContain(
      "Retention cascades",
    );
    expect(rowsBlock?.querySelector("dd")?.textContent).toContain(
      "In Progress, misses sandboxes.",
    );

    // Titled ordered list strips duplicated numbers.
    const orderedBlock = firstSheet.querySelector(
      '[data-doc-path="modules[0].sections[0].items[0].blocks[2]"]',
    );
    expect(orderedBlock?.querySelector("h4")?.textContent).toBe("Steps");
    expect(orderedBlock?.textContent).toContain("Create sandbox");
    expect(orderedBlock?.textContent).not.toContain("1. Create sandbox");

    // Finding with blocks and no detail falls back to the kind's detail heading.
    const secondSheet = sheets[1]!;
    expect(secondSheet.querySelector("h4")?.textContent).toBe("What happens");
  });

  it("aligns discussion summary, artifact links, trailing commits, and original toggle on one footer axis", async () => {
    const target = row(T1);
    mount(() => [
      {
        messageId: T1,
        document: {
          version: 2,
          kind: "brief",
          verdict: { headline: "Footer alignment check" },
          modules: [
            {
              type: "discussion",
              title: "Scope and recurrence",
              paragraphs: ["Details."],
            },
          ],
          artifacts: [{ label: "Spec", url: "https://example.com/spec" }],
        },
      },
    ]);

    await waitFor(() =>
      expect(target.querySelector("[data-doc-discussion]")).not.toBeNull(),
    );

    const discSummary = target.querySelector("[data-doc-discussion] > summary");
    const toggleBtn = target.querySelector("[data-ws-toggle-original]");
    expect(discSummary?.className).toContain("gap-1.5");
    expect(toggleBtn?.className).toContain("-ml-1");
    expect(toggleBtn?.className).toContain("px-1");
    expect(toggleBtn?.className).toContain("gap-1.5");

    // Body-less enhanced responses with only trailing commits still indent onto the spine.
    const { container } = render(
      <DocumentInteractionsContext.Provider
        value={{
          commitDisclosure: (placement) =>
            placement === "trailing" ? (
              <div data-testid="trailing-commit">abc1234</div>
            ) : null,
        }}
      >
        <DocumentView
          document={{
            version: 2,
            kind: "brief",
            verdict: { headline: "Commit-only reply" },
            modules: [],
          }}
          workstream={null}
          copy={{ label: "Copy", icon: null }}
        />
      </DocumentInteractionsContext.Provider>,
    );
    const trailingWrapper = container.querySelector(
      '[data-testid="trailing-commit"]',
    )?.parentElement;
    expect(trailingWrapper?.className).toContain("ws-enhanced-spine");
  });
});
