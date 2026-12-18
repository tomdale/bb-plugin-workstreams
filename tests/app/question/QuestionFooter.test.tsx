// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  ReadableStream,
  WritableStream,
  TransformStream,
} from "node:stream/web";
import { compile } from "tailwindcss";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect } from "vitest";
import { ThreadCard } from "../../../src/app/page/queue/QueueItem.tsx";
import {
  CARD_SURFACE_CLASS,
  INLINE_CARD_MAX_HEIGHT_VAR,
} from "../../../src/app/kits/cards/index.ts";
import { QuestionForm } from "../../../src/app/question/question-form.tsx";
import { QUESTION_CARD_CLASS } from "../../../src/app/question/question-presentation.tsx";
import { payload } from "./submission-fixture.ts";

Object.assign(globalThis, { ReadableStream, WritableStream, TransformStream });
const { browserTest, browserUnavailable } =
  await import("../browser-fixture.ts");

const require = createRequire(import.meta.url);
const theme = readFileSync(require.resolve("tailwindcss/theme.css"), "utf8");
const preflight = readFileSync(
  require.resolve("tailwindcss/preflight.css"),
  "utf8",
);
afterEach(cleanup);

browserTest.skipIf(browserUnavailable)(
  "aligns queue and thread question footers without clipping their buttons",
  { timeout: 30_000 },
  async ({ browser }) => {
    for (const width of [390, 1280]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width === 390,
      });
      const page = await context.newPage();
      try {
        for (const layout of ["queue", "thread"] as const) {
          for (const step of ["single", "first", "last"] as const) {
            function Card() {
              const form = (
                <QuestionForm
                  questions={
                    step === "single"
                      ? [payload.questions[0]!]
                      : payload.questions
                  }
                  disabled={false}
                  cancelDisabled={false}
                  onSubmit={() => {}}
                  onCancel={() => {}}
                />
              );
              return layout === "queue" ? (
                <div data-test-card>
                  <ThreadCard
                    card={{
                      kind: "needs",
                      tone: "needs-input",
                      label: "Needs input",
                      line: null,
                    }}
                    threadId="thread"
                    files={null}
                    age="now"
                    question={form}
                  />
                </div>
              ) : (
                <div data-test-card className={QUESTION_CARD_CLASS}>
                  {form}
                </div>
              );
            }
            const slot = renderSlot({ component: Card }, {});
            if (step === "last")
              await userEvent.click(slot.getByRole("tab", { name: "Notes" }));
            const classes = [
              ...slot.container.querySelectorAll("[class]"),
            ].flatMap((element) => [...element.classList]);
            const compiler = await compile(`${theme}\n@tailwind utilities;`);
            const css = compiler.build(classes);
            await page.setContent(
              `<style>${preflight}\n${css}\n[data-test-card] { width: ${width === 390 ? 350 : 680}px; margin: 20px; } body { font-family: sans-serif; }</style>${slot.container.innerHTML}`,
            );
            const bounds = await page.evaluate(() => {
              const card =
                document.querySelector<HTMLElement>("[data-test-card]")!;
              const buttons = [
                ...card.querySelectorAll<HTMLButtonElement>("button"),
              ];
              const cancel = buttons.find(
                (button) => button.textContent === "Dismiss",
              )!;
              const submit = buttons.find((button) =>
                ["Submit", "Next"].includes(button.textContent!),
              )!;
              const footer = cancel.parentElement!;
              const heading =
                card.querySelector<HTMLElement>('[role="heading"]')!;
              const box = (element: HTMLElement) =>
                element.getBoundingClientRect().toJSON();
              return {
                card: box(card),
                footer: box(footer),
                cancel: box(cancel),
                submit: box(submit),
                heading: box(heading),
                cancelPadding: parseFloat(getComputedStyle(cancel).paddingLeft),
              };
            });
            expect(
              bounds.footer.left - bounds.card.left,
              `${layout} ${width} ${step}: left edge`,
            ).toBeCloseTo(1, 0);
            expect(
              bounds.card.right - bounds.footer.right,
              `${layout} ${width} ${step}: right edge`,
            ).toBeCloseTo(1, 0);
            expect(
              bounds.card.bottom - bounds.footer.bottom,
              `${layout} ${width} ${step}: bottom edge`,
            ).toBeCloseTo(1, 0);
            expect(bounds.cancel.top).toBeCloseTo(bounds.submit.top, 0);
            expect(bounds.cancel.bottom).toBeCloseTo(bounds.submit.bottom, 0);
            expect(bounds.footer.bottom - bounds.cancel.bottom).toBeCloseTo(
              6,
              0,
            );
            expect(bounds.cancel.left + bounds.cancelPadding).toBeCloseTo(
              bounds.heading.left,
              0,
            );
            expect(bounds.card.right - bounds.submit.right).toBeCloseTo(17, 0);
            slot.lifecycle.unmount();
          }
        }
      } finally {
        await context.close();
      }
    }
  },
);

