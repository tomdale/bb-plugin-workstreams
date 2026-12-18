/** @vitest-environment jsdom */
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttachmentChipList,
  CARD_DESCRIPTION_CLASS,
  CARD_DETAILS_CLASS,
  CARD_DETAILS_INLINE_CLASS,
  CARD_LABEL_CLASS,
  CARD_MARKDOWN_CLASS,
  CARD_PROMPT_CLASS,
  CARD_SURFACE_CLASS,
  CardActionFooter,
  CardModalShell,
  CarouselNav,
  HistoryDisclosureCard,
  MarkdownEditor,
  NoteComposer,
  OPTION_TEXT_INDENT,
  QUESTION_CARD_CLASS,
  ReviewModalHeader,
  ReviewModalNavButtons,
  ReviewModalSidebar,
  StepRail,
  isTypingTarget,
  moveStepFocus,
  useTimelineHistoryLoader,
  type AttachmentChipItem,
  type MarkdownEditorView,
  type StepRailItem,
  type StepRailTone,
} from "../../src/app/kits/cards/index.ts";
import {
  DESCRIPTION_CLASS,
  DETAILS_CLASS,
  DETAILS_INLINE_CLASS,
  LABEL_CLASS,
  MARKDOWN_CLASS,
  OPTION_TEXT_INDENT as QUESTION_OPTION_TEXT_INDENT,
  PROMPT_CLASS,
  QUESTION_CARD_CLASS as QUESTION_PRESENTATION_CARD_CLASS,
} from "../../src/app/question/question-presentation.tsx";

