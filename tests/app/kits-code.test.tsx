/** @vitest-environment jsdom */
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CodeFrame,
  FileDiffRow,
  PatchFallbackView,
  parsePatch,
} from "../../src/app/kits/code/index.ts";
import { ReceiptLine } from "../../src/app/page/ReceiptLine.tsx";
import type { Receipt } from "../../src/app/page/queue/useQueueActions.ts";
import { MeterBar } from "../../src/app/primitives/MeterBar.tsx";
import {
  TodoCheckButton,
  todoCheckTone,
  workstreamTodoOptions,
} from "../../src/app/todos/TodoCheckButton.tsx";
import type { Workstream } from "../../src/domain/workstreams.ts";
import { hintText } from "./hints.ts";

// The copy button's clipboard is BB's, which only the host provides.
const writeClipboard = vi.hoisted(() =>
  vi.fn<(text: string) => Promise<boolean>>(),
);
vi.mock("../../src/app/clipboard.ts", () => ({ writeClipboard }));

beforeEach(() => {
  // `Icon` and `Hint` are host components the test runtime draws.
  installTestPluginRuntime();
  writeClipboard.mockReset();
  writeClipboard.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** An element's classes, so a test names one without matching a substring. */
const classes = (element: Element | null | undefined): string[] =>
  (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

describe("MeterBar", () => {
  const meter = () => screen.getByRole("meter");
  const fill = () => meter().firstElementChild as HTMLElement;

  it("is a labeled meter from 0 to max with the current value", () => {
    render(<MeterBar label="Monthly spend" value={40} max={100} />);
    expect(meter().getAttribute("aria-label")).toBe("Monthly spend");
    expect(meter().getAttribute("aria-valuemin")).toBe("0");
    expect(meter().getAttribute("aria-valuemax")).toBe("100");
    expect(meter().getAttribute("aria-valuenow")).toBe("40");
    expect(fill().style.width).toBe("40%");
  });

  it("exposes a custom value text and omits it by default", () => {
    const { rerender } = render(
      <MeterBar label="Spend" value={5} max={10} valueText="$5 of $10" />,
    );
    expect(meter().getAttribute("aria-valuetext")).toBe("$5 of $10");
    rerender(<MeterBar label="Spend" value={5} max={10} />);
    expect(meter().hasAttribute("aria-valuetext")).toBe(false);
  });

  it("clamps the value into the range", () => {
    const { rerender } = render(
      <MeterBar label="Spend" value={150} max={100} />,
    );
    expect(meter().getAttribute("aria-valuenow")).toBe("100");
    expect(fill().style.width).toBe("100%");
    rerender(<MeterBar label="Spend" value={-20} max={100} />);
    expect(meter().getAttribute("aria-valuenow")).toBe("0");
    expect(fill().style.width).toBe("0%");
  });

  it("handles a zero max without dividing by zero", () => {
    render(
      <MeterBar label="Spend" value={5} max={0} threshold={3} tone="danger" />,
    );
    expect(meter().getAttribute("aria-valuemax")).toBe("0");
    expect(meter().getAttribute("aria-valuenow")).toBe("0");
    expect(fill().style.width).toBe("100%");
    expect(meter().querySelector("[aria-hidden]")).toBeNull();
  });

  it("colors the fill by tone", () => {
    const { rerender } = render(<MeterBar label="Spend" value={1} max={2} />);
    expect(classes(fill())).toContain("bg-foreground/55");
    rerender(<MeterBar label="Spend" value={1} max={2} tone="warning" />);
    expect(classes(fill())).toContain("bg-(--warning)");
    rerender(<MeterBar label="Spend" value={1} max={2} tone="danger" />);
    expect(classes(fill())).toContain("bg-destructive");
  });

  it("draws the threshold tick only strictly between 0 and max", () => {
    const tick = () => meter().querySelector<HTMLElement>("[aria-hidden]");
    const { rerender } = render(
      <MeterBar label="Spend" value={10} max={100} threshold={80} />,
    );
    expect(tick()?.style.left).toBe("80%");
    for (const threshold of [0, 100, 120, -5, null, undefined]) {
      rerender(
        <MeterBar label="Spend" value={10} max={100} threshold={threshold} />,
      );
      expect(tick(), `threshold ${String(threshold)}`).toBeNull();
    }
  });

  it("merges a custom class name", () => {
    render(<MeterBar label="Spend" value={1} max={2} className="w-40" />);
    expect(classes(meter())).toContain("w-40");
  });
});

describe("CodeFrame", () => {
  it("renders only the body when no header props are supplied", () => {
    const { container } = render(
      <CodeFrame>
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(screen.getByText("body")).toBeTruthy();
    expect(container.querySelector(".border-b")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders the title, diffstat, actions, and copy button", async () => {
    render(
      <CodeFrame
        title="src/app/App.tsx"
        additions={12}
        deletions={3}
        copyText="patch text"
        headerActions={<button type="button">Open</button>}
      >
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(screen.getByText("src/app/App.tsx")).toBeTruthy();
    expect(screen.getByText("+12")).toBeTruthy();
    expect(screen.getByText("−3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeClipboard).toHaveBeenCalledWith("patch text");
  });

  it("shows a header for a single header prop", () => {
    const { container, rerender } = render(
      <CodeFrame deletions={4}>
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(container.querySelector(".border-b")).not.toBeNull();
    expect(screen.getByText("−4")).toBeTruthy();
    expect(screen.queryByText("+0")).toBeNull();
    rerender(
      <CodeFrame copyText="">
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    rerender(
      <CodeFrame title="a.ts">
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("applies class names to the frame and body", () => {
    const { container } = render(
      <CodeFrame className="frame-x" bodyClassName="body-x">
        <pre>body</pre>
      </CodeFrame>,
    );
    expect(classes(container.firstElementChild)).toContain("frame-x");
    expect(classes(screen.getByText("body").parentElement)).toContain("body-x");
  });
});

describe("parsePatch", () => {
  it("skips file headers between hunks and numbers lines", () => {
    const patch = [
      "diff --git a/a.ts b/a.ts",
      "index 111..222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -10,3 +10,4 @@ fn",
      " keep",
      "-old",
      "+new",
      "+extra",
      " tail",
    ].join("\n");
    expect(parsePatch(patch)).toEqual([
      { kind: "hunk", text: "@@ -10,3 +10,4 @@ fn" },
      { kind: "context", text: "keep", oldLine: 10, newLine: 10 },
      { kind: "remove", text: "old", oldLine: 11, newLine: null },
      { kind: "add", text: "new", oldLine: null, newLine: 11 },
      { kind: "add", text: "extra", oldLine: null, newLine: 12 },
      { kind: "context", text: "tail", oldLine: 12, newLine: 13 },
    ]);
  });

  it("keeps --- and +++ lines inside a hunk as content", () => {
    const patch = [
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,2 +1,2 @@",
      "--- removed comment",
      "+++ added line",
    ].join("\n");
    const lines = parsePatch(patch);
    expect(lines.slice(1)).toEqual([
      { kind: "remove", text: "-- removed comment", oldLine: 1, newLine: null },
      { kind: "add", text: "++ added line", oldLine: null, newLine: 1 },
    ]);
  });

  it("treats headers after a finished hunk as headers and restarts numbering", () => {
    const patch = [
      "diff --git a/a b/a",
      "--- a/a",
      "+++ b/a",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/c b/c",
      "index 1..2",
      "--- a/c",
      "+++ b/c",
      "@@ -5,0 +6,1 @@",
      "+z",
    ].join("\n");
    expect(parsePatch(patch)).toEqual([
      { kind: "hunk", text: "@@ -1 +1 @@" },
      { kind: "remove", text: "a", oldLine: 1, newLine: null },
      { kind: "add", text: "b", oldLine: null, newLine: 1 },
      { kind: "hunk", text: "@@ -5,0 +6,1 @@" },
      { kind: "add", text: "z", oldLine: null, newLine: 6 },
    ]);
  });

  it("skips no-newline markers and normalizes CRLF", () => {
    const patch =
      "@@ -1 +1 @@\r\n-a\r\n\\ No newline at end of file\r\n+b\r\n\\ No newline at end of file";
    expect(parsePatch(patch)).toEqual([
      { kind: "hunk", text: "@@ -1 +1 @@" },
      { kind: "remove", text: "a", oldLine: 1, newLine: null },
      { kind: "add", text: "b", oldLine: null, newLine: 1 },
    ]);
  });

  it("returns nothing for an empty patch and ignores stray text before a hunk", () => {
    expect(parsePatch("")).toEqual([]);
    expect(parsePatch("stray line")).toEqual([]);
  });

  it("treats a blank line in a hunk as context", () => {
    expect(parsePatch("@@ -1,2 +1,2 @@\n\n x")).toEqual([
      { kind: "hunk", text: "@@ -1,2 +1,2 @@" },
      { kind: "context", text: "", oldLine: 1, newLine: 1 },
      { kind: "context", text: "x", oldLine: 2, newLine: 2 },
    ]);
  });
});

describe("PatchFallbackView", () => {
  const patch = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,2 +1,2 @@",
    " keep",
    "-old",
    "+new",
    "\\ No newline at end of file",
  ].join("\n");

  it("renders added, removed, and context lines without hunk headers", () => {
    const { container } = render(<PatchFallbackView patch={patch} />);
    const rows = [...container.querySelectorAll("pre > span")];
    expect(rows.map((row) => row.textContent)).toEqual([
      "  keep",
      "- old",
      "+ new",
    ]);
    expect(classes(rows[1]).some((name) => name.includes("ws-failed"))).toBe(
      true,
    );
    expect(classes(rows[2]).some((name) => name.includes("ws-complete"))).toBe(
      true,
    );
    expect(screen.queryByText(/@@/)).toBeNull();
  });

  it("renders hunk headers with showHunks", () => {
    const { container } = render(
      <PatchFallbackView patch={patch} showHunks className="extra" />,
    );
    const rows = [...container.querySelectorAll("pre > span")];
    expect(rows.map((row) => row.textContent)).toEqual([
      "@@ -1,2 +1,2 @@",
      "  keep",
      "- old",
      "+ new",
    ]);
    expect(classes(rows[0])).toContain("text-muted-foreground");
    expect(classes(container.querySelector("pre"))).toContain("extra");
  });
});

describe("FileDiffRow", () => {
  it("renders the badge, path, diffstat, and slots", () => {
    render(
      <FileDiffRow
        path="src/app/App.tsx"
        status="modified"
        additions={7}
        deletions={2}
        leading={<input type="checkbox" aria-label="Include" />}
        trailing={<button type="button">Review</button>}
      />,
    );
    expect(screen.getByLabelText("Modified")).toBeTruthy();
    expect(screen.getByText("src/app/App.tsx")).toBeTruthy();
    expect(screen.getByText("+7")).toBeTruthy();
    expect(screen.getByText("−2")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Include" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });

  it("omits the badge and diffstat when not supplied", () => {
    const { container } = render(<FileDiffRow path="README.md" />);
    expect(screen.getByText("README.md")).toBeTruthy();
    expect(container.querySelector("[aria-label]")).toBeNull();
    expect(screen.queryByText(/^[+−]\d/)).toBeNull();
  });

  it("shows one side of the diffstat when only one count is given", () => {
    render(<FileDiffRow path="a.ts" status="added" additions={4} />);
    expect(screen.getByLabelText("Added")).toBeTruthy();
    expect(screen.getByText("+4")).toBeTruthy();
    expect(screen.queryByText("−0")).toBeNull();
  });
});

describe("ReceiptLine", () => {
  const receipt = (
    kind: Receipt["kind"],
    overrides: Partial<Receipt> = {},
  ): Receipt => ({
    itemId: "thr_1",
    kind,
    title: "Release notes",
    detail: "until tomorrow, 9 AM",
    holding: false,
    undoable: true,
    ...overrides,
  });

  const inlineText: Record<Receipt["kind"], string> = {
    sent: "Sending to Release notes",
    archived: "Archived Release notes",
    snoozed: "Snoozed Release notes until tomorrow, 9 AM",
    answered: "Answered Release notes",
    "question-dismissed": "Dismissed question for Release notes",
    dismissed: "Dismissed recap for Release notes",
    accepted: "Accepted Release notes",
    declined: "Declined Release notes",
  };
  const floatingText: Record<Receipt["kind"], string> = {
    ...inlineText,
    sent: "Sent to Release notes",
  };
  const kinds = Object.keys(inlineText) as Receipt["kind"][];

  it("renders nothing without a receipt", () => {
    const { container } = render(
      <ReceiptLine receipt={null} onUndo={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it.each(kinds)("renders the inline %s receipt", (kind) => {
    render(<ReceiptLine receipt={receipt(kind)} onUndo={vi.fn()} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain(inlineText[kind]);
    expect(status.hasAttribute("data-queue-part")).toBe(false);
    expect(status.hasAttribute("data-receipt-key")).toBe(false);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it.each(kinds)("renders the floating %s receipt", (kind) => {
    render(
      <ReceiptLine
        receipt={receipt(kind)}
        onUndo={vi.fn()}
        variant="floating"
      />,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toContain(floatingText[kind]);
    expect(status.getAttribute("data-queue-part")).toBe("receipt");
    expect(status.getAttribute("data-receipt-key")).toBe(`thr_1:${kind}`);
  });

  it("shows Undo with a U key chip on a floating undoable receipt", () => {
    const onUndo = vi.fn();
    render(
      <ReceiptLine
        receipt={receipt("archived")}
        onUndo={onUndo}
        variant="floating"
      />,
    );
    const undo = screen.getByRole("button", { name: /^Undo/ });
    expect(undo.querySelector("kbd")?.textContent).toBe("U");
    fireEvent.click(undo);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("omits Undo from a floating receipt that is not undoable", () => {
    render(
      <ReceiptLine
        receipt={receipt("sent", { undoable: false })}
        onUndo={vi.fn()}
        variant="floating"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("fires onUndo from the inline Undo button, even when not undoable", () => {
    const onUndo = vi.fn();
    render(
      <ReceiptLine
        receipt={receipt("sent", { undoable: false })}
        onUndo={onUndo}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});

/** A pass-through ancestor that records the events reaching it. */
function Parent({
  down,
  click,
  children,
}: {
  down: () => void;
  click: () => void;
  children: ReactNode;
}) {
  return (
    <div role="presentation" onPointerDown={down} onClick={click}>
      {children}
    </div>
  );
}

describe("TodoCheckButton", () => {
  it("offers to mark an open todo done", () => {
    const onClick = vi.fn();
    render(<TodoCheckButton title="Ship it" onClick={onClick} />);
    fireEvent.click(
      screen.getByRole("button", { name: 'Mark "Ship it" done' }),
    );
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("offers to reopen a done todo", () => {
    render(<TodoCheckButton title="Ship it" done onClick={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: 'Reopen "Ship it"' }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Mark/ })).toBeNull();
  });

  it("chooses a tone with done over critical over due soon", () => {
    expect(todoCheckTone({})).toBe("default");
    expect(todoCheckTone({ dueSoon: true })).toBe("dueSoon");
    expect(todoCheckTone({ dueSoon: true, critical: true })).toBe("critical");
    expect(todoCheckTone({ dueSoon: true, critical: true, done: true })).toBe(
      "done",
    );

    const toneClass = (props: {
      done?: boolean;
      critical?: boolean;
      dueSoon?: boolean;
    }) => {
      const { unmount } = render(
        <TodoCheckButton title="T" onClick={vi.fn()} hint={null} {...props} />,
      );
      const list = classes(screen.getByRole("button"));
      unmount();
      return list;
    };
    expect(toneClass({})).toContain("border-muted-foreground/60");
    expect(toneClass({ dueSoon: true })).toContain("border-(--ws-needs-input)");
    expect(toneClass({ critical: true })).toContain("border-(--ws-blocked)");
    expect(toneClass({ done: true })).toContain("border-(--ws-complete)");
  });

  it("sizes the button sm or md", () => {
    const { rerender } = render(
      <TodoCheckButton title="T" onClick={vi.fn()} hint={null} />,
    );
    expect(classes(screen.getByRole("button"))).toContain("size-4");
    rerender(
      <TodoCheckButton title="T" onClick={vi.fn()} hint={null} size="sm" />,
    );
    expect(classes(screen.getByRole("button"))).toContain("size-3.5");
  });

  it("names the action in its hint, or draws no hint with hint={null}", async () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <TodoCheckButton title="T" onClick={vi.fn()} />,
    );
    expect(await hintText(screen.getByRole("button"))).toBe("Mark done");
    rerender(<TodoCheckButton title="T" onClick={vi.fn()} done />);
    expect(await hintText(screen.getByRole("button"))).toBe("Mark open");
    rerender(<TodoCheckButton title="T" onClick={vi.fn()} hint="Finish" />);
    expect(await hintText(screen.getByRole("button"))).toBe("Finish");
    rerender(<TodoCheckButton title="T" onClick={vi.fn()} hint={null} />);
    fireEvent.pointerMove(screen.getByRole("button"), { pointerType: "mouse" });
    await vi.advanceTimersByTimeAsync(600);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("stops pointerdown and click from reaching a parent only with stopPointerDown", () => {
    const parentDown = vi.fn();
    const parentClick = vi.fn();
    const onClick = vi.fn();
    const { rerender } = render(
      <Parent down={parentDown} click={parentClick}>
        <TodoCheckButton title="T" onClick={onClick} hint={null} />
      </Parent>,
    );
    const button = screen.getByRole("button");
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(parentDown).toHaveBeenCalledTimes(1);
    expect(parentClick).toHaveBeenCalledTimes(1);

    rerender(
      <Parent down={parentDown} click={parentClick}>
        <TodoCheckButton
          title="T"
          onClick={onClick}
          hint={null}
          stopPointerDown
        />
      </Parent>,
    );
    fireEvent.pointerDown(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button"));
    expect(parentDown).toHaveBeenCalledTimes(1);
    expect(parentClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe("workstreamTodoOptions", () => {
  const stream = (id: string, name: string, parentId: string | null = null) =>
    ({
      id,
      name,
      description: "",
      parentId,
      aliases: [],
    }) satisfies Workstream;

  it("starts with No workstream and returns nothing else for no workstreams", () => {
    expect(workstreamTodoOptions([])).toEqual([
      { value: "", label: "No workstream" },
    ]);
  });

  it("excludes parent groups and sorts leaves alphabetically", () => {
    const options = workstreamTodoOptions([
      stream("g", "Support"),
      stream("c", "Zulu", "g"),
      stream("b", "Billing"),
      stream("a", "alpha", "g"),
      stream("d", "Design system"),
    ]);
    expect(options).toEqual([
      { value: "", label: "No workstream" },
      { value: "a", label: "alpha" },
      { value: "b", label: "Billing" },
      { value: "d", label: "Design system" },
      { value: "c", label: "Zulu" },
    ]);
  });
});
