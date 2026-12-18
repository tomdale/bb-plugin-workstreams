/** @vitest-environment jsdom */
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurfaceHeader } from "../../src/app/layout/index.ts";
import { Chip } from "../../src/app/primitives/Chip.tsx";
import { Drawer, DrawerHeader } from "../../src/app/primitives/Drawer.tsx";
import { ExpandableListRow } from "../../src/app/primitives/ExpandableListRow.tsx";
import {
  HOVER_CLOSE_DELAY_MS,
  HoverPopover,
  HoverPopoverBody,
  HoverPopoverSection,
  isHoverPointer,
  useHoverTimer,
} from "../../src/app/primitives/HoverPopover.tsx";

const DEFAULT_OPEN_DELAY_MS = 160;
import { JsonDisclosure } from "../../src/app/primitives/JsonDisclosure.tsx";
import { MenuTrigger } from "../../src/app/primitives/MenuTrigger.tsx";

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

/** Lets a resolved clipboard write reach React state. */
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("useHoverTimer", () => {
  it("runs a scheduled callback after its delay", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const { result } = renderHook(() => useHoverTimer());
    result.current.schedule(fn, 100);
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("keeps a single slot: scheduling again replaces the pending callback", () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    const { result } = renderHook(() => useHoverTimer());
    result.current.schedule(first, 100);
    result.current.schedule(second, 100);
    vi.advanceTimersByTime(100);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("cancels a pending callback", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const { result } = renderHook(() => useHoverTimer());
    result.current.schedule(fn, 100);
    result.current.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).not.toHaveBeenCalled();
  });

  it("returns the same timer across renders", () => {
    const { result, rerender } = renderHook(() => useHoverTimer());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("cancels a pending callback on unmount", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useHoverTimer());
    result.current.schedule(fn, 100);
    unmount();
    vi.advanceTimersByTime(200);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("isHoverPointer", () => {
  it("accepts a mouse and, by default, a pen", () => {
    expect(isHoverPointer({ pointerType: "mouse" })).toBe(true);
    expect(isHoverPointer({ pointerType: "pen" })).toBe(true);
  });

  it("rejects touch and, when pens are disallowed, pens", () => {
    expect(isHoverPointer({ pointerType: "touch" })).toBe(false);
    expect(isHoverPointer({ pointerType: "pen" }, false)).toBe(false);
    expect(isHoverPointer({ pointerType: "mouse" }, false)).toBe(true);
  });
});

describe("HoverPopover", () => {
  type PopoverProps = Partial<Parameters<typeof HoverPopover>[0]>;

  function Anchored(props: PopoverProps & { onOuterKeyDown?: () => void }) {
    const { onOuterKeyDown, ...popover } = props;
    return (
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={onOuterKeyDown}>
        <HoverPopover content={<span>Details</span>} {...popover}>
          {(trigger) => (
            <button
              type="button"
              aria-describedby={trigger["aria-describedby"]}
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
              onFocus={trigger.onFocus}
              onBlur={trigger.onBlur}
              onKeyDown={trigger.onKeyDown}
            >
              Anchor
            </button>
          )}
        </HoverPopover>
      </div>
    );
  }

  const anchor = () => screen.getByRole("button", { name: "Anchor" });
  const mouse = { pointerType: "mouse" };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("exports the default close delay", () => {
    expect(HOVER_CLOSE_DELAY_MS).toBe(140);
  });

  it("does not call lazy content while closed", () => {
    const content = vi.fn(() => <span>Lazy</span>);
    render(<Anchored content={content} />);
    expect(content).not.toHaveBeenCalled();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("calls lazy content once opened and renders its result", () => {
    const content = vi.fn(() => <span>Lazy</span>);
    render(<Anchored content={content} />);
    fireEvent.focus(anchor());
    expect(content).toHaveBeenCalled();
    expect(screen.getByRole("tooltip").textContent).toBe("Lazy");
  });

  it("stops calling lazy content after it closes", () => {
    const content = vi.fn(() => <span>Lazy</span>);
    render(<Anchored content={content} />);
    fireEvent.focus(anchor());
    fireEvent.blur(anchor());
    content.mockClear();
    advance(1000);
    expect(content).not.toHaveBeenCalled();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("renders static content as given", () => {
    render(<Anchored content={<span>Static</span>} />);
    fireEvent.focus(anchor());
    expect(screen.getByRole("tooltip").textContent).toBe("Static");
  });

  it("opens on mouse pointerEnter only after openDelayMs", () => {
    render(<Anchored openDelayMs={200} />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(199);
    expect(screen.queryByRole("tooltip")).toBeNull();
    advance(1);
    expect(screen.getByRole("tooltip").textContent).toBe("Details");
  });

  it("uses the default open delay", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS - 1);
    expect(screen.queryByRole("tooltip")).toBeNull();
    advance(1);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("does not open when the pointer leaves before the open delay", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS - 10);
    fireEvent.pointerLeave(anchor(), mouse);
    advance(1000);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes on pointerLeave only after closeDelayMs", () => {
    render(<Anchored closeDelayMs={300} />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    fireEvent.pointerLeave(anchor(), mouse);
    advance(299);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    advance(1);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("keeps the popover open when the pointer moves onto its content", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS);
    fireEvent.pointerLeave(anchor(), mouse);
    advance(HOVER_CLOSE_DELAY_MS - 10);
    fireEvent.pointerEnter(screen.getByRole("tooltip"), mouse);
    advance(1000);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("closes after the pointer leaves the popover content", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS);
    fireEvent.pointerLeave(anchor(), mouse);
    fireEvent.pointerEnter(screen.getByRole("tooltip"), mouse);
    fireEvent.pointerLeave(screen.getByRole("tooltip"), mouse);
    advance(HOVER_CLOSE_DELAY_MS);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("ignores touch pointers", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), { pointerType: "touch" });
    advance(1000);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("ignores touch pointerLeave while open", () => {
    render(<Anchored />);
    fireEvent.focus(anchor());
    fireEvent.pointerLeave(anchor(), { pointerType: "touch" });
    advance(1000);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("opens for a pen by default", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), { pointerType: "pen" });
    advance(DEFAULT_OPEN_DELAY_MS);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("ignores a pen when allowPen is false", () => {
    render(<Anchored allowPen={false} />);
    fireEvent.pointerEnter(anchor(), { pointerType: "pen" });
    advance(1000);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(anchor(), mouse);
    advance(DEFAULT_OPEN_DELAY_MS);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("opens immediately on focus, without waiting for the open delay", () => {
    render(<Anchored />);
    fireEvent.focus(anchor());
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });

  it("closes immediately on blur", () => {
    render(<Anchored />);
    fireEvent.focus(anchor());
    fireEvent.blur(anchor());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes on Escape and stops the key from propagating", () => {
    const outer = vi.fn();
    render(<Anchored onOuterKeyDown={outer} />);
    fireEvent.focus(anchor());
    fireEvent.keyDown(anchor(), { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it("lets other keys propagate and leaves the popover open", () => {
    const outer = vi.fn();
    render(<Anchored onOuterKeyDown={outer} />);
    fireEvent.focus(anchor());
    fireEvent.keyDown(anchor(), { key: "a" });
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    expect(outer).toHaveBeenCalledOnce();
  });

  it("Escape cancels a pending open", () => {
    render(<Anchored />);
    fireEvent.pointerEnter(anchor(), mouse);
    fireEvent.keyDown(anchor(), { key: "Escape" });
    advance(1000);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes an open popover when closeWhen becomes true", () => {
    const { rerender } = render(<Anchored closeWhen={false} />);
    fireEvent.focus(anchor());
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    rerender(<Anchored closeWhen={true} />);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not stay open when closeWhen is already true", () => {
    render(<Anchored closeWhen={true} />);
    fireEvent.focus(anchor());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("wires aria-describedby to the popover while open", () => {
    render(<Anchored />);
    expect(anchor().getAttribute("aria-describedby")).toBeNull();
    fireEvent.focus(anchor());
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.id).not.toBe("");
    expect(anchor().getAttribute("aria-describedby")).toBe(tooltip.id);
    fireEvent.blur(anchor());
    expect(anchor().getAttribute("aria-describedby")).toBeNull();
  });

  it("omits aria-describedby and the popover id when describeAnchor is false", () => {
    render(<Anchored describeAnchor={false} />);
    fireEvent.focus(anchor());
    expect(anchor().getAttribute("aria-describedby")).toBeNull();
    expect(screen.getByRole("tooltip").getAttribute("id")).toBeNull();
  });

  it("draws the popover with ws-pr-popover and a custom contentClassName", () => {
    render(<Anchored contentClassName="custom-popover" />);
    fireEvent.focus(anchor());
    const list = classes(screen.getByRole("tooltip"));
    expect(list).toContain("ws-pr-popover");
    expect(list).toContain("custom-popover");
  });

  it("portals the popover outside the anchor's container", () => {
    const { container } = render(<Anchored />);
    fireEvent.focus(anchor());
    expect(container.contains(screen.getByRole("tooltip"))).toBe(false);
  });

  it("exposes open state and close() on the trigger", () => {
    let latest: { open: boolean; close: () => void } | undefined;
    render(
      <HoverPopover content="Body">
        {(trigger) => {
          latest = trigger;
          return (
            <button type="button" onFocus={trigger.onFocus}>
              Anchor
            </button>
          );
        }}
      </HoverPopover>,
    );
    expect(latest?.open).toBe(false);
    fireEvent.focus(anchor());
    expect(latest?.open).toBe(true);
    act(() => latest?.close());
    expect(latest?.open).toBe(false);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not toggle on click of the anchor", () => {
    render(<Anchored />);
    fireEvent.click(anchor());
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(anchor());
    fireEvent.click(anchor());
    expect(screen.queryByRole("tooltip")).not.toBeNull();
  });
});

describe("HoverPopoverBody", () => {
  it("renders its children without a footer rail by default", () => {
    const { container } = render(
      <HoverPopoverBody>
        <p>Primary</p>
      </HoverPopoverBody>,
    );
    expect(screen.getByText("Primary")).not.toBeNull();
    expect(container.querySelector(".ws-pr-popover-section")).toBeNull();
  });

  it("renders a footer rail with ws-pr-popover-section after the children", () => {
    const { container } = render(
      <HoverPopoverBody footer={<span>Footer text</span>}>
        <p>Primary</p>
      </HoverPopoverBody>,
    );
    const rail = container.querySelector(".ws-pr-popover-section");
    expect(rail?.textContent).toBe("Footer text");
    expect(rail?.previousElementSibling?.textContent).toBe("Primary");
  });

  it("merges a custom className onto the body", () => {
    const { container } = render(
      <HoverPopoverBody className="body-extra">
        <p>Primary</p>
      </HoverPopoverBody>,
    );
    const list = classes(container.firstElementChild);
    expect(list).toContain("body-extra");
    expect(list).toContain("flex-col");
  });
});

describe("HoverPopoverSection", () => {
  it("applies ws-pr-popover-section and renders children", () => {
    const { container } = render(
      <HoverPopoverSection>Section text</HoverPopoverSection>,
    );
    const section = container.firstElementChild;
    expect(classes(section)).toEqual(["ws-pr-popover-section"]);
    expect(section?.textContent).toBe("Section text");
  });

  it("merges a custom className", () => {
    const { container } = render(
      <HoverPopoverSection className="section-extra">x</HoverPopoverSection>,
    );
    expect(classes(container.firstElementChild)).toEqual([
      "ws-pr-popover-section",
      "section-extra",
    ]);
  });
});

describe("Chip", () => {
  it("draws the inline variant as ws-chip by default", () => {
    render(<Chip>Label</Chip>);
    const chip = screen.getByText("Label");
    expect(chip.tagName).toBe("SPAN");
    expect(classes(chip)).toEqual(["ws-chip"]);
  });

  it("draws the bar variant as ws-chip-bar instead of ws-chip", () => {
    render(<Chip variant="bar">Label</Chip>);
    const list = classes(screen.getByText("Label"));
    expect(list).toContain("ws-chip-bar");
    expect(list).not.toContain("ws-chip");
  });

  it("merges a custom className", () => {
    render(<Chip className="extra">Label</Chip>);
    expect(classes(screen.getByText("Label"))).toEqual(["ws-chip", "extra"]);
  });

  it("sets --ws-chip-tone from toneColor and keeps other styles", () => {
    render(
      <Chip toneColor="rgb(1, 2, 3)" style={{ opacity: 0.5 }}>
        Label
      </Chip>,
    );
    const chip = screen.getByText("Label");
    expect(chip.style.getPropertyValue("--ws-chip-tone")).toBe("rgb(1, 2, 3)");
    expect(chip.style.opacity).toBe("0.5");
  });

  it("omits --ws-chip-tone without toneColor but keeps a given style", () => {
    render(<Chip style={{ opacity: 0.5 }}>Label</Chip>);
    const chip = screen.getByText("Label");
    expect(chip.style.getPropertyValue("--ws-chip-tone")).toBe("");
    expect(chip.style.opacity).toBe("0.5");
  });

  it("sets data-tone from tone and omits it by default", () => {
    render(
      <>
        <Chip tone="success">Toned</Chip>
        <Chip>Plain</Chip>
      </>,
    );
    expect(screen.getByText("Toned").getAttribute("data-tone")).toBe("success");
    expect(screen.getByText("Plain").hasAttribute("data-tone")).toBe(false);
  });

  it("sets data-inline only when inline is true", () => {
    render(
      <>
        <Chip inline>Capped</Chip>
        <Chip>Free</Chip>
      </>,
    );
    expect(screen.getByText("Capped").getAttribute("data-inline")).toBe("");
    expect(screen.getByText("Free").hasAttribute("data-inline")).toBe(false);
  });

  it("renders a leading icon inside an aria-hidden .ws-chip-icon", () => {
    render(<Chip icon={<span data-testid="glyph" />}>Label</Chip>);
    const chip = screen.getByText("Label");
    const iconSlot = chip.querySelector(".ws-chip-icon");
    expect(iconSlot?.getAttribute("aria-hidden")).toBe("true");
    expect(iconSlot?.contains(screen.getByTestId("glyph"))).toBe(true);
    expect(chip.firstElementChild).toBe(iconSlot);
  });

  it("renders no icon slot without an icon", () => {
    render(<Chip>Label</Chip>);
    expect(screen.getByText("Label").querySelector(".ws-chip-icon")).toBeNull();
  });

  it("forwards its ref to the span", () => {
    const ref = createRef<HTMLSpanElement>();
    render(<Chip ref={ref}>Label</Chip>);
    expect(ref.current).toBe(screen.getByText("Label"));
  });

  it("passes remaining span props through", () => {
    render(
      <Chip data-testid="chip" aria-label="A chip">
        Label
      </Chip>,
    );
    expect(screen.getByTestId("chip").getAttribute("aria-label")).toBe(
      "A chip",
    );
  });

  it("merges chip classes and tone attributes onto a child element when asChild is true", () => {
    render(
      <Chip asChild tone="complete" variant="bar">
        <a href="https://example.com" className="custom-link">
          PR #42
        </a>
      </Chip>,
    );
    const link = screen.getByRole("link", { name: "PR #42" });
    expect(link.getAttribute("data-tone")).toBe("complete");
    expect(classes(link)).toEqual(
      expect.arrayContaining(["ws-chip-bar", "custom-link"]),
    );
  });
});

describe("ExpandableListRow", () => {
  function Harness({
    as,
    actions,
    onAction,
    initial = false,
    renderBody = () => <p>Body</p>,
  }: {
    as?: "li" | "div";
    actions?: ReactNode;
    onAction?: () => void;
    initial?: boolean;
    renderBody?: () => ReactNode;
  }) {
    const [expanded, setExpanded] = useState(initial);
    return (
      <ExpandableListRow
        as={as}
        expanded={expanded}
        onToggle={() => setExpanded((prev) => !prev)}
        header={<span>Header</span>}
        actions={
          actions ?? (
            <button type="button" onClick={onAction}>
              Refresh
            </button>
          )
        }
        data-row-id="row-1"
      >
        {renderBody()}
      </ExpandableListRow>
    );
  }

  const toggle = () => screen.getByRole("button", { name: "Header" });

  it("renders an <li> by default carrying data-row-id", () => {
    const { container } = render(
      <ul>
        <Harness />
      </ul>,
    );
    const row = container.querySelector("li");
    expect(row).not.toBeNull();
    expect(row?.getAttribute("data-row-id")).toBe("row-1");
    expect(classes(row)).toContain("min-w-0");
  });

  it('renders a <div> when as="div"', () => {
    const { container } = render(<Harness as="div" />);
    expect(container.querySelector("li")).toBeNull();
    const row = container.firstElementChild;
    expect(row?.tagName).toBe("DIV");
    expect(row?.getAttribute("data-row-id")).toBe("row-1");
  });

  it("merges className onto the row", () => {
    const { container } = render(
      <ExpandableListRow
        as="div"
        expanded={false}
        onToggle={() => {}}
        header="Header"
        className="row-extra"
      >
        Body
      </ExpandableListRow>,
    );
    expect(classes(container.firstElementChild)).toContain("row-extra");
  });

  it("toggles aria-expanded on click of the header button", () => {
    render(<Harness />);
    expect(toggle().getAttribute("type")).toBe("button");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("calls onToggle once per click", () => {
    const onToggle = vi.fn();
    render(
      <ExpandableListRow
        as="div"
        expanded={false}
        onToggle={onToggle}
        header="Header"
      >
        Body
      </ExpandableListRow>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Header" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("mounts children lazily, only while expanded", () => {
    const { container } = render(<Harness />);
    expect(screen.queryByText("Body")).toBeNull();
    // Children are an element built by the parent, so the row's contract is
    // that the detail panel itself is not in the DOM while collapsed.
    expect(container.querySelector(".border-t")).toBeNull();
    fireEvent.click(toggle());
    expect(screen.getByText("Body")).not.toBeNull();
    fireEvent.click(toggle());
    expect(screen.queryByText("Body")).toBeNull();
  });

  it("starts expanded with its body when expanded is initially true", () => {
    render(<Harness initial />);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Body")).not.toBeNull();
  });

  it("applies bodyClassName and headerClassName", () => {
    render(
      <ExpandableListRow
        as="div"
        expanded
        onToggle={() => {}}
        header="Header"
        headerClassName="header-extra"
        bodyClassName="body-extra"
      >
        <p>Body</p>
      </ExpandableListRow>,
    );
    expect(classes(screen.getByRole("button", { name: "Header" }))).toContain(
      "header-extra",
    );
    expect(classes(screen.getByText("Body").parentElement)).toContain(
      "body-extra",
    );
  });

  it("renders actions outside the toggle button", () => {
    render(<Harness />);
    const action = screen.getByRole("button", { name: "Refresh" });
    expect(toggle().contains(action)).toBe(false);
    expect(action.closest("button")).toBe(action);
  });

  it("does not toggle the row when an action is clicked", () => {
    const onAction = vi.fn();
    render(<Harness onAction={onAction} />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Body")).toBeNull();
  });

  it("renders no actions wrapper when actions are omitted", () => {
    const { container } = render(
      <ExpandableListRow
        as="div"
        expanded={false}
        onToggle={() => {}}
        header="Header"
      >
        Body
      </ExpandableListRow>,
    );
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector(".shrink-0.items-center")).toBeNull();
  });

  it("rotates the DisclosureChevron inside the toggle with expansion", () => {
    render(<Harness />);
    const chevron = () => toggle().querySelector('[data-icon="ChevronRight"]');
    expect(chevron()).not.toBeNull();
    expect(classes(chevron())).not.toContain("rotate-90");
    fireEvent.click(toggle());
    expect(classes(chevron())).toContain("rotate-90");
    fireEvent.click(toggle());
    expect(classes(chevron())).not.toContain("rotate-90");
  });

  it("renders the header content inside the toggle button", () => {
    render(<Harness />);
    expect(toggle().textContent).toBe("Header");
  });
});

describe("JsonDisclosure", () => {
  const value = { name: "alpha", nested: { items: [1, 2] } };
  const formatted = JSON.stringify(value, null, 2);
  const toggle = () => screen.getByRole("button", { name: "Payload" });

  it("is closed by default with no preformatted block or Copy button", () => {
    const { container } = render(
      <JsonDisclosure label="Payload" value={value} />,
    );
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("does not serialize the value while closed", () => {
    const toJSON = vi.fn(() => ({ ok: true }));
    render(<JsonDisclosure label="Payload" value={{ toJSON }} />);
    expect(toJSON).not.toHaveBeenCalled();
    fireEvent.click(toggle());
    expect(toJSON).toHaveBeenCalled();
  });

  it("opens on click showing pretty-printed JSON labeled by its label", () => {
    render(<JsonDisclosure label="Payload" value={value} />);
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    const pre = screen.getByLabelText("Payload", { selector: "pre" });
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toBe(formatted);
    expect(pre.textContent).toContain('\n  "name": "alpha"');
    expect(screen.getByRole("button", { name: "Copy" })).not.toBeNull();
  });

  it("closes again on a second click", () => {
    const { container } = render(
      <JsonDisclosure label="Payload" value={value} />,
    );
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("is open on first render with defaultOpen", () => {
    render(<JsonDisclosure label="Payload" value={value} defaultOpen />);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByLabelText("Payload", { selector: "pre" }).textContent,
    ).toBe(formatted);
    expect(screen.getByRole("button", { name: "Copy" })).not.toBeNull();
  });

  it("copies the formatted JSON", async () => {
    render(<JsonDisclosure label="Payload" value={value} defaultOpen />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await settle();
    expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(formatted);
    expect(screen.getByRole("button", { name: "Copied" })).not.toBeNull();
  });

  it("rotates its chevron with the open state", () => {
    render(<JsonDisclosure label="Payload" value={value} />);
    const chevron = () => toggle().querySelector('[data-icon="ChevronRight"]');
    expect(classes(chevron())).not.toContain("rotate-90");
    fireEvent.click(toggle());
    expect(classes(chevron())).toContain("rotate-90");
  });

  it("merges a custom className onto the container", () => {
    const { container } = render(
      <JsonDisclosure label="Payload" value={value} className="json-extra" />,
    );
    expect(classes(container.firstElementChild)).toContain("json-extra");
  });
});

describe("Drawer", () => {
  function Host({
    open = true,
    onOpenChange = () => {},
    returnFocus,
    width,
    className,
    onOuterClick,
    onOuterKeyDown,
    onOuterPointerDown,
  }: {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    returnFocus?: () => void;
    width?: "md" | "lg" | "xl";
    className?: string;
    onOuterClick?: () => void;
    onOuterKeyDown?: () => void;
    onOuterPointerDown?: () => void;
  }) {
    return (
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        data-testid="outer"
        onClick={onOuterClick}
        onKeyDown={onOuterKeyDown}
        onPointerDown={onOuterPointerDown}
      >
        <Drawer
          open={open}
          onOpenChange={onOpenChange}
          returnFocus={returnFocus}
          width={width}
          className={className}
        >
          <DrawerHeader title="Details" />
          <button type="button">Inside</button>
        </Drawer>
      </div>
    );
  }

  it("renders nothing while closed", () => {
    render(<Host open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a dialog named by its DrawerHeader, portaled out of the host, with a Close button", () => {
    const onOpenChange = vi.fn();
    const { container } = render(<Host onOpenChange={onOpenChange} />);
    const dialog = screen.getByRole("dialog", { name: "Details" });
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(screen.getByRole("heading", { name: "Details" })).not.toBeNull();
    expect(dialog.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("slides in from the right edge", () => {
    render(<Host />);
    const list = classes(screen.getByRole("dialog"));
    expect(list).toContain("right-0");
    expect(list).toContain("inset-y-0");
    expect(list).toContain("fixed");
  });

  it.each([
    ["md", "max-w-[480px]"],
    ["lg", "max-w-[640px]"],
    ["xl", "max-w-[760px]"],
  ] as const)("width %s caps the drawer at %s", (width, cap) => {
    render(<Host width={width} />);
    const list = classes(screen.getByRole("dialog"));
    expect(list).toContain(cap);
    for (const other of ["max-w-[480px]", "max-w-[640px]", "max-w-[760px]"]) {
      if (other !== cap) expect(list).not.toContain(other);
    }
  });

  it("defaults to the xl width", () => {
    render(<Host />);
    expect(classes(screen.getByRole("dialog"))).toContain("max-w-[760px]");
  });

  it("merges a custom className", () => {
    render(<Host className="drawer-extra" />);
    expect(classes(screen.getByRole("dialog"))).toContain("drawer-extra");
  });

  it("stops click events from reaching an outer parent handler", () => {
    const onOuterClick = vi.fn();
    render(<Host onOuterClick={onOuterClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Inside" }));
    fireEvent.click(screen.getByRole("dialog"));
    expect(onOuterClick).not.toHaveBeenCalled();
  });

  it("stops pointerdown and keydown events from reaching an outer parent", () => {
    const onOuterPointerDown = vi.fn();
    const onOuterKeyDown = vi.fn();
    render(
      <Host
        onOuterPointerDown={onOuterPointerDown}
        onOuterKeyDown={onOuterKeyDown}
      />,
    );
    const inside = screen.getByRole("button", { name: "Inside" });
    fireEvent.pointerDown(inside);
    fireEvent.keyDown(inside, { key: "Enter" });
    expect(onOuterPointerDown).not.toHaveBeenCalled();
    expect(onOuterKeyDown).not.toHaveBeenCalled();
  });

  it("stops overlay clicks from reaching an outer parent", () => {
    const onOuterClick = vi.fn();
    render(<Host onOuterClick={onOuterClick} />);
    const overlay = document.body.querySelector(".fixed.inset-0");
    expect(overlay).not.toBeNull();
    if (overlay) fireEvent.click(overlay);
    expect(onOuterClick).not.toHaveBeenCalled();
  });

  it("requests close on Escape", () => {
    const onOpenChange = vi.fn();
    render(<Host onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("calls returnFocus instead of Radix's default when it closes", async () => {
    const returnFocus = vi.fn();
    const { rerender } = render(<Host returnFocus={returnFocus} />);
    expect(returnFocus).not.toHaveBeenCalled();
    rerender(<Host open={false} returnFocus={returnFocus} />);
    // Radix runs the close auto-focus handler on a zero-delay timer.
    await waitFor(() => expect(returnFocus).toHaveBeenCalledOnce());
  });

  it("closes without error when no returnFocus is given", () => {
    const { rerender } = render(<Host />);
    rerender(<Host open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("MenuTrigger", () => {
  it("renders an sm button by default with an explicit type and aria-label", () => {
    render(<MenuTrigger label="Row actions" />);
    const button = screen.getByRole("button", { name: "Row actions" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBe("Row actions");
    expect(classes(button)).toContain("size-7");
    expect(classes(button)).not.toContain("size-6");
  });

  it("draws the MoreHorizontal icon at the sm size, hidden from assistive technology", () => {
    render(<MenuTrigger label="Row actions" />);
    const icon = screen
      .getByRole("button", { name: "Row actions" })
      .querySelector('[data-icon="MoreHorizontal"]');
    expect(icon).not.toBeNull();
    expect(classes(icon)).toContain("size-4");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });

  it("sizes xs as size-6 with a size-3.5 icon", () => {
    render(<MenuTrigger label="Row actions" size="xs" />);
    const button = screen.getByRole("button", { name: "Row actions" });
    expect(classes(button)).toContain("size-6");
    expect(classes(button)).not.toContain("size-7");
    const icon = button.querySelector('[data-icon="MoreHorizontal"]');
    expect(classes(icon)).toContain("size-3.5");
    expect(classes(icon)).not.toContain("size-4");
  });

  it("lets a caller override the type and merges className", () => {
    render(<MenuTrigger label="Submit" type="submit" className="extra" />);
    const button = screen.getByRole("button", { name: "Submit" });
    expect(button.getAttribute("type")).toBe("submit");
    expect(classes(button)).toContain("extra");
  });

  it("passes other button props through", () => {
    render(<MenuTrigger label="Row actions" disabled />);
    const button = screen.getByRole("button", {
      name: "Row actions",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("calls onClick when enabled", () => {
    const onClick = vi.fn();
    render(<MenuTrigger label="Row actions" onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Row actions" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("lets pointerDown bubble by default", () => {
    const onParent = vi.fn();
    render(
      <div onPointerDown={onParent}>
        <MenuTrigger label="Row actions" />
      </div>,
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "Row actions" }));
    expect(onParent).toHaveBeenCalledOnce();
  });

  it("stops pointerDown propagation with stopPointerDown, still calling onPointerDown", () => {
    const onParent = vi.fn();
    const onPointerDown = vi.fn();
    render(
      <div onPointerDown={onParent}>
        <MenuTrigger
          label="Row actions"
          stopPointerDown
          onPointerDown={onPointerDown}
        />
      </div>,
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "Row actions" }));
    expect(onPointerDown).toHaveBeenCalledOnce();
    expect(onParent).not.toHaveBeenCalled();
  });

  it("forwards its ref to the button", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<MenuTrigger label="Row actions" ref={ref} />);
    expect(ref.current).toBe(
      screen.getByRole("button", { name: "Row actions" }),
    );
  });
});

describe("SurfaceHeader recessed", () => {
  it('sets data-recessed="true" when recessed', () => {
    render(<SurfaceHeader recessed>Header</SurfaceHeader>);
    expect(screen.getByText("Header").getAttribute("data-recessed")).toBe(
      "true",
    );
  });

  it("omits data-recessed by default and when false", () => {
    render(
      <>
        <SurfaceHeader>Default</SurfaceHeader>
        <SurfaceHeader recessed={false}>Explicit</SurfaceHeader>
      </>,
    );
    expect(screen.getByText("Default").hasAttribute("data-recessed")).toBe(
      false,
    );
    expect(screen.getByText("Explicit").hasAttribute("data-recessed")).toBe(
      false,
    );
  });

  it("keeps the header marker and ws-surface-header class", () => {
    render(<SurfaceHeader recessed>Header</SurfaceHeader>);
    const header = screen.getByText("Header");
    expect(header.hasAttribute("data-ws-surface-header")).toBe(true);
    expect(classes(header)).toContain("ws-surface-header");
  });
});
