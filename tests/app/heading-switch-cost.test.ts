// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  choreograph,
  heldGap,
  type HeadingLayout,
} from "../../src/app/headingChoreography.ts";
import { Handoff } from "../../src/app/headingHandoff.ts";
import { followResizes } from "../../src/app/composer/recapMotion.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const layout: HeadingLayout = {
  base: 14,
  rest: { eyebrow: 12, title: 32, goal: 60 },
  bar: { eyebrow: -40, title: -26 },
  slot: { titleX: 120, eyebrowX: 120, titleWidth: 400 },
  heights: { eyebrow: 18, title: 28, goal: 20 },
  paneWidth: 700,
  exit: 57,
  wrapped: false,
  hasEyebrow: true,
  hasGoal: true,
  eyebrowScale: 0.9,
  letters: 0,
};

it("stops a committed spring once it has visibly arrived", () => {
  const handoff = new Handoff({
    drive: "latch",
    runway: 360,
    latchAt: 48,
    settle: 700,
  });
  handoff.reset(0);
  handoff.scroll(48);
  let frames = 0;
  while (handoff.moving && frames < 500) {
    handoff.tick(16);
    frames += 1;
  }
  expect(handoff.progress).toBe(1);
  // About 1.1 s of frames, not the 1.4 s and more a tighter tolerance takes.
  expect(frames * 16).toBeLessThan(1200);
});

it("starts at rest, minimized, when it begins past the latch point", () => {
  const handoff = new Handoff({
    drive: "latch",
    runway: 360,
    latchAt: 48,
    settle: 700,
  });
  handoff.reset(5000);
  handoff.scroll(5000);
  expect(handoff.progress).toBe(1);
  expect(handoff.moving).toBe(false);
});

it("holds one of two gaps in the message column through a handoff", () => {
  const height = 104;
  const gaps = new Set<number>();
  for (let step = 0; step <= 100; step++)
    gaps.add(heldGap(14, height, choreograph("rack", step / 100, layout)));
  expect([...gaps].sort((a, b) => a - b)).toEqual([14 * 1.5, height]);
  expect(heldGap(14, height, choreograph("rack", 0, layout))).toBe(height);
  expect(heldGap(14, height, choreograph("rack", 1, layout))).toBe(21);
});

it("reads no geometry when it starts following a card's resizes", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const frame = document.createElement("div");
  const body = document.createElement("div");
  const reads = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
  const dispose = followResizes(frame, body);
  expect(reads).not.toHaveBeenCalled();
  dispose();
});
