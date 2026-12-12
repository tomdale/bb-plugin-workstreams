// @vitest-environment jsdom
import { useRef } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enhancedResponseOverhangMarginPx,
  canEnhancedResponseOverhang,
  useEnhancedResponseOverhang,
} from "../../../src/app/postTurn/enhancedResponseOverhang.ts";

function setRect(el: HTMLElement, left: number, width: number): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: left,
    y: 0,
    left,
    top: 0,
    right: left + width,
    bottom: 200,
    width,
    height: 200,
    toJSON: () => ({}),
  } as DOMRect);
}

describe("enhancedResponseOverhang", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("scales overhanging margin width from 8rem up to 14rem when left space allows", () => {
    const scroller = document.createElement("div");
    scroller.className = "thread-scrollbar";
    const host = document.createElement("div");
    host.style.paddingLeft = "8px";
    scroller.appendChild(host);
    document.body.appendChild(scroller);

    // 1920px viewport: left space = (756 + 8) - 320 = 444px -> caps at 14rem (224px).
    setRect(scroller, 320, 1600);
    setRect(host, 756, 728);
    expect(canEnhancedResponseOverhang(host)).toBe(true);
    expect(enhancedResponseOverhangMarginPx(host)).toBe(224);

    // 1440px viewport without right rail: left space = (516 + 8) - 320 = 204px -> 204 - 32 = 172px.
    setRect(scroller, 320, 1120);
    setRect(host, 516, 728);
    expect(enhancedResponseOverhangMarginPx(host)).toBe(172);

    // Exact 10rem (160px) threshold -> minimum 8rem (128px) overhang margin.
    setRect(scroller, 320, 1000);
    setRect(host, 472, 728); // (472 + 8) - 320 = 160px -> 128px
    expect(enhancedResponseOverhangMarginPx(host)).toBe(128);

    // 1440px viewport with right rail open leaves 72px to the left (< 160px).
    setRect(scroller, 320, 1120);
    setRect(host, 384, 728);
    expect(canEnhancedResponseOverhang(host)).toBe(false);
    expect(enhancedResponseOverhangMarginPx(host)).toBeNull();

    // Narrow host (<= 24rem = 384px) never overhangs even with wide left room.
    setRect(scroller, 0, 1400);
    setRect(host, 500, 384);
    expect(canEnhancedResponseOverhang(host)).toBe(false);

    // Without a thread scroller (e.g. standalone or gallery), never overhangs.
    const orphan = document.createElement("div");
    document.body.appendChild(orphan);
    setRect(orphan, 500, 728);
    expect(canEnhancedResponseOverhang(orphan)).toBe(false);
  });

  it("tracks scroller and page-wrapper resizes and clears the attribute when disabled", () => {
    let roCallback: ResizeObserverCallback | null = null;
    const observed: Element[] = [];
    const disconnect = vi.fn();

    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {
        disconnect();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    let scrollerLeft = 320;
    let hostLeft = 756;
    const scroller = document.createElement("div");
    scroller.className = "thread-scrollbar";
    const pageWrapper = document.createElement("div");
    scroller.appendChild(pageWrapper);
    document.body.appendChild(scroller);

    const applyRects = (host: HTMLElement) => {
      setRect(scroller, scrollerLeft, 1600);
      setRect(host, hostLeft, 728);
    };

    function Harness({ enabled }: { enabled: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useEnhancedResponseOverhang(ref, enabled);
      return (
        <div
          ref={(node) => {
            ref.current = node;
            if (node) {
              node.style.paddingLeft = "8px";
              applyRects(node);
            }
          }}
          data-ws-post-turn=""
        />
      );
    }

    const { rerender } = render(<Harness enabled />, {
      container: pageWrapper,
    });
    const host = pageWrapper.querySelector<HTMLElement>("[data-ws-post-turn]")!;
    expect(host.hasAttribute("data-ws-enhanced-overhang")).toBe(true);
    expect(host.style.getPropertyValue("--ws-enhanced-margin")).toBe("224px");
    expect(observed).toContain(scroller);
    expect(observed).toContain(pageWrapper);
    expect(observed).toContain(host);

    // Simulating a right rail opening shifts the centered column left to 384px.
    hostLeft = 384;
    applyRects(host);
    act(() => {
      roCallback?.([], {} as ResizeObserver);
    });
    expect(host.hasAttribute("data-ws-enhanced-overhang")).toBe(false);
    expect(host.style.getPropertyValue("--ws-enhanced-margin")).toBe("");

    // Closing the right rail restores enough left room to overhang again (172px).
    hostLeft = 516;
    applyRects(host);
    act(() => {
      roCallback?.([], {} as ResizeObserver);
    });
    expect(host.hasAttribute("data-ws-enhanced-overhang")).toBe(true);
    expect(host.style.getPropertyValue("--ws-enhanced-margin")).toBe("172px");

    // Disabling clears the attribute, inline custom property, and disconnects observers.
    rerender(<Harness enabled={false} />);
    expect(host.hasAttribute("data-ws-enhanced-overhang")).toBe(false);
    expect(host.style.getPropertyValue("--ws-enhanced-margin")).toBe("");
    expect(disconnect).toHaveBeenCalled();
  });
});
