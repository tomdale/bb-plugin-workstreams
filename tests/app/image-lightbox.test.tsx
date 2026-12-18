// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ImageLightbox,
  MAX_ZOOM,
  MIN_ZOOM,
  clickZoomTarget,
  computeFitScale,
  stepZoomIn,
  stepZoomOut,
  wheelZoomScale,
  type LightboxImage,
} from "../../src/app/postTurn/ImageLightbox.tsx";

afterEach(() => {
  cleanup();
});

const SAMPLE_ITEMS: readonly LightboxImage[] = [
  {
    file: "shots/tall.png",
    caption: "Full-page capture",
    alt: "Tall screenshot",
    src: "https://example.test/tall.png",
  },
  {
    file: "shots/wide.png",
    caption: "Desktop view",
    alt: "Wide screenshot",
    src: "https://example.test/wide.png",
  },
];

function mockStageAndImage(
  dialog: HTMLElement,
  stage: { width: number; height: number },
  natural: { width: number; height: number },
) {
  const stageEl = dialog.querySelector<HTMLElement>("[data-doc-image-stage]")!;
  Object.defineProperty(stageEl, "clientWidth", {
    configurable: true,
    value: stage.width,
  });
  Object.defineProperty(stageEl, "clientHeight", {
    configurable: true,
    value: stage.height,
  });
  stageEl.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: stage.width,
      bottom: stage.height,
      width: stage.width,
      height: stage.height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const img = dialog.querySelector<HTMLImageElement>("img")!;
  Object.defineProperty(img, "naturalWidth", {
    configurable: true,
    value: natural.width,
  });
  Object.defineProperty(img, "naturalHeight", {
    configurable: true,
    value: natural.height,
  });
  fireEvent.load(img);
  return { stageEl, img };
}

describe("ImageLightbox zoom math", () => {
  it("computes fit scale capped at 100% and handles unmeasured dimensions", () => {
    expect(computeFitScale(null, { width: 1000, height: 800 })).toBeNull();
    expect(computeFitScale({ width: 1600, height: 900 }, null)).toBeNull();
    expect(
      computeFitScale({ width: 0, height: 900 }, { width: 1000, height: 800 }),
    ).toBeNull();
    // 1688 x 8010 tall capture inside 1032 x 832 stage (available 1000 x 800)
    expect(
      computeFitScale(
        { width: 1688, height: 8010 },
        { width: 1032, height: 832 },
      ),
    ).toBeCloseTo(800 / 8010, 4);
    // Small 400 x 200 image never upscales beyond 100%
    expect(
      computeFitScale(
        { width: 400, height: 200 },
        { width: 1032, height: 832 },
      ),
    ).toBe(1);
  });

  it("steps cleanly up and down through presets and drops to fit for huge images", () => {
    expect(stepZoomIn(null)).toBe(1);
    expect(stepZoomIn(0.11)).toBe(0.25);
    expect(stepZoomIn(0.5)).toBe(0.67);
    expect(stepZoomIn(1)).toBe(1.25);
    expect(stepZoomIn(MAX_ZOOM)).toBe(MAX_ZOOM);

    expect(stepZoomOut(null, null)).toBe("fit");
    expect(stepZoomOut(1.5, 0.5)).toBe(1.25);
    expect(stepZoomOut(1, 0.5)).toBe(0.75);
    expect(stepZoomOut(MIN_ZOOM, 0.5)).toBe(MIN_ZOOM);
    expect(stepZoomOut(MIN_ZOOM, 0.11)).toBe("fit");
  });

  it("toggles between fit and 100% (or 200% when already at 100%) on click", () => {
    expect(clickZoomTarget("fit", 0.45)).toBe(1);
    expect(clickZoomTarget("fit", null)).toBe(1);
    expect(clickZoomTarget("fit", 1)).toBe(2);
    expect(clickZoomTarget(1, 0.45)).toBe("fit");
    expect(clickZoomTarget(2, 1)).toBe("fit");
  });

  it("clamps smooth wheel zoom within bounds", () => {
    expect(wheelZoomScale(1, -20, MIN_ZOOM)).toBeGreaterThan(1);
    expect(wheelZoomScale(1, 20, MIN_ZOOM)).toBeLessThan(1);
    expect(wheelZoomScale(MAX_ZOOM, -80, MIN_ZOOM)).toBe(MAX_ZOOM);
    expect(wheelZoomScale(MIN_ZOOM, 80, MIN_ZOOM)).toBe(MIN_ZOOM);
  });
});

