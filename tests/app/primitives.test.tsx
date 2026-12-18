/** @vitest-environment jsdom */
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Diffstat,
  FILE_CHANGE_META,
  FileChangeBadge,
  type FileChangeKind,
} from "../../src/app/kits/code/index.ts";
import {
  Badge,
  Callout,
  CopyButton,
  CountPill,
  EmptyState,
  FloatingRestorePill,
  HEADER_ACTION_BUTTON_CLASS,
  HeaderActionButton,
  InlineError,
  KeyChip,
  LoadingState,
  SectionHeading,
  TimeHint,
  useCopyFeedback,
  type BadgeTone,
  type CalloutTone,
} from "../../src/app/primitives/index.ts";
import { SpendStatusBanner } from "../../src/app/usage/SpendStatusBanner.tsx";
import { pausedText, warningText } from "../../src/app/usage/text.ts";
import type { LimitState, SpendState } from "../../src/domain/usage.ts";
import { hintText } from "./hints.ts";

// The copy button's clipboard is BB's, which only the host provides; the
// tests decide whether a write succeeds.
const writeClipboard = vi.hoisted(() =>
  vi.fn<(text: string) => Promise<boolean>>(),
);
vi.mock("../../src/app/clipboard.ts", () => ({ writeClipboard }));

beforeEach(() => {
  // `Icon` is a host component: the test runtime draws `<span data-icon>`.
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

/** Lets a resolved clipboard write reach React state under fake timers. */
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

async function press(button: HTMLElement) {
  fireEvent.click(button);
  await settle();
}

describe("KeyChip", () => {
  it("draws an outlined keycap by default, visible to assistive technology", () => {
    render(<KeyChip>U</KeyChip>);
    const chip = screen.getByText("U");
    expect(chip.tagName).toBe("KBD");
    expect(chip.getAttribute("aria-hidden")).toBeNull();
    expect(classes(chip)).toEqual(
      expect.arrayContaining([
        "inline-flex",
        "border",
        "border-border",
        "text-muted-foreground",
        "max-md:pointer-coarse:hidden",
      ]),
    );
    expect(classes(chip)).not.toContain("border-foreground/40");
  });

  it("brightens the key that would act now", () => {
    render(<KeyChip bright>1</KeyChip>);
    const chip = screen.getByText("1");
    expect(classes(chip)).toEqual(
      expect.arrayContaining(["border-foreground/40", "text-foreground"]),
    );
    expect(classes(chip)).not.toContain("border-border");
    expect(classes(chip)).not.toContain("text-muted-foreground");
  });

  it("draws the inline form compactly and keeps it on phones", () => {
    render(
      <KeyChip inline bright>
        j
      </KeyChip>,
    );
    const chip = screen.getByText("j");
    expect(classes(chip)).toEqual(
      expect.arrayContaining(["rounded-sm", "border", "border-border", "px-1"]),
    );
    expect(classes(chip)).not.toContain("inline-flex");
    expect(classes(chip)).not.toContain("max-md:pointer-coarse:hidden");
    // `bright` belongs to the keycap form; a sentence of shortcuts has none.
    expect(classes(chip)).not.toContain("border-foreground/40");
  });

  it("hides the quiet variant from assistive technology and draws no border", () => {
    render(<KeyChip variant="quiet">⌘↩</KeyChip>);
    const chip = screen.getByText("⌘↩");
    expect(chip.tagName).toBe("KBD");
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect(classes(chip)).toEqual(
      expect.arrayContaining(["ml-1.5", "text-muted-foreground"]),
    );
    expect(classes(chip)).not.toContain("border");
    expect(classes(chip)).not.toContain("inline-flex");
  });

  it("draws the inverse variant from the surrounding text color, hidden from assistive technology", () => {
    render(<KeyChip variant="inverse">A</KeyChip>);
    const chip = screen.getByText("A");
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect(classes(chip)).toEqual(
      expect.arrayContaining([
        "inline-flex",
        "border",
        "border-current/25",
        "bg-current/10",
        "text-current",
      ]),
    );
    expect(classes(chip)).not.toContain("border-border");
  });

  it.each(["quiet", "inverse"] as const)(
    "lets a caller expose the %s variant with an explicit aria-hidden",
    (variant) => {
      render(
        <KeyChip variant={variant} aria-hidden={false}>
          K
        </KeyChip>,
      );
      expect(screen.getByText("K").getAttribute("aria-hidden")).toBe("false");
    },
  );

  it.each(["bordered", "quiet", "inverse"] as const)(
    "passes a class and other attributes through on the %s variant",
    (variant) => {
      render(
        <KeyChip variant={variant} className="custom-key" data-key="k">
          K
        </KeyChip>,
      );
      const chip = screen.getByText("K");
      expect(classes(chip)).toContain("custom-key");
      expect(chip.getAttribute("data-key")).toBe("k");
    },
  );
});

describe("SectionHeading", () => {
  it("draws the eyebrow as an uppercase h2 by default", () => {
    render(<SectionHeading>Project associations</SectionHeading>);
    const heading = screen.getByRole("heading", {
      name: "Project associations",
      level: 2,
    });
    expect(heading.tagName).toBe("H2");
    expect(classes(heading)).toEqual(
      expect.arrayContaining([
        "text-[11px]",
        "uppercase",
        "tracking-wider",
        "text-muted-foreground",
      ]),
    );
  });

  it("draws the title variant as a sentence-case h4", () => {
    render(<SectionHeading variant="title">Your note</SectionHeading>);
    const heading = screen.getByRole("heading", {
      name: "Your note",
      level: 4,
    });
    expect(heading.tagName).toBe("H4");
    expect(classes(heading)).toEqual(
      expect.arrayContaining([
        "text-[13px]",
        "font-semibold",
        "text-foreground",
      ]),
    );
    expect(classes(heading)).not.toContain("uppercase");
    expect(classes(heading)).not.toContain("text-muted-foreground");
  });

  it.each([
    ["eyebrow", "h3", 3],
    ["eyebrow", "h4", 4],
    ["title", "h2", 2],
    ["title", "h3", 3],
  ] as const)(
    "renders the %s variant as %s when `as` names it, keeping the variant's type",
    (variant, as, level) => {
      render(
        <SectionHeading variant={variant} as={as}>
          Heading
        </SectionHeading>,
      );
      const heading = screen.getByRole("heading", { name: "Heading", level });
      expect(heading.tagName).toBe(as.toUpperCase());
      expect(classes(heading).includes("uppercase")).toBe(
        variant === "eyebrow",
      );
    },
  );

  it("passes id, class, and other attributes to the heading", () => {
    render(
      <section aria-labelledby="assessment">
        <SectionHeading
          variant="title"
          id="assessment"
          className="flex items-baseline"
          data-section="assessment"
        >
          Agent&apos;s assessment
        </SectionHeading>
      </section>,
    );
    const heading = screen.getByRole("heading", { name: "Agent's assessment" });
    expect(heading.id).toBe("assessment");
    expect(heading.getAttribute("data-section")).toBe("assessment");
    expect(classes(heading)).toEqual(
      expect.arrayContaining(["flex", "items-baseline"]),
    );
    // The id names the section the heading sits in.
    expect(
      screen.getByRole("region", { name: "Agent's assessment" }),
    ).not.toBeNull();
  });
});

describe("CountPill", () => {
  it("draws the compact pill by default", () => {
    render(<CountPill>2</CountPill>);
    const pill = screen.getByText("2");
    expect(pill.tagName).toBe("SPAN");
    expect(classes(pill)).toEqual(
      expect.arrayContaining([
        "ws-needs-input-pill",
        "rounded-full",
        "tabular-nums",
        "px-1.5",
        "text-[11px]",
      ]),
    );
    expect(classes(pill)).not.toContain("px-2");
  });

  it("draws the roomy pill for Home group heads", () => {
    render(<CountPill size="roomy">2</CountPill>);
    const pill = screen.getByText("2");
    expect(classes(pill)).toEqual(
      expect.arrayContaining([
        "ws-needs-input-pill",
        "px-2",
        "text-xs",
        "leading-[1.375rem]",
      ]),
    );
    expect(classes(pill)).not.toContain("px-1.5");
    expect(classes(pill)).not.toContain("text-[11px]");
  });

  it.each(["compact", "roomy"] as const)(
    "draws the mono counter from its own class, whatever the size (%s)",
    (size) => {
      render(
        <CountPill variant="mono" size={size}>
          3
        </CountPill>,
      );
      expect(classes(screen.getByText("3"))).toEqual(["ws-needs-count"]);
    },
  );

  it("passes a class, attributes, and element children through", () => {
    render(
      <CountPill variant="mono" className="ml-auto" data-count="3">
        <span aria-hidden="true">3</span>
        <span className="sr-only">, 3 items</span>
      </CountPill>,
    );
    const pill = screen.getByText("3").parentElement!;
    expect(classes(pill)).toEqual(["ws-needs-count", "ml-auto"]);
    expect(pill.getAttribute("data-count")).toBe("3");
    expect(pill.textContent).toBe("3, 3 items");
  });
});

describe("Badge", () => {
  const TONES: Record<BadgeTone, string[]> = {
    neutral: ["bg-muted/50", "text-foreground/85", "border-border/70"],
    muted: ["bg-muted/50", "text-muted-foreground", "border-border/70"],
    info: [
      "bg-(--ws-info-surface)",
      "text-(--ws-info-text)",
      "border-(--ws-info-border)",
    ],
    complete: [
      "bg-(--ws-complete-surface)",
      "text-(--ws-complete-text)",
      "border-(--ws-complete-border)",
    ],
    waiting: [
      "bg-(--ws-waiting-surface)",
      "text-(--ws-waiting-text)",
      "border-(--ws-waiting-border)",
    ],
    needsInput: [
      "bg-(--ws-needs-input-surface)",
      "text-(--ws-needs-input-text)",
      "border-(--ws-needs-input-border)",
    ],
    blocked: [
      "bg-(--ws-blocked-surface)",
      "text-(--ws-blocked-text)",
      "border-(--ws-blocked-border)",
    ],
    failed: [
      "bg-(--ws-failed-surface)",
      "text-(--ws-failed-text)",
      "border-(--ws-failed-border)",
    ],
  };
  const tones = Object.keys(TONES) as BadgeTone[];

  it.each(tones)("draws the %s tone from its semantic tokens", (tone) => {
    render(<Badge tone={tone}>Label</Badge>);
    const badge = screen.getByText("Label");
    expect(badge.tagName).toBe("SPAN");
    expect(classes(badge)).toEqual(expect.arrayContaining(TONES[tone]));
    expect(classes(badge)).toEqual(
      expect.arrayContaining(["inline-flex", "border", "whitespace-nowrap"]),
    );
  });

  it("gives every tone a distinct appearance", () => {
    const seen = new Set(
      tones.map((tone) => {
        const { container, unmount } = render(<Badge tone={tone}>x</Badge>);
        const className = container.firstElementChild!.className;
        unmount();
        return className;
      }),
    );
    expect(seen.size).toBe(tones.length);
  });

  it("defaults to the muted tone at the sm size", () => {
    render(<Badge>Low</Badge>);
    const badge = screen.getByText("Low");
    expect(classes(badge)).toEqual(expect.arrayContaining(TONES.muted));
    expect(classes(badge)).toEqual(
      expect.arrayContaining(["h-5", "px-1.5", "text-[11px]"]),
    );
  });

  it("draws the xs and sm sizes", () => {
    render(
      <>
        <Badge size="xs">new</Badge>
        <Badge size="sm">Critical</Badge>
      </>,
    );
    const xs = screen.getByText("new");
    expect(classes(xs)).toEqual(
      expect.arrayContaining(["h-4", "px-1", "text-[10px]"]),
    );
    expect(classes(xs)).not.toContain("h-5");
    const sm = screen.getByText("Critical");
    expect(classes(sm)).toEqual(
      expect.arrayContaining(["h-5", "px-1.5", "text-[11px]"]),
    );
    expect(classes(sm)).not.toContain("h-4");
  });

  it("passes a class, attributes, and element children through", () => {
    render(
      <Badge
        tone="complete"
        size="xs"
        className="ml-1.5"
        data-badge="new"
        aria-label="New workstream"
      >
        <span>new</span>
      </Badge>,
    );
    const badge = screen.getByLabelText("New workstream");
    expect(classes(badge)).toContain("ml-1.5");
    expect(classes(badge)).toEqual(expect.arrayContaining(TONES.complete));
    expect(badge.getAttribute("data-badge")).toBe("new");
    expect(badge.querySelector("span")?.textContent).toBe("new");
  });
});

describe("TimeHint", () => {
  const at = Date.UTC(2026, 0, 14, 17, 59, 30);

  it("renders a time element carrying the ISO timestamp and the relative text", () => {
    const { container } = render(
      <TimeHint at={at} text="3m ago" className="text-muted-foreground" />,
    );
    const time = container.querySelector("time")!;
    expect(time.textContent).toBe("3m ago");
    expect(time.getAttribute("datetime")).toBe("2026-01-14T17:59:30.000Z");
    expect(time.dateTime).toBe(new Date(at).toISOString());
    expect(classes(time)).toEqual(
      expect.arrayContaining(["tabular-nums", "text-muted-foreground"]),
    );
    // The exact time is a hint, never a native tooltip.
    expect(time.getAttribute("title")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the exact time in a hint on hover", async () => {
    vi.useFakeTimers();
    const { container } = render(
      <TimeHint at={at} text="3m ago" side="bottom" />,
    );
    const time = container.querySelector("time")!;
    expect(await hintText(time)).toBe(new Date(at).toLocaleString());
  });

  it("forwards attributes onto time and accepts a custom hint label", async () => {
    vi.useFakeTimers();
    const { container } = render(
      <TimeHint
        at={at}
        text="3m ago"
        label="Jan 14, 2026"
        aria-label="Generated 3m ago, Jan 14, 2026"
        data-doc-timestamp=""
      />,
    );
    const time = container.querySelector("time")!;
    expect(time.hasAttribute("data-doc-timestamp")).toBe(true);
    expect(time.getAttribute("aria-label")).toBe(
      "Generated 3m ago, Jan 14, 2026",
    );
    expect(await hintText(time)).toBe("Jan 14, 2026");
  });
});

describe("useCopyFeedback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("copies the text, reports success, and clears `copied` after 1.5 seconds", async () => {
    const { result } = renderHook(() => useCopyFeedback());
    expect(result.current.copied).toBe(false);

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.copy("cef48186269c");
    });
    expect(ok).toBe(true);
    expect(writeClipboard).toHaveBeenCalledExactlyOnceWith("cef48186269c");
    expect(result.current.copied).toBe(true);

    act(() => void vi.advanceTimersByTime(1_499));
    expect(result.current.copied).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.copied).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honors a custom duration", async () => {
    const { result } = renderHook(() => useCopyFeedback(200));
    await act(async () => {
      await result.current.copy("text");
    });
    act(() => void vi.advanceTimersByTime(199));
    expect(result.current.copied).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.copied).toBe(false);
  });

  it("reports a failed write and leaves `copied` false with no timer", async () => {
    writeClipboard.mockResolvedValue(false);
    const { result } = renderHook(() => useCopyFeedback());
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.copy("text");
    });
    expect(ok).toBe(false);
    expect(result.current.copied).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restarts the feedback window when copying again", async () => {
    const { result } = renderHook(() => useCopyFeedback());
    await act(async () => {
      await result.current.copy("one");
    });
    act(() => void vi.advanceTimersByTime(1_000));
    await act(async () => {
      await result.current.copy("two");
    });
    // One timer, counted from the second copy.
    expect(vi.getTimerCount()).toBe(1);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(result.current.copied).toBe(true);
    act(() => void vi.advanceTimersByTime(500));
    expect(result.current.copied).toBe(false);
  });

  it("keeps a stable `copy` between renders", async () => {
    const { result, rerender } = renderHook(() => useCopyFeedback());
    const first = result.current.copy;
    await act(async () => {
      await first("text");
    });
    rerender();
    expect(result.current.copy).toBe(first);
  });

  it("clears its timer on unmount", async () => {
    const { result, unmount } = renderHook(() => useCopyFeedback());
    await act(async () => {
      await result.current.copy("text");
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("CopyButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("renders a Copy button with the Copy icon and no aria-label", () => {
    render(<CopyButton text="hello" />);
    const button = screen.getByRole("button", { name: "Copy" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.querySelector('[data-icon="Copy"]')).not.toBeNull();
    expect(button.querySelector('[data-icon="Check"]')).toBeNull();
    expect(
      button.querySelector("[data-icon]")?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(writeClipboard).not.toHaveBeenCalled();
  });

  it("copies static text and shows Copied with the Check icon", async () => {
    render(<CopyButton text="cef48186269c" />);
    const button = screen.getByRole("button", { name: "Copy" });
    await press(button);
    expect(writeClipboard).toHaveBeenCalledExactlyOnceWith("cef48186269c");
    expect(button.textContent).toBe("Copied");
    expect(screen.getByRole("button", { name: "Copied" })).toBe(button);
    expect(button.querySelector('[data-icon="Check"]')).not.toBeNull();
    expect(button.querySelector('[data-icon="Copy"]')).toBeNull();
  });

  it("serializes `getText` only when pressed, and prefers it to `text`", async () => {
    const getText = vi.fn(() => JSON.stringify({ commit: "cef4818" }));
    render(<CopyButton text="ignored" getText={getText} />);
    expect(getText).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: "Copy" }));
    expect(getText).toHaveBeenCalledTimes(1);
    expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(
      '{"commit":"cef4818"}',
    );
  });

  it("copies an empty string when given neither `text` nor `getText`", async () => {
    render(<CopyButton />);
    await press(screen.getByRole("button", { name: "Copy" }));
    expect(writeClipboard).toHaveBeenCalledExactlyOnceWith("");
  });

  it("reverts to Copy after 1.5 seconds", async () => {
    render(<CopyButton text="hello" />);
    const button = screen.getByRole("button", { name: "Copy" });
    await press(button);
    expect(button.textContent).toBe("Copied");

    act(() => void vi.advanceTimersByTime(1_499));
    expect(button.textContent).toBe("Copied");
    act(() => void vi.advanceTimersByTime(1));
    expect(button.textContent).toBe("Copy");
    expect(button.querySelector('[data-icon="Copy"]')).not.toBeNull();
    expect(button.querySelector('[data-icon="Check"]')).toBeNull();
  });

  it("keeps showing Copied while pressed again inside the window", async () => {
    render(<CopyButton text="hello" />);
    const button = screen.getByRole("button", { name: "Copy" });
    await press(button);
    act(() => void vi.advanceTimersByTime(1_000));
    await press(button);
    expect(writeClipboard).toHaveBeenCalledTimes(2);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(button.textContent).toBe("Copied");
    act(() => void vi.advanceTimersByTime(500));
    expect(button.textContent).toBe("Copy");
  });

  it("stays on Copy when the clipboard write fails", async () => {
    writeClipboard.mockResolvedValue(false);
    render(<CopyButton text="hello" />);
    const button = screen.getByRole("button", { name: "Copy" });
    await press(button);
    expect(writeClipboard).toHaveBeenCalledTimes(1);
    expect(button.textContent).toBe("Copy");
    expect(button.querySelector('[data-icon="Copy"]')).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears its timer when unmounted while showing Copied", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = render(<CopyButton text="hello" />);
    await press(screen.getByRole("button", { name: "Copy" }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("uses custom labels before and after copying", async () => {
    render(
      <CopyButton text="{}" label="Copy JSON" copiedLabel="JSON copied" />,
    );
    const button = screen.getByRole("button", { name: "Copy JSON" });
    await press(button);
    expect(button.textContent).toBe("JSON copied");
    act(() => void vi.advanceTimersByTime(1_500));
    expect(button.textContent).toBe("Copy JSON");
  });

  it("names an icon-only button by its label, then its copied label", async () => {
    render(<CopyButton iconOnly text="hello" label="Copy hash" />);
    const button = screen.getByRole("button", { name: "Copy hash" });
    expect(button.textContent).toBe("");
    expect(button.getAttribute("aria-label")).toBe("Copy hash");
    await press(button);
    expect(button.getAttribute("aria-label")).toBe("Copied");
    expect(button.textContent).toBe("");
    expect(button.querySelector('[data-icon="Check"]')).not.toBeNull();
  });

  it("keeps an explicit aria-label through the copied state", async () => {
    render(<CopyButton text="hello" aria-label="Copy commit hash" />);
    const button = screen.getByRole("button", { name: "Copy commit hash" });
    await press(button);
    expect(button.getAttribute("aria-label")).toBe("Copy commit hash");
    expect(button.textContent).toBe("Copied");
  });

  it("does not copy while disabled", async () => {
    render(<CopyButton disabled text="hello" />);
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Copy",
    });
    expect(button.disabled).toBe(true);
    await press(button);
    expect(writeClipboard).not.toHaveBeenCalled();
    expect(button.textContent).toBe("Copy");
  });

  it("draws the ghost variant without a border, at one size", () => {
    render(
      <>
        <CopyButton text="a" label="Ghost" />
        <CopyButton text="a" label="Ghost sm" size="sm" />
      </>,
    );
    for (const name of ["Ghost", "Ghost sm"]) {
      const button = screen.getByRole("button", { name });
      expect(classes(button)).toEqual(
        expect.arrayContaining(["px-1.5", "py-0.5", "text-[11px]"]),
      );
      expect(classes(button)).not.toContain("border");
      expect(classes(button)).not.toContain("h-6");
      expect(classes(button)).not.toContain("h-7");
    }
  });

  it("draws the outline variant with a border at the xs and sm sizes", () => {
    render(
      <>
        <CopyButton text="a" variant="outline" label="Outline xs" />
        <CopyButton text="a" variant="outline" size="sm" label="Outline sm" />
      </>,
    );
    const xs = screen.getByRole("button", { name: "Outline xs" });
    expect(classes(xs)).toEqual(
      expect.arrayContaining(["border", "border-border/70", "px-2", "h-6"]),
    );
    expect(classes(xs)).toContain("text-[11px]");
    const sm = screen.getByRole("button", { name: "Outline sm" });
    expect(classes(sm)).toEqual(
      expect.arrayContaining(["border", "h-7", "text-xs"]),
    );
    expect(classes(sm)).not.toContain("h-6");
  });

  it("passes a custom class through", () => {
    render(<CopyButton text="a" className="text-foreground" />);
    expect(classes(screen.getByRole("button", { name: "Copy" }))).toContain(
      "text-foreground",
    );
  });
});

describe("InlineError", () => {
  it("announces an inline xs error as an alert by default", () => {
    render(<InlineError>Could not save the setting.</InlineError>);
    const alert = screen.getByRole("alert");
    expect(alert.tagName).toBe("P");
    expect(alert.textContent).toBe("Could not save the setting.");
    expect(classes(alert)).toEqual(
      expect.arrayContaining(["text-xs", "text-(--ws-failed-text)"]),
    );
    expect(classes(alert)).not.toContain("bg-destructive/10");
    expect(classes(alert)).not.toContain("p-2");
    expect(classes(alert)).not.toContain("text-sm");
  });

  it("draws the boxed variant as a tinted box", () => {
    render(
      <InlineError variant="boxed">Could not post the review.</InlineError>,
    );
    const alert = screen.getByRole("alert");
    expect(classes(alert)).toEqual(
      expect.arrayContaining([
        "rounded-md",
        "bg-destructive/10",
        "p-2",
        "text-(--ws-failed-text)",
        "text-xs",
      ]),
    );
  });

  it.each(["inline", "boxed"] as const)(
    "draws the %s variant at the sm size",
    (variant) => {
      render(
        <InlineError variant={variant} size="sm">
          Could not save.
        </InlineError>,
      );
      const alert = screen.getByRole("alert");
      expect(classes(alert)).toContain("text-sm");
      expect(classes(alert)).not.toContain("text-xs");
      expect(classes(alert).includes("bg-destructive/10")).toBe(
        variant === "boxed",
      );
    },
  );

  it("passes a class, attributes, and element children through", () => {
    render(
      <InlineError id="save-error" className="mt-2" data-error="save">
        Could not save. <a href="#retry">Try again</a>
      </InlineError>,
    );
    const alert = screen.getByRole("alert");
    expect(alert.id).toBe("save-error");
    expect(alert.getAttribute("data-error")).toBe("save");
    expect(classes(alert)).toContain("mt-2");
    expect(
      within(alert).getByRole("link", { name: "Try again" }),
    ).not.toBeNull();
  });
});

describe("Callout", () => {
  const TONES: Record<CalloutTone, string[]> = {
    neutral: ["border-border", "bg-muted/35"],
    info: ["border-(--ws-info-border)", "bg-(--ws-info-surface)"],
    warning: [
      "border-(--ws-needs-input-border)",
      "bg-(--ws-needs-input-surface)",
    ],
    destructive: ["border-destructive/40", "bg-destructive/10"],
    complete: ["border-(--ws-complete-border)", "bg-(--ws-complete-surface)"],
  };
  const tones = Object.keys(TONES) as CalloutTone[];

  it("renders a neutral status region with a title and description", () => {
    render(
      <Callout
        title="Categories are up to date"
        description="Every thread fits a current category."
      />,
    );
    const callout = screen.getByRole("status");
    expect(callout.tagName).toBe("DIV");
    expect(classes(callout)).toEqual(expect.arrayContaining(TONES.neutral));
    expect(classes(callout)).toEqual(
      expect.arrayContaining(["border", "rounded-lg", "px-4", "text-sm"]),
    );

    const title = within(callout).getByText("Categories are up to date");
    expect(title.tagName).toBe("P");
    expect(classes(title)).toContain("font-medium");
    const description = within(callout).getByText(
      "Every thread fits a current category.",
    );
    expect(description.tagName).toBe("P");
    expect(classes(description)).toContain("text-muted-foreground");
    expect(
      title.compareDocumentPosition(description) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // A title is content, never a native tooltip.
    expect(callout.getAttribute("title")).toBeNull();
  });

  it.each(tones)("draws the %s tone", (tone) => {
    render(<Callout tone={tone} title="Notice" />);
    const callout = screen.getByRole("status");
    expect(classes(callout)).toEqual(expect.arrayContaining(TONES[tone]));
    for (const other of tones.filter((name) => name !== tone))
      for (const className of TONES[other])
        expect(classes(callout)).not.toContain(className);
  });

  it("omits the title, description, icon, and actions it was not given", () => {
    render(<Callout>Each thread is checked against the categories.</Callout>);
    const callout = screen.getByRole("status");
    expect(callout.textContent).toBe(
      "Each thread is checked against the categories.",
    );
    expect(callout.querySelector("p")).toBeNull();
    expect(callout.querySelector("span")).toBeNull();
    // One child: the text column, with no actions beside it.
    expect(callout.children).toHaveLength(1);
  });

  it("renders a leading icon, body content, and trailing actions", () => {
    const onResume = vi.fn();
    render(
      <Callout
        tone="destructive"
        icon={<svg data-testid="icon" />}
        title="Model calls are paused"
        description="Calls resume at midnight."
        actions={
          <button type="button" onClick={onResume}>
            Resume
          </button>
        }
      >
        <ul>
          <li>Today&apos;s spend reached the $30.00 limit.</li>
        </ul>
      </Callout>,
    );
    const callout = screen.getByRole("status");
    expect(callout.children).toHaveLength(2);
    const [text, actions] = [...callout.children] as [Element, Element];

    const icon = within(callout).getByTestId("icon");
    expect(icon.parentElement?.tagName).toBe("SPAN");
    expect(classes(icon.parentElement)).toContain("shrink-0");
    expect(text.contains(icon)).toBe(true);

    // The body follows the title and description.
    expect(
      [...within(callout).getByRole("list").parentElement!.children].map(
        (child) => child.tagName,
      ),
    ).toEqual(["P", "P", "UL"]);

    const resume = within(callout).getByRole("button", { name: "Resume" });
    expect(actions.contains(resume)).toBe(true);
    expect(text.contains(resume)).toBe(false);
    fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("tightens padding and type when compact", () => {
    render(<Callout compact title="Model calls are paused" />);
    const callout = screen.getByRole("status");
    expect(classes(callout)).toEqual(
      expect.arrayContaining(["rounded-md", "px-3", "py-2", "text-xs"]),
    );
    expect(classes(callout)).not.toContain("rounded-lg");
    expect(classes(callout)).not.toContain("px-4");
    expect(classes(callout)).not.toContain("text-sm");
  });

  it("lets a caller change the role and pass a class and attributes", () => {
    render(
      <Callout
        role="alert"
        tone="destructive"
        className="mt-4"
        aria-live="assertive"
        data-callout="paused"
        title="Model calls are paused"
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    const callout = screen.getByRole("alert");
    expect(classes(callout)).toContain("mt-4");
    expect(callout.getAttribute("aria-live")).toBe("assertive");
    expect(callout.getAttribute("data-callout")).toBe("paused");
  });
});

describe("EmptyState", () => {
  it("centers its message by default", () => {
    const { container } = render(<EmptyState>No activity yet.</EmptyState>);
    const root = container.firstElementChild!;
    expect(root.tagName).toBe("DIV");
    expect(classes(root)).toEqual(
      expect.arrayContaining([
        "py-8",
        "text-center",
        "text-xs",
        "text-muted-foreground",
      ]),
    );
    expect(classes(root)).not.toContain("border-dashed");
    // The message alone: no description, no action.
    expect(root.children).toHaveLength(1);
    expect(root.firstElementChild?.tagName).toBe("P");
    expect(root.textContent).toBe("No activity yet.");
  });

  it("left-aligns the compact inline variant", () => {
    const { container } = render(
      <EmptyState variant="inline">No snoozed todos.</EmptyState>,
    );
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(
      expect.arrayContaining(["py-3", "text-xs", "text-muted-foreground"]),
    );
    expect(classes(root)).not.toContain("text-center");
    expect(classes(root)).not.toContain("py-8");
    expect(classes(root)).not.toContain("border-dashed");
  });

  it("draws the dashed variant as a bordered, centered panel", () => {
    const { container } = render(
      <EmptyState variant="dashed">No completed todos yet.</EmptyState>,
    );
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(
      expect.arrayContaining([
        "rounded-lg",
        "border",
        "border-dashed",
        "px-4",
        "py-8",
        "text-center",
      ]),
    );
  });

  it.each(["centered", "inline", "dashed"] as const)(
    "renders a description and an action under the message (%s)",
    (variant) => {
      const onClear = vi.fn();
      const { container } = render(
        <EmptyState
          variant={variant}
          description="Critical and due todos surface in Up Next."
          action={
            <button type="button" onClick={onClear}>
              Clear filters
            </button>
          }
        >
          No open todos match your filters.
        </EmptyState>,
      );
      const root = container.firstElementChild!;
      expect([...root.children].map((child) => child.tagName)).toEqual([
        "P",
        "P",
        "DIV",
      ]);
      expect(root.children[0]?.textContent).toBe(
        "No open todos match your filters.",
      );
      expect(root.children[1]?.textContent).toBe(
        "Critical and due todos surface in Up Next.",
      );
      expect(classes(root.children[1])).toContain("mt-1");
      expect(classes(root.children[2])).toContain("mt-3");
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      expect(onClear).toHaveBeenCalledTimes(1);
    },
  );

  it("passes a role, class, and attributes through", () => {
    render(
      <EmptyState role="status" className="mt-2" data-empty="activity">
        No matching activity.
      </EmptyState>,
    );
    const root = screen.getByRole("status");
    expect(root.textContent).toBe("No matching activity.");
    expect(classes(root)).toEqual(expect.arrayContaining(["mt-2", "py-8"]));
    expect(root.getAttribute("data-empty")).toBe("activity");
  });
});

describe("LoadingState", () => {
  it("announces a quiet inline Loading… status by default", () => {
    render(<LoadingState />);
    const status = screen.getByRole("status");
    expect(status.tagName).toBe("P");
    expect(status.textContent).toBe("Loading…");
    expect(classes(status)).toEqual(
      expect.arrayContaining(["m-0", "text-xs", "text-muted-foreground"]),
    );
    expect(classes(status)).not.toContain("py-8");
    expect(classes(status)).not.toContain("text-center");
  });

  it("centers the centered variant", () => {
    render(<LoadingState variant="centered" />);
    expect(classes(screen.getByRole("status"))).toEqual(
      expect.arrayContaining(["py-8", "text-center", "text-muted-foreground"]),
    );
  });

  it("renders a spinner icon beside the label when spinner is enabled", () => {
    render(<LoadingState spinner label="Loading triage items…" />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Loading triage items…");
    expect(status.querySelector('[data-icon="Spinner"]')).not.toBeNull();
    expect(classes(status)).toContain("flex");
  });

  it("shows a custom label and passes a class and attributes through", () => {
    render(
      <LoadingState
        label="Loading settings…"
        className="mt-4"
        aria-live="polite"
        data-loading="settings"
      />,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Loading settings…");
    expect(classes(status)).toContain("mt-4");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("data-loading")).toBe("settings");
  });
});

describe("FloatingRestorePill", () => {
  it("renders a button named by its label that calls onClick", () => {
    const onClick = vi.fn();
    render(<FloatingRestorePill label="Show recap" onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Show recap" });
    expect(button.getAttribute("type")).toBe("button");
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("floats over the bottom-right of a zero-height anchor", () => {
    const { container } = render(
      <FloatingRestorePill
        label="Show recap"
        onClick={() => {}}
        className="order-last"
        anchorStyle={{ marginTop: "12px" }}
      />,
    );
    const anchor = container.firstElementChild as HTMLElement;
    expect(classes(anchor)).toEqual(
      expect.arrayContaining(["relative", "h-0", "w-full", "order-last"]),
    );
    expect(anchor.style.marginTop).toBe("12px");
    expect(classes(screen.getByRole("button", { name: "Show recap" }))).toEqual(
      expect.arrayContaining([
        "absolute",
        "bottom-3",
        "right-1",
        "rounded-full",
      ]),
    );
  });

  it("draws a decorative dot in the Needs input color by default", () => {
    render(<FloatingRestorePill label="Show question" onClick={() => {}} />);
    const button = screen.getByRole("button", { name: "Show question" });
    const dot = button.querySelector('span[aria-hidden="true"]');
    expect(dot).not.toBeNull();
    expect(dot?.textContent).toBe("");
    expect(classes(dot)).toEqual(
      expect.arrayContaining([
        "rounded-full",
        "bg-current",
        "text-(--ws-needs-input-text)",
      ]),
    );
  });

  it("takes the dot's color from `toneClassName`", () => {
    render(
      <FloatingRestorePill
        label="Show recap"
        toneClassName="text-(--ws-complete-text)"
        onClick={() => {}}
      />,
    );
    const dot = screen
      .getByRole("button", { name: "Show recap" })
      .querySelector('span[aria-hidden="true"]');
    expect(classes(dot)).toEqual(
      expect.arrayContaining(["bg-current", "text-(--ws-complete-text)"]),
    );
    expect(classes(dot)).not.toContain("text-(--ws-needs-input-text)");
  });

  it("announces an error to screen readers only", () => {
    render(
      <FloatingRestorePill
        label="Show PR review"
        error="Could not restore the PR review."
        onClick={() => {}}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Could not restore the PR review.");
    expect(classes(alert)).toContain("sr-only");
    // The alert sits beside the button, so it never becomes part of its name.
    expect(
      screen.getByRole("button", { name: "Show PR review" }).contains(alert),
    ).toBe(false);
  });

  it.each([undefined, null, ""])("renders no alert for error %j", (error) => {
    render(
      <FloatingRestorePill
        label="Show recap"
        error={error}
        onClick={() => {}}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("HeaderActionButton", () => {
  it("renders an icon button named by its label", () => {
    render(
      <HeaderActionButton label="Archive">
        <svg data-testid="glyph" />
      </HeaderActionButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    expect(button.getAttribute("aria-label")).toBe("Archive");
    expect(button.getAttribute("type")).toBe("button");
    expect(within(button).getByTestId("glyph")).not.toBeNull();
    expect(classes(button)).toEqual(
      expect.arrayContaining(HEADER_ACTION_BUTTON_CLASS.split(" ")),
    );
    // Square by default, and at rest.
    expect(classes(button)).toEqual(expect.arrayContaining(["h-7", "w-7"]));
    expect(classes(button)).not.toContain("bg-foreground/[0.07]");
    expect(button.getAttribute("title")).toBeNull();
  });

  it("calls its click handler", () => {
    const onClick = vi.fn();
    render(
      <HeaderActionButton label="Archive" onClick={onClick}>
        <svg />
      </HeaderActionButton>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("highlights an active button and passes aria-pressed through", () => {
    render(
      <>
        <HeaderActionButton label="Unpin" active aria-pressed>
          <svg />
        </HeaderActionButton>
        <HeaderActionButton label="Pin" aria-pressed={false}>
          <svg />
        </HeaderActionButton>
      </>,
    );
    const active = screen.getByRole("button", { name: "Unpin" });
    expect(classes(active)).toEqual(
      expect.arrayContaining(["bg-foreground/[0.07]", "text-foreground"]),
    );
    expect(active.getAttribute("aria-pressed")).toBe("true");

    const rest = screen.getByRole("button", { name: "Pin" });
    expect(classes(rest)).not.toContain("bg-foreground/[0.07]");
    expect(rest.getAttribute("aria-pressed")).toBe("false");
  });

  it("drops the square width for a labeled or split button", () => {
    render(
      <HeaderActionButton
        label="Archive"
        square={false}
        className="gap-1.5 px-2"
      >
        Archive
      </HeaderActionButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    expect(classes(button)).not.toContain("w-7");
    expect(classes(button)).toEqual(
      expect.arrayContaining(["h-7", "gap-1.5", "px-2"]),
    );
  });

  it("forwards its ref, type, and other attributes to the button", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <HeaderActionButton
        ref={ref}
        label="Save"
        type="submit"
        disabled
        data-action="save"
      >
        <svg />
      </HeaderActionButton>,
    );
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Save",
    });
    expect(ref.current).toBe(button);
    expect(button.type).toBe("submit");
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("data-action")).toBe("save");
  });

  it("shows its label in a hint on hover", async () => {
    vi.useFakeTimers();
    render(
      <HeaderActionButton label="Archive">
        <svg />
      </HeaderActionButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(await hintText(button)).toBe("Archive");
  });

  it("shows a `hint` in place of the label, keeping the label as the name", async () => {
    vi.useFakeTimers();
    render(
      <HeaderActionButton label="Snooze" hint="Snooze until this evening">
        <svg />
      </HeaderActionButton>,
    );
    const button = screen.getByRole("button", { name: "Snooze" });
    expect(await hintText(button)).toBe("Snooze until this evening");
  });

  it.each([null, ""])("renders no hint when `hint` is %j", async (hint) => {
    vi.useFakeTimers();
    render(
      <HeaderActionButton label="Archive" hint={hint}>
        Archive
      </HeaderActionButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    // A hint's trigger carries the tooltip's state; a bare button has none.
    expect(button.getAttribute("data-state")).toBeNull();
    fireEvent.pointerMove(button, { pointerType: "mouse" });
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("Diffstat", () => {
  it("renders +N and −M with the Unicode minus sign", () => {
    const { container } = render(<Diffstat additions={128} deletions={42} />);
    const root = container.firstElementChild!;
    expect(root.tagName).toBe("SPAN");
    expect(classes(root)).toEqual(
      expect.arrayContaining(["font-mono", "tabular-nums"]),
    );
    const [added, deleted] = [...root.children] as [Element, Element];
    expect(root.children).toHaveLength(2);
    expect(added.textContent).toBe("+128");
    expect(classes(added)).toContain("text-(--ws-complete-text)");
    expect(deleted.textContent).toBe("\u221242");
    expect(classes(deleted)).toContain("text-(--ws-failed-text)");
    // U+2212, never the ASCII hyphen-minus.
    expect(root.textContent).not.toContain("-");
  });

  it("hides a zero side by default", () => {
    const additions = render(<Diffstat additions={12} deletions={0} />);
    expect(additions.container.textContent).toBe("+12");
    expect(additions.container.firstElementChild?.children).toHaveLength(1);
    additions.unmount();

    const deletions = render(<Diffstat additions={0} deletions={7} />);
    expect(deletions.container.textContent).toBe("\u22127");
    expect(deletions.container.firstElementChild?.children).toHaveLength(1);
  });

  it("renders nothing when both counts are zero", () => {
    const { container } = render(<Diffstat additions={0} deletions={0} />);
    expect(container.firstChild).toBeNull();
  });

  it.each([
    [0, 0, ["+0", "\u22120"]],
    [5, 0, ["+5", "\u22120"]],
    [0, 9, ["+0", "\u22129"]],
    [3, 4, ["+3", "\u22124"]],
  ] as const)(
    "shows both sides of %i/%i with `showZero`",
    (additions, deletions, expected) => {
      const { container } = render(
        <Diffstat additions={additions} deletions={deletions} showZero />,
      );
      expect(
        [...container.firstElementChild!.children].map(
          (child) => child.textContent,
        ),
      ).toEqual(expected);
    },
  );

  it("passes a class and attributes through", () => {
    render(
      <Diffstat
        additions={1}
        deletions={2}
        className="ml-auto"
        aria-label="1 addition, 2 deletions"
        data-diffstat=""
      />,
    );
    const root = screen.getByLabelText("1 addition, 2 deletions");
    expect(classes(root)).toEqual(
      expect.arrayContaining(["ml-auto", "inline-flex"]),
    );
    expect(root.hasAttribute("data-diffstat")).toBe(true);
  });
});

describe("FileChangeBadge", () => {
  const KINDS: readonly [FileChangeKind, string, string][] = [
    ["added", "A", "Added"],
    ["modified", "M", "Modified"],
    ["deleted", "D", "Deleted"],
    ["renamed", "R", "Renamed"],
    ["copied", "C", "Copied"],
    ["type_changed", "T", "Type changed"],
  ];

  it.each(KINDS)("renders %s as %s, labeled %s", (kind, code, label) => {
    render(<FileChangeBadge kind={kind} />);
    const badge = screen.getByLabelText(label);
    expect(badge.tagName).toBe("SPAN");
    expect(badge.textContent).toBe(code);
    expect(badge.getAttribute("aria-label")).toBe(label);
    expect(classes(badge)).toEqual(
      expect.arrayContaining(["font-mono", FILE_CHANGE_META[kind].toneClass]),
    );
    expect(badge.getAttribute("title")).toBeNull();
  });

  it("has one distinct single-letter code and label per change kind", () => {
    expect(Object.keys(FILE_CHANGE_META).sort()).toEqual(
      KINDS.map(([kind]) => kind).sort(),
    );
    const metas = Object.values(FILE_CHANGE_META);
    expect(metas.every((meta) => /^[A-Z]$/.test(meta.code))).toBe(true);
    expect(new Set(metas.map((meta) => meta.code)).size).toBe(6);
    expect(new Set(metas.map((meta) => meta.label)).size).toBe(6);
  });

  it("colors additions and deletions and keeps the other kinds muted", () => {
    expect(FILE_CHANGE_META.added.toneClass).toBe("text-(--ws-complete-text)");
    expect(FILE_CHANGE_META.deleted.toneClass).toBe("text-(--ws-failed-text)");
    for (const kind of [
      "modified",
      "renamed",
      "copied",
      "type_changed",
    ] as const)
      expect(FILE_CHANGE_META[kind].toneClass).toBe("text-muted-foreground");
  });

  it("passes a custom class through", () => {
    render(<FileChangeBadge kind="modified" className="mt-px" />);
    expect(classes(screen.getByLabelText("Modified"))).toContain("mt-px");
  });
});

describe("SpendStatusBanner", () => {
  const resetsAt = Date.UTC(2026, 7, 1, 7);
  const limit = (overrides: Partial<LimitState> = {}): LimitState => ({
    key: "daySpend",
    window: "day",
    metric: "spend",
    used: 0,
    warn: 20,
    cap: 30,
    level: "ok",
    resetsAt,
    resumedUntil: null,
    ...overrides,
  });
  const cappedDay = limit({ used: 31.25, level: "capped" });
  const warnedDay = limit({ used: 22, level: "warning" });
  const state = (
    level: SpendState["level"],
    ...limits: LimitState[]
  ): SpendState => ({ level, limits });

  const banner = (
    props: Partial<Parameters<typeof SpendStatusBanner>[0]> & {
      state: SpendState | null;
    },
  ) => {
    const onResume = vi.fn();
    const view = render(
      <SpendStatusBanner onResume={onResume} resuming={false} {...props} />,
    );
    return { ...view, onResume };
  };

  it("renders nothing without a state", () => {
    const { container } = banner({ state: null });
    expect(container.firstChild).toBeNull();
  });

  it.each([
    ["no limits set", state("ok")],
    ["every limit under its thresholds", state("ok", limit({ used: 5 }))],
  ])("renders nothing with %s", (_name, clean) => {
    const { container } = banner({ state: clean, onAdjustLimits: () => {} });
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a destructive callout while model calls are paused", () => {
    const paused = state("capped", cappedDay);
    banner({ state: paused });

    const callout = screen.getByRole("status");
    expect(callout.tagName).toBe("DIV");
    expect(classes(callout)).toEqual(
      expect.arrayContaining([
        "border-destructive/40",
        "bg-destructive/10",
        "rounded-lg",
        "text-sm",
      ]),
    );
    expect(within(callout).getByText("Model calls are paused").tagName).toBe(
      "P",
    );

    const text = pausedText(paused)!;
    expect(text.reasons).toHaveLength(1);
    const description = `${text.reasons[0]} ${text.ends}`;
    expect(within(callout).getByText(description)).not.toBeNull();
    expect(description).toMatch(/^Today's spend reached the .+ limit\. /);
    expect(description.endsWith("Calls resume at midnight.")).toBe(true);
  });

  it("offers Resume alone unless limits can be adjusted", () => {
    const { onResume } = banner({ state: state("capped", cappedDay) });
    const buttons = screen.getAllByRole<HTMLButtonElement>("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Resume"]);
    expect(buttons[0]?.type).toBe("button");
    expect(buttons[0]?.disabled).toBe(false);
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.click(buttons[0]!);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("offers Adjust limits before Resume when given a handler", () => {
    const onAdjustLimits = vi.fn();
    const { onResume } = banner({
      state: state("capped", cappedDay),
      onAdjustLimits,
    });
    const callout = screen.getByRole("status");
    expect(
      within(callout)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Adjust limits", "Resume"]);

    fireEvent.click(screen.getByRole("button", { name: "Adjust limits" }));
    expect(onAdjustLimits).toHaveBeenCalledTimes(1);
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onAdjustLimits).toHaveBeenCalledTimes(1);
  });

  it("disables Resume, and only Resume, while resuming", () => {
    const { onResume } = banner({
      state: state("capped", cappedDay),
      resuming: true,
      onAdjustLimits: () => {},
    });
    const resume = screen.getByRole<HTMLButtonElement>("button", {
      name: "Resume",
    });
    expect(resume.disabled).toBe(true);
    fireEvent.click(resume);
    expect(onResume).not.toHaveBeenCalled();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Adjust limits" })
        .disabled,
    ).toBe(false);
  });

  it("gives one reason per reached limit and the last reset among them", () => {
    const cappedHourCalls = limit({
      key: "hourCalls",
      window: "hour",
      metric: "calls",
      used: 512,
      warn: null,
      cap: 500,
      level: "capped",
      resetsAt: resetsAt - 86_400_000,
    });
    const cappedMonth = limit({
      key: "monthSpend",
      window: "month",
      used: 410,
      warn: null,
      cap: 400,
      level: "capped",
      resetsAt: resetsAt + 86_400_000,
    });
    const paused = state("capped", cappedHourCalls, warnedDay, cappedMonth);
    banner({ state: paused });

    const text = pausedText(paused)!;
    expect(text.reasons).toHaveLength(2);
    const description = screen.getByText(
      `${text.reasons.join(" ")} ${text.ends}`,
    );
    expect(description.textContent).toMatch(
      /^Requests in the last hour reached the limit of 500\. This month's spend reached the .+ limit\. Calls resume on .+\.$/,
    );
    // A pause outranks the warning beside it: one banner, no warning line.
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByText(/warning/)).toBeNull();
  });

  it("draws the paused callout compactly and passes a class through", () => {
    banner({
      state: state("capped", cappedDay),
      compact: true,
      className: "mb-4",
    });
    const callout = screen.getByRole("status");
    expect(classes(callout)).toEqual(
      expect.arrayContaining(["rounded-md", "px-3", "text-xs", "mb-4"]),
    );
    expect(classes(callout)).not.toContain("rounded-lg");
  });

  it("renders one warning status line when a warning is reached", () => {
    const warned = state("warning", warnedDay);
    banner({ state: warned, onAdjustLimits: () => {} });

    const line = screen.getByRole("status");
    expect(line.tagName).toBe("P");
    expect(line.textContent).toBe(warningText(warned));
    expect(line.textContent).toMatch(
      /^Today's spend reached the .+ warning\. Calls pause at .+\.$/,
    );
    expect(classes(line)).toEqual(
      expect.arrayContaining(["m-0", "text-(--warning-text)", "text-xs"]),
    );
    expect(classes(line)).not.toContain("text-[13px]");
    // A warning offers no actions and is not the paused callout.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Model calls are paused")).toBeNull();
  });

  it("counts the warnings when several limits have reached theirs", () => {
    banner({
      state: state(
        "warning",
        limit({
          key: "hourSpend",
          window: "hour",
          used: 6,
          warn: 5,
          cap: null,
          level: "warning",
        }),
        warnedDay,
      ),
    });
    expect(screen.getByRole("status").textContent).toBe(
      "2 limits have reached their warning.",
    );
  });

  it("says a resumed limit is past its cap and until when", () => {
    const resumed = state(
      "warning",
      limit({ used: 31.25, level: "warning", resumedUntil: resetsAt }),
    );
    banner({ state: resumed });
    const line = screen.getByRole("status");
    expect(line.tagName).toBe("P");
    expect(line.textContent).toBe(warningText(resumed));
    expect(line.textContent).toMatch(
      /^Today's spend is past the .+ limit\. Calls are resumed until midnight\.$/,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws the warning line compactly and passes a class through", () => {
    banner({
      state: state("warning", warnedDay),
      compact: true,
      className: "px-2",
    });
    const line = screen.getByRole("status");
    expect(classes(line)).toEqual(
      expect.arrayContaining(["text-[13px]", "text-(--warning-text)", "px-2"]),
    );
    expect(classes(line)).not.toContain("text-xs");
  });
});
