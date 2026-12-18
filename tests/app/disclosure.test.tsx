// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Disclosure,
  DisclosureChevron,
  DisclosureContent,
  DisclosureTrigger,
} from "../../src/app/Disclosure.tsx";

afterEach(cleanup);

describe("Disclosure", () => {
  it("wires aria-expanded, aria-controls, and data-state while unmounting closed content", () => {
    const onMount = vi.fn();

    function LazyBody() {
      useEffect(() => {
        onMount();
      }, []);
      return <div data-testid="lazy-body">Loaded content</div>;
    }

    const slot = renderSlot(
      {
        component: () => (
          <Disclosure data-testid="root">
            <DisclosureTrigger data-testid="trigger">
              <span>Show diff</span>
            </DisclosureTrigger>
            <DisclosureContent data-testid="content">
              <LazyBody />
            </DisclosureContent>
          </Disclosure>
        ),
      },
      {},
    );

    const root = slot.getByTestId("root");
    const trigger = slot.getByTestId("trigger");
    const content = slot.getByTestId("content");

    expect(trigger.getAttribute("type")).toBe("button");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-controls")).toBeNull();
    expect(trigger.getAttribute("data-state")).toBe("closed");
    expect(root.getAttribute("data-state")).toBe("closed");
    expect(content.id).toBeTruthy();
    expect(slot.queryByTestId("lazy-body")).toBeNull();
    expect(onMount).not.toHaveBeenCalled();

    // Uses a single rotating 16×16 geometric chevron SVG rather than swapping
    // icons on open, transitioning CSS `rotate` (which Tailwind v4's
    // `rotate-90` emits).
    const chevrons = trigger.querySelectorAll('svg[data-icon="ChevronRight"]');
    expect(chevrons).toHaveLength(1);
    expect(chevrons[0]?.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(chevrons[0]?.getAttribute("stroke-width")).toBe("1.75");
    expect(chevrons[0]?.querySelector("path")?.getAttribute("d")).toBe(
      "M6 3.75 10.25 8 6 12.25",
    );
    expect(chevrons[0]?.getAttribute("class")).toContain(
      "transition-[color,rotate]",
    );

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(content.id);
    expect(trigger.getAttribute("data-state")).toBe("open");
    expect(root.getAttribute("data-state")).toBe("open");
    expect(slot.getByTestId("lazy-body").textContent).toBe("Loaded content");
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(trigger.querySelectorAll('[data-icon="ChevronRight"]')).toHaveLength(
      1,
    );

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-controls")).toBeNull();
    expect(trigger.getAttribute("data-state")).toBe("closed");
    expect(slot.queryByTestId("lazy-body")).toBeNull();
  });

  it("supports controlled open state with asChild on a semantic container", () => {
    function ControlledExample() {
      const [open, setOpen] = useState(true);
      return (
        <Disclosure asChild open={open} onOpenChange={setOpen}>
          <section data-testid="section-root">
            <DisclosureTrigger data-testid="section-trigger">
              <span>src/app/Disclosure.tsx</span>
            </DisclosureTrigger>
            <DisclosureContent>
              <p data-testid="section-body">Patch lines</p>
            </DisclosureContent>
          </section>
        </Disclosure>
      );
    }

    const slot = renderSlot({ component: ControlledExample }, {});
    const section = slot.getByTestId("section-root");
    const trigger = slot.getByTestId("section-trigger");

    expect(section.tagName).toBe("SECTION");
    expect(section.getAttribute("data-state")).toBe("open");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(slot.getByTestId("section-body").textContent).toBe("Patch lines");

    fireEvent.click(trigger);

    expect(section.getAttribute("data-state")).toBe("closed");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(slot.queryByTestId("section-body")).toBeNull();
  });

  it("supports controlled open state on DisclosureChevron without swapping icons", () => {
    function Toggle() {
      const [open, setOpen] = useState(false);
      return (
        <button
          type="button"
          data-testid="toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <DisclosureChevron open={open} />
          Details
        </button>
      );
    }

    const slot = renderSlot({ component: Toggle }, {});
    const toggle = slot.getByTestId("toggle");
    const chevron = () =>
      toggle.querySelector<SVGElement>('svg[data-icon="ChevronRight"]');

    expect(chevron()).not.toBeNull();
    expect(chevron()?.getAttribute("class")).toContain(
      "transition-[color,rotate]",
    );
    expect(chevron()?.classList.contains("rotate-90")).toBe(false);

    fireEvent.click(toggle);

    expect(chevron()).not.toBeNull();
    expect(chevron()?.classList.contains("rotate-90")).toBe(true);
    expect(toggle.querySelector('[data-icon="ChevronDown"]')).toBeNull();
  });

  it("animates DisclosureContent via WAAPI, keeps hidden synced, and unmounts after close", () => {
    const originalAnimate = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "animate",
    );
    const effects: Array<{
      el: HTMLElement;
      frames: Keyframe[];
      playState: AnimationPlayState;
      onfinish: (() => void) | null;
      cancel: ReturnType<typeof vi.fn>;
    }> = [];
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: function (this: HTMLElement, frames: Keyframe[]) {
        const effect = {
          el: this,
          frames,
          playState: "running" as AnimationPlayState,
          onfinish: null as (() => void) | null,
          cancel: vi.fn(() => {
            effect.playState = "idle";
          }),
        };
        effects.push(effect);
        return effect;
      },
    });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.querySelector?.('[data-testid="animated-body"]')) {
          return new DOMRect(0, 0, 320, 140);
        }
        return new DOMRect(0, 0, 0, 0);
      });

    try {
      const slot = renderSlot(
        {
          component: () => (
            <Disclosure>
              <DisclosureTrigger data-testid="trigger">
                <span>Details</span>
              </DisclosureTrigger>
              <DisclosureContent data-testid="content" className="pt-2">
                <div data-testid="animated-body">Animated body</div>
              </DisclosureContent>
            </Disclosure>
          ),
        },
        {},
      );

      const trigger = slot.getByTestId("trigger");
      const content = slot.getByTestId("content");
      expect(content.hasAttribute("hidden")).toBe(true);
      expect(slot.queryByTestId("animated-body")).toBeNull();

      // Open: removes hidden and animates 0px -> 140px.
      fireEvent.click(trigger);
      expect(content.hasAttribute("hidden")).toBe(false);
      expect(slot.getByTestId("animated-body")).not.toBeNull();
      expect(effects[0]?.frames.map((f) => f.height)).toEqual(["0px", "140px"]);
      act(() => {
        effects[0]!.playState = "finished";
        effects[0]!.onfinish?.();
      });

      // Close: stays unhidden & mounted while shrinking 140px -> 0px.
      effects.length = 0;
      fireEvent.click(trigger);
      expect(content.hasAttribute("hidden")).toBe(false);
      expect(slot.getByTestId("animated-body")).not.toBeNull();
      expect(effects[0]?.frames.map((f) => f.height)).toEqual(["140px", "0px"]);

      // Finish close: unmounts body and restores hidden.
      act(() => {
        effects[0]!.playState = "finished";
        effects[0]!.onfinish?.();
      });
      expect(slot.queryByTestId("animated-body")).toBeNull();
      expect(content.hasAttribute("hidden")).toBe(true);
    } finally {
      rectSpy.mockRestore();
      if (originalAnimate) {
        Object.defineProperty(Element.prototype, "animate", originalAnimate);
      } else {
        Reflect.deleteProperty(Element.prototype, "animate");
      }
    }
  });
});
