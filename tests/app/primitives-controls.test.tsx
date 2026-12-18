/** @vitest-environment jsdom */
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RadioGroup } from "@/components/ui/radio-group";
import {
  ActionButton,
  ComboboxPicker,
  FieldDisclosure,
  FieldGroup,
  FieldList,
  FieldRow,
  FormField,
  IconButton,
  NeutralRadioGroupItem,
  PaginationControls,
  RadioCardGroup,
  RadioCardOption,
  SearchInput,
  SegmentedControl,
  Stepper,
  Switch,
  TextButton,
  UnderlineTabs,
  type ComboboxOption,
  type SegmentedOption,
  type UnderlineTabItem,
} from "../../src/app/primitives/index.ts";
import { hintText } from "./hints.ts";

beforeEach(() => {
  // `Icon` is a host component: the test runtime draws `<span data-icon>`.
  installTestPluginRuntime();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An element's classes, so a test names one without matching a substring. */
const classes = (element: Element | null | undefined): string[] =>
  (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

/** The `data-icon` names drawn inside an element. */
const iconNames = (element: Element): string[] =>
  Array.from(element.querySelectorAll("[data-icon]")).map(
    (node) => node.getAttribute("data-icon") ?? "",
  );

describe("Switch", () => {
  it("draws a standalone track with a role=switch and no visible label", () => {
    render(<Switch checked={false} onChange={() => {}} label="Auto" />);
    const toggle = screen.getByRole("switch", { name: "Auto" });
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("type")).toBe("button");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("data-state")).toBe("unchecked");
    // The thumb is the only child, and it is hidden from assistive technology.
    expect(toggle.children).toHaveLength(1);
    expect(toggle.children[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(toggle.textContent).toBe("");
  });

  it.each([
    ["xs", "h-[14px]", "w-[24px]", "size-[10px]"],
    ["sm", "h-4", "w-7", "size-3"],
    ["md", "h-[18px]", "w-[32px]", "size-3.5"],
  ] as const)(
    "sizes the %s track and thumb",
    (size, height, width, thumbSize) => {
      render(
        <Switch checked={false} onChange={() => {}} label="Auto" size={size} />,
      );
      const toggle = screen.getByRole("switch");
      expect(classes(toggle)).toEqual(expect.arrayContaining([height, width]));
      expect(classes(toggle.children[0])).toContain(thumbSize);
    },
  );

  it("defaults to the sm size and the primary tone", () => {
    render(<Switch checked onChange={() => {}} label="Auto" />);
    const toggle = screen.getByRole("switch");
    expect(classes(toggle)).toEqual(
      expect.arrayContaining(["h-4", "w-7", "bg-primary"]),
    );
  });

  it("moves the thumb to the end of the track when checked", () => {
    const { rerender } = render(
      <Switch checked={false} onChange={() => {}} label="Auto" size="md" />,
    );
    const thumb = () => screen.getByRole("switch").children[0];
    expect(classes(thumb())).toContain("translate-x-[2px]");
    rerender(<Switch checked onChange={() => {}} label="Auto" size="md" />);
    expect(classes(thumb())).toContain("translate-x-[15px]");
    expect(classes(thumb())).not.toContain("translate-x-[2px]");
  });

  it("reports checked state through aria-checked and data-state", () => {
    render(<Switch checked onChange={() => {}} label="Auto" />);
    const toggle = screen.getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.getAttribute("data-state")).toBe("checked");
  });

  it("marks only the unchecked primary track with ws-switch-off", () => {
    const { rerender } = render(
      <Switch checked={false} onChange={() => {}} label="Auto" />,
    );
    expect(classes(screen.getByRole("switch"))).toContain("ws-switch-off");
    rerender(<Switch checked onChange={() => {}} label="Auto" />);
    expect(classes(screen.getByRole("switch"))).not.toContain("ws-switch-off");
    rerender(
      <Switch
        checked={false}
        onChange={() => {}}
        label="Auto"
        tone="needs-input"
      />,
    );
    expect(classes(screen.getByRole("switch"))).not.toContain("ws-switch-off");
  });

  it("colors a checked needs-input track with the needs-input band", () => {
    render(
      <Switch checked onChange={() => {}} label="Auto" tone="needs-input" />,
    );
    const toggle = screen.getByRole("switch");
    expect(classes(toggle)).toContain("bg-[var(--ws-needs-input-band)]");
    expect(classes(toggle)).not.toContain("bg-primary");
    expect(classes(toggle.children[0])).toContain("bg-background");
  });

  it("asks for the opposite value on click", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Switch checked={false} onChange={onChange} label="Auto" />,
    );
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<Switch checked onChange={onChange} label="Auto" />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not call onChange while disabled", () => {
    const onChange = vi.fn();
    render(
      <Switch checked={false} onChange={onChange} label="Auto" disabled />,
    );
    const toggle = screen.getByRole("switch");
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("lets a click handler cancel the change with preventDefault", () => {
    const onChange = vi.fn();
    const onClick = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );
    render(
      <Switch
        checked={false}
        onChange={onChange}
        onClick={onClick}
        label="Auto"
      />,
    );
    fireEvent.click(screen.getByRole("switch"));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("forwards its ref, onMouseDown, and data attributes to the button", () => {
    const ref = createRef<HTMLButtonElement>();
    const onMouseDown = vi.fn();
    render(
      <Switch
        ref={ref}
        checked={false}
        onChange={() => {}}
        label="Auto"
        onMouseDown={onMouseDown}
        data-testid="auto-switch"
        data-ws-anchor="header"
        className="extra-class"
      />,
    );
    const toggle = screen.getByTestId("auto-switch");
    expect(ref.current).toBe(toggle);
    expect(toggle.getAttribute("data-ws-anchor")).toBe("header");
    expect(classes(toggle)).toContain("extra-class");
    fireEvent.mouseDown(toggle);
    expect(onMouseDown).toHaveBeenCalledTimes(1);
  });

  describe("with a visible label", () => {
    it("renders the label inline inside the button, keeping the accessible name", () => {
      render(
        <Switch
          checked={false}
          onChange={() => {}}
          label="Auto-advance"
          visibleLabel="Auto"
        />,
      );
      const toggle = screen.getByRole("switch", { name: "Auto-advance" });
      expect(within(toggle).getByText("Auto")).toBeTruthy();
      // The track is a hidden child; the button keeps the inline layout.
      const track = toggle.querySelector('[aria-hidden="true"]');
      expect(track).not.toBeNull();
      expect(classes(toggle)).toContain("inline-flex");
      expect(classes(toggle)).toContain("text-muted-foreground");
      expect(classes(track)).toContain("ws-switch-off");
    });

    it("brightens the label when checked and tints it for needs-input", () => {
      const { rerender } = render(
        <Switch checked onChange={() => {}} label="Auto" visibleLabel="Auto" />,
      );
      expect(classes(screen.getByRole("switch"))).toContain("text-foreground");
      rerender(
        <Switch
          checked
          onChange={() => {}}
          label="Auto"
          visibleLabel="Auto"
          tone="needs-input"
        />,
      );
      expect(classes(screen.getByRole("switch"))).toContain(
        "ws-needs-input-text",
      );
    });

    it("sizes the inline track and toggles on click", () => {
      const onChange = vi.fn();
      render(
        <Switch
          checked={false}
          onChange={onChange}
          label="Auto"
          visibleLabel="Auto"
          size="xs"
        />,
      );
      const toggle = screen.getByRole("switch");
      expect(classes(toggle.querySelector('[aria-hidden="true"]'))).toEqual(
        expect.arrayContaining(["h-[14px]", "w-[24px]"]),
      );
      fireEvent.click(toggle);
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("does not toggle when disabled and forwards data attributes", () => {
      const onChange = vi.fn();
      render(
        <Switch
          checked={false}
          onChange={onChange}
          label="Auto"
          visibleLabel="Auto"
          disabled
          data-testid="inline-switch"
        />,
      );
      const toggle = screen.getByTestId("inline-switch");
      fireEvent.click(toggle);
      expect(onChange).not.toHaveBeenCalled();
      expect(toggle.getAttribute("data-state")).toBe("unchecked");
    });
  });
});

describe("SegmentedControl", () => {
  const options: readonly SegmentedOption<string>[] = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta" },
    { value: "c", label: "Gamma" },
  ];

  /** Lets the keyboard handler's animation-frame focus move land. */
  const focused = (name: string) =>
    waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByText(name).closest("button"),
      ),
    );

  it("draws a radiogroup of radios by default and marks the selection", () => {
    render(
      <SegmentedControl
        label="Letter"
        value="b"
        options={options}
        onChange={() => {}}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Letter" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
    ]);
  });

  it("labels the group with aria-labelledby", () => {
    render(
      <>
        <span id="letter-heading">Letters</span>
        <SegmentedControl
          aria-labelledby="letter-heading"
          value="a"
          options={options}
          onChange={() => {}}
        />
      </>,
    );
    expect(screen.getByRole("radiogroup", { name: "Letters" })).toBeTruthy();
  });

  it.each([
    ["pill", "ws-segmented", "ws-segmented-active"],
    ["subtle", "shrink-0", "bg-accent"],
    ["bordered", "border-border/70", "bg-muted"],
  ] as const)(
    "draws the %s variant's container and active segment",
    (variant, containerClass, activeClass) => {
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={() => {}}
          variant={variant}
        />,
      );
      const group = screen.getByRole("radiogroup");
      expect(classes(group)).toContain(containerClass);
      expect(classes(group)).toContain("inline-flex");
      const [active, inactive] = screen.getAllByRole("radio");
      expect(classes(active)).toContain(activeClass);
      expect(classes(inactive)).not.toContain(activeClass);
      expect(classes(inactive)).toContain("text-muted-foreground");
    },
  );

  it("fills its container, proportionally or in equal shares", () => {
    const { rerender } = render(
      <SegmentedControl
        label="Letter"
        value="a"
        options={options}
        onChange={() => {}}
        fullWidth
      />,
    );
    expect(classes(screen.getByRole("radiogroup"))).toEqual(
      expect.arrayContaining(["flex", "w-full"]),
    );
    expect(classes(screen.getAllByRole("radio")[0])).toEqual(
      expect.arrayContaining(["min-w-0", "flex-1"]),
    );
    rerender(
      <SegmentedControl
        label="Letter"
        value="a"
        options={options}
        onChange={() => {}}
        fullWidth
        proportional
      />,
    );
    expect(classes(screen.getAllByRole("radio")[0])).toContain("flex-auto");
  });

  it("tightens pill segments when compact and wraps when asked", () => {
    const { rerender } = render(
      <SegmentedControl
        label="Letter"
        value="a"
        options={options}
        onChange={() => {}}
      />,
    );
    expect(classes(screen.getAllByRole("radio")[0])).toContain("min-w-16");
    rerender(
      <SegmentedControl
        label="Letter"
        value="a"
        options={options}
        onChange={() => {}}
        compact
        wrap
      />,
    );
    expect(classes(screen.getAllByRole("radio")[0])).toContain("min-w-12");
    expect(classes(screen.getByRole("radiogroup"))).toContain("flex-wrap");
  });

  it("calls onChange with the clicked option", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Letter"
        value="a"
        options={options}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Gamma" }));
    expect(onChange).toHaveBeenCalledWith("c");
  });

  describe("roles", () => {
    it("draws tabs with aria-selected under role=tablist", () => {
      render(
        <SegmentedControl
          label="Letter"
          role="tablist"
          value="b"
          options={options}
          onChange={() => {}}
        />,
      );
      const group = screen.getByRole("tablist", { name: "Letter" });
      const tabs = within(group).getAllByRole("tab");
      expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
        "false",
        "true",
        "false",
      ]);
      expect(tabs[0]?.getAttribute("aria-checked")).toBeNull();
    });

    it("draws toggle buttons with aria-pressed under role=group and no roving focus", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          role="group"
          value="b"
          options={options}
          onChange={onChange}
        />,
      );
      const group = screen.getByRole("group", { name: "Letter" });
      const buttons = within(group).getAllByRole("button");
      expect(
        buttons.map((button) => button.getAttribute("aria-pressed")),
      ).toEqual(["false", "true", "false"]);
      for (const button of buttons) {
        expect(button.hasAttribute("tabindex")).toBe(false);
      }
      // A plain button group leaves arrow keys to the browser.
      fireEvent.keyDown(buttons[1]!, { key: "ArrowRight" });
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.click(buttons[0]!);
      expect(onChange).toHaveBeenCalledWith("a");
    });
  });

  describe("roving tabIndex", () => {
    it.each(["radiogroup", "tablist"] as const)(
      "keeps only the selected %s item in the tab order",
      (role) => {
        render(
          <SegmentedControl
            label="Letter"
            role={role}
            value="c"
            options={options}
            onChange={() => {}}
          />,
        );
        const items = within(screen.getByRole(role)).getAllByRole(
          role === "radiogroup" ? "radio" : "tab",
        );
        expect(items.map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
      },
    );

    it("keeps the first item focusable when no option is selected", () => {
      render(
        <SegmentedControl
          label="Letter"
          value="missing"
          options={options}
          onChange={() => {}}
        />,
      );
      expect(screen.getAllByRole("radio").map((item) => item.tabIndex)).toEqual(
        [0, -1, -1],
      );
    });
  });

  describe("keyboard navigation", () => {
    it("moves to the next option on ArrowRight and focuses it", async () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={onChange}
        />,
      );
      const alpha = screen.getByRole("radio", { name: "Alpha" });
      alpha.focus();
      fireEvent.keyDown(alpha, { key: "ArrowRight" });
      expect(onChange).toHaveBeenCalledWith("b");
      await focused("Beta");
    });

    it("wraps from the last option to the first on ArrowRight", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="c"
          options={options}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("radio", { name: "Gamma" }), {
        key: "ArrowRight",
      });
      expect(onChange).toHaveBeenCalledWith("a");
    });

    it("moves back on ArrowLeft and wraps from the first option to the last", () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <SegmentedControl
          label="Letter"
          value="b"
          options={options}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("radio", { name: "Beta" }), {
        key: "ArrowLeft",
      });
      expect(onChange).toHaveBeenLastCalledWith("a");
      rerender(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), {
        key: "ArrowLeft",
      });
      expect(onChange).toHaveBeenLastCalledWith("c");
    });

    it("jumps to the first and last option on Home and End", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="b"
          options={options}
          onChange={onChange}
        />,
      );
      const beta = screen.getByRole("radio", { name: "Beta" });
      fireEvent.keyDown(beta, { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith("c");
      fireEvent.keyDown(beta, { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith("a");
    });

    it("prevents the browser's default and stops the key from bubbling", () => {
      const onOuterKeyDown = vi.fn();
      render(
        // The wrapper observes bubbling; it is not an interactive control.
        // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
        <div onKeyDown={onOuterKeyDown}>
          <SegmentedControl
            label="Letter"
            value="a"
            options={options}
            onChange={() => {}}
          />
        </div>,
      );
      const alpha = screen.getByRole("radio", { name: "Alpha" });
      const notCancelled = fireEvent.keyDown(alpha, { key: "ArrowRight" });
      expect(notCancelled).toBe(false);
      expect(onOuterKeyDown).not.toHaveBeenCalled();
    });

    it("ignores keys that do not navigate", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={onChange}
        />,
      );
      const notCancelled = fireEvent.keyDown(
        screen.getByRole("radio", { name: "Alpha" }),
        { key: "ArrowDown" },
      );
      expect(notCancelled).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("skips disabled options in both directions and at the ends", () => {
      const onChange = vi.fn();
      const withDisabled: readonly SegmentedOption<string>[] = [
        { value: "a", label: "Alpha", disabled: true },
        { value: "b", label: "Beta" },
        { value: "c", label: "Gamma", disabled: true },
        { value: "d", label: "Delta" },
        { value: "e", label: "Epsilon", disabled: true },
      ];
      const { rerender } = render(
        <SegmentedControl
          label="Letter"
          value="b"
          options={withDisabled}
          onChange={onChange}
        />,
      );
      const beta = screen.getByRole("radio", { name: "Beta" });
      fireEvent.keyDown(beta, { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith("d");
      fireEvent.keyDown(beta, { key: "ArrowLeft" });
      expect(onChange).toHaveBeenLastCalledWith("d"); // wraps past disabled Alpha
      fireEvent.keyDown(beta, { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith("b"); // Alpha is disabled
      fireEvent.keyDown(beta, { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith("d"); // Epsilon is disabled
      rerender(
        <SegmentedControl
          label="Letter"
          value="d"
          options={withDisabled}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("radio", { name: "Delta" }), {
        key: "ArrowLeft",
      });
      expect(onChange).toHaveBeenLastCalledWith("b");
    });

    it("navigates tablist tabs the same way", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          role="tablist"
          value="a"
          options={options}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("tab", { name: "Alpha" }), {
        key: "ArrowRight",
      });
      expect(onChange).toHaveBeenCalledWith("b");
    });

    it("does nothing when every option is disabled", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options.map((option) => ({ ...option, disabled: true }))}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), {
        key: "ArrowRight",
      });
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("disabled", () => {
    it("disables a single option without disabling the others", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={[
            options[0]!,
            { ...options[1]!, disabled: true },
            options[2]!,
          ]}
          onChange={onChange}
        />,
      );
      const beta = screen.getByRole("radio", { name: "Beta" });
      expect((beta as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(beta);
      expect(onChange).not.toHaveBeenCalled();
      expect(
        (screen.getByRole("radio", { name: "Gamma" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });

    it("disables every option and ignores the keyboard when the group is disabled", () => {
      const onChange = vi.fn();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={onChange}
          disabled
        />,
      );
      const radios = screen.getAllByRole("radio") as HTMLButtonElement[];
      expect(radios.every((radio) => radio.disabled)).toBe(true);
      fireEvent.click(radios[1]!);
      fireEvent.keyDown(radios[0]!, { key: "ArrowRight" });
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("count badges", () => {
    it("shows a count beside the label, including zero", () => {
      render(
        <SegmentedControl
          label="Filter"
          value="a"
          options={[
            { value: "a", label: "Open", count: 3 },
            { value: "b", label: "Closed", count: 0 },
          ]}
          onChange={() => {}}
        />,
      );
      const open = screen.getByRole("radio", { name: /Open/ });
      const closed = screen.getByRole("radio", { name: /Closed/ });
      expect(open.textContent).toBe("Open3");
      expect(within(open).getByText("3")).toBeTruthy();
      expect(closed.textContent).toBe("Closed0");
      expect(within(closed).getByText("0")).toBeTruthy();
    });

    it("omits the count when it is null or undefined", () => {
      render(
        <SegmentedControl
          label="Filter"
          value="a"
          options={[
            { value: "a", label: "Open", count: null },
            { value: "b", label: "Closed" },
          ]}
          onChange={() => {}}
        />,
      );
      expect(screen.getByRole("radio", { name: "Open" }).children).toHaveLength(
        1,
      );
      expect(
        screen.getByRole("radio", { name: "Closed" }).children,
      ).toHaveLength(1);
    });
  });

  describe("hints", () => {
    it("shows an option's hint as a tooltip", async () => {
      vi.useFakeTimers();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={[
            { value: "a", label: "Alpha", hint: "The first letter" },
            { value: "b", label: "Beta" },
          ]}
          onChange={() => {}}
        />,
      );
      expect(await hintText(screen.getByRole("radio", { name: "Alpha" }))).toBe(
        "The first letter",
      );
    });

    it("draws no tooltip for an option without a hint", () => {
      vi.useFakeTimers();
      render(
        <SegmentedControl
          label="Letter"
          value="a"
          options={options}
          onChange={() => {}}
        />,
      );
      fireEvent.pointerMove(screen.getByRole("radio", { name: "Alpha" }), {
        pointerType: "mouse",
      });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });
});

describe("RadioCardGroup", () => {
  describe("card variant", () => {
    it("wraps a visually hidden native radio in a relative label", () => {
      render(
        <RadioCardGroup label="Layout" value="b" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact">
            <span>Compact preview</span>
          </RadioCardOption>
          <RadioCardOption value="b" label="Roomy">
            <span>Roomy preview</span>
          </RadioCardOption>
        </RadioCardGroup>,
      );
      expect(screen.getByRole("radiogroup", { name: "Layout" })).toBeTruthy();
      const roomy = screen.getByRole("radio", {
        name: "Roomy",
      }) as HTMLInputElement;
      expect(roomy.tagName).toBe("INPUT");
      expect(roomy.type).toBe("radio");
      expect(roomy.checked).toBe(true);
      expect(classes(roomy)).toContain("sr-only");
      const label = roomy.closest("label");
      expect(label).not.toBeNull();
      expect(classes(label)).toEqual(
        expect.arrayContaining([
          "flex",
          "cursor-pointer",
          "rounded-lg",
          "border",
        ]),
      );
      expect(classes(label)).toContain("relative");
      expect(label?.textContent).toBe("Roomy preview");
    });

    it("styles checked and unchecked cards differently", () => {
      render(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact" />
          <RadioCardOption value="b" label="Roomy" />
        </RadioCardGroup>,
      );
      const checked = screen.getByRole("radio", { name: "Compact" });
      const unchecked = screen.getByRole("radio", { name: "Roomy" });
      expect(classes(checked.closest("label"))).toContain("border-primary");
      expect(classes(unchecked.closest("label"))).toContain("border-border");
      expect(classes(unchecked.closest("label"))).not.toContain(
        "border-primary",
      );
    });

    it("reports a chosen card through onChange", () => {
      const onChange = vi.fn();
      render(
        <RadioCardGroup label="Layout" value="a" onChange={onChange}>
          <RadioCardOption value="a" label="Compact" />
          <RadioCardOption value="b" label="Roomy" />
        </RadioCardGroup>,
      );
      fireEvent.click(screen.getByRole("radio", { name: "Roomy" }));
      expect(onChange).toHaveBeenCalledWith("b");
    });

    it("shares one radio name across options, honoring a provided name", () => {
      const { unmount } = render(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact" />
          <RadioCardOption value="b" label="Roomy" />
        </RadioCardGroup>,
      );
      const generated = screen
        .getAllByRole("radio")
        .map((radio) => (radio as HTMLInputElement).name);
      expect(generated[0]).not.toBe("");
      expect(new Set(generated).size).toBe(1);
      unmount();

      render(
        <RadioCardGroup
          label="Layout"
          name="layout-choice"
          value="a"
          onChange={() => {}}
        >
          <RadioCardOption value="a" label="Compact" />
        </RadioCardGroup>,
      );
      expect((screen.getByRole("radio") as HTMLInputElement).name).toBe(
        "layout-choice",
      );
    });

    it("disables one option or the whole group", () => {
      const { rerender } = render(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact" />
          <RadioCardOption value="b" label="Roomy" disabled />
        </RadioCardGroup>,
      );
      const roomy = screen.getByRole("radio", {
        name: "Roomy",
      }) as HTMLInputElement;
      expect(roomy.disabled).toBe(true);
      expect(classes(roomy.closest("label"))).toContain("cursor-not-allowed");
      expect(
        (screen.getByRole("radio", { name: "Compact" }) as HTMLInputElement)
          .disabled,
      ).toBe(false);

      rerender(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}} disabled>
          <RadioCardOption value="a" label="Compact" />
          <RadioCardOption value="b" label="Roomy" />
        </RadioCardGroup>,
      );
      expect(
        screen
          .getAllByRole("radio")
          .every((radio) => (radio as HTMLInputElement).disabled),
      ).toBe(true);
    });

    it("fires onPoint on pointer enter/leave and on focus/blur", () => {
      const onPoint = vi.fn();
      render(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact" onPoint={onPoint} />
        </RadioCardGroup>,
      );
      const radio = screen.getByRole("radio");
      const label = radio.closest("label")!;
      fireEvent.pointerEnter(label);
      expect(onPoint).toHaveBeenLastCalledWith(true);
      fireEvent.pointerLeave(label);
      expect(onPoint).toHaveBeenLastCalledWith(false);
      onPoint.mockClear();
      fireEvent.focus(radio);
      expect(onPoint).toHaveBeenLastCalledWith(true);
      fireEvent.blur(radio);
      expect(onPoint).toHaveBeenLastCalledWith(false);
      expect(onPoint).toHaveBeenCalledTimes(2);
    });

    it("shows an option's hint as a tooltip", async () => {
      vi.useFakeTimers();
      render(
        <RadioCardGroup label="Layout" value="a" onChange={() => {}}>
          <RadioCardOption value="a" label="Compact" hint="Dense rows" />
        </RadioCardGroup>,
      );
      const label = screen.getByRole("radio").closest("label")!;
      expect(await hintText(label)).toBe("Dense rows");
    });
  });

  describe("swatch variant", () => {
    it("draws a round hidden radio inside a relative label, named by label", () => {
      render(
        <RadioCardGroup
          label="Color"
          variant="swatch"
          value="red"
          onChange={() => {}}
        >
          <RadioCardOption value="red" label="Red">
            <span data-testid="red-swatch" />
          </RadioCardOption>
          <RadioCardOption value="blue" label="Blue">
            <span data-testid="blue-swatch" />
          </RadioCardOption>
        </RadioCardGroup>,
      );
      const red = screen.getByRole("radio", {
        name: "Red",
      }) as HTMLInputElement;
      expect(red.checked).toBe(true);
      expect(classes(red)).toContain("sr-only");
      const label = red.closest("label");
      expect(classes(label)).toEqual(
        expect.arrayContaining(["relative", "rounded-full", "size-7"]),
      );
      expect(within(label!).getByTestId("red-swatch")).toBeTruthy();
      // A swatch has no card chrome of its own.
      expect(classes(label)).not.toContain("border");
    });

    it("selects a swatch on click", () => {
      const onChange = vi.fn();
      render(
        <RadioCardGroup
          label="Color"
          variant="swatch"
          value="red"
          onChange={onChange}
        >
          <RadioCardOption value="red" label="Red" />
          <RadioCardOption value="blue" label="Blue" />
        </RadioCardGroup>,
      );
      fireEvent.click(screen.getByRole("radio", { name: "Blue" }));
      expect(onChange).toHaveBeenCalledWith("blue");
    });

    it("previews on pointer and focus, and stops previewing on leave and blur", () => {
      const onPoint = vi.fn();
      render(
        <RadioCardGroup
          label="Color"
          variant="swatch"
          value="red"
          onChange={() => {}}
        >
          <RadioCardOption value="blue" label="Blue" onPoint={onPoint} />
        </RadioCardGroup>,
      );
      const radio = screen.getByRole("radio", { name: "Blue" });
      const label = radio.closest("label")!;
      fireEvent.pointerEnter(label);
      expect(onPoint).toHaveBeenLastCalledWith(true);
      fireEvent.pointerLeave(label);
      expect(onPoint).toHaveBeenLastCalledWith(false);
      fireEvent.focus(radio);
      expect(onPoint).toHaveBeenLastCalledWith(true);
      fireEvent.blur(radio);
      expect(onPoint).toHaveBeenLastCalledWith(false);
      expect(onPoint).toHaveBeenCalledTimes(4);
    });

    it("dims a disabled swatch", () => {
      render(
        <RadioCardGroup
          label="Color"
          variant="swatch"
          value="red"
          onChange={() => {}}
        >
          <RadioCardOption value="blue" label="Blue" disabled />
        </RadioCardGroup>,
      );
      const radio = screen.getByRole("radio", {
        name: "Blue",
      }) as HTMLInputElement;
      expect(radio.disabled).toBe(true);
      expect(classes(radio.closest("label"))).toEqual(
        expect.arrayContaining(["cursor-not-allowed", "opacity-50"]),
      );
    });

    it("shows an option's hint as a tooltip", async () => {
      vi.useFakeTimers();
      render(
        <RadioCardGroup
          label="Color"
          variant="swatch"
          value="red"
          onChange={() => {}}
        >
          <RadioCardOption value="blue" label="Blue" hint="Ocean" />
        </RadioCardGroup>,
      );
      expect(await hintText(screen.getByRole("radio").closest("label")!)).toBe(
        "Ocean",
      );
    });
  });

  describe("row variant", () => {
    const rows = (
      props: {
        value?: string;
        onChange?: (value: string) => void;
        tone?: "primary" | "needs-input";
        disabled?: boolean;
      } = {},
    ) => (
      <RadioCardGroup
        label="Mode"
        variant="row"
        value={props.value ?? "a"}
        onChange={props.onChange ?? (() => {})}
        tone={props.tone}
        disabled={props.disabled}
      >
        <RadioCardOption value="a" label="Ask" description="Ask every time" />
        <RadioCardOption value="b" label="Allow" description="Never ask" />
        <RadioCardOption value="c" label="Block" disabled />
        <RadioCardOption value="d" label="Plan">
          <span>Plan details</span>
        </RadioCardOption>
      </RadioCardGroup>
    );

    it("draws button radios with a title, description, and children", () => {
      render(rows());
      const group = screen.getByRole("radiogroup", { name: "Mode" });
      expect(group.tabIndex).toBe(-1);
      const radios = within(group).getAllByRole("radio");
      expect(radios.every((radio) => radio.tagName === "BUTTON")).toBe(true);
      const ask = screen.getByRole("radio", { name: /Ask/ });
      expect(within(ask).getByText("Ask")).toBeTruthy();
      expect(within(ask).getByText("Ask every time")).toBeTruthy();
      expect(
        within(screen.getByRole("radio", { name: /Plan/ })).getByText(
          "Plan details",
        ),
      ).toBeTruthy();
    });

    it("marks the selection with aria-checked, roving tabIndex, and a dot", () => {
      render(rows({ value: "b" }));
      const radios = screen.getAllByRole("radio");
      expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(
        ["false", "true", "false", "false"],
      );
      expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1, -1]);
      const dot = (index: number) => radios[index]!.firstElementChild;
      expect(dot(1)?.children).toHaveLength(1);
      expect(dot(0)?.children).toHaveLength(0);
    });

    it("fills the dot with the primary color, or the needs-input color by tone", () => {
      const { rerender } = render(rows());
      const dot = () => screen.getAllByRole("radio")[0]!.firstElementChild;
      expect(classes(dot())).toEqual(
        expect.arrayContaining(["border-primary", "bg-primary"]),
      );
      rerender(rows({ tone: "needs-input" }));
      expect(classes(dot())).toContain("bg-(--ws-needs-input-strong)");
      expect(classes(dot())).not.toContain("bg-primary");
    });

    it("calls onChange when a row is clicked", () => {
      const onChange = vi.fn();
      render(rows({ onChange }));
      fireEvent.click(screen.getByRole("radio", { name: /Allow/ }));
      expect(onChange).toHaveBeenCalledWith("b");
    });

    it("ignores clicks on a disabled row and marks it aria-disabled", () => {
      const onChange = vi.fn();
      render(rows({ onChange }));
      const block = screen.getByRole("radio", { name: "Block" });
      expect(block.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(block);
      expect(onChange).not.toHaveBeenCalled();
    });

    it.each([
      ["ArrowDown", "b"],
      ["ArrowRight", "b"],
    ])("%s selects and focuses the next row", (key, expected) => {
      const onChange = vi.fn();
      render(rows({ onChange }));
      const ask = screen.getByRole("radio", { name: /Ask/ });
      ask.focus();
      fireEvent.keyDown(ask, { key });
      expect(onChange).toHaveBeenCalledWith(expected);
      expect(document.activeElement).toBe(
        screen.getByRole("radio", { name: /Allow/ }),
      );
    });

    it.each(["ArrowUp", "ArrowLeft"])(
      "%s selects the previous row, wrapping past the first",
      (key) => {
        const onChange = vi.fn();
        const { rerender } = render(rows({ value: "b", onChange }));
        fireEvent.keyDown(screen.getByRole("radio", { name: /Allow/ }), {
          key,
        });
        expect(onChange).toHaveBeenLastCalledWith("a");
        rerender(rows({ value: "a", onChange }));
        fireEvent.keyDown(screen.getByRole("radio", { name: /Ask/ }), { key });
        // Block is disabled, so the wrap lands on the last enabled row.
        expect(onChange).toHaveBeenLastCalledWith("d");
      },
    );

    it("skips disabled rows and wraps forward past the last", () => {
      const onChange = vi.fn();
      const { rerender } = render(rows({ value: "b", onChange }));
      fireEvent.keyDown(screen.getByRole("radio", { name: /Allow/ }), {
        key: "ArrowDown",
      });
      expect(onChange).toHaveBeenLastCalledWith("d");
      rerender(rows({ value: "d", onChange }));
      fireEvent.keyDown(screen.getByRole("radio", { name: /Plan/ }), {
        key: "ArrowDown",
      });
      expect(onChange).toHaveBeenLastCalledWith("a");
    });

    it("prevents the default and stops propagation for arrow keys only", () => {
      const onOuterKeyDown = vi.fn();
      render(
        // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
        <div onKeyDown={onOuterKeyDown}>{rows()}</div>,
      );
      const ask = screen.getByRole("radio", { name: /Ask/ });
      expect(fireEvent.keyDown(ask, { key: "ArrowDown" })).toBe(false);
      expect(onOuterKeyDown).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(ask, { key: "Tab" })).toBe(true);
      expect(onOuterKeyDown).toHaveBeenCalledTimes(1);
    });

    it("ignores arrow keys when the group is disabled", () => {
      const onChange = vi.fn();
      render(rows({ onChange, disabled: true }));
      const ask = screen.getByRole("radio", { name: /Ask/ });
      fireEvent.keyDown(ask, { key: "ArrowDown" });
      fireEvent.click(screen.getByRole("radio", { name: /Allow/ }));
      expect(onChange).not.toHaveBeenCalled();
      expect(
        screen
          .getAllByRole("radio")
          .every((radio) => radio.getAttribute("aria-disabled") === "true"),
      ).toBe(true);
    });

    it("shows a row's hint as a tooltip", async () => {
      vi.useFakeTimers();
      render(
        <RadioCardGroup
          label="Mode"
          variant="row"
          value="a"
          onChange={() => {}}
        >
          <RadioCardOption value="a" label="Ask" hint="Prompts first" />
        </RadioCardGroup>,
      );
      expect(await hintText(screen.getByRole("radio"))).toBe("Prompts first");
    });
  });

  it("throws a helpful error when an option is used outside a group", () => {
    // React logs the thrown render error; keep the test output quiet.
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<RadioCardOption value="a" label="Lonely" />)).toThrow(
      "RadioCardOption must be rendered inside RadioCardGroup",
    );
  });
});

describe("NeutralRadioGroupItem", () => {
  it("renders a Radix radio inside RadioGroup with the neutral classes", () => {
    render(
      <RadioGroup value="a" aria-label="Choice">
        <NeutralRadioGroupItem value="a" aria-label="First" />
        <NeutralRadioGroupItem value="b" aria-label="Second" />
      </RadioGroup>,
    );
    expect(screen.getByRole("radiogroup", { name: "Choice" })).toBeTruthy();
    const first = screen.getByRole("radio", { name: "First" });
    expect(first.getAttribute("aria-checked")).toBe("true");
    expect(first.getAttribute("data-state")).toBe("checked");
    expect(
      screen.getByRole("radio", { name: "Second" }).getAttribute("data-state"),
    ).toBe("unchecked");
    expect(classes(first)).toEqual(
      expect.arrayContaining([
        "border-muted-foreground/60",
        "data-[state=checked]:border-foreground",
      ]),
    );
    // The neutral class replaces the vendored primary border color.
    expect(classes(first)).not.toContain("border-primary");
  });

  it("merges a caller's className after the neutral classes", () => {
    render(
      <RadioGroup value="a" aria-label="Choice">
        <NeutralRadioGroupItem value="a" aria-label="First" className="mt-1" />
      </RadioGroup>,
    );
    const first = screen.getByRole("radio");
    expect(classes(first)).toContain("mt-1");
    expect(classes(first)).toContain("data-[state=checked]:border-foreground");
  });

  it("draws the checked indicator only for the selected item", () => {
    render(
      <RadioGroup value="b" aria-label="Choice">
        <NeutralRadioGroupItem value="a" aria-label="First" />
        <NeutralRadioGroupItem value="b" aria-label="Second" />
      </RadioGroup>,
    );
    expect(iconNames(screen.getByRole("radio", { name: "First" }))).toEqual([]);
    expect(iconNames(screen.getByRole("radio", { name: "Second" }))).toEqual([
      "Circle",
    ]);
  });

  it("reports selection through the group's onValueChange", () => {
    const onValueChange = vi.fn();
    render(
      <RadioGroup value="a" onValueChange={onValueChange} aria-label="Choice">
        <NeutralRadioGroupItem value="a" aria-label="First" />
        <NeutralRadioGroupItem value="b" aria-label="Second" />
      </RadioGroup>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Second" }));
    expect(onValueChange).toHaveBeenCalledWith("b");
  });

  it("forwards its ref and disabled state to the button", () => {
    const ref = createRef<HTMLButtonElement>();
    const onValueChange = vi.fn();
    render(
      <RadioGroup value="a" onValueChange={onValueChange} aria-label="Choice">
        <NeutralRadioGroupItem value="a" aria-label="First" />
        <NeutralRadioGroupItem
          ref={ref}
          value="b"
          aria-label="Second"
          disabled
        />
      </RadioGroup>,
    );
    const second = screen.getByRole("radio", { name: "Second" });
    expect(ref.current).toBe(second);
    expect((second as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(second);
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe("ActionButton", () => {
  it("renders a type=button button by default", () => {
    render(<ActionButton>Save</ActionButton>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("type")).toBe("button");
  });

  it("lets the caller choose a submit type", () => {
    render(<ActionButton type="submit">Save</ActionButton>);
    expect(screen.getByRole("button").getAttribute("type")).toBe("submit");
  });

  it("defaults to the outline variant at sm size", () => {
    render(<ActionButton>Save</ActionButton>);
    const button = screen.getByRole("button");
    expect(classes(button)).toEqual(
      expect.arrayContaining(["border", "border-border", "h-7", "px-2.5"]),
    );
    expect(classes(button)).toContain("shrink-0");
  });

  it.each([
    ["primary", ["bg-primary", "text-primary-foreground"]],
    ["outline", ["border", "border-border"]],
    ["ghost", ["text-muted-foreground", "hover:text-foreground"]],
    ["subtle", ["border-border/70", "bg-background/60", "text-foreground"]],
    ["destructive", ["bg-destructive", "text-destructive-foreground"]],
    ["secondary", ["bg-secondary"]],
    ["link", ["text-primary", "hover:underline"]],
  ] as const)("draws the %s variant", (variant, expected) => {
    render(<ActionButton variant={variant}>Go</ActionButton>);
    expect(classes(screen.getByRole("button"))).toEqual(
      expect.arrayContaining([...expected]),
    );
  });

  it("distinguishes primary from the default variant", () => {
    const { rerender } = render(
      <ActionButton variant="default">Go</ActionButton>,
    );
    expect(classes(screen.getByRole("button"))).toContain("bg-foreground");
    rerender(<ActionButton variant="primary">Go</ActionButton>);
    expect(classes(screen.getByRole("button"))).not.toContain("bg-foreground");
  });

  it.each([
    ["xs", "h-6", "px-2"],
    ["sm", "h-7", "px-2.5"],
    ["md", "h-8", "px-3"],
    ["lg", "h-9", "px-4"],
  ] as const)("sizes the %s button", (size, height, padding) => {
    render(<ActionButton size={size}>Go</ActionButton>);
    expect(classes(screen.getByRole("button"))).toEqual(
      expect.arrayContaining([height, padding]),
    );
  });

  it("fires onClick unless disabled", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <ActionButton onClick={onClick}>Go</ActionButton>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <ActionButton onClick={onClick} disabled>
        Go
      </ActionButton>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forwards its ref, className, and data attributes", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <ActionButton ref={ref} className="extra" data-testid="go">
        Go
      </ActionButton>,
    );
    const button = screen.getByTestId("go");
    expect(ref.current).toBe(button);
    expect(classes(button)).toContain("extra");
  });
});

describe("IconButton", () => {
  const glyph = <span data-icon="Archive" />;

  it("names the button by its label and defaults to type=button", () => {
    render(<IconButton label="Archive">{glyph}</IconButton>);
    const button = screen.getByRole("button", { name: "Archive" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.querySelector('[data-icon="Archive"]')).not.toBeNull();
  });

  it("uses its label as the tooltip by default", async () => {
    vi.useFakeTimers();
    render(<IconButton label="Archive">{glyph}</IconButton>);
    expect(await hintText(screen.getByRole("button"))).toBe("Archive");
  });

  it("shows a hint override instead of the label", async () => {
    vi.useFakeTimers();
    render(
      <IconButton label="Archive" hint="Archive this thread">
        {glyph}
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    expect(await hintText(button)).toBe("Archive this thread");
  });

  it("suppresses the tooltip with hint={null} while keeping the accessible name", () => {
    vi.useFakeTimers();
    render(
      <IconButton label="Archive" hint={null}>
        {glyph}
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Archive" });
    fireEvent.pointerMove(button, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it.each([
    ["xs", "size-6"],
    ["sm", "size-7"],
    ["md", "size-8"],
  ] as const)("draws the %s size", (size, expected) => {
    render(
      <IconButton label="Archive" size={size}>
        {glyph}
      </IconButton>,
    );
    expect(classes(screen.getByRole("button"))).toContain(expected);
  });

  it("defaults to the xs size and the ghost variant", () => {
    render(<IconButton label="Archive">{glyph}</IconButton>);
    const button = screen.getByRole("button");
    expect(classes(button)).toEqual(
      expect.arrayContaining(["size-6", "text-muted-foreground"]),
    );
    expect(classes(button)).not.toContain("border");
  });

  it.each([
    ["ghost", ["hover:bg-state-hover"], ["border"]],
    ["outline", ["border", "border-border", "bg-transparent"], []],
    ["subtle", ["border", "border-border/70", "bg-background/60"], []],
    ["corner", ["hover:bg-foreground/10"], ["border"]],
  ] as const)("draws the %s variant", (variant, present, absent) => {
    render(
      <IconButton label="Archive" variant={variant}>
        {glyph}
      </IconButton>,
    );
    const button = screen.getByRole("button");
    expect(classes(button)).toEqual(expect.arrayContaining([...present]));
    for (const name of absent) expect(classes(button)).not.toContain(name);
  });

  it("enlarges the hit target on coarse touch only when asked", () => {
    const { rerender } = render(
      <IconButton label="Archive">{glyph}</IconButton>,
    );
    expect(classes(screen.getByRole("button"))).not.toContain(
      "max-md:pointer-coarse:size-9",
    );
    rerender(
      <IconButton label="Archive" coarseTouch>
        {glyph}
      </IconButton>,
    );
    expect(classes(screen.getByRole("button"))).toContain(
      "max-md:pointer-coarse:size-9",
    );
  });

  it("forwards its ref, onClick, and data attributes through the hint", () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <IconButton
        ref={ref}
        label="Archive"
        onClick={onClick}
        data-testid="archive"
        className="extra"
      >
        {glyph}
      </IconButton>,
    );
    const button = screen.getByTestId("archive");
    expect(ref.current).toBe(button);
    expect(classes(button)).toContain("extra");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forwards its ref when the hint is suppressed", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <IconButton ref={ref} label="Archive" hint={null}>
        {glyph}
      </IconButton>,
    );
    expect(ref.current).toBe(screen.getByRole("button"));
  });

  it("does not click while disabled", () => {
    const onClick = vi.fn();
    render(
      <IconButton label="Archive" onClick={onClick} disabled>
        {glyph}
      </IconButton>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("TextButton", () => {
  it("renders a quiet underlined type=button button", () => {
    render(<TextButton>Show details</TextButton>);
    const button = screen.getByRole("button", { name: "Show details" });
    expect(button.getAttribute("type")).toBe("button");
    expect(classes(button)).toEqual(
      expect.arrayContaining([
        "underline",
        "text-muted-foreground",
        "hover:text-foreground",
      ]),
    );
  });

  it("clicks, forwards its ref, and merges className", () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <TextButton
        ref={ref}
        onClick={onClick}
        className="ml-2"
        data-ws-expand-anchor-toggle="row-1"
      >
        Show details
      </TextButton>,
    );
    const button = screen.getByRole("button");
    expect(ref.current).toBe(button);
    expect(classes(button)).toContain("ml-2");
    expect(button.getAttribute("data-ws-expand-anchor-toggle")).toBe("row-1");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("lets the caller choose a submit type and does not click when disabled", () => {
    const onClick = vi.fn();
    render(
      <TextButton type="submit" onClick={onClick} disabled>
        Go
      </TextButton>,
    );
    const button = screen.getByRole("button");
    expect(button.getAttribute("type")).toBe("submit");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("ComboboxPicker", () => {
  const options: readonly ComboboxOption[] = [
    { value: "alpha", label: "Alpha", description: "The first" },
    { value: "beta", label: "Beta", description: "The second" },
    { value: "gamma", label: "Gamma" },
  ];

  const open = (name = "Letter") =>
    fireEvent.click(screen.getByRole("button", { name }));

  const optionLabels = () =>
    screen
      .getAllByRole("option")
      .map((option) => option.querySelector("span > span")?.textContent);

  describe("searchable", () => {
    it("shows the placeholder or the chosen label on a closed trigger", () => {
      const { rerender } = render(
        <ComboboxPicker
          label="Letter"
          value="beta"
          options={options}
          onChange={() => {}}
        />,
      );
      const trigger = screen.getByRole("button", { name: "Letter" });
      expect(trigger.textContent).toBe("Beta");
      expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByRole("listbox")).toBeNull();
      rerender(
        <ComboboxPicker
          label="Letter"
          value="nope"
          options={options}
          onChange={() => {}}
          placeholder="Pick a letter"
        />,
      );
      expect(screen.getByRole("button", { name: "Letter" }).textContent).toBe(
        "Pick a letter",
      );
    });

    it("opens a popover with a search input and every option", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      expect(
        screen
          .getByRole("button", { name: "Letter" })
          .getAttribute("aria-expanded"),
      ).toBe("true");
      expect(screen.getByRole("listbox", { name: "Letter" })).toBeTruthy();
      expect(screen.getAllByRole("option")).toHaveLength(3);
      const search = screen.getByLabelText("Search Letter") as HTMLInputElement;
      expect(search.getAttribute("placeholder")).toBe("Search letter…");
      expect(search.getAttribute("autocomplete")).toBe("off");
    });

    it("uses a custom search placeholder", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          searchPlaceholder="Find one"
        />,
      );
      open();
      expect(
        (screen.getByLabelText("Search Letter") as HTMLInputElement)
          .placeholder,
      ).toBe("Find one");
    });

    it("filters options case-insensitively as the query changes", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const search = screen.getByLabelText("Search Letter");
      fireEvent.change(search, { target: { value: "GAM" } });
      expect(optionLabels()).toEqual(["Gamma"]);
      fireEvent.change(search, { target: { value: "a" } });
      expect(optionLabels()).toEqual(["Alpha", "Beta", "Gamma"]);
      fireEvent.change(search, { target: { value: "ta" } });
      expect(optionLabels()).toEqual(["Beta"]);
    });

    it("filters on labels, not descriptions", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      fireEvent.change(screen.getByLabelText("Search Letter"), {
        target: { value: "second" },
      });
      expect(screen.queryAllByRole("option")).toHaveLength(0);
    });

    it("shows the empty message when nothing matches", () => {
      const { unmount } = render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      fireEvent.change(screen.getByLabelText("Search Letter"), {
        target: { value: "zzz" },
      });
      expect(screen.queryAllByRole("option")).toHaveLength(0);
      expect(screen.getByText("No matches")).toBeTruthy();
      unmount();

      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          emptyMessage="Nothing here"
        />,
      );
      open();
      fireEvent.change(screen.getByLabelText("Search Letter"), {
        target: { value: "zzz" },
      });
      expect(screen.getByText("Nothing here")).toBeTruthy();
    });

    it("selects an option and closes the popover", async () => {
      const onChange = vi.fn();
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={onChange}
        />,
      );
      open();
      fireEvent.click(screen.getByRole("option", { name: /Gamma/ }));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("gamma");
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
      expect(
        screen
          .getByRole("button", { name: "Letter" })
          .getAttribute("aria-expanded"),
      ).toBe("false");
    });

    it("resets the query after an option is selected", async () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      fireEvent.change(screen.getByLabelText("Search Letter"), {
        target: { value: "gam" },
      });
      fireEvent.click(screen.getByRole("option", { name: /Gamma/ }));
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
      open();
      expect(
        (screen.getByLabelText("Search Letter") as HTMLInputElement).value,
      ).toBe("");
    });

    it("resets the query when the popover is dismissed with Escape", async () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      fireEvent.change(screen.getByLabelText("Search Letter"), {
        target: { value: "bet" },
      });
      fireEvent.keyDown(screen.getByLabelText("Search Letter"), {
        key: "Escape",
      });
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
      open();
      expect(
        (screen.getByLabelText("Search Letter") as HTMLInputElement).value,
      ).toBe("");
    });

    it("moves from the search input to the first option on ArrowDown", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const search = screen.getByLabelText("Search Letter");
      search.focus();
      fireEvent.keyDown(search, { key: "ArrowDown" });
      expect(document.activeElement).toBe(screen.getAllByRole("option")[0]);
    });

    it("walks options with ArrowDown/ArrowUp, wrapping at both ends", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const items = screen.getAllByRole("option");
      items[0]!.focus();
      fireEvent.keyDown(items[0]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(items[1]);
      fireEvent.keyDown(items[1]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(items[2]);
      fireEvent.keyDown(items[2]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(items[0]);
      fireEvent.keyDown(items[0]!, { key: "ArrowUp" });
      expect(document.activeElement).toBe(items[2]);
      fireEvent.keyDown(items[2]!, { key: "ArrowUp" });
      expect(document.activeElement).toBe(items[1]);
    });

    it("jumps to the first and last option on Home and End", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const items = screen.getAllByRole("option");
      items[1]!.focus();
      fireEvent.keyDown(items[1]!, { key: "End" });
      expect(document.activeElement).toBe(items[2]);
      fireEvent.keyDown(items[2]!, { key: "Home" });
      expect(document.activeElement).toBe(items[0]);
    });

    it("prevents the browser's default for the navigation keys", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const first = screen.getAllByRole("option")[0]!;
      for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
        expect(fireEvent.keyDown(first, { key })).toBe(false);
      }
      expect(fireEvent.keyDown(first, { key: "a" })).toBe(true);
    });

    it("marks the selected option with aria-selected and a check icon", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="beta"
          options={options}
          onChange={() => {}}
        />,
      );
      open();
      const items = screen.getAllByRole("option");
      expect(items.map((item) => item.getAttribute("aria-selected"))).toEqual([
        "false",
        "true",
        "false",
      ]);
      expect(iconNames(items[1]!)).toEqual(["Check"]);
      expect(iconNames(items[0]!)).toEqual([]);
    });

    it("does not open while disabled", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          disabled
        />,
      );
      const trigger = screen.getByRole("button", { name: "Letter" });
      expect((trigger as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(trigger);
      expect(screen.queryByRole("listbox")).toBeNull();
    });
  });

  describe("searchable={false}", () => {
    it("renders no search input and shows every option", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          searchable={false}
        />,
      );
      open();
      expect(screen.queryByLabelText("Search Letter")).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.getAllByRole("option")).toHaveLength(3);
    });

    it("shows option descriptions", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          searchable={false}
        />,
      );
      open();
      const alpha = screen.getByRole("option", { name: /Alpha/ });
      expect(within(alpha).getByText("The first")).toBeTruthy();
      expect(
        within(screen.getByRole("option", { name: /Gamma/ })).queryByText(
          "The first",
        ),
      ).toBeNull();
    });

    it("draws the check icon on the selected option only", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="beta"
          options={options}
          onChange={() => {}}
          searchable={false}
        />,
      );
      open();
      const items = screen.getAllByRole("option");
      expect(items.map((item) => iconNames(item).includes("Check"))).toEqual([
        false,
        true,
        false,
      ]);
    });

    it("shows the first option on the trigger when the value matches none", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="missing"
          options={options}
          onChange={() => {}}
          searchable={false}
          placeholder="Pick"
        />,
      );
      const trigger = screen.getByRole("button", { name: "Letter" });
      expect(trigger.textContent).toBe("Alpha");
      expect(classes(trigger)).toContain("w-44");
    });

    it("selects an option and closes", async () => {
      const onChange = vi.fn();
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={onChange}
          searchable={false}
        />,
      );
      open();
      fireEvent.click(screen.getByRole("option", { name: /Beta/ }));
      expect(onChange).toHaveBeenCalledWith("beta");
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    });

    it("navigates options with the keyboard", () => {
      render(
        <ComboboxPicker
          label="Letter"
          value="alpha"
          options={options}
          onChange={() => {}}
          searchable={false}
        />,
      );
      open();
      const items = screen.getAllByRole("option");
      items[0]!.focus();
      fireEvent.keyDown(items[0]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(items[1]);
      fireEvent.keyDown(items[1]!, { key: "End" });
      expect(document.activeElement).toBe(items[2]);
    });
  });
});