describe("ImageLightbox interactions", () => {
  it("clicks the image or toolbar controls to zoom, view full size, and reset to fit", () => {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    const { container, rerender } = render(
      <ImageLightbox
        items={SAMPLE_ITEMS}
        activeIndex={0}
        onIndexChange={onIndexChange}
        onClose={onClose}
        contentPane={null}
      />,
    );

    const dialog = container.querySelector<HTMLElement>(
      "[data-doc-image-lightbox]",
    )!;
    // Measure tall 1688x8010 image inside a 1032x832 stage -> ~10% fit.
    const { img } = mockStageAndImage(
      dialog,
      { width: 1032, height: 832 },
      { width: 1688, height: 8010 },
    );

    // Re-trigger stage measurement by switching and returning (or clicking full size directly).
    expect(img.dataset.docImageZoomMode).toBe("fit");
    expect(dialog.textContent).toContain("1 of 2");

    // Clicking the image switches to 100% full size at natural dimensions.
    fireEvent.click(img);
    expect(img.dataset.docImageZoomMode).toBe("zoomed");
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "100%",
    );
    expect(img.style.width).toBe("1688px");
    expect(img.style.height).toBe("8010px");

    const fitButton = [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === "Fit",
    )!;
    expect(fitButton).toBeDefined();

    // Zoom in and out via toolbar buttons.
    fireEvent.click(dialog.querySelector('button[aria-label="Zoom in"]')!);
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "125%",
    );
    expect(img.style.width).toBe("2110px");

    fireEvent.click(dialog.querySelector('button[aria-label="Zoom out"]')!);
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "100%",
    );

    // Clicking Fit returns to fit mode.
    fireEvent.click(fitButton);
    expect(img.dataset.docImageZoomMode).toBe("fit");
    expect(img.style.width).toBe("");

    // Switching images resets zoom back to fit.
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === "Full size",
      )!,
    );
    expect(img.dataset.docImageZoomMode).toBe("zoomed");

    rerender(
      <ImageLightbox
        items={SAMPLE_ITEMS}
        activeIndex={1}
        onIndexChange={onIndexChange}
        onClose={onClose}
        contentPane={null}
      />,
    );
    expect(dialog.querySelector("img")?.dataset.docImageZoomMode).toBe("fit");
    expect(dialog.textContent).toContain("Desktop view");
    expect(dialog.textContent).toContain("2 of 2");
  });

  it("supports keyboard zoom shortcuts (+, -, 1, 0), arrows, and Escape", () => {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <ImageLightbox
        items={SAMPLE_ITEMS}
        activeIndex={0}
        onIndexChange={onIndexChange}
        onClose={onClose}
        contentPane={null}
      />,
    );

    const dialog = container.querySelector<HTMLElement>(
      "[data-doc-image-lightbox]",
    )!;
    const { img } = mockStageAndImage(
      dialog,
      { width: 1032, height: 832 },
      { width: 1600, height: 1200 },
    );

    fireEvent.keyDown(window, { key: "1" });
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "100%",
    );
    expect(img.dataset.docImageZoomMode).toBe("zoomed");

    fireEvent.keyDown(window, { key: "+" });
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "125%",
    );

    fireEvent.keyDown(window, { key: "-" });
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "100%",
    );

    fireEvent.keyDown(window, { key: "0" });
    expect(img.dataset.docImageZoomMode).toBe("fit");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onIndexChange).toHaveBeenCalledWith(1);

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(onIndexChange).toHaveBeenCalledWith(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("pans on drag while zoomed without triggering click-to-fit, and zooms only on Ctrl/Meta+wheel", () => {
    const { container } = render(
      <ImageLightbox
        items={SAMPLE_ITEMS}
        activeIndex={0}
        onIndexChange={() => {}}
        onClose={() => {}}
        contentPane={null}
      />,
    );

    const dialog = container.querySelector<HTMLElement>(
      "[data-doc-image-lightbox]",
    )!;
    const { stageEl, img } = mockStageAndImage(
      dialog,
      { width: 800, height: 600 },
      { width: 1600, height: 1200 },
    );

    // Zoom to 100% first.
    fireEvent.keyDown(window, { key: "1" });
    expect(img.dataset.docImageZoomMode).toBe("zoomed");

    // Drag more than 4px pans scrollLeft/scrollTop and suppresses the trailing click.
    stageEl.scrollLeft = 200;
    stageEl.scrollTop = 150;
    fireEvent.pointerDown(stageEl, {
      button: 0,
      pointerId: 1,
      clientX: 300,
      clientY: 250,
    });
    fireEvent.pointerMove(stageEl, {
      pointerId: 1,
      clientX: 240,
      clientY: 200,
    });
    expect(stageEl.scrollLeft).toBe(260);
    expect(stageEl.scrollTop).toBe(200);
    fireEvent.pointerUp(stageEl, { pointerId: 1, clientX: 240, clientY: 200 });
    fireEvent.click(img);
    expect(img.dataset.docImageZoomMode).toBe("zoomed");

    // Plain wheel does not zoom; Ctrl+wheel zooms in.
    const plainWheel = new WheelEvent("wheel", {
      deltaY: -40,
      cancelable: true,
    });
    fireEvent(stageEl, plainWheel);
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "100%",
    );

    const pinchWheel = new WheelEvent("wheel", {
      deltaY: -40,
      ctrlKey: true,
      cancelable: true,
    });
    fireEvent(stageEl, pinchWheel);
    expect(pinchWheel.defaultPrevented).toBe(true);
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).not.toBe(
      "100%",
    );
  });

  it("does not hijack zoom or arrow keys while focus is in an input", () => {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <>
        <input aria-label="Outside field" />
        <ImageLightbox
          items={SAMPLE_ITEMS}
          activeIndex={0}
          onIndexChange={onIndexChange}
          onClose={onClose}
          contentPane={null}
        />
      </>,
    );
    const dialog = container.querySelector<HTMLElement>(
      "[data-doc-image-lightbox]",
    )!;
    mockStageAndImage(
      dialog,
      { width: 1000, height: 800 },
      { width: 1600, height: 900 },
    );
    const field = container.querySelector<HTMLInputElement>("input")!;
    field.focus();

    const digitEvent = new KeyboardEvent("keydown", {
      key: "1",
      bubbles: true,
      cancelable: true,
    });
    field.dispatchEvent(digitEvent);
    expect(digitEvent.defaultPrevented).toBe(false);
    expect(dialog.querySelector("[data-doc-image-zoom]")?.textContent).toBe(
      "Fit",
    );

    const arrowEvent = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    field.dispatchEvent(arrowEvent);
    expect(arrowEvent.defaultPrevented).toBe(false);
    expect(onIndexChange).not.toHaveBeenCalled();
  });
});