browserTest.skipIf(browserUnavailable)(
  "caps inline question card height to content viewport, shrinking artifacts before scrolling options",
  { timeout: 30_000 },
  async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 938 },
    });
    const page = await context.newPage();
    try {
      const longArtifact = Array.from(
        { length: 40 },
        (_, i) =>
          `Candidate thread ${i + 1}: cleaned up worktree and merged PR.`,
      ).join("\n");
      const artifactQuestion = {
        id: "q0",
        prompt: "Which thread batches should I archive?",
        shortLabel: "Archive",
        multiSelect: true,
        allowFreeText: true,
        artifacts: [
          {
            title: "Archive candidates (40 threads)",
            format: "text" as const,
            content: longArtifact,
          },
        ],
        options: [
          {
            value: "o0",
            label: "Superseded + finished one-offs (Recommended)",
            description:
              "4 finished threads with clean worktrees and no open pull requests.",
          },
          {
            value: "o1",
            label: "Recent merged < 24h (5 threads)",
            description: "5 shipped threads merged today with clean branches.",
          },
          {
            value: "o2",
            label: "Also snoozed shipped & Mon prep (2)",
            description: "2 snoozed follow-ups already resolved upstream.",
          },
        ],
      };
      const manyOptionsQuestion = {
        id: "q1",
        prompt: "Pick every target to clean?",
        shortLabel: "Targets",
        multiSelect: true,
        allowFreeText: true,
        options: Array.from({ length: 18 }, (_, i) => ({
          value: `m${i}`,
          label: `Cleanup target ${i + 1}`,
          description: `Description line for target ${i + 1} with extra detail.`,
        })),
      };

      const maxOuterHeight = 652;
      const maxInnerHeight = maxOuterHeight - 26;

      for (const scenario of [
        {
          name: "artifact-shrink",
          questions: [artifactQuestion, manyOptionsQuestion],
        },
        { name: "options-scroll", questions: [manyOptionsQuestion] },
      ] as const) {
        const slot = renderSlot(
          {
            component: () => (
              <div
                data-test-card
                className={CARD_SURFACE_CLASS}
                style={
                  {
                    [INLINE_CARD_MAX_HEIGHT_VAR]: `${maxInnerHeight}px`,
                  } as React.CSSProperties
                }
              >
                <QuestionForm
                  questions={scenario.questions}
                  disabled={false}
                  cancelDisabled={false}
                  layout="inline"
                  maxHeightPx={maxInnerHeight}
                  onSubmit={() => {}}
                  onCancel={() => {}}
                />
              </div>
            ),
          },
          {},
        );
        const classes = [...slot.container.querySelectorAll("[class]")].flatMap(
          (element) => [...element.classList],
        );
        const compiler = await compile(`${theme}\n@tailwind utilities;`);
        const css = compiler.build(classes);
        await page.setContent(
          `<style>${preflight}\n${css}\n[data-test-card] { width: 680px; margin: 16px; } body { font-family: sans-serif; }</style>${slot.container.innerHTML}`,
        );
        const metrics = await page.evaluate(() => {
          const card = document.querySelector<HTMLElement>("[data-test-card]")!;
          const body = card.querySelector<HTMLElement>(".overflow-y-auto")!;
          const artifact = card.querySelector<HTMLElement>(
            "[data-ws-question-artifacts]",
          );
          const buttons = [
            ...card.querySelectorAll<HTMLButtonElement>("button"),
          ];
          const dismiss = buttons.find((b) => b.textContent === "Dismiss")!;
          const footer = dismiss.parentElement!;
          const cardRect = card.getBoundingClientRect();
          const footerRect = footer.getBoundingClientRect();
          return {
            cardHeight: cardRect.height,
            cardBottom: cardRect.bottom,
            footerBottom: footerRect.bottom,
            bodyClientHeight: body.clientHeight,
            bodyScrollHeight: body.scrollHeight,
            artifactHeight: artifact
              ? artifact.getBoundingClientRect().height
              : null,
          };
        });
        expect(
          metrics.cardHeight,
          `${scenario.name}: outer card height stays within viewport cap`,
        ).toBeLessThanOrEqual(maxOuterHeight + 1);
        expect(
          metrics.cardBottom - metrics.footerBottom,
          `${scenario.name}: footer stays flush inside bottom border`,
        ).toBeCloseTo(1, 0);
        if (scenario.name === "artifact-shrink") {
          expect(metrics.artifactHeight).not.toBeNull();
          expect(metrics.artifactHeight!).toBeGreaterThanOrEqual(119);
          expect(metrics.artifactHeight!).toBeLessThan(384);
          expect(metrics.bodyScrollHeight).toBeLessThanOrEqual(
            metrics.bodyClientHeight + 1,
          );
        } else {
          expect(metrics.bodyScrollHeight).toBeGreaterThan(
            metrics.bodyClientHeight,
          );
        }
        slot.lifecycle.unmount();
      }
    } finally {
      await context.close();
    }
  },
);
