// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureWindowRegion } from "../../../src/app/debug/windowClip.ts";

describe("captureWindowRegion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("keeps the SVG at the full viewport size and crops on the canvas so media queries stay accurate", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 2560,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 1410,
      configurable: true,
    });
    Object.defineProperty(window, "devicePixelRatio", {
      value: 2,
      configurable: true,
    });

    let loadedSvg = "";
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        loadedSvg = decodeURIComponent(
          value.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
        );
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:clip-preview");

    const drawImage = vi.fn();
    const scale = vi.fn();
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect,
      scale,
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });

    const clip = await captureWindowRegion({
      x: 1004,
      y: 437,
      width: 411,
      height: 110,
    });

    expect(clip.width).toBe(411);
    expect(clip.height).toBe(110);
    expect(clip.kind).toBe("clip");
    expect(loadedSvg).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="1410" viewBox="0 0 2560 1410">',
    );
    expect(scale).toHaveBeenCalledWith(2, 2);
    expect(drawImage).toHaveBeenCalledWith(
      expect.any(FakeImage),
      -1004,
      -437,
      2560,
      1410,
    );
  });

  it("includes open modal content, excludes feedback chrome, disables enter animations, and anchors sticky elements inside transformed modals", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 1440,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 900,
      configurable: true,
    });

    document.body.innerHTML = `
      <div id="pr-modal" role="dialog" style="position: fixed; transform: translate(-50%, -50%); border: 1px solid black;">
        <div id="scroller" style="overflow-y: auto;">
          <div id="sticky-header" style="position: sticky; top: 0;">Finding 1</div>
          <div>Diff body</div>
        </div>
      </div>
      <div data-ws-feedback-capture-ignore="true" data-ws-feedback-overlay=""></div>
      <div data-ws-feedback-capture-ignore="true" data-ws-feedback-dialog="">Secret feedback UI</div>
    `;
    const modal = document.getElementById("pr-modal")!;
    modal.getBoundingClientRect = () => new DOMRect(120, 80, 1200, 740);
    const scroller = document.getElementById("scroller")!;
    scroller.scrollTop = 100;
    const sticky = document.getElementById("sticky-header")!;
    sticky.getBoundingClientRect = () => new DOMRect(121, 81, 1198, 40);

    let loadedSvg = "";
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        loadedSvg = decodeURIComponent(
          value.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
        );
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:modal-preview");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });

    await captureWindowRegion(null);

    expect(loadedSvg).toContain("Finding 1");
    expect(loadedSvg).toContain("Diff body");
    expect(loadedSvg).not.toContain("Secret feedback UI");
    expect(loadedSvg).not.toContain("data-ws-feedback-overlay");
    expect(loadedSvg).toContain(
      "animation: none !important; transition: none !important;",
    );
    // Sticky header at (121, 81) inside modal at (120, 80) with 1px border => fixed at (0, 0) inside the modal's containing block.
    expect(loadedSvg).toContain("top: 0px");
    expect(loadedSvg).toContain("left: 0px");
  });

  it("flattens open Shadow DOM trees and hoists :host styles so diff viewers render in clips", async () => {
    Object.defineProperty(window, "innerWidth", {
      value: 1440,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 900,
      configurable: true,
    });

    const host = document.createElement("diffs-container");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>:host { display: block; color: red; } pre { font-family: monospace; }</style><pre>const key = tenantId;</pre>`;
    document.body.appendChild(host);

    let loadedSvg = "";
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        loadedSvg = decodeURIComponent(
          value.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
        );
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shadow-preview");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });

    await captureWindowRegion(null);

    expect(loadedSvg).toContain('data-ws-shadow-host="1"');
    expect(loadedSvg).toContain(
      '[data-ws-shadow-host="1"] { display: block; color: red; }',
    );
    expect(loadedSvg).toContain("const key = tenantId;");
  });
});
