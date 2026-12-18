// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, act } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnimatedClamp,
  AnimatedCollapse,
  AnimatedDetails,
  AnimatedHeight,
  disclosureCloseMs,
  disclosureOpenMs,
} from "../../../src/app/primitives/disclosureMotion.tsx";

const originalAnimate = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "animate",
);

afterEach(() => {
  cleanup();
  if (originalAnimate) {
    Object.defineProperty(Element.prototype, "animate", originalAnimate);
  } else {
    Reflect.deleteProperty(Element.prototype, "animate");
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type RecordedEffect = {
  el: HTMLElement;
  frames: Keyframe[];
  timing: KeyframeAnimationOptions;
  playState: AnimationPlayState;
  onfinish: (() => void) | null;
  cancel: ReturnType<typeof vi.fn>;
};

function installWaapiRecorder() {
  const effects: RecordedEffect[] = [];
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: function (
      this: HTMLElement,
      frames: Keyframe[],
      timing: KeyframeAnimationOptions,
    ) {
      const effect: RecordedEffect = {
        el: this,
        frames,
        timing,
        playState: "running",
        onfinish: null,
        cancel: vi.fn(() => {
          effect.playState = "idle";
        }),
      };
      effects.push(effect);
      return effect;
    },
  });
  return effects;
}

describe("disclosureMotion", () => {
  it("scales open and close durations within bounded ranges", () => {
    expect(disclosureOpenMs(20)).toBe(180);
    expect(disclosureOpenMs(200)).toBe(220);
    expect(disclosureOpenMs(1000)).toBe(320);
    expect(disclosureCloseMs(20)).toBe(160);
    expect(disclosureCloseMs(200)).toBe(190);
    expect(disclosureCloseMs(1000)).toBe(280);
  });

  it("animates AnimatedDetails open, close, and mid-close reversal without snapping", () => {
    const effects = installWaapiRecorder();
    const view = render(
      <AnimatedDetails data-testid="details">
        <summary data-testid="summary">Checks</summary>
        <div data-testid="body">Body lines</div>
      </AnimatedDetails>,
    );
    const details = view.getByTestId("details") as HTMLDetailsElement;
    const summary = view.getByTestId("summary");
    const body = view.getByTestId("body");

    summary.getBoundingClientRect = () => new DOMRect(0, 0, 400, 36);
    let currentHeight = 36;
    details.getBoundingClientRect = () =>
      new DOMRect(0, 0, 400, details.open ? currentHeight : 36);

    // Open
    currentHeight = 236;
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    const openHeight = effects.find((e) => e.el === details)!;
    expect(openHeight.frames.map((f) => f.height)).toEqual(["36px", "236px"]);
    const openBody = effects.find((e) => e.el === body)!;
    expect(openBody.frames.map((f) => f.opacity)).toEqual([0, 1]);
    openHeight.onfinish?.();

    // Start closing: keeps `open` while animating down and sets `data-ws-closing`
    effects.length = 0;
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(details.hasAttribute("data-ws-closing")).toBe(true);
    const closeHeight = effects.find((e) => e.el === details)!;
    expect(closeHeight.frames.map((f) => f.height)).toEqual(["236px", "36px"]);

    // Mid-close reversal at 140px retargets smoothly back to 236px once the
    // close animation is cancelled and layout returns to its natural height.
    currentHeight = 140;
    closeHeight.cancel.mockImplementation(() => {
      currentHeight = 236;
    });
    effects.length = 0;
    fireEvent.click(summary);
    expect(closeHeight.cancel).toHaveBeenCalledOnce();
    expect(details.hasAttribute("data-ws-closing")).toBe(false);
    expect(details.open).toBe(true);
    const reverseHeight = effects.find((e) => e.el === details)!;
    expect(reverseHeight.frames.map((f) => f.height)).toEqual([
      "140px",
      "236px",
    ]);

    // Full close completes and clears `open`
    currentHeight = 236;
    reverseHeight.onfinish?.();
    effects.length = 0;
    fireEvent.click(summary);
    const finalClose = effects.find((e) => e.el === details)!;
    act(() => {
      finalClose.onfinish?.();
    });
    expect(details.open).toBe(false);
    expect(details.hasAttribute("data-ws-closing")).toBe(false);
  });

  it("animates controlled AnimatedDetails on Expand all / Collapse all", () => {
    const effects = installWaapiRecorder();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle all
          </button>
          <AnimatedDetails
            data-testid="details"
            open={open}
            onOpenChange={setOpen}
          >
            <summary data-testid="summary">Group</summary>
            <div data-testid="body">Items</div>
          </AnimatedDetails>
        </>
      );
    }

    const view = render(<Harness />);
    const details = view.getByTestId("details") as HTMLDetailsElement;
    const summary = view.getByTestId("summary");
    summary.getBoundingClientRect = () => new DOMRect(0, 0, 400, 40);
    details.getBoundingClientRect = () =>
      new DOMRect(0, 0, 400, details.open ? 240 : 40);

    fireEvent.click(view.getByRole("button", { name: "Toggle all" }));
    expect(details.open).toBe(true);
    expect(
      effects.find((e) => e.el === details)?.frames.map((f) => f.height),
    ).toEqual(["40px", "240px"]);

    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle all" }));
    expect(details.open).toBe(true);
    expect(details.hasAttribute("data-ws-closing")).toBe(true);
    const closeAnim = effects.find((e) => e.el === details)!;
    // Close animations and `data-ws-closing` must stay active until React
    // removes `open` so neither full height nor `group-open/*:rotate-90`
    // flashes between `onfinish` and commit.
    let openWhenCancelled: boolean | undefined;
    closeAnim.cancel.mockImplementation(() => {
      openWhenCancelled = details.open;
    });
    const removeAttr = vi.spyOn(details, "removeAttribute");
    let openWhenClosingCleared: boolean | null = null;
    removeAttr.mockImplementation(function (this: HTMLElement, name: string) {
      if (name === "data-ws-closing") openWhenClosingCleared = details.open;
      return HTMLElement.prototype.removeAttribute.call(this, name);
    });
    act(() => {
      closeAnim.onfinish?.();
    });
    expect(openWhenCancelled).toBe(false);
    expect(openWhenClosingCleared).toBe(false);
    expect(details.open).toBe(false);
    expect(details.hasAttribute("data-ws-closing")).toBe(false);
  });

  it("places the closing chevron reset outside @layer components so it beats Tailwind utilities", () => {
    const css = readFileSync(
      resolve(__dirname, "../../../src/app/postTurn/post-turn.css"),
      "utf8",
    );
    const ruleIndex = css.indexOf(
      'details[data-ws-closing] > summary [data-icon="ChevronRight"]',
    );
    expect(ruleIndex).toBeGreaterThan(-1);
    // Count open/close braces before the rule: depth 0 means unlayered CSS.
    let depth = 0;
    for (let i = 0; i < ruleIndex; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") depth -= 1;
    }
    expect(depth).toBe(0);
  });

  it("animates AnimatedCollapse open and keeps content mounted during close", () => {
    const effects = installWaapiRecorder();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <AnimatedCollapse open={open}>
            <div data-testid="panel">Panel body</div>
          </AnimatedCollapse>
        </>
      );
    }

    const view = render(<Harness />);
    expect(view.queryByTestId("panel")).toBeNull();

    // Mock bounding box for the collapse wrapper via prototype spy
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.querySelector?.("[data-testid='panel']")) {
          return new DOMRect(0, 0, 400, 180);
        }
        return new DOMRect(0, 0, 0, 0);
      },
    );

    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(view.getByTestId("panel")).not.toBeNull();
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["0px", "180px"]);
    expect(effects[1]?.frames.map((f) => f.opacity)).toEqual([0, 1]);

    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    // Still mounted and inert while closing animation runs
    expect(view.getByTestId("panel")).not.toBeNull();
    expect(view.getByTestId("panel").parentElement?.hasAttribute("inert")).toBe(
      true,
    );
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["180px", "0px"]);
    // Animations must not be cancelled while the collapsing wrapper is still
    // connected to the DOM, or the full-height panel flashes for one frame
    // before React commits the unmount.
    const closeEffects = [...effects];
    const connectedAtCancel: boolean[] = [];
    for (const effect of closeEffects) {
      effect.cancel.mockImplementation(() => {
        connectedAtCancel.push(effect.el.isConnected);
      });
    }
    act(() => {
      closeEffects[0]!.playState = "finished";
      closeEffects[0]!.onfinish?.();
    });
    expect(view.queryByTestId("panel")).toBeNull();
    expect(connectedAtCancel).toEqual([false, false]);
  });

  it("retargets AnimatedCollapse mid-close without snapping to zero", () => {
    const effects = installWaapiRecorder();
    let currentHeight = 180;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.querySelector?.("[data-testid='panel']")) {
          return new DOMRect(0, 0, 400, currentHeight);
        }
        return new DOMRect(0, 0, 0, 0);
      },
    );

    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <AnimatedCollapse open={open}>
            <div data-testid="panel">Panel body</div>
          </AnimatedCollapse>
        </>
      );
    }

    const view = render(<Harness />);
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    const closeHeight = effects[0]!;
    expect(closeHeight.frames.map((f) => f.height)).toEqual(["180px", "0px"]);

    // Mid-close at 90px, user reopens: cancels close and opens from 90px to 180px.
    currentHeight = 90;
    closeHeight.cancel.mockImplementation(() => {
      closeHeight.playState = "idle";
      currentHeight = 180;
    });
    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(closeHeight.cancel).toHaveBeenCalledOnce();
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["90px", "180px"]);
  });

  it("supports custom close target, open start height, and onCloseComplete on AnimatedCollapse", () => {
    const effects = installWaapiRecorder();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.querySelector?.("[data-testid='panel']")) {
          return new DOMRect(0, 0, 400, 180);
        }
        return new DOMRect(0, 0, 0, 0);
      },
    );

    const onCloseStart = vi.fn();
    const onCloseComplete = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <AnimatedCollapse
            open={open}
            getCloseHeight={() => 20}
            overlapCloseTarget
            getOpenFromHeight={() => 20}
            onCloseStart={onCloseStart}
            onCloseComplete={onCloseComplete}
          >
            <div data-testid="panel">Panel body</div>
          </AnimatedCollapse>
        </>
      );
    }

    const view = render(<Harness />);
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["180px", "20px"]);
    expect(effects[0]?.frames.map((f) => f.marginTop)).toEqual([
      "-20px",
      "-20px",
    ]);
    expect(onCloseStart).toHaveBeenCalledWith({
      duration: disclosureCloseMs(160),
      targetHeight: 20,
      calm: false,
    });
    expect(onCloseComplete).not.toHaveBeenCalled();

    act(() => {
      effects[0]!.playState = "finished";
      effects[0]!.onfinish?.();
    });
    expect(onCloseComplete).toHaveBeenCalledOnce();
    expect(view.queryByTestId("panel")).toBeNull();

    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["20px", "180px"]);
  });

  it("uses opacity-only linear fades under prefers-reduced-motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const effects = installWaapiRecorder();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <AnimatedCollapse open={open}>
            <div data-testid="panel">Reduced</div>
          </AnimatedCollapse>
        </>
      );
    }

    const view = render(<Harness />);
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(effects).toHaveLength(1);
    expect(effects[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(effects[0]?.timing).toMatchObject({
      duration: 120,
      easing: "linear",
    });
  });

  it("animates AnimatedHeight when watchKey changes (e.g. loading -> loaded or peek -> full)", () => {
    const effects = installWaapiRecorder();
    let height = 100;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, 400, height),
    );

    function Harness() {
      const [expanded, setExpanded] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              height = expanded ? 100 : 340;
              setExpanded((v) => !v);
            }}
          >
            Toggle
          </button>
          <AnimatedHeight watchKey={expanded}>
            <div>{expanded ? "Full" : "Peek"}</div>
          </AnimatedHeight>
        </>
      );
    }

    const view = render(<Harness />);
    expect(effects).toHaveLength(0);

    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(effects).toHaveLength(1);
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["100px", "340px"]);
  });

  it("settles synchronously without WAAPI", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <AnimatedCollapse open={open}>
            <div data-testid="panel">Sync</div>
          </AnimatedCollapse>
        </>
      );
    }

    const view = render(<Harness />);
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(view.getByTestId("panel")).not.toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(view.queryByTestId("panel")).toBeNull();
  });

  it("animates AnimatedClamp open, close without early clamp snap, and mid-close reversal", () => {
    const effects = installWaapiRecorder();
    let currentAnimatedHeight: number | null = null;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.hasAttribute("data-clamp-clip")) {
          const inner = this.querySelector("[data-clamp-text]");
          const height =
            currentAnimatedHeight ??
            (inner?.classList.contains("line-clamp-3") ? 48 : 96);
          return new DOMRect(0, 0, 300, height);
        }
        if (this.hasAttribute("data-clamp-text")) {
          const height = this.classList.contains("line-clamp-3") ? 48 : 96;
          return new DOMRect(0, 0, 300, height);
        }
        return new DOMRect(0, 0, 0, 0);
      },
    );

    function Harness() {
      const [expanded, setExpanded] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setExpanded((v) => !v)}>
            Toggle
          </button>
          <AnimatedClamp
            expanded={expanded}
            clampClassName="line-clamp-3"
            clipDataAttr="data-clamp-clip"
            contentDataAttr="data-clamp-text"
          >
            Long text content
          </AnimatedClamp>
        </>
      );
    }

    const view = render(<Harness />);
    const text = view.container.querySelector("[data-clamp-text]")!;
    expect(text.className).toContain("line-clamp-3");

    // Expand: removes clamp immediately and animates 48px -> 96px.
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(text.className).not.toContain("line-clamp-3");
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["48px", "96px"]);
    act(() => {
      effects[0]!.playState = "finished";
      effects[0]!.onfinish?.();
    });

    // Collapse: keeps clamp off while shrinking 96px -> 48px.
    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(text.className).not.toContain("line-clamp-3");
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["96px", "48px"]);

    // Mid-close reversal at 70px retargets 70px -> 96px.
    const closeAnim = effects[0]!;
    currentAnimatedHeight = 70;
    closeAnim.cancel.mockImplementation(() => {
      closeAnim.playState = "idle";
      currentAnimatedHeight = null;
    });
    effects.length = 0;
    fireEvent.click(view.getByRole("button", { name: "Toggle" }));
    expect(closeAnim.cancel).toHaveBeenCalledOnce();
    expect(effects[0]?.frames.map((f) => f.height)).toEqual(["70px", "96px"]);
  });
});