describe("SearchInput", () => {
  /** Controls the text a test types into the field. */
  const field = (props: Partial<Parameters<typeof SearchInput>[0]> = {}) => (
    <SearchInput
      value=""
      onChange={() => {}}
      label="Search threads"
      {...props}
    />
  );

  it("renders a searchbox with a leading search icon", () => {
    const { container } = render(field());
    const input = screen.getByRole("searchbox", {
      name: "Search threads",
    }) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(iconNames(container)).toEqual(["Search"]);
  });

  it("reports typed text through onChange", () => {
    const onChange = vi.fn();
    render(field({ onChange }));
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "auth" },
    });
    expect(onChange).toHaveBeenCalledWith("auth");
  });

  it("lets a caller override the role, such as combobox", () => {
    render(field({ role: "combobox", "aria-expanded": false }));
    expect(
      screen.getByRole("combobox", { name: "Search threads" }),
    ).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("forwards extra input props and the ref", () => {
    const ref = createRef<HTMLInputElement>();
    const onFocus = vi.fn();
    render(field({ ref, placeholder: "Find…", onFocus, name: "q" }));
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    expect(ref.current).toBe(input);
    expect(input.placeholder).toBe("Find…");
    expect(input.name).toBe("q");
    fireEvent.focus(input);
    expect(onFocus).toHaveBeenCalledTimes(1);
  });

  it("supports a callback ref", () => {
    const refCallback = vi.fn();
    render(field({ ref: refCallback }));
    expect(refCallback).toHaveBeenCalledWith(screen.getByRole("searchbox"));
  });

  describe("bordered variant", () => {
    it("draws a relative frame with a bordered input", () => {
      render(field());
      const input = screen.getByRole("searchbox");
      expect(classes(input)).toEqual(
        expect.arrayContaining([
          "border",
          "border-border",
          "rounded-md",
          "pl-8",
        ]),
      );
      expect(classes(input.parentElement)).toContain("relative");
    });

    it.each([
      ["sm", "h-7", "text-xs"],
      ["md", "h-8", "text-sm"],
    ] as const)("sizes the %s input", (size, height, text) => {
      render(field({ size }));
      expect(classes(screen.getByRole("searchbox"))).toEqual(
        expect.arrayContaining([height, text]),
      );
    });

    it("defaults to md and keeps right padding small until an affordance appears", () => {
      const { rerender } = render(field());
      expect(classes(screen.getByRole("searchbox"))).toEqual(
        expect.arrayContaining(["h-8", "pr-2.5"]),
      );
      rerender(field({ value: "x" }));
      expect(classes(screen.getByRole("searchbox"))).toContain("pr-8");
    });
  });

  describe("bare variant", () => {
    it("draws a frameless flex row", () => {
      render(field({ variant: "bare" }));
      const input = screen.getByRole("searchbox");
      expect(classes(input)).toEqual(
        expect.arrayContaining(["bg-transparent", "flex-1"]),
      );
      expect(classes(input)).not.toContain("border");
      expect(classes(input.parentElement)).toContain("flex");
      expect(classes(input.parentElement)).not.toContain("relative");
    });

    it("clears like the bordered variant", () => {
      const onChange = vi.fn();
      render(field({ variant: "bare", value: "auth", onChange }));
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(onChange).toHaveBeenCalledWith("");
    });

    it("shows the spinner beside the clear button", () => {
      const { container } = render(
        field({ variant: "bare", value: "auth", loading: true }),
      );
      expect(iconNames(container)).toEqual(["Search", "Spinner", "X"]);
    });

    it("shows the shortcut chip only when empty and not loading", () => {
      const { rerender } = render(
        field({ variant: "bare", shortcutHint: "/" }),
      );
      expect(screen.getByText("/").tagName).toBe("KBD");
      rerender(field({ variant: "bare", shortcutHint: "/", loading: true }));
      expect(screen.queryByText("/")).toBeNull();
      rerender(field({ variant: "bare", shortcutHint: "/", value: "x" }));
      expect(screen.queryByText("/")).toBeNull();
    });
  });

  describe("loading", () => {
    it("shows a spinner with an accessible label", () => {
      const { container } = render(field({ loading: true }));
      const spinner = container.querySelector('[data-icon="Spinner"]');
      expect(spinner).not.toBeNull();
      expect(spinner?.getAttribute("aria-label")).toBe("Searching");
      expect(classes(spinner)).toContain("animate-spin");
    });

    it("draws no spinner when idle", () => {
      const { container } = render(field());
      expect(container.querySelector('[data-icon="Spinner"]')).toBeNull();
    });

    it("replaces the clear button with the spinner in the bordered variant", () => {
      const { container } = render(field({ value: "auth", loading: true }));
      expect(container.querySelector('[data-icon="Spinner"]')).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    });
  });

  describe("clearable", () => {
    it("shows a clear button only when there is text", () => {
      const { rerender } = render(field());
      expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
      rerender(field({ value: "auth" }));
      expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
    });

    it("calls onChange with an empty string and refocuses the input", () => {
      const onChange = vi.fn();
      render(field({ value: "auth", onChange }));
      const input = screen.getByRole("searchbox");
      expect(document.activeElement).not.toBe(input);
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(onChange).toHaveBeenCalledWith("");
      expect(document.activeElement).toBe(input);
    });

    it("prefers onClear over onChange and still refocuses", () => {
      const onChange = vi.fn();
      const onClear = vi.fn();
      render(field({ value: "auth", onChange, onClear }));
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(onClear).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    });

    it("omits the clear button when clearable is false", () => {
      render(field({ value: "auth", clearable: false }));
      expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    });

    it("draws the clear button as a non-submitting button", () => {
      render(field({ value: "auth" }));
      expect(
        screen
          .getByRole("button", { name: "Clear search" })
          .getAttribute("type"),
      ).toBe("button");
    });
  });

  describe("shortcutHint", () => {
    it("shows a hidden KeyChip when empty and not loading", () => {
      render(field({ shortcutHint: "/" }));
      const chip = screen.getByText("/");
      expect(chip.tagName).toBe("KBD");
      expect(chip.getAttribute("aria-hidden")).toBe("true");
    });

    it("hides the chip while loading and once there is text", () => {
      const { rerender } = render(field({ shortcutHint: "/", loading: true }));
      expect(screen.queryByText("/")).toBeNull();
      rerender(field({ shortcutHint: "/", value: "auth" }));
      expect(screen.queryByText("/")).toBeNull();
      expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
    });

    it("draws no chip without a hint", () => {
      const { container } = render(field());
      expect(container.querySelector("kbd")).toBeNull();
    });
  });
});