beforeEach(() => {
  // `Icon` and `Hint` are host components the test runtime draws.
  installTestPluginRuntime();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** An element's classes, so a test names one without matching a substring. */
const classes = (element: Element | null | undefined): string[] =>
  (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

describe("card typography classes", () => {
  it("is the single source for the question card's classes", () => {
    expect(QUESTION_PRESENTATION_CARD_CLASS).toBe(QUESTION_CARD_CLASS);
    expect(PROMPT_CLASS).toBe(CARD_PROMPT_CLASS);
    expect(MARKDOWN_CLASS).toBe(CARD_MARKDOWN_CLASS);
    expect(DETAILS_CLASS).toBe(CARD_DETAILS_CLASS);
    expect(DETAILS_INLINE_CLASS).toBe(CARD_DETAILS_INLINE_CLASS);
    expect(LABEL_CLASS).toBe(CARD_LABEL_CLASS);
    expect(DESCRIPTION_CLASS).toBe(CARD_DESCRIPTION_CLASS);
    expect(QUESTION_OPTION_TEXT_INDENT).toBe(OPTION_TEXT_INDENT);
  });

  it("separates the docked card from the inline surface by centering", () => {
    expect(QUESTION_CARD_CLASS.split(" ")).toContain("mx-auto");
    expect(CARD_SURFACE_CLASS).not.toContain("mx-auto");
    expect(CARD_SURFACE_CLASS).toContain("@container/question");
  });
});

describe("isTypingTarget", () => {
  it("accepts inputs, textareas, selects, and contenteditable elements", () => {
    expect(isTypingTarget(document.createElement("input"))).toBe(true);
    expect(isTypingTarget(document.createElement("textarea"))).toBe(true);
    expect(isTypingTarget(document.createElement("select"))).toBe(true);
    const editable = document.createElement("div");
    // jsdom does not implement `isContentEditable`.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingTarget(editable)).toBe(true);
  });

  it("rejects other elements and non-elements", () => {
    expect(isTypingTarget(document.createElement("button"))).toBe(false);
    expect(isTypingTarget(document.createElement("div"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });
});

describe("CardModalShell", () => {
  function Shell(props: Partial<Parameters<typeof CardModalShell>[0]>) {
    return (
      <CardModalShell
        open
        onOpenChange={() => {}}
        title="Review pull request"
        {...props}
      >
        <button type="button">First</button>
        <input aria-label="Reply" />
      </CardModalShell>
    );
  }

  it("names the dialog and renders its children", () => {
    render(<Shell />);
    const dialog = screen.getByRole("dialog", { name: "Review pull request" });
    expect(within(dialog).getByRole("button", { name: "First" })).toBeTruthy();
  });

  it("renders nothing while closed", () => {
    render(<Shell open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sizes the dialog wide by default and medium on request", () => {
    const { rerender } = render(<Shell />);
    expect(classes(screen.getByRole("dialog"))).toContain(
      "w-[min(96vw,84rem)]",
    );
    rerender(<Shell size="medium" />);
    expect(classes(screen.getByRole("dialog"))).toContain("max-w-4xl");
    expect(classes(screen.getByRole("dialog"))).not.toContain(
      "w-[min(96vw,84rem)]",
    );
  });

  it("appends a caller class", () => {
    render(<Shell className="custom-shell" />);
    expect(classes(screen.getByRole("dialog"))).toContain("custom-shell");
  });

  it("focuses focusRef on open instead of the first control", async () => {
    const focusRef = createRef<HTMLElement>();
    render(
      <CardModalShell
        open
        onOpenChange={() => {}}
        title="Focus"
        focusRef={focusRef}
      >
        <button type="button">First</button>
        <textarea ref={focusRef as never} aria-label="Target" />
      </CardModalShell>,
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Target" }),
      ),
    );
  });

  it("cancels an active submit hold on Escape instead of closing", () => {
    const onOpenChange = vi.fn();
    const onCancelHold = vi.fn();
    render(
      <Shell
        onOpenChange={onOpenChange}
        holdRemainingRef={{ current: 3 }}
        onCancelHold={onCancelHold}
      />,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "First" }), {
      key: "Escape",
    });
    expect(onCancelHold).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes on Escape when no hold is running", () => {
    const onOpenChange = vi.fn();
    const onCancelHold = vi.fn();
    render(
      <Shell
        onOpenChange={onOpenChange}
        holdRemainingRef={{ current: null }}
        onCancelHold={onCancelHold}
      />,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "First" }), {
      key: "Escape",
    });
    expect(onCancelHold).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("leaves Escape inside a typing target to the field when guarded", () => {
    const onOpenChange = vi.fn();
    render(<Shell onOpenChange={onOpenChange} guardTypingEscape />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Reply" }), {
      key: "Escape",
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    // Outside the field the same key still closes.
    fireEvent.keyDown(screen.getByRole("button", { name: "First" }), {
      key: "Escape",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes on Escape inside a typing target when not guarded", () => {
    const onOpenChange = vi.fn();
    render(<Shell onOpenChange={onOpenChange} guardTypingEscape={false} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Reply" }), {
      key: "Escape",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("guards typing targets only for the wide size by default", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(<Shell onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Reply" }), {
      key: "Escape",
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    rerender(<Shell size="medium" onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Reply" }), {
      key: "Escape",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("CardActionFooter", () => {
  const footer = (container: HTMLElement) =>
    container.firstElementChild as HTMLElement;

  it("renders left, status, and right slots", () => {
    const { container } = render(
      <CardActionFooter
        left={<button type="button">Back</button>}
        status={<span>3 of 5</span>}
        right={<button type="button">Submit</button>}
      />,
    );
    const [left, right] = Array.from(footer(container).children);
    expect(within(left as HTMLElement).getByText("Back")).toBeTruthy();
    expect(within(right as HTMLElement).getByText("3 of 5")).toBeTruthy();
    expect(within(right as HTMLElement).getByText("Submit")).toBeTruthy();
    // Status precedes the primary action.
    expect(right!.textContent).toBe("3 of 5Submit");
  });

  it("draws the modal variant by default as a padded full-bleed bar", () => {
    const { container } = render(<CardActionFooter right="Go" />);
    expect(classes(footer(container))).toEqual(
      expect.arrayContaining(["px-5", "py-2.5", "border-t", "shrink-0"]),
    );
  });

  it("draws the docked variant with tighter padding", () => {
    const { container } = render(
      <CardActionFooter variant="docked" right="Go" />,
    );
    expect(classes(footer(container))).toEqual(
      expect.arrayContaining(["px-4", "py-2", "shrink-0"]),
    );
  });

  it("pulls the card variant flush with the padded card", () => {
    const { container } = render(
      <CardActionFooter variant="card" right="Go" />,
    );
    expect(classes(footer(container))).toEqual(
      expect.arrayContaining(["-mx-4", "-mb-3", "mt-3"]),
    );
  });

  it("merges caller classes onto the bar and both slots", () => {
    const { container } = render(
      <CardActionFooter
        left="L"
        right="R"
        className="bar"
        leftClassName="lhs"
        rightClassName="rhs"
      />,
    );
    const [left, right] = Array.from(footer(container).children);
    expect(classes(footer(container))).toContain("bar");
    expect(classes(left)).toContain("lhs");
    expect(classes(right)).toContain("rhs");
  });

  it("replaces status and right with a countdown and Undo while holding", () => {
    const onUndo = vi.fn();
    render(
      <CardActionFooter
        left={<button type="button">Back</button>}
        status={<span>3 of 5</span>}
        right={<button type="button">Submit</button>}
        hold={{ label: "Sending in 4s", onUndo }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Sending in 4s");
    expect(screen.queryByText("3 of 5")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    // The left slot stays.
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("restores status and right when the hold is null", () => {
    render(
      <CardActionFooter
        hold={null}
        status={<span>3 of 5</span>}
        right={<button type="button">Submit</button>}
      />,
    );
    expect(screen.getByText("3 of 5")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("styles the Undo button with a custom class", () => {
    render(
      <CardActionFooter
        hold={{ label: "Sending", onUndo: () => {}, buttonClassName: "mine" }}
      />,
    );
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(classes(undo)).toContain("mine");
  });
});

describe("StepRail", () => {
  function items(
    tones: readonly StepRailTone[],
    activeIndex: number,
    onSelect: (index: number) => void = () => {},
  ): StepRailItem[] {
    return tones.map((tone, index) => ({
      id: `step-${index}`,
      hint: `Step ${index + 1}`,
      ariaLabel: `Step ${index + 1}, ${tone}`,
      tone,
      active: index === activeIndex,
      onSelect: () => onSelect(index),
    }));
  }

  const dot = (button: HTMLElement) => button.firstElementChild as HTMLElement;

  it("renders a toolbar with one button per item and marks the active step", () => {
    render(
      <StepRail
        label="Findings"
        items={items(["complete", "skip", "discuss", "undecided"], 2)}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Findings" });
    const buttons = within(toolbar).getAllByRole("button");
    expect(buttons).toHaveLength(4);
    expect(buttons.map((b) => b.getAttribute("aria-current"))).toEqual([
      null,
      null,
      "step",
      null,
    ]);
  });

  it("carries each tone on data-mark and gives each a distinct dot", () => {
    render(
      <StepRail
        label="Findings"
        items={items(["complete", "skip", "discuss", "undecided"], 99)}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("data-mark"))).toEqual([
      "complete",
      "skip",
      "discuss",
      "undecided",
    ]);
    expect(classes(dot(buttons[0]!))).toContain("bg-(--ws-complete-text)");
    expect(classes(dot(buttons[1]!))).toContain("border");
    expect(classes(dot(buttons[1]!))).toContain("bg-transparent");
    expect(classes(dot(buttons[2]!))).toContain("bg-(--ws-needs-input-strong)");
    expect(classes(dot(buttons[3]!))).toContain("bg-foreground/20");
  });

  it("widens the active dot into a pill whatever its tone", () => {
    render(
      <StepRail label="Findings" items={items(["complete", "undecided"], 0)} />,
    );
    const [active, idle] = screen.getAllByRole("button");
    expect(classes(dot(active!))).toContain("w-[18px]");
    expect(classes(dot(active!))).toContain("bg-(--ws-needs-input-strong)");
    expect(classes(dot(idle!))).toContain("w-[7px]");
  });

  it("sizes dots by dotSize", () => {
    render(
      <StepRail
        label="Findings"
        dotSize="md"
        items={items(["undecided", "undecided"], 0)}
      />,
    );
    const [active, idle] = screen.getAllByRole("button");
    expect(classes(dot(active!))).toContain("w-4");
    expect(classes(dot(idle!))).toContain("w-2");
  });

  it("prefers an explicit mark to the tone", () => {
    render(
      <StepRail
        label="Findings"
        items={[{ ...items(["complete"], 0)[0]!, mark: "fixed" }]}
      />,
    );
    expect(screen.getByRole("button").getAttribute("data-mark")).toBe("fixed");
  });

  it("selects a step on click", () => {
    const onSelect = vi.fn();
    render(
      <StepRail
        label="Findings"
        items={items(["undecided", "undecided"], 0, onSelect)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Step 2, undecided" }));
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("stamps custom data attributes on steps and pending slots", () => {
    const { container } = render(
      <StepRail
        label="Findings"
        stepDataAttr="data-ws-finding"
        pendingDataAttr="data-ws-finding-pending"
        pendingCount={2}
        items={items(["undecided"], 0)}
      />,
    );
    expect(container.querySelectorAll("[data-ws-finding]")).toHaveLength(1);
    expect(
      container.querySelectorAll("[data-ws-finding-pending]"),
    ).toHaveLength(2);
    expect(container.querySelector("[data-ws-step]")).toBeNull();
  });

  it("draws streaming placeholders as staggered pulse dots, not buttons", () => {
    const { container } = render(
      <StepRail
        label="Findings"
        pendingCount={3}
        items={items(["undecided"], 0)}
      />,
    );
    const pending = Array.from(
      container.querySelectorAll<HTMLElement>("[data-ws-step-pending]"),
    );
    expect(pending).toHaveLength(3);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    const pulses = pending.map((p) => p.firstElementChild as HTMLElement);
    expect(pulses.every((p) => classes(p).includes("animate-pulse"))).toBe(
      true,
    );
    expect(pulses.map((p) => p.style.animationDelay)).toEqual([
      "0ms",
      "120ms",
      "240ms",
    ]);
  });

  it("draws no pending slots for a negative count", () => {
    const { container } = render(
      <StepRail
        label="Findings"
        pendingCount={-2}
        items={items(["undecided"], 0)}
      />,
    );
    expect(container.querySelectorAll("[data-ws-step-pending]")).toHaveLength(
      0,
    );
  });

  it("appends a terminal check step with its own state and shortcut", () => {
    const onSelect = vi.fn();
    render(
      <StepRail
        label="Findings"
        items={items(["undecided"], 0)}
        terminalStep={{
          hint: "Review and submit",
          ariaLabel: "Review and submit",
          ariaKeyShortcuts: "Meta+Enter",
          mark: "terminal",
          active: true,
          onSelect,
        }}
      />,
    );
    const terminal = screen.getByRole("button", { name: "Review and submit" });
    expect(terminal.getAttribute("aria-current")).toBe("step");
    expect(terminal.getAttribute("aria-keyshortcuts")).toBe("Meta+Enter");
    expect(terminal.getAttribute("data-mark")).toBe("terminal");
    expect(terminal.querySelector("[data-icon='Check']")).not.toBeNull();
    expect(classes(terminal)).toContain("text-(--ws-needs-input-text)");
    fireEvent.click(terminal);
    expect(onSelect).toHaveBeenCalledOnce();
    // The terminal step is the last in the toolbar's tab order.
    const all = screen.getAllByRole("button");
    expect(all.at(-1)).toBe(terminal);
  });

  it("mutes an inactive terminal step", () => {
    render(
      <StepRail
        label="Findings"
        items={items(["undecided"], 0)}
        terminalStep={{
          hint: "Submit",
          ariaLabel: "Submit step",
          active: false,
          onSelect: () => {},
        }}
      />,
    );
    const terminal = screen.getByRole("button", { name: "Submit step" });
    expect(terminal.getAttribute("aria-current")).toBeNull();
    expect(classes(terminal)).toContain("text-muted-foreground");
  });

  it("moves focus and selection with the arrow keys, wrapping at the ends", () => {
    const onSelect = vi.fn();
    render(
      <StepRail
        label="Findings"
        items={items(["undecided", "undecided", "undecided"], 0, onSelect)}
      />,
    );
    const [first, second, third] = screen.getAllByRole("button");
    first!.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    expect(onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(second!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(second);
  });

  it("includes the terminal step in roving focus", () => {
    render(
      <StepRail
        label="Findings"
        items={items(["undecided"], 0)}
        terminalStep={{
          hint: "Submit",
          ariaLabel: "Submit step",
          active: false,
          onSelect: () => {},
        }}
      />,
    );
    const [step, terminal] = screen.getAllByRole("button");
    step!.focus();
    fireEvent.keyDown(step!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(terminal);
  });

  it("ignores other keys and modified arrows", () => {
    const onSelect = vi.fn();
    render(
      <StepRail
        label="Findings"
        items={items(["undecided", "undecided"], 0, onSelect)}
      />,
    );
    const [first] = screen.getAllByRole("button");
    first!.focus();
    fireEvent.keyDown(first!, { key: "Enter" });
    fireEvent.keyDown(first!, { key: "ArrowRight", metaKey: true });
    fireEvent.keyDown(first!, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(first!, { key: "ArrowRight", ctrlKey: true });
    expect(document.activeElement).toBe(first);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows the progress readout unless showProgress is off", () => {
    const { rerender } = render(
      <StepRail
        label="Findings"
        progress="2 of 5 decided"
        items={items(["undecided"], 0)}
      />,
    );
    expect(screen.getByText("2 of 5 decided").getAttribute("aria-live")).toBe(
      "polite",
    );
    rerender(
      <StepRail
        label="Findings"
        progress="2 of 5 decided"
        showProgress={false}
        items={items(["undecided"], 0)}
      />,
    );
    expect(screen.queryByText("2 of 5 decided")).toBeNull();
  });

  it("toggles the step index with an expanded, controlling button", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <StepRail
        label="Findings"
        items={items(["undecided"], 0)}
        indexToggle={{
          open: false,
          onToggle,
          controlsId: "finding-index",
          label: "Index",
        }}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Index" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe("finding-index");
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledOnce();
    rerender(
      <StepRail
        label="Findings"
        items={items(["undecided"], 0)}
        indexToggle={{
          open: true,
          onToggle,
          controlsId: "finding-index",
          label: "Index",
        }}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Index" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("omits the trailing group when there is neither progress nor an index", () => {
    const { container } = render(
      <StepRail label="Findings" items={items(["undecided"], 0)} />,
    );
    expect(container.firstElementChild!.children).toHaveLength(1);
  });

  it("draws a bordered rail by default and a borderless one on request", () => {
    const { container, rerender } = render(
      <StepRail label="Findings" items={items(["undecided"], 0)} />,
    );
    expect(classes(container.firstElementChild)).toContain("border-b");
    rerender(
      <StepRail label="Findings" borderless items={items(["undecided"], 0)} />,
    );
    expect(classes(container.firstElementChild)).not.toContain("border-b");
    expect(classes(container.firstElementChild)).toContain("pt-0.5");
  });
});

describe("moveStepFocus", () => {
  it("does nothing when the event target is not a matching button", () => {
    const onKeyDown = vi.fn((event) => moveStepFocus(event, "[data-step]"));
    const { container } = render(
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={onKeyDown}>
        <button type="button" data-step="">
          A
        </button>
        <button type="button">B</button>
      </div>,
    );
    const outsider = container.querySelectorAll("button")[1]!;
    const event = createEvent.keyDown(outsider, { key: "ArrowRight" });
    fireEvent(outsider, event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("prevents default and stops propagation on a handled arrow", () => {
    const outer = vi.fn();
    const { container } = render(
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={outer}>
        {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
        <div onKeyDown={(event) => moveStepFocus(event, "[data-step]")}>
          <button type="button" data-step="">
            A
          </button>
          <button type="button" data-step="">
            B
          </button>
        </div>
      </div>,
    );
    const first = container.querySelector("button")!;
    const event = createEvent.keyDown(first, { key: "ArrowRight" });
    fireEvent(first, event);
    expect(event.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("CarouselNav", () => {
  it("disables Previous on the first item and Next on the last", () => {
    const { rerender } = render(
      <CarouselNav
        currentIndex={0}
        total={3}
        onPrev={() => {}}
        onNext={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(false);
    rerender(
      <CarouselNav
        currentIndex={2}
        total={3}
        onPrev={() => {}}
        onNext={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("navigates with both buttons and reads out the position", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <CarouselNav
        currentIndex={1}
        total={3}
        onPrev={onPrev}
        onNext={onNext}
      />,
    );
    expect(screen.getByText("2 of 3").getAttribute("aria-live")).toBe("polite");
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPrev).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("takes a custom summary and labels", () => {
    render(
      <CarouselNav
        currentIndex={1}
        total={3}
        summary="Finding 2"
        prevLabel="Previous finding"
        nextLabel="Next finding"
        onPrev={() => {}}
        onNext={() => {}}
      />,
    );
    expect(screen.getByText("Finding 2")).toBeTruthy();
    expect(screen.queryByText("2 of 3")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Previous finding" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next finding" })).toBeTruthy();
  });

  it("disables both buttons when disabled", () => {
    render(
      <CarouselNav
        currentIndex={1}
        total={3}
        disabled
        onPrev={() => {}}
        onNext={() => {}}
      />,
    );
    for (const name of ["Previous", "Next"]) {
      expect(
        screen.getByRole("button", { name }).hasAttribute("disabled"),
      ).toBe(true);
    }
  });

  it("keeps Previous and Next enabled at boundaries when wrap is true", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <CarouselNav
        currentIndex={0}
        total={3}
        wrap
        onPrev={onPrev}
        onNext={onNext}
      />,
    );
    const prev = screen.getByRole("button", { name: "Previous" });
    expect(prev.hasAttribute("disabled")).toBe(false);
    fireEvent.click(prev);
    expect(onPrev).toHaveBeenCalledOnce();
  });
});

describe("HistoryDisclosureCard", () => {
  function Card(props: Partial<Parameters<typeof HistoryDisclosureCard>[0]>) {
    return (
      <HistoryDisclosureCard
        ariaLabel="Review receipt"
        eyebrow="Pull request review"
        status="Submitted"
        title="Add the card kit"
        meta="3 findings"
        {...props}
      >
        <p>Receipt details</p>
      </HistoryDisclosureCard>
    );
  }

  it("is a labelled region, collapsed by default, with its summary visible", () => {
    render(<Card />);
    const region = screen.getByRole("region", { name: "Review receipt" });
    expect(within(region).getByText("Pull request review")).toBeTruthy();
    expect(within(region).getByText("Submitted")).toBeTruthy();
    expect(within(region).getByText("Add the card kit")).toBeTruthy();
    expect(within(region).getByText("3 findings")).toBeTruthy();
    expect(
      within(region).getByRole("button").getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByText("Receipt details")).toBeNull();
  });

  it("mounts children lazily on expand and unmounts them on collapse", () => {
    render(<Card />);
    const toggle = screen.getByRole("button");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Receipt details")).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Receipt details")).toBeNull();
  });

  it("starts expanded with defaultExpanded", () => {
    render(<Card defaultExpanded />);
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByText("Receipt details")).toBeTruthy();
  });

  it("follows a controlled expanded prop and reports requests without changing itself", () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <Card expanded={false} onExpandedChange={onExpandedChange} />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onExpandedChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe(
      "false",
    );
    rerender(<Card expanded onExpandedChange={onExpandedChange} />);
    expect(screen.getByText("Receipt details")).toBeTruthy();
    fireEvent.click(screen.getByRole("button"));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("Receipt details")).toBeTruthy();
  });

  it("reports changes when uncontrolled too", () => {
    const onExpandedChange = vi.fn();
    render(<Card onExpandedChange={onExpandedChange} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onExpandedChange).toHaveBeenCalledWith(true);
  });

  it("replaces the title and meta lines with summaryContent", () => {
    render(<Card summaryContent={<span>Custom summary</span>} />);
    expect(screen.getByText("Custom summary")).toBeTruthy();
    expect(screen.queryByText("Add the card kit")).toBeNull();
    expect(screen.queryByText("3 findings")).toBeNull();
    // The eyebrow and status stay.
    expect(screen.getByText("Submitted")).toBeTruthy();
  });

  it("omits an absent title and meta", () => {
    render(<Card title={undefined} meta={undefined} />);
    expect(screen.queryByText("Add the card kit")).toBeNull();
    expect(screen.queryByText("3 findings")).toBeNull();
  });

  it("stamps custom data attributes on the card and its details", () => {
    render(
      <Card
        cardDataAttr="data-ws-pr-review-history"
        detailsDataAttr="data-ws-pr-review-details"
        questionResultSignature="sig-1"
        statusClassName="status-tone"
        className="card-extra"
        detailsClassName="details-extra"
        defaultExpanded
      />,
    );
    const region = screen.getByRole("region");
    expect(region.hasAttribute("data-ws-pr-review-history")).toBe(true);
    expect(region.getAttribute("data-ws-question-result")).toBe("sig-1");
    expect(region.hasAttribute("data-bb-plugin-root")).toBe(true);
    expect(classes(region)).toContain("card-extra");
    expect(classes(screen.getByText("Submitted"))).toContain("status-tone");
    const details = region.querySelector("[data-ws-pr-review-details]");
    expect(details).not.toBeNull();
    expect(classes(details)).toContain("details-extra");
  });
});

describe("useTimelineHistoryLoader", () => {
  interface Record_ {
    readonly status: "pending" | "answered";
    readonly result?: string;
  }

  const parse = (raw: unknown): Record_ | null =>
    raw && typeof raw === "object" ? (raw as Record_) : null;

  const row = (id = "thread:form:one") => ({ id, threadId: "thread" });

  function Probe(props: {
    row: { id: string; threadId: string };
    direct: Record_ | null;
    preferStoredResult?: (record: Record_) => boolean;
    settles?: (record: Record_) => boolean;
    cache?: Map<string, Record_ | null>;
    cacheKey?: string;
  }) {
    const record = useTimelineHistoryLoader<Record_>({ parse, ...props });
    return <output data-testid="record">{JSON.stringify(record)}</output>;
  }

  function mount(
    props: Parameters<typeof Probe>[0],
    questionAt: (...args: unknown[]) => unknown,
  ) {
    return renderSlot({ component: Probe as never }, props as never, {
      rpc: { question_at: questionAt },
    });
  }

  const shown = (slot: ReturnType<typeof mount>) =>
    JSON.parse(slot.getByTestId("record").textContent ?? "null");

  it("returns the direct record at once and never reads without preferStoredResult", async () => {
    const questionAt = vi.fn();
    const direct: Record_ = { status: "answered", result: "direct" };
    const slot = mount({ row: row(), direct }, questionAt);
    expect(shown(slot)).toEqual(direct);
    await slot.behavior.emitRealtime("question:thread", {});
    await act(async () => {});
    expect(questionAt).not.toHaveBeenCalled();
  });

  it("loads the record over question_at when there is no direct one", async () => {
    const questionAt = vi.fn(() => ({ status: "answered", result: "stored" }));
    const slot = mount({ row: row(), direct: null }, questionAt);
    await waitFor(() =>
      expect(shown(slot)).toEqual({ status: "answered", result: "stored" }),
    );
    expect(questionAt).toHaveBeenCalledWith({
      threadId: "thread",
      interactionId: "one",
    });
  });

  it("does not read a row that is not a form row", async () => {
    const questionAt = vi.fn(() => ({ status: "answered" }));
    const slot = mount(
      { row: row("thread:tool:one"), direct: null },
      questionAt,
    );
    await act(async () => {});
    expect(questionAt).not.toHaveBeenCalled();
    expect(shown(slot)).toBeNull();
  });

  it("reads again on realtime signals until the record settles", async () => {
    let status: Record_["status"] = "pending";
    const questionAt = vi.fn(() => ({ status }));
    const slot = mount(
      {
        row: row(),
        direct: null,
        settles: (record) => record.status !== "pending",
      },
      questionAt,
    );
    await waitFor(() => expect(shown(slot)).toEqual({ status: "pending" }));
    status = "answered";
    await slot.behavior.emitRealtime("question:thread", {});
    await waitFor(() => expect(shown(slot)).toEqual({ status: "answered" }));
    const reads = questionAt.mock.calls.length;
    await slot.behavior.emitRealtime("question:thread", {});
    await act(async () => {});
    expect(questionAt).toHaveBeenCalledTimes(reads);
  });

  it("stops reading a missing record after three misses", async () => {
    const questionAt = vi.fn(() => null);
    const slot = mount({ row: row(), direct: null }, questionAt);
    await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(1));
    for (let n = 0; n < 6; n++) {
      await slot.behavior.emitRealtime("question:thread", {});
      await act(async () => {});
    }
    expect(questionAt).toHaveBeenCalledTimes(3);
    expect(shown(slot)).toBeNull();
  });

  it("treats a failing read as a miss", async () => {
    const questionAt = vi.fn(() => {
      throw new Error("offline");
    });
    const slot = mount({ row: row(), direct: null }, questionAt);
    await waitFor(() => expect(questionAt).toHaveBeenCalled());
    expect(shown(slot)).toBeNull();
  });

  it("reads once for a settled record and uses the cache on remount", async () => {
    const questionAt = vi.fn(() => ({ status: "answered", result: "stored" }));
    const cache = new Map<string, Record_ | null>();
    const props = {
      row: row(),
      direct: null,
      settles: () => true,
      cache,
      cacheKey: "thread\nthread:form:one",
    };
    const first = mount(props, questionAt);
    await waitFor(() =>
      expect(shown(first)).toMatchObject({ result: "stored" }),
    );
    expect(cache.get(props.cacheKey)).toEqual({
      status: "answered",
      result: "stored",
    });
    expect(questionAt).toHaveBeenCalledTimes(1);
    first.lifecycle.unmount();
    cleanup();

    const second = mount(props, questionAt);
    await waitFor(() =>
      expect(shown(second)).toMatchObject({ result: "stored" }),
    );
    expect(questionAt).toHaveBeenCalledTimes(1);
  });

  it("caches a settled miss so a remount does not read again", async () => {
    const questionAt = vi.fn(() => null);
    const cache = new Map<string, Record_ | null>();
    const props = {
      row: row(),
      direct: null,
      cache,
      cacheKey: "thread\nthread:form:one",
    };
    const slot = mount(props, questionAt);
    await waitFor(() => expect(questionAt).toHaveBeenCalledTimes(1));
    for (let n = 0; n < 3; n++) {
      await slot.behavior.emitRealtime("question:thread", {});
      await act(async () => {});
    }
    expect(cache.has(props.cacheKey)).toBe(true);
    expect(cache.get(props.cacheKey)).toBeNull();
    const reads = questionAt.mock.calls.length;
    slot.lifecycle.unmount();
    cleanup();
    mount(props, questionAt);
    await act(async () => {});
    expect(questionAt).toHaveBeenCalledTimes(reads);
  });

  it("evicts the oldest cached record past the cache bound", async () => {
    const questionAt = vi.fn(() => ({ status: "answered" }));
    const cache = new Map<string, Record_ | null>(
      Array.from({ length: 200 }, (_, n): [string, Record_ | null] => [
        `old-${n}`,
        null,
      ]),
    );
    const slot = mount(
      {
        row: row(),
        direct: null,
        settles: () => true,
        cache,
        cacheKey: "fresh",
      },
      questionAt,
    );
    await waitFor(() => expect(cache.has("fresh")).toBe(true));
    expect(cache.size).toBe(200);
    expect(cache.has("old-0")).toBe(false);
    slot.lifecycle.unmount();
  });

  it("prefers a stored record that matches preferStoredResult to the direct one", async () => {
    const stored: Record_ = { status: "answered", result: "stored" };
    const questionAt = vi.fn(() => stored);
    const direct: Record_ = { status: "answered", result: "direct" };
    const slot = mount(
      {
        row: row(),
        direct,
        preferStoredResult: (record) => Boolean(record.result),
      },
      questionAt,
    );
    // The direct record shows until the read lands.
    expect(shown(slot)).toEqual(direct);
    await waitFor(() => expect(shown(slot)).toEqual(stored));
    expect(questionAt).toHaveBeenCalled();
  });

  it("keeps the direct record when the stored one does not match preferStoredResult", async () => {
    const questionAt = vi.fn(() => ({ status: "pending" }));
    const direct: Record_ = { status: "answered", result: "direct" };
    const slot = mount(
      {
        row: row(),
        direct,
        preferStoredResult: (record) => Boolean(record.result),
      },
      questionAt,
    );
    await waitFor(() => expect(questionAt).toHaveBeenCalled());
    await act(async () => {});
    expect(shown(slot)).toEqual(direct);
  });

  it("falls back to the stored record when there is no direct one, even without a match", async () => {
    const questionAt = vi.fn(() => ({ status: "pending" }));
    const slot = mount(
      {
        row: row(),
        direct: null,
        preferStoredResult: (record) => Boolean(record.result),
      },
      questionAt,
    );
    await waitFor(() => expect(shown(slot)).toEqual({ status: "pending" }));
  });
});

describe("MarkdownEditor", () => {
  const OPTIONS = [
    { value: "markdown", label: "Write" },
    { value: "preview", label: "Preview" },
    { value: "edits", label: "Your edits" },
  ] as const;

  function Editor(
    props: Partial<Parameters<typeof MarkdownEditor<MarkdownEditorView>>[0]> & {
      initialView?: MarkdownEditorView;
      initialValue?: string;
    },
  ) {
    const { initialView = "markdown", initialValue = "Draft", ...rest } = props;
    const [view, setView] = useState<MarkdownEditorView>(initialView);
    const [value, setValue] = useState(initialValue);
    return (
      <MarkdownEditor<MarkdownEditorView>
        heading="Summary"
        viewLabel="Summary view"
        view={view}
        onViewChange={setView}
        viewOptions={OPTIONS}
        value={value}
        onChange={setValue}
        textareaLabel="Summary text"
        renderPreview={() => <div data-testid="preview">{value}</div>}
        {...rest}
      />
    );
  }

  it("shows the textarea in the Write view and edits through onChange", () => {
    const onChange = vi.fn();
    render(<Editor onChange={onChange} />);
    const textarea = screen.getByRole("textbox", { name: "Summary text" });
    expect((textarea as HTMLTextAreaElement).value).toBe("Draft");
    fireEvent.change(textarea, { target: { value: "Changed" } });
    expect(onChange).toHaveBeenCalledWith("Changed");
    expect(screen.queryByTestId("preview")).toBeNull();
  });

  it("renders the preview callback in the Preview view", () => {
    render(<Editor initialView="preview" />);
    expect(screen.getByTestId("preview").textContent).toBe("Draft");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("switches views through the segmented control", () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("radio", { name: "Preview" }));
    expect(screen.getByTestId("preview")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renders a non-preview view through renderAlternateView", () => {
    render(
      <Editor
        initialView="edits"
        renderAlternateView={(view) => <div data-testid="alt">{view}</div>}
      />,
    );
    expect(screen.getByTestId("alt").textContent).toBe("edits");
    expect(screen.queryByTestId("preview")).toBeNull();
  });

  it("falls back to the preview for an alternate view without a renderer", () => {
    render(<Editor initialView="edits" />);
    expect(screen.getByTestId("preview")).toBeTruthy();
  });

  it("switches to the escape view on Escape inside the textarea and blurs it", () => {
    render(<Editor onEscapeView="preview" />);
    const textarea = screen.getByRole("textbox", { name: "Summary text" });
    textarea.focus();
    const event = createEvent.keyDown(textarea, { key: "Escape" });
    fireEvent(textarea, event);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId("preview")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("stops Escape from reaching an enclosing dialog", () => {
    const outer = vi.fn();
    render(
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={outer}>
        <Editor onEscapeView="preview" />
      </div>,
    );
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(outer).not.toHaveBeenCalled();
  });

  it("lets onTextareaKeyDown claim a key before Escape handling", () => {
    const onTextareaKeyDown = vi.fn((event) => event.preventDefault());
    render(
      <Editor onEscapeView="preview" onTextareaKeyDown={onTextareaKeyDown} />,
    );
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(onTextareaKeyDown).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("offers Reset only once edited and only with a handler", () => {
    const onReset = vi.fn();
    const { rerender } = render(<Editor onReset={onReset} />);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    rerender(<Editor onReset={onReset} edited />);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onReset).toHaveBeenCalledOnce();
    rerender(<Editor edited />);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("takes a custom reset label", () => {
    render(<Editor edited onReset={() => {}} resetLabel="Restore original" />);
    expect(
      screen.getByRole("button", { name: "Restore original" }),
    ).toBeTruthy();
  });

  it("disables the textarea, Reset, and view switcher", () => {
    render(<Editor edited onReset={() => {}} disabled />);
    expect(screen.getByRole("textbox").hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Reset" }).hasAttribute("disabled"),
    ).toBe(true);
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio.hasAttribute("disabled")).toBe(true);
    }
  });

  it("renders header extras, content below the header, and a footer", () => {
    render(
      <Editor
        headerExtra={<span>Edited by you</span>}
        belowHeader={<p>Below header</p>}
        footer={<p>Editor footer</p>}
        dataAttr="data-ws-editor"
      />,
    );
    expect(screen.getByText("Edited by you")).toBeTruthy();
    expect(screen.getByText("Below header")).toBeTruthy();
    expect(screen.getByText("Editor footer")).toBeTruthy();
    expect(document.querySelector("[data-ws-editor]")).not.toBeNull();
  });

  it("draws no header bar without a heading or extras", () => {
    render(<Editor heading={undefined} />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("passes placeholder and maxLength to the textarea", () => {
    render(<Editor placeholder="Write a summary" maxLength={50} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe("Write a summary");
    expect(textarea.maxLength).toBe(50);
  });

  it("focuses the textarea after switching back to Write", async () => {
    const textareaRef = createRef<HTMLTextAreaElement>();
    render(<Editor initialView="preview" textareaRef={textareaRef} />);
    fireEvent.click(screen.getByRole("radio", { name: "Write" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(textareaRef.current),
    );
  });
});

describe("NoteComposer", () => {
  it("labels and edits the textarea", () => {
    const onChange = vi.fn();
    render(
      <NoteComposer
        value="Note"
        onChange={onChange}
        ariaLabel="Optional note"
        placeholder="Add a note"
      />,
    );
    const textarea = screen.getByRole("textbox", {
      name: "Optional note",
    }) as HTMLTextAreaElement;
    expect(textarea.value).toBe("Note");
    expect(textarea.placeholder).toBe("Add a note");
    expect(textarea.rows).toBe(3);
    fireEvent.change(textarea, { target: { value: "Note!" } });
    expect(onChange).toHaveBeenCalledWith("Note!");
  });

  it("forwards keydown and paste events", () => {
    const onKeyDown = vi.fn();
    const onPaste = vi.fn();
    render(
      <NoteComposer
        value=""
        onChange={() => {}}
        ariaLabel="Note"
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />,
    );
    const textarea = screen.getByRole("textbox");
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    fireEvent.paste(textarea, {
      clipboardData: { files: [], getData: () => "" },
    });
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(onPaste).toHaveBeenCalledOnce();
  });

  it("renders header, attachments, and footer slots around the textarea", () => {
    const { container } = render(
      <NoteComposer
        value=""
        onChange={() => {}}
        ariaLabel="Note"
        header={<span>Scope</span>}
        attachments={<ul aria-label="Chips" />}
        footer={<button type="button">Attach</button>}
        dataAttr="data-ws-note"
      />,
    );
    const box = container.querySelector("[data-ws-note]")!;
    const order = Array.from(box.children).map(
      (child) => child.textContent || child.tagName.toLowerCase(),
    );
    expect(order).toEqual(["Scope", "textarea", "ul", "Attach"]);
  });

  it("omits the header and footer bars when empty", () => {
    const { container } = render(
      <NoteComposer value="" onChange={() => {}} ariaLabel="Note" />,
    );
    expect(container.firstElementChild!.children).toHaveLength(1);
  });

  it("shows the character counter from showCountFrom onward", () => {
    const { rerender } = render(
      <NoteComposer
        value="abc"
        onChange={() => {}}
        ariaLabel="Note"
        maxLength={10}
        showCountFrom={4}
      />,
    );
    expect(screen.queryByText("3 / 10")).toBeNull();
    rerender(
      <NoteComposer
        value="abcd"
        onChange={() => {}}
        ariaLabel="Note"
        maxLength={10}
        showCountFrom={4}
      />,
    );
    expect(screen.getByText("4 / 10")).toBeTruthy();
  });

  it("never shows the counter without both maxLength and showCountFrom", () => {
    const { rerender } = render(
      <NoteComposer
        value="abcdef"
        onChange={() => {}}
        ariaLabel="Note"
        showCountFrom={1}
      />,
    );
    expect(screen.queryByText(/ \/ /)).toBeNull();
    rerender(
      <NoteComposer
        value="abcdef"
        onChange={() => {}}
        ariaLabel="Note"
        maxLength={10}
      />,
    );
    expect(screen.queryByText(/ \/ /)).toBeNull();
  });

  it("disables the textarea", () => {
    render(
      <NoteComposer value="" onChange={() => {}} ariaLabel="Note" disabled />,
    );
    expect(screen.getByRole("textbox").hasAttribute("disabled")).toBe(true);
  });
});

describe("AttachmentChipList", () => {
  const image: AttachmentChipItem = {
    type: "localImage",
    projectId: "p1",
    path: "/tmp/screenshots/shot.png",
    name: "shot.png",
  };
  const file: AttachmentChipItem = {
    type: "file",
    projectId: "p1",
    path: "/tmp/notes/design.md",
  };

  it("renders nothing without attachments", () => {
    const { container } = render(
      <AttachmentChipList attachments={[]} onRemove={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("draws an image icon for images and a paperclip for other files", () => {
    render(
      <AttachmentChipList attachments={[image, file]} onRemove={() => {}} />,
    );
    const list = screen.getByRole("list", { name: "Attached files" });
    const [imageItem, fileItem] = within(list).getAllByRole("listitem");
    expect(imageItem!.querySelector("[data-icon='Image']")).not.toBeNull();
    expect(imageItem!.querySelector("[data-icon='Paperclip']")).toBeNull();
    expect(fileItem!.querySelector("[data-icon='Paperclip']")).not.toBeNull();
  });

  it("names a chip by its name, falling back to the path's basename", () => {
    render(
      <AttachmentChipList attachments={[image, file]} onRemove={() => {}} />,
    );
    expect(screen.getByText("shot.png")).toBeTruthy();
    expect(screen.getByText("design.md")).toBeTruthy();
  });

  it("removes the clicked attachment only", () => {
    const onRemove = vi.fn();
    render(
      <AttachmentChipList attachments={[image, file]} onRemove={onRemove} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    expect(onRemove).toHaveBeenCalledOnce();
    expect(onRemove).toHaveBeenCalledWith(image);
    // A nameless attachment is announced generically.
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment" }));
    expect(onRemove).toHaveBeenLastCalledWith(file);
  });

  it("disables every remove button when disabled", () => {
    const onRemove = vi.fn();
    render(
      <AttachmentChipList
        attachments={[image, file]}
        onRemove={onRemove}
        disabled
      />,
    );
    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
      fireEvent.click(button);
    }
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("merges a caller class onto the list", () => {
    render(
      <AttachmentChipList
        attachments={[image]}
        onRemove={() => {}}
        className="mine"
      />,
    );
    expect(classes(screen.getByRole("list"))).toContain("mine");
  });

  it("keeps same-path attachments from different projects as separate chips", () => {
    render(
      <AttachmentChipList
        attachments={[
          { ...file, projectId: "p1" },
          { ...file, projectId: "p2" },
        ]}
        onRemove={() => {}}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("ReviewModalChrome", () => {
  it("renders ReviewModalHeader with icon indentation, meta, notice, trailing, and close button", () => {
    const onClose = vi.fn();
    render(
      <ReviewModalHeader
        icon={<span data-testid="icon" />}
        title="Review pull request"
        meta={<span>repo#42</span>}
        notice={<p>Prior review exists</p>}
        trailing={<span>2 of 4 decided</span>}
        onClose={onClose}
        closeLabel="Collapse"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Review pull request" }),
    ).toBeTruthy();
    expect(screen.getByText("repo#42")).toBeTruthy();
    expect(screen.getByText("Prior review exists")).toBeTruthy();
    expect(screen.getByText("2 of 4 decided")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders ReviewModalSidebar groups, details, dimmed skipped items, and pinned terminal step", () => {
    const onSelectA = vi.fn();
    const onSelectB = vi.fn();
    const onTerminal = vi.fn();
    render(
      <ReviewModalSidebar
        ariaLabel="Findings"
        stepDataAttr="data-ws-step"
        groups={[
          {
            key: "blocking",
            heading: "Blocking",
            items: [
              {
                id: "a",
                title: "First finding",
                ariaLabel: "First finding, comment approved",
                tone: "complete",
                mark: "post",
                active: true,
                detail: "Approved",
                detailTone: "complete",
                onSelect: onSelectA,
              },
              {
                id: "b",
                title: "Second finding",
                ariaLabel: "Second finding, skipped",
                tone: "skip",
                mark: "skip",
                active: false,
                dimmed: true,
                detail: "Skipped",
                detailTone: "muted",
                onSelect: onSelectB,
              },
            ],
          },
        ]}
        terminal={{
          label: "Submit review",
          active: false,
          count: 1,
          shortcut: "G",
          onSelect: onTerminal,
        }}
      />,
    );

    const nav = screen.getByRole("navigation", { name: "Findings" });
    expect(within(nav).getByText("Blocking")).toBeTruthy();
    expect(within(nav).getByText("Approved")).toBeTruthy();
    expect(
      within(nav)
        .getByRole("button", { name: "First finding, comment approved" })
        .getAttribute("aria-current"),
    ).toBe("step");

    fireEvent.click(
      within(nav).getByRole("button", { name: "Second finding, skipped" }),
    );
    expect(onSelectB).toHaveBeenCalledOnce();

    fireEvent.click(within(nav).getByRole("button", { name: /Submit review/ }));
    expect(onTerminal).toHaveBeenCalledOnce();
  });

  it("wires Prev and Next actions and disabled states in ReviewModalNavButtons", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <ReviewModalNavButtons
        onPrev={onPrev}
        onNext={onNext}
        prevDisabled={true}
        nextDisabled={false}
      />,
    );
    const prev = screen.getByRole("button", {
      name: "Prev",
    }) as HTMLButtonElement;
    const next = screen.getByRole("button", {
      name: "Next",
    }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(onNext).toHaveBeenCalledOnce();
    expect(onPrev).not.toHaveBeenCalled();
  });
});
