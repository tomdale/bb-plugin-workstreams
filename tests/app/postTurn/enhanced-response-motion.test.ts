// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEnhancedResponseMotion,
  planHandoff,
} from "../../../src/app/postTurn/enhancedResponseMotion.ts";
import { clearAllEnhancedResponseTurns } from "../../../src/app/postTurn/activeEnhancedResponses.ts";

const original = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
afterEach(() => {
  if (original) Object.defineProperty(Element.prototype, "animate", original);
  else Reflect.deleteProperty(Element.prototype, "animate");
  clearAllEnhancedResponseTurns();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
function recorder() {
  const effects: {
    el: HTMLElement;
    frames: Keyframe[];
    timing: KeyframeAnimationOptions;
    onfinish: (() => void) | null;
    cancel: ReturnType<typeof vi.fn>;
  }[] = [];
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: function (
      this: HTMLElement,
      frames: Keyframe[],
      timing: KeyframeAnimationOptions,
    ) {
      const effect = {
        el: this,
        frames,
        timing,
        onfinish: null,
        cancel: vi.fn(),
      };
      effects.push(effect);
      return effect;
    },
  });
  return effects;
}
function geometry(el: Element, top: number, height: number) {
  el.getBoundingClientRect = () => new DOMRect(0, top, 300, height);
}
function fixture({
  height = 100,
  enhancedResponseHeight = 160,
  attached = false,
  absorbedHeight = 0,
  align = undefined as (() => void) | undefined,
} = {}) {
  document.body.innerHTML = `<div class="thread-scrollbar"><div ${attached ? "data-scroll-attached" : ""}><div data-absorbed></div><div data-row><div data-message-column></div><div data-ws-post-turn-anchor><div data-ws-post-turn><section data-ws-enhanced-response><header class="ws-enhanced-header"></header><main data-doc-enhanced-body></main></section><div><button data-ws-toggle-original></button></div></div></div></div></div><footer data-scroll-footer></footer></div>`;
  const get = (s: string) => document.querySelector<HTMLElement>(s)!;
  const row = get("[data-row]"),
    host = get("[data-message-column]"),
    anchor = get("[data-ws-post-turn-anchor]"),
    absorbed = get("[data-absorbed]"),
    wrapper = get("[data-ws-post-turn]");
  geometry(get(".thread-scrollbar"), 0, 600);
  geometry(get("footer"), 400, 200);
  geometry(row, absorbedHeight, height);
  geometry(host, absorbedHeight, height);
  geometry(wrapper, 0, enhancedResponseHeight);
  geometry(absorbed, 0, absorbedHeight);
  const motion = createEnhancedResponseMotion({
    row,
    host,
    anchor,
    absorbed: absorbedHeight ? [absorbed] : [],
    threadId: "thread",
    turnId: "turn",
    arrive: true,
    alignment: () => align ?? null,
  });
  return { host, anchor, wrapper, absorbed, motion };
}
describe("Enhanced response motion", () => {
  it("bounds the difference between occupied heights to the visible band", () => {
    expect(planHandoff(4000, 9000, 500, false).shape).toBe("still");
    expect(planHandoff(4000, 80, 500, false)).toEqual({
      shape: "close",
      distance: 420,
      duration: 410,
    });
    expect(planHandoff(10, 8000, 300, false)).toEqual({
      shape: "open",
      distance: 290,
      duration: 345,
    });
    expect(planHandoff(10, 10.5, 300, false).shape).toBe("still");
  });
  it("keeps brief ink pending until raw ink is hidden, then staggers the open resolve", () => {
    const effects = recorder();
    const { motion, host, anchor, wrapper } = fixture();
    motion.mount();
    expect(anchor.dataset.wsSwap).toBe("pending");
    expect(effects.map((e) => e.el)).toEqual([host]);
    expect(effects[0]!.timing).toMatchObject({
      id: "ws-enhanced-swap",
      duration: 110,
      fill: "forwards",
    });
    effects[0]!.onfinish!();
    expect(host.style.display).toBe("none");
    expect(anchor.dataset.wsSwap).toBeUndefined();
    expect(
      effects.find((e) => e.el === wrapper)?.frames.map((f) => f.height),
    ).toEqual(["100px", "160px"]);
    const ink = effects.filter((e) => e.frames[0]?.transform);
    expect(ink.map((e) => e.timing.delay)).toEqual([0, 35, 35]);
    expect(
      ink.every(
        (e) =>
          !e.el.matches("[data-ws-enhanced-response]") &&
          e.frames[0]?.opacity === 0,
      ),
    ).toBe(true);
    motion.dispose();
    motion.dispose();
    expect(effects.every((e) => e.cancel.mock.calls.length === 1)).toBe(true);
    expect(host.style.display).toBe("");
  });
  it.each([false, true])(
    "opens only the part of a tall sheet inside the band (attached=%s)",
    (attached) => {
      const effects = recorder();
      const { motion, wrapper, host } = fixture({
        height: 80,
        enhancedResponseHeight: 4000,
        attached,
      });
      // An attached pane pins both the response and the brief to its footer.
      if (attached) {
        geometry(host, 320, 80);
        geometry(wrapper, -3600, 4000);
      }
      motion.mount();
      effects[0]!.onfinish!();
      const frames = effects.find((e) => e.el === wrapper)!.frames;
      expect(frames.map((f) => f.height)).toEqual(["80px", "400px"]);
      // Below a detached fold the rest stays in flow; above an attached band
      // it would displace the rows above the brief, so it is left out.
      expect(frames.map((f) => f.marginBottom)).toEqual(
        attached ? [undefined, undefined] : ["3600px", "3600px"],
      );
      expect(frames.map((f) => f.marginTop)).toEqual([undefined, undefined]);
      expect(frames[0]!.alignContent).toBeUndefined();
      motion.dispose();
    },
  );
  it("aligns after layout commits and resolves the matching crown with the body", () => {
    const effects = recorder();
    const align = vi.fn(() => {
      expect(anchor.hasAttribute("data-ws-swap")).toBe(false);
      expect(host.style.display).toBe("none");
      card.innerHTML = "<div data-ws-composer-crown></div>";
    });
    const { motion, host, anchor, wrapper } = fixture({ align });
    const card = document.createElement("div");
    card.dataset.wsEnhancedRecap = "turn";
    card.dataset.wsRecapThread = "thread";
    document.querySelector("footer")!.append(card);
    motion.mount();
    expect(align).not.toHaveBeenCalled();
    expect(effects.map((e) => e.el)).toEqual([host, card]);
    effects[0]!.onfinish!();
    expect(align).toHaveBeenCalledOnce();
    expect(effects.some((e) => e.el === wrapper)).toBe(false);
    expect(effects.find((e) => e.el === card.firstChild)?.timing.delay).toBe(
      35,
    );
    motion.dispose();
  });
  it.each([true, false])(
    "shares one close distance with absorbed rows (attached=%s)",
    (attached) => {
      const effects = recorder();
      const { motion, absorbed, wrapper } = fixture({
        height: 650,
        enhancedResponseHeight: 180,
        attached,
        absorbedHeight: 100,
      });
      // An attached pane pins the brief's bottom to the footer at 400.
      if (attached) geometry(wrapper, 220, 180);
      motion.mount();
      effects[0]!.onfinish!();
      expect(
        effects.find((e) => e.el === wrapper)?.frames[0]?.[
          attached ? "paddingTop" : "paddingBottom"
        ],
      ).toBe("120px");
      const collapse = effects.find(
        (e) => e.el === absorbed && e.frames[0]?.height,
      );
      expect(collapse?.frames[0]).toMatchObject({
        height: "100px",
        opacity: 0,
      });
      collapse!.onfinish!();
      expect(absorbed.style.display).toBe("none");
      motion.dispose();
      expect(absorbed.style.display).toBe("");
    },
  );
  it("retargets disclosure from its rendered state and rejects a superseded finish", () => {
    const effects = recorder();
    const { motion, host } = fixture({ height: 1200 });
    motion.mount();
    effects[0]!.onfinish!();
    motion.disclose(true);
    const open = effects.find(
      (e) => e.timing.id === "ws-original-disclosure" && e.frames[0]?.height,
    )!;
    expect(open.frames.map((f) => f.height)).toEqual(["0px", "400px"]);
    geometry(host, 0, 87);
    host.style.opacity = "0.32";
    host.style.marginTop = "3px";
    motion.disclose(false);
    const close = effects.at(-1)!;
    expect(close.frames[0]).toMatchObject({ height: "87px", marginTop: "3px" });
    expect(effects.at(-2)?.frames[0]?.opacity).toBe(0.32);
    const stale = close.onfinish!;
    motion.disclose(true);
    stale();
    expect(host.hasAttribute("data-ws-expanded-original")).toBe(true);
    motion.disclose(false);
    const finish = effects.at(-1)!.onfinish!;
    finish();
    expect(host.style.display).toBe("none");
    motion.dispose();
    finish();
    expect(host.style.display).toBe("");
  });
  it("snaps remounted absorbed rows to the current disclosure and releases recycled rows", () => {
    const effects = recorder();
    const { motion, absorbed } = fixture({
      height: 400,
      enhancedResponseHeight: 100,
      absorbedHeight: 80,
    });
    motion.mount();
    effects[0]!.onfinish!();
    const stale = effects.find(
      (e) => e.el === absorbed && e.frames[0]?.height,
    )!.onfinish!;
    const replacement = document.createElement("div");
    motion.syncAbsorbed([replacement]);
    expect(replacement.style.display).toBe("none");
    stale();
    expect(absorbed.style.display).toBe("");
    motion.disclose(true);
    expect(replacement.style.display).toBe("");
    motion.dispose();
  });
  it("uses linear ink only under reduced motion for arrival and both disclosure directions", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const effects = recorder();
    const { motion, host } = fixture();
    motion.mount();
    expect(effects[0]?.timing.duration).toBe(100);
    effects[0]!.onfinish!();
    expect(
      effects
        .slice(1)
        .every(
          (e) =>
            e.timing.duration === 150 &&
            e.timing.easing === "linear" &&
            Object.keys(e.frames[0]!).join() === "opacity",
        ),
    ).toBe(true);
    motion.disclose(true);
    expect(effects.at(-1)?.timing.duration).toBe(150);
    motion.disclose(false);
    const hideFade = effects.at(-1)!;
    expect(hideFade.timing.duration).toBe(150);
    expect(Object.keys(hideFade.frames[0]!)).toEqual(["opacity"]);
    hideFade.onfinish!();
    expect(host.style.display).toBe("none");
    motion.dispose();
  });
  it("settles arrival and both disclosure directions synchronously without WAAPI", () => {
    const { motion, host, anchor } = fixture();
    motion.mount();
    expect(anchor.hasAttribute("data-ws-swap")).toBe(false);
    expect(host.style.display).toBe("none");
    motion.disclose(true);
    expect(host.style.display).toBe("");
    motion.disclose(false);
    expect(host.style.display).toBe("none");
    motion.dispose();
    expect(host.style.display).toBe("");
  });
});