describe("UnderlineTabs", () => {
  const items: readonly UnderlineTabItem<string>[] = [
    { id: "one", label: "One" },
    { id: "two", label: "Two" },
    { id: "three", label: "Three" },
  ];

  it("draws a tablist of tabs and marks the active tab", () => {
    render(
      <UnderlineTabs
        label="Sections"
        value="two"
        items={items}
        onChange={() => {}}
      />,
    );
    const list = screen.getByRole("tablist", { name: "Sections" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["One", "Two", "Three"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("calls onChange with the clicked tab's id", () => {
    const onChange = vi.fn();
    render(
      <UnderlineTabs
        label="Sections"
        value="one"
        items={items}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Three" }));
    expect(onChange).toHaveBeenCalledWith("three");
  });

  describe("surfaces", () => {
    it("draws the default surface on the page background", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={() => {}}
        />,
      );
      const list = screen.getByRole("tablist");
      expect(classes(list)).toEqual(
        expect.arrayContaining(["bg-background", "px-5", "border-b"]),
      );
      expect(classes(screen.getByRole("tab", { name: "One" }))).toContain(
        "text-[13px]",
      );
    });

    it("draws the recessed surface with tighter tabs", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={() => {}}
          surface="recessed"
        />,
      );
      const list = screen.getByRole("tablist");
      expect(classes(list)).toContain("bg-surface-recessed");
      expect(classes(list)).not.toContain("bg-background");
      expect(classes(screen.getByRole("tab", { name: "One" }))).toEqual(
        expect.arrayContaining(["max-w-[180px]", "text-[12.5px]"]),
      );
    });

    it("merges className and tabClassName", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={() => {}}
          className="list-extra"
          tabClassName="tab-extra"
        />,
      );
      expect(classes(screen.getByRole("tablist"))).toContain("list-extra");
      for (const tab of screen.getAllByRole("tab")) {
        expect(classes(tab)).toContain("tab-extra");
      }
    });
  });

  describe("indicator", () => {
    const indicator = (tab: HTMLElement) =>
      tab.querySelector('span[aria-hidden="true"]');

    it("draws a foreground underline under the active tab only", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="two"
          items={items}
          onChange={() => {}}
        />,
      );
      expect(indicator(screen.getByRole("tab", { name: "One" }))).toBeNull();
      const line = indicator(screen.getByRole("tab", { name: "Two" }));
      expect(classes(line)).toEqual(
        expect.arrayContaining(["bg-foreground", "h-0.5", "rounded-full"]),
      );
    });

    it("draws a needs-input underline when asked", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="two"
          items={items}
          onChange={() => {}}
          indicatorTone="needs-input"
        />,
      );
      const line = indicator(screen.getByRole("tab", { name: "Two" }));
      expect(classes(line)).toContain("bg-(--ws-needs-input-strong)");
      expect(classes(line)).not.toContain("bg-foreground");
    });
  });

  describe("value={null}", () => {
    it("selects nothing and keeps the first tab focusable", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value={null}
          items={items}
          onChange={() => {}}
        />,
      );
      const tabs = screen.getAllByRole("tab");
      expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
        "false",
        "false",
        "false",
      ]);
      expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
      expect(
        tabs.some((tab) => tab.querySelector('[aria-hidden="true"]')),
      ).toBe(false);
    });

    it("also keeps the first tab focusable when the value matches no tab", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="missing"
          items={items}
          onChange={() => {}}
        />,
      );
      expect(screen.getAllByRole("tab").map((tab) => tab.tabIndex)).toEqual([
        0, -1, -1,
      ]);
    });
  });

  describe("keyboard navigation", () => {
    it("selects and focuses the next tab on ArrowRight, wrapping at the end", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={onChange}
        />,
      );
      const one = screen.getByRole("tab", { name: "One" });
      one.focus();
      fireEvent.keyDown(one, { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith("two");
      expect(document.activeElement).toBe(
        screen.getByRole("tab", { name: "Two" }),
      );
      fireEvent.keyDown(screen.getByRole("tab", { name: "Three" }), {
        key: "ArrowRight",
      });
      expect(onChange).toHaveBeenLastCalledWith("one");
    });

    it("moves back on ArrowLeft, wrapping at the start", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("tab", { name: "Two" }), {
        key: "ArrowLeft",
      });
      expect(onChange).toHaveBeenLastCalledWith("one");
      fireEvent.keyDown(screen.getByRole("tab", { name: "One" }), {
        key: "ArrowLeft",
      });
      expect(onChange).toHaveBeenLastCalledWith("three");
      expect(document.activeElement).toBe(
        screen.getByRole("tab", { name: "Three" }),
      );
    });

    it("jumps to the first and last tab on Home and End", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="two"
          items={items}
          onChange={onChange}
        />,
      );
      const two = screen.getByRole("tab", { name: "Two" });
      fireEvent.keyDown(two, { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith("three");
      fireEvent.keyDown(two, { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith("one");
    });

    it("skips disabled tabs", () => {
      const onChange = vi.fn();
      const withDisabled: readonly UnderlineTabItem<string>[] = [
        { id: "one", label: "One", disabled: true },
        { id: "two", label: "Two" },
        { id: "three", label: "Three", disabled: true },
        { id: "four", label: "Four" },
        { id: "five", label: "Five", disabled: true },
      ];
      render(
        <UnderlineTabs
          label="Sections"
          value="two"
          items={withDisabled}
          onChange={onChange}
        />,
      );
      const two = screen.getByRole("tab", { name: "Two" });
      fireEvent.keyDown(two, { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith("four");
      fireEvent.keyDown(two, { key: "ArrowLeft" });
      expect(onChange).toHaveBeenLastCalledWith("four");
      fireEvent.keyDown(two, { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith("two");
      fireEvent.keyDown(two, { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith("four");
      expect(document.activeElement).toBe(
        screen.getByRole("tab", { name: "Four" }),
      );
    });

    it("does not navigate for other keys", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={onChange}
        />,
      );
      expect(
        fireEvent.keyDown(screen.getByRole("tab", { name: "One" }), {
          key: "ArrowDown",
        }),
      ).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("prevents the default for navigation keys", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items}
          onChange={() => {}}
        />,
      );
      expect(
        fireEvent.keyDown(screen.getByRole("tab", { name: "One" }), {
          key: "ArrowRight",
        }),
      ).toBe(false);
    });

    it("does nothing when every tab is disabled", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={items.map((item) => ({ ...item, disabled: true }))}
          onChange={onChange}
        />,
      );
      fireEvent.keyDown(screen.getByRole("tab", { name: "One" }), {
        key: "ArrowRight",
      });
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("item options", () => {
    it("disables a tab so it cannot be clicked", () => {
      const onChange = vi.fn();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={[items[0]!, { id: "two", label: "Two", disabled: true }]}
          onChange={onChange}
        />,
      );
      const two = screen.getByRole("tab", { name: "Two" });
      expect((two as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(two);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("draws a divider before a tab", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={[
            items[0]!,
            { id: "debug", label: "Debug", dividerBefore: true },
          ]}
          onChange={() => {}}
        />,
      );
      const [first, debug] = screen.getAllByRole("tab");
      const divider = (tab: HTMLElement) =>
        tab.parentElement?.querySelector(":scope > span[aria-hidden]");
      expect(divider(first!)).toBeNull();
      const line = divider(debug!);
      expect(line).not.toBeNull();
      expect(classes(line)).toContain("w-px");
      // The divider precedes its tab in document order.
      expect(line?.nextElementSibling).toBe(debug);
    });

    it("sets aria-current only on the selected tab that names one", () => {
      render(
        <UnderlineTabs
          label="Steps"
          value="two"
          items={[
            { id: "one", label: "One", ariaCurrent: "step" },
            { id: "two", label: "Two", ariaCurrent: "step" },
            { id: "three", label: "Three" },
          ]}
          onChange={() => {}}
        />,
      );
      expect(
        screen.getByRole("tab", { name: "One" }).getAttribute("aria-current"),
      ).toBeNull();
      expect(
        screen.getByRole("tab", { name: "Two" }).getAttribute("aria-current"),
      ).toBe("step");
      expect(
        screen.getByRole("tab", { name: "Three" }).getAttribute("aria-current"),
      ).toBeNull();
    });

    it("supports aria-current=page", () => {
      render(
        <UnderlineTabs
          label="Pages"
          value="one"
          items={[{ id: "one", label: "One", ariaCurrent: "page" }]}
          onChange={() => {}}
        />,
      );
      expect(screen.getByRole("tab").getAttribute("aria-current")).toBe("page");
    });

    it("adds a screen-reader-only suffix to the tab's name", () => {
      render(
        <UnderlineTabs
          label="Steps"
          value="one"
          items={[{ id: "one", label: "Plan", srSuffix: "complete" }]}
          onChange={() => {}}
        />,
      );
      const tab = screen.getByRole("tab", { name: /complete/ });
      const suffix = within(tab).getByText("complete");
      expect(classes(suffix)).toContain("sr-only");
    });

    it("draws an icon and a badge around the label", () => {
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={[
            {
              id: "one",
              label: "Inbox",
              icon: <span data-testid="icon" />,
              badge: <span data-testid="badge">4</span>,
            },
          ]}
          onChange={() => {}}
        />,
      );
      const tab = screen.getByRole("tab");
      const order = Array.from(tab.children).map(
        (child) => child.getAttribute("data-testid") ?? child.textContent,
      );
      expect(order.slice(0, 3)).toEqual(["icon", "Inbox", "badge"]);
    });

    it("shows a tab's hint as a tooltip", async () => {
      vi.useFakeTimers();
      render(
        <UnderlineTabs
          label="Sections"
          value="one"
          items={[{ id: "one", label: "One", hint: "The first section" }]}
          onChange={() => {}}
        />,
      );
      expect(await hintText(screen.getByRole("tab"))).toBe("The first section");
    });
  });
});

describe("PaginationControls", () => {
  const noop = () => {};

  describe("sidebar variant", () => {
    it("draws Show N more and Show less together when more remain and expanded", () => {
      render(
        <PaginationControls
          nextCount={5}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(screen.getByRole("button", { name: "Show 5 more" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
      expect(screen.getAllByRole("button")).toHaveLength(2);
    });

    it("calls onMore and onLess from their buttons", () => {
      const onMore = vi.fn();
      const onLess = vi.fn();
      render(
        <PaginationControls
          nextCount={5}
          expanded
          onMore={onMore}
          onLess={onLess}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
      expect(onMore).toHaveBeenCalledTimes(1);
      expect(onLess).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Show less" }));
      expect(onLess).toHaveBeenCalledTimes(1);
    });

    it("draws only Show N more when collapsed with more remaining", () => {
      render(
        <PaginationControls
          nextCount={3}
          expanded={false}
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Show 3 more" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Show less" })).toBeNull();
    });

    it("draws only Show less when expanded with nothing left", () => {
      render(
        <PaginationControls
          nextCount={0}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
    });

    it("gives the lone Show less the full control width", () => {
      const { rerender } = render(
        <PaginationControls
          nextCount={0}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(
        classes(screen.getByRole("button", { name: "Show less" })),
      ).toEqual(expect.arrayContaining(["flex-1", "text-left"]));
      rerender(
        <PaginationControls
          nextCount={4}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      const less = screen.getByRole("button", { name: "Show less" });
      expect(classes(less)).toContain("shrink-0");
      expect(classes(less)).not.toContain("flex-1");
    });

    it.each([
      [0, false],
      [-2, false],
    ])(
      "renders nothing when nextCount is %i and collapsed",
      (nextCount, expanded) => {
        const { container } = render(
          <PaginationControls
            nextCount={nextCount}
            expanded={expanded}
            onMore={noop}
            onLess={noop}
          />,
        );
        expect(container.firstChild).toBeNull();
      },
    );

    it("treats a negative nextCount as nothing left while expanded", () => {
      render(
        <PaginationControls
          nextCount={-1}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
    });

    it("renders a div wrapper by default and an li with as=li", () => {
      const { container, rerender } = render(
        <PaginationControls
          nextCount={2}
          expanded={false}
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(container.firstElementChild?.tagName).toBe("DIV");
      expect(screen.queryByRole("listitem")).toBeNull();
      rerender(
        <ul>
          <PaginationControls
            nextCount={2}
            expanded={false}
            onMore={noop}
            onLess={noop}
            as="li"
          />
        </ul>,
      );
      const item = screen.getByRole("listitem");
      expect(item.tagName).toBe("LI");
      expect(classes(item)).toEqual(
        expect.arrayContaining(["list-none", "flex"]),
      );
      expect(within(item).getByRole("button")).toBeTruthy();
    });

    it("attaches moreRef and lessRef to their buttons", () => {
      const moreRef = createRef<HTMLButtonElement>();
      const lessRef = createRef<HTMLButtonElement>();
      render(
        <PaginationControls
          nextCount={2}
          expanded
          onMore={noop}
          onLess={noop}
          moreRef={moreRef}
          lessRef={lessRef}
        />,
      );
      expect(moreRef.current).toBe(
        screen.getByRole("button", { name: "Show 2 more" }),
      );
      expect(lessRef.current).toBe(
        screen.getByRole("button", { name: "Show less" }),
      );
    });

    it("applies paddingLeft to the full-width control", () => {
      const { rerender } = render(
        <PaginationControls
          nextCount={2}
          expanded
          onMore={noop}
          onLess={noop}
          paddingLeft={24}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Show 2 more" }).style.paddingLeft,
      ).toBe("24px");
      // The compact Show less sits after it and takes no inset.
      expect(
        screen.getByRole("button", { name: "Show less" }).style.paddingLeft,
      ).toBe("");
      rerender(
        <PaginationControls
          nextCount={0}
          expanded
          onMore={noop}
          onLess={noop}
          paddingLeft={24}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Show less" }).style.paddingLeft,
      ).toBe("24px");
    });

    it("uses custom labels and tone classes", () => {
      render(
        <PaginationControls
          nextCount={2}
          expanded
          onMore={noop}
          onLess={noop}
          moreLabel="Load more threads"
          lessLabel="Collapse"
          toneClass="text-sidebar-foreground"
          className="extra"
        />,
      );
      const more = screen.getByRole("button", { name: "Load more threads" });
      expect(classes(more)).toContain("text-sidebar-foreground");
      expect(classes(more)).not.toContain("text-muted-foreground");
      expect(screen.getByRole("button", { name: "Collapse" })).toBeTruthy();
      expect(classes(more.parentElement)).toContain("extra");
    });

    it("draws plain non-submitting buttons", () => {
      render(
        <PaginationControls
          nextCount={2}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      for (const button of screen.getAllByRole("button")) {
        expect(button.getAttribute("type")).toBe("button");
        expect(button.hasAttribute("aria-expanded")).toBe(false);
      }
    });
  });

  describe("home variant", () => {
    it("draws a single toggle that says Show N more while collapsed", () => {
      const onMore = vi.fn();
      const onLess = vi.fn();
      render(
        <PaginationControls
          variant="home"
          nextCount={4}
          expanded={false}
          onMore={onMore}
          onLess={onLess}
        />,
      );
      const toggle = screen.getByRole("button", { name: "Show 4 more" });
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(classes(toggle)).toEqual(
        expect.arrayContaining(["ws-home-more", "ws-needs-input-text"]),
      );
      fireEvent.click(toggle);
      expect(onMore).toHaveBeenCalledTimes(1);
      expect(onLess).not.toHaveBeenCalled();
    });

    it("turns into Show less while expanded", () => {
      const onMore = vi.fn();
      const onLess = vi.fn();
      render(
        <PaginationControls
          variant="home"
          nextCount={4}
          expanded
          onMore={onMore}
          onLess={onLess}
        />,
      );
      const toggle = screen.getByRole("button", { name: "Show less" });
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(toggle);
      expect(onLess).toHaveBeenCalledTimes(1);
      expect(onMore).not.toHaveBeenCalled();
    });

    it("keeps Show less when expanded with nothing left, and hides when collapsed", () => {
      const { container, rerender } = render(
        <PaginationControls
          variant="home"
          nextCount={0}
          expanded
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
      rerender(
        <PaginationControls
          variant="home"
          nextCount={0}
          expanded={false}
          onMore={noop}
          onLess={noop}
        />,
      );
      expect(container.firstChild).toBeNull();
    });

    it("attaches moreRef while collapsed and lessRef while expanded", () => {
      const moreRef = createRef<HTMLButtonElement>();
      const lessRef = createRef<HTMLButtonElement>();
      const { rerender } = render(
        <PaginationControls
          variant="home"
          nextCount={4}
          expanded={false}
          onMore={noop}
          onLess={noop}
          moreRef={moreRef}
          lessRef={lessRef}
        />,
      );
      const toggle = screen.getByRole("button");
      expect(moreRef.current).toBe(toggle);
      expect(lessRef.current).toBeNull();
      rerender(
        <PaginationControls
          variant="home"
          nextCount={4}
          expanded
          onMore={noop}
          onLess={noop}
          moreRef={moreRef}
          lessRef={lessRef}
        />,
      );
      expect(lessRef.current).toBe(screen.getByRole("button"));
    });

    it("uses custom labels and merges className", () => {
      render(
        <PaginationControls
          variant="home"
          nextCount={4}
          expanded={false}
          onMore={noop}
          onLess={noop}
          moreLabel="See all"
          className="extra"
        />,
      );
      expect(
        classes(screen.getByRole("button", { name: "See all" })),
      ).toContain("extra");
    });
  });
});

describe("Stepper", () => {
  const spinbutton = () => screen.getByRole("spinbutton");

  describe("ARIA", () => {
    it("exposes a spinbutton with value, range, and no valuetext by default", () => {
      render(
        <Stepper label="Rows" value={5} min={1} max={10} onChange={() => {}} />,
      );
      const stepper = screen.getByRole("spinbutton", { name: "Rows" });
      expect(stepper.getAttribute("aria-valuenow")).toBe("5");
      expect(stepper.getAttribute("aria-valuemin")).toBe("1");
      expect(stepper.getAttribute("aria-valuemax")).toBe("10");
      expect(stepper.hasAttribute("aria-valuetext")).toBe(false);
      expect(stepper.tabIndex).toBe(0);
      expect(stepper.hasAttribute("aria-disabled")).toBe(false);
    });

    it("names the step buttons and edit button after the label", () => {
      render(
        <Stepper label="Rows" value={5} min={1} max={10} onChange={() => {}} />,
      );
      expect(
        screen.getByRole("button", { name: "Decrease Rows" }),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Increase Rows" }),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Edit Rows" })).toBeTruthy();
      expect(screen.getByRole("status").textContent).toBe("5");
    });

    it.each([
      [1, "1 thread"],
      [0, "0 threads"],
      [3, "3 threads"],
    ])("announces %i as %s with a singular/plural unit", (value, text) => {
      render(
        <Stepper
          label="Rows"
          value={value}
          min={0}
          max={10}
          onChange={() => {}}
          unit={["thread", "threads"]}
        />,
      );
      expect(spinbutton().getAttribute("aria-valuetext")).toBe(text);
      expect(
        screen.getByRole("button", { name: "Edit Rows" }).textContent,
      ).toBe(`${value}${text.split(" ")[1]}`);
    });

    it("draws a muted prefix before the count", () => {
      render(
        <Stepper
          label="Rows"
          value={3}
          min={0}
          max={10}
          onChange={() => {}}
          prefix="Show"
          unit={["thread", "threads"]}
        />,
      );
      const edit = screen.getByRole("button", { name: "Edit Rows" });
      expect(edit.textContent).toBe("Show3threads");
      expect(classes(within(edit).getByText("Show"))).toContain(
        "text-muted-foreground",
      );
      expect(classes(edit)).toContain("w-28");
    });

    it("sizes the readout narrower without a prefix", () => {
      render(
        <Stepper
          label="Rows"
          value={3}
          min={0}
          max={10}
          onChange={() => {}}
          unit={["thread", "threads"]}
        />,
      );
      expect(
        classes(screen.getByRole("button", { name: "Edit Rows" })),
      ).toContain("w-20");
    });
  });

  describe("variants and sizes", () => {
    it("draws the boxed variant with a visible border and always-visible buttons", () => {
      render(
        <Stepper label="Rows" value={5} min={1} max={10} onChange={() => {}} />,
      );
      expect(classes(spinbutton())).toEqual(
        expect.arrayContaining(["border-border", "bg-background"]),
      );
      expect(
        classes(screen.getByRole("button", { name: "Increase Rows" })),
      ).not.toContain("ws-stepper-ghost-btn");
    });

    it("draws the ghost variant with a transparent frame and revealed buttons", () => {
      render(
        <Stepper
          label="Rows"
          value={5}
          min={1}
          max={10}
          onChange={() => {}}
          variant="ghost"
        />,
      );
      expect(classes(spinbutton())).toEqual(
        expect.arrayContaining(["border-transparent", "bg-transparent"]),
      );
      expect(classes(spinbutton())).not.toContain("border-border");
      for (const name of ["Decrease Rows", "Increase Rows"]) {
        expect(classes(screen.getByRole("button", { name }))).toEqual(
          expect.arrayContaining(["ws-stepper-ghost-btn", "opacity-0"]),
        );
      }
    });

    it.each([
      ["xs", "h-5"],
      ["sm", "h-7"],
      ["md", "h-8"],
    ] as const)("sizes the %s stepper", (size, height) => {
      render(
        <Stepper
          label="Rows"
          value={5}
          min={1}
          max={10}
          onChange={() => {}}
          size={size}
        />,
      );
      expect(classes(spinbutton())).toContain(height);
    });
  });

  describe("plus and minus buttons", () => {
    it("steps by one on click", () => {
      const onChange = vi.fn();
      render(
        <Stepper label="Rows" value={5} min={1} max={10} onChange={onChange} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Increase Rows" }));
      expect(onChange).toHaveBeenLastCalledWith(6);
      fireEvent.click(screen.getByRole("button", { name: "Decrease Rows" }));
      expect(onChange).toHaveBeenLastCalledWith(4);
    });

    it("disables the buttons at the limits so a click cannot overshoot", () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <Stepper
          label="Rows"
          value={10}
          min={1}
          max={10}
          onChange={onChange}
        />,
      );
      const increase = screen.getByRole("button", {
        name: "Increase Rows",
      }) as HTMLButtonElement;
      expect(increase.disabled).toBe(true);
      expect(
        (
          screen.getByRole("button", {
            name: "Decrease Rows",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
      fireEvent.click(increase);
      expect(onChange).not.toHaveBeenCalled();
      rerender(
        <Stepper label="Rows" value={1} min={1} max={10} onChange={onChange} />,
      );
      const decrease = screen.getByRole("button", {
        name: "Decrease Rows",
      }) as HTMLButtonElement;
      expect(decrease.disabled).toBe(true);
      fireEvent.click(decrease);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("repeats while held, and stops on release", () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      render(
        <Stepper label="Rows" value={5} min={1} max={10} onChange={onChange} />,
      );
      const increase = screen.getByRole("button", { name: "Increase Rows" });
      fireEvent.pointerDown(increase, { button: 0 });
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(onChange).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(60 + 95 * 2);
      });
      expect(onChange).toHaveBeenCalledTimes(2);
      fireEvent.pointerUp(increase);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(onChange).toHaveBeenCalledTimes(2);
    });
  });

  describe("keyboard", () => {
    const keyed = (value: number, onChange: (value: number) => void) => (
      <Stepper
        label="Rows"
        value={value}
        min={0}
        max={20}
        onChange={onChange}
      />
    );

    it("steps by one on ArrowUp and ArrowDown", () => {
      const onChange = vi.fn();
      render(keyed(10, onChange));
      fireEvent.keyDown(spinbutton(), { key: "ArrowUp" });
      expect(onChange).toHaveBeenLastCalledWith(11);
      fireEvent.keyDown(spinbutton(), { key: "ArrowDown" });
      expect(onChange).toHaveBeenLastCalledWith(9);
    });

    it("steps by five with Shift+Arrow and PageUp/PageDown", () => {
      const onChange = vi.fn();
      render(keyed(10, onChange));
      fireEvent.keyDown(spinbutton(), { key: "ArrowUp", shiftKey: true });
      expect(onChange).toHaveBeenLastCalledWith(15);
      fireEvent.keyDown(spinbutton(), { key: "ArrowDown", shiftKey: true });
      expect(onChange).toHaveBeenLastCalledWith(5);
      fireEvent.keyDown(spinbutton(), { key: "PageUp" });
      expect(onChange).toHaveBeenLastCalledWith(15);
      fireEvent.keyDown(spinbutton(), { key: "PageDown" });
      expect(onChange).toHaveBeenLastCalledWith(5);
    });

    it("clamps stepping to the range", () => {
      const onChange = vi.fn();
      const { rerender } = render(keyed(18, onChange));
      fireEvent.keyDown(spinbutton(), { key: "PageUp" });
      expect(onChange).toHaveBeenLastCalledWith(20);
      rerender(keyed(3, onChange));
      fireEvent.keyDown(spinbutton(), { key: "PageDown" });
      expect(onChange).toHaveBeenLastCalledWith(0);
    });

    it("does not call onChange when already at a limit", () => {
      const onChange = vi.fn();
      const { rerender } = render(keyed(20, onChange));
      fireEvent.keyDown(spinbutton(), { key: "ArrowUp" });
      fireEvent.keyDown(spinbutton(), { key: "End" });
      rerender(keyed(0, onChange));
      fireEvent.keyDown(spinbutton(), { key: "ArrowDown" });
      fireEvent.keyDown(spinbutton(), { key: "Home" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("jumps to the minimum on Home and maximum on End", () => {
      const onChange = vi.fn();
      render(keyed(10, onChange));
      fireEvent.keyDown(spinbutton(), { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith(0);
      fireEvent.keyDown(spinbutton(), { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith(20);
    });

    it("prevents the default for the keys it handles only", () => {
      render(keyed(10, () => {}));
      for (const key of [
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
      ]) {
        expect(fireEvent.keyDown(spinbutton(), { key })).toBe(false);
      }
      expect(fireEvent.keyDown(spinbutton(), { key: "Tab" })).toBe(true);
    });
  });

  describe("inline editing", () => {
    const edit = () => screen.getByRole("textbox", { name: "Rows" });

    const stepper = (onChange: (value: number) => void, value = 5) => (
      <Stepper
        label="Rows"
        value={value}
        min={1}
        max={10}
        onChange={onChange}
      />
    );

    it("swaps the readout for a numeric input when the count is clicked", async () => {
      render(stepper(() => {}));
      fireEvent.click(screen.getByRole("button", { name: "Edit Rows" }));
      const input = edit() as HTMLInputElement;
      expect(input.value).toBe("5");
      expect(input.getAttribute("inputmode")).toBe("numeric");
      expect(screen.queryByRole("button", { name: "Edit Rows" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(input));
    });

    it("starts editing on Enter with the current value", async () => {
      render(stepper(() => {}));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      const input = edit() as HTMLInputElement;
      expect(input.value).toBe("5");
      await waitFor(() => expect(document.activeElement).toBe(input));
    });

    it("starts editing on a digit key, seeding the draft with that digit", async () => {
      render(stepper(() => {}));
      expect(fireEvent.keyDown(spinbutton(), { key: "7" })).toBe(false);
      const input = edit() as HTMLInputElement;
      expect(input.value).toBe("7");
      await waitFor(() => expect(document.activeElement).toBe(input));
    });

    it("leaves digit shortcuts with a modifier alone", () => {
      render(stepper(() => {}));
      fireEvent.keyDown(spinbutton(), { key: "7", metaKey: true });
      fireEvent.keyDown(spinbutton(), { key: "7", ctrlKey: true });
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("strips non-digits from the draft", () => {
      render(stepper(() => {}));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "a1b2-" } });
      expect((edit() as HTMLInputElement).value).toBe("12");
    });

    it("commits the typed value on Enter, clamped to the range", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "8" } });
      fireEvent.keyDown(edit(), { key: "Enter" });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(8);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.getByRole("button", { name: "Edit Rows" })).toBeTruthy();
    });

    it("clamps a typed value above the maximum or below the minimum", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "99" } });
      fireEvent.keyDown(edit(), { key: "Enter" });
      expect(onChange).toHaveBeenLastCalledWith(10);
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "0" } });
      fireEvent.keyDown(edit(), { key: "Enter" });
      expect(onChange).toHaveBeenLastCalledWith(1);
    });

    it("commits on blur", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "9" } });
      fireEvent.blur(edit());
      expect(onChange).toHaveBeenCalledWith(9);
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("cancels on Escape without calling onChange", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "9" } });
      expect(fireEvent.keyDown(edit(), { key: "Escape" })).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("5");
    });

    it("does not call onChange for an empty draft or the current value", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.change(edit(), { target: { value: "" } });
      fireEvent.keyDown(edit(), { key: "Enter" });
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.keyDown(edit(), { key: "Enter" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("does not step from the spinbutton shortcuts while editing", () => {
      const onChange = vi.fn();
      render(stepper(onChange));
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      fireEvent.keyDown(edit(), { key: "ArrowUp" });
      fireEvent.keyDown(edit(), { key: "Home" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("shows the plural unit beside the input while editing", () => {
      render(
        <Stepper
          label="Rows"
          value={1}
          min={0}
          max={10}
          onChange={() => {}}
          prefix="Show"
          unit={["thread", "threads"]}
        />,
      );
      fireEvent.keyDown(spinbutton(), { key: "Enter" });
      expect(screen.getByText("Show")).toBeTruthy();
      expect(screen.getByText("threads")).toBeTruthy();
    });
  });

  describe("disabled", () => {
    it("blocks buttons, keys, and editing", () => {
      const onChange = vi.fn();
      render(
        <Stepper
          label="Rows"
          value={5}
          min={1}
          max={10}
          onChange={onChange}
          disabled
        />,
      );
      const stepper = spinbutton();
      expect(stepper.getAttribute("aria-disabled")).toBe("true");
      expect(stepper.tabIndex).toBe(-1);
      for (const name of ["Decrease Rows", "Increase Rows", "Edit Rows"]) {
        const button = screen.getByRole("button", {
          name,
        }) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        fireEvent.click(button);
      }
      fireEvent.keyDown(stepper, { key: "ArrowUp" });
      fireEvent.keyDown(stepper, { key: "Enter" });
      fireEvent.keyDown(stepper, { key: "5" });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });
  });
});

describe("FieldRow", () => {
  describe("default density", () => {
    it("draws a medium-weight label, description, and trailing control", () => {
      render(
        <FieldRow
          label="Notifications"
          description="Tell me about changes"
          control={<button type="button">Toggle</button>}
        />,
      );
      const label = screen.getByText("Notifications");
      expect(classes(label)).toEqual(
        expect.arrayContaining(["text-sm", "font-medium"]),
      );
      expect(classes(screen.getByText("Tell me about changes"))).toContain(
        "text-muted-foreground",
      );
      const control = screen.getByRole("button", { name: "Toggle" });
      expect(classes(control.parentElement)).toContain("shrink-0");
      // The label block comes before the control.
      expect(
        label.compareDocumentPosition(control) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("omits the description and control wrapper when absent", () => {
      const { container } = render(<FieldRow label="Notifications" />);
      expect(container.querySelectorAll("p")).toHaveLength(1);
      expect(container.firstElementChild?.children).toHaveLength(1);
    });

    it("stacks the control under the label when stacked", () => {
      render(
        <FieldRow
          label="Name"
          stacked
          control={<input aria-label="Name input" />}
        />,
      );
      const row = screen.getByText("Name").closest("div")!.parentElement;
      expect(classes(row)).toEqual(
        expect.arrayContaining(["flex-col", "items-stretch"]),
      );
      expect(
        classes(screen.getByLabelText("Name input").parentElement),
      ).toContain("w-full");
    });

    it("keeps one line and a trailing control when not stacked", () => {
      render(<FieldRow label="Name" control={<span>ctl</span>} />);
      const row = screen.getByText("Name").closest("div")!.parentElement;
      expect(classes(row)).toContain("justify-between");
      expect(classes(row)).not.toContain("flex-col");
    });

    it("dims the row when disabled", () => {
      const { container, rerender } = render(<FieldRow label="Name" />);
      expect(classes(container.firstElementChild)).not.toContain("opacity-50");
      rerender(<FieldRow label="Name" disabled />);
      expect(classes(container.firstElementChild)).toContain("opacity-50");
    });

    it("adds the narrow-container stacking classes with stackNarrow", () => {
      const { container } = render(
        <FieldRow label="Name" stackNarrow control={<span>ctl</span>} />,
      );
      expect(classes(container.firstElementChild)).toContain(
        "@max-[24rem]/settings:flex-col",
      );
    });

    it("merges className, labelClassName, and controlClassName", () => {
      const { container } = render(
        <FieldRow
          label="Name"
          control={<span>ctl</span>}
          className="row-extra"
          labelClassName="label-extra"
          controlClassName="control-extra"
        />,
      );
      expect(classes(container.firstElementChild)).toContain("row-extra");
      expect(classes(screen.getByText("Name"))).toContain("label-extra");
      expect(classes(screen.getByText("ctl").parentElement)).toContain(
        "control-extra",
      );
    });
  });

  describe("compact density", () => {
    it("draws a single minimum-height row with a plain label and control", () => {
      const { container } = render(
        <FieldRow
          density="compact"
          label="Show section"
          control={<button type="button">Toggle</button>}
        />,
      );
      expect(classes(container.firstElementChild)).toEqual(
        expect.arrayContaining(["min-h-8", "items-center", "justify-between"]),
      );
      const label = screen.getByText("Show section");
      expect(label.tagName).toBe("P");
      expect(classes(label)).toContain("truncate");
      expect(classes(label)).not.toContain("font-medium");
      expect(screen.getByRole("button", { name: "Toggle" })).toBeTruthy();
    });

    it("does not render a description", () => {
      render(
        <FieldRow
          density="compact"
          label="Show section"
          description="Hidden in compact rows"
          control={<span>ctl</span>}
        />,
      );
      expect(screen.queryByText("Hidden in compact rows")).toBeNull();
    });

    it("places the accessory immediately before the control", () => {
      render(
        <FieldRow
          density="compact"
          label="Show section"
          accessory={<span data-testid="accessory">acc</span>}
          control={<span data-testid="control">ctl</span>}
        />,
      );
      const accessory = screen.getByTestId("accessory");
      const control = screen.getByTestId("control");
      expect(
        accessory.compareDocumentPosition(control) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(classes(accessory.parentElement)).toContain("min-w-24");
      expect(accessory.parentElement?.parentElement).toBe(
        control.parentElement?.parentElement,
      );
    });

    it("draws an accessory without a control, and nothing when both are absent", () => {
      const { container, rerender } = render(
        <FieldRow
          density="compact"
          label="Show section"
          accessory={<span data-testid="accessory">acc</span>}
        />,
      );
      expect(screen.getByTestId("accessory")).toBeTruthy();
      rerender(<FieldRow density="compact" label="Show section" />);
      expect(container.firstElementChild?.children).toHaveLength(1);
    });

    it("dims the row when disabled and ignores stacked", () => {
      const { container } = render(
        <FieldRow
          density="compact"
          label="Show section"
          control={<span>ctl</span>}
          stacked
          disabled
        />,
      );
      expect(classes(container.firstElementChild)).toContain("opacity-50");
      expect(classes(container.firstElementChild)).not.toContain("flex-col");
    });

    it("adds narrow-container stacking only with stackNarrow", () => {
      const { container, rerender } = render(
        <FieldRow
          density="compact"
          label="Show section"
          control={<span>c</span>}
        />,
      );
      expect(classes(container.firstElementChild)).not.toContain(
        "@max-[24rem]/settings:flex-col",
      );
      rerender(
        <FieldRow
          density="compact"
          label="Show section"
          control={<span>c</span>}
          stackNarrow
        />,
      );
      expect(classes(container.firstElementChild)).toContain(
        "@max-[24rem]/settings:flex-col",
      );
    });
  });
});

describe("FieldGroup", () => {
  it("draws a labeled region with a heading", () => {
    render(
      <FieldGroup title="Appearance">
        <p>Body</p>
      </FieldGroup>,
    );
    const region = screen.getByRole("region", { name: "Appearance" });
    expect(region.tagName).toBe("SECTION");
    const heading = within(region).getByRole("heading", {
      name: "Appearance",
      level: 4,
    });
    expect(classes(heading)).toContain("font-semibold");
    expect(within(region).getByText("Body")).toBeTruthy();
  });

  it("puts the optional action beside the heading", () => {
    render(
      <FieldGroup
        title="Appearance"
        action={<button type="button">Reset</button>}
      >
        <p>Body</p>
      </FieldGroup>,
    );
    const heading = screen.getByRole("heading", { name: "Appearance" });
    const action = screen.getByRole("button", { name: "Reset" });
    expect(heading.parentElement).toBe(action.parentElement);
    expect(classes(heading.parentElement)).toEqual(
      expect.arrayContaining(["justify-between", "border-b"]),
    );
  });

  it("draws no action slot content without an action", () => {
    render(
      <FieldGroup title="Appearance">
        <p>Body</p>
      </FieldGroup>,
    );
    expect(
      screen.getByRole("heading", { name: "Appearance" }).parentElement
        ?.children,
    ).toHaveLength(1);
  });

  it("merges className onto the section", () => {
    render(
      <FieldGroup title="Appearance" className="group-extra">
        <p>Body</p>
      </FieldGroup>,
    );
    expect(classes(screen.getByRole("region"))).toContain("group-extra");
  });
});

describe("FieldList", () => {
  it("spaces rows generously by default", () => {
    render(
      <FieldList>
        <p>One</p>
        <p>Two</p>
      </FieldList>,
    );
    const list = screen.getByText("One").parentElement;
    expect(classes(list)).toContain("[&>*+*]:mt-5");
    expect(classes(list)).not.toContain("[&>*+*]:mt-2");
    expect(screen.getByText("Two").parentElement).toBe(list);
  });

  it("tightens the spacing when compact", () => {
    render(
      <FieldList compact className="list-extra">
        <p>One</p>
        <p>Two</p>
      </FieldList>,
    );
    const list = screen.getByText("One").parentElement;
    expect(classes(list)).toEqual(
      expect.arrayContaining(["[&>*+*]:mt-2", "list-extra"]),
    );
    expect(classes(list)).not.toContain("[&>*+*]:mt-5");
  });
});

describe("FieldDisclosure", () => {
  describe("inline variant", () => {
    it("starts closed with its content unmounted", () => {
      render(
        <FieldDisclosure title="Advanced">
          <p>Hidden body</p>
        </FieldDisclosure>,
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByText("Hidden body")).toBeNull();
    });

    it("toggles open and closed when uncontrolled", () => {
      render(
        <FieldDisclosure title="Advanced">
          <p>Hidden body</p>
        </FieldDisclosure>,
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      fireEvent.click(trigger);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText("Hidden body")).toBeTruthy();
      fireEvent.click(trigger);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByText("Hidden body")).toBeNull();
    });

    it("opens initially with defaultOpen and reports changes", () => {
      const onOpenChange = vi.fn();
      render(
        <FieldDisclosure
          title="Advanced"
          defaultOpen
          onOpenChange={onOpenChange}
        >
          <p>Visible body</p>
        </FieldDisclosure>,
      );
      expect(screen.getByText("Visible body")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Advanced/ }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(screen.queryByText("Visible body")).toBeNull();
    });

    it("follows the open prop when controlled and only requests changes", () => {
      const onOpenChange = vi.fn();
      const { rerender } = render(
        <FieldDisclosure
          title="Advanced"
          open={false}
          onOpenChange={onOpenChange}
        >
          <p>Controlled body</p>
        </FieldDisclosure>,
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      fireEvent.click(trigger);
      expect(onOpenChange).toHaveBeenCalledWith(true);
      // The parent has not accepted the change, so nothing opens.
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByText("Controlled body")).toBeNull();
      rerender(
        <FieldDisclosure title="Advanced" open onOpenChange={onOpenChange}>
          <p>Controlled body</p>
        </FieldDisclosure>,
      );
      expect(screen.getByText("Controlled body")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Advanced/ }));
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
      expect(screen.getByText("Controlled body")).toBeTruthy();
    });

    it("lets the open prop override defaultOpen", () => {
      render(
        <FieldDisclosure title="Advanced" open={false} defaultOpen>
          <p>Body</p>
        </FieldDisclosure>,
      );
      expect(screen.queryByText("Body")).toBeNull();
    });

    it("draws a hairline separator, the chevron, and the summary", () => {
      const { container } = render(
        <FieldDisclosure title="Advanced" summary={<span>3 changed</span>}>
          <p>Body</p>
        </FieldDisclosure>,
      );
      expect(classes(container.firstElementChild)).toEqual(
        expect.arrayContaining(["border-t", "pt-3"]),
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      expect(
        trigger.querySelector('[data-icon="ChevronRight"]'),
      ).not.toBeNull();
      expect(within(trigger).getByText("3 changed")).toBeTruthy();
      // The inline variant is not a labeled region.
      expect(screen.queryByRole("region", { name: "Advanced" })).toBeNull();
    });

    it("omits the summary when absent", () => {
      render(
        <FieldDisclosure title="Advanced">
          <p>Body</p>
        </FieldDisclosure>,
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      expect(trigger.textContent).toBe("Advanced");
    });
  });

  describe("header variant", () => {
    it("wraps the disclosure in a labeled section without the separator", () => {
      render(
        <FieldDisclosure title="Advanced" variant="header">
          <p>Body</p>
        </FieldDisclosure>,
      );
      const region = screen.getByRole("region", { name: "Advanced" });
      expect(region.tagName).toBe("SECTION");
      expect(classes(region)).not.toContain("border-t");
      expect(
        within(region).getByRole("button", { name: /Advanced/ }),
      ).toBeTruthy();
    });

    it("toggles uncontrolled and reports the new state", () => {
      const onOpenChange = vi.fn();
      render(
        <FieldDisclosure
          title="Advanced"
          variant="header"
          summary="2 options"
          onOpenChange={onOpenChange}
        >
          <p>Header body</p>
        </FieldDisclosure>,
      );
      const trigger = screen.getByRole("button", { name: /Advanced/ });
      expect(within(trigger).getByText("2 options")).toBeTruthy();
      expect(screen.queryByText("Header body")).toBeNull();
      fireEvent.click(trigger);
      expect(onOpenChange).toHaveBeenLastCalledWith(true);
      expect(screen.getByText("Header body")).toBeTruthy();
      fireEvent.click(trigger);
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
      expect(screen.queryByText("Header body")).toBeNull();
    });

    it("follows the open prop when controlled", () => {
      const { rerender } = render(
        <FieldDisclosure title="Advanced" variant="header" open>
          <p>Header body</p>
        </FieldDisclosure>,
      );
      expect(screen.getByText("Header body")).toBeTruthy();
      rerender(
        <FieldDisclosure title="Advanced" variant="header" open={false}>
          <p>Header body</p>
        </FieldDisclosure>,
      );
      expect(screen.queryByText("Header body")).toBeNull();
    });
  });
});

describe("FormField", () => {
  it("connects a <label> to its control with htmlFor", () => {
    const { container } = render(
      <FormField label="Name" htmlFor="name-input">
        <input id="name-input" />
      </FormField>,
    );
    const label = container.querySelector("label");
    expect(label?.textContent).toBe("Name");
    expect(label?.getAttribute("for")).toBe("name-input");
    expect(screen.getByLabelText("Name").id).toBe("name-input");
  });

  it("draws a plain <span> label without htmlFor", () => {
    const { container } = render(
      <FormField label="Model">
        <button type="button" aria-label="Model picker">
          Pick
        </button>
      </FormField>,
    );
    expect(container.querySelector("label")).toBeNull();
    const label = screen.getByText("Model");
    expect(label.tagName).toBe("SPAN");
    expect(classes(label)).toEqual(
      expect.arrayContaining(["block", "text-xs", "font-medium"]),
    );
  });

  it("appends an asterisk to a required label in either form", () => {
    const { container, rerender } = render(
      <FormField label="Name" htmlFor="name-input" required>
        <input id="name-input" />
      </FormField>,
    );
    expect(container.querySelector("label")?.textContent).toBe("Name *");
    expect(screen.getByLabelText("Name *")).toBeTruthy();
    rerender(
      <FormField label="Name" required>
        <input aria-label="Name input" />
      </FormField>,
    );
    expect(screen.getByText("Name *").tagName).toBe("SPAN");
  });

  it("omits the asterisk when not required", () => {
    render(
      <FormField label="Name">
        <input aria-label="Name input" />
      </FormField>,
    );
    expect(screen.queryByText(/\*/)).toBeNull();
  });

  it("draws a description under the control", () => {
    render(
      <FormField label="Name" description="Shown to teammates">
        <input aria-label="Name input" />
      </FormField>,
    );
    const description = screen.getByText("Shown to teammates");
    expect(description.tagName).toBe("P");
    expect(classes(description)).toContain("text-muted-foreground");
    expect(
      screen.getByLabelText("Name input").compareDocumentPosition(description) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("draws an error as an alert after the control", () => {
    render(
      <FormField
        label="Name"
        description="Shown to teammates"
        error="Name is required"
      >
        <input aria-label="Name input" />
      </FormField>,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Name is required");
    expect(classes(alert)).toContain("text-(--ws-failed-text)");
    expect(
      screen.getByText("Shown to teammates").compareDocumentPosition(alert) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([null, undefined, ""])("draws no alert for error=%j", (error) => {
    render(
      <FormField label="Name" error={error}>
        <input aria-label="Name input" />
      </FormField>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws no description paragraph when none is given", () => {
    const { container } = render(
      <FormField label="Name">
        <input aria-label="Name input" />
      </FormField>,
    );
    expect(container.querySelector("p")).toBeNull();
  });

  it("merges className onto the field wrapper", () => {
    const { container } = render(
      <FormField label="Name" className="field-extra">
        <input aria-label="Name input" />
      </FormField>,
    );
    expect(classes(container.firstElementChild)).toEqual(
      expect.arrayContaining(["space-y-1", "field-extra"]),
    );
  });
});
