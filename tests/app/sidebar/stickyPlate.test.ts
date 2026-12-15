import { describe, expect, it } from "vitest";
import {
  computeStickyPlateBudget,
  MIN_STICKY_PLATE_BUDGET_PX,
  PINNED_SHARED_MAX_SHARE,
  STICKY_CARD_GAP_PX,
  STICKY_PLATE_MAX_SHARE,
} from "../../../src/app/sidebar/stickyPlate.ts";
import { SIDEBAR_GEOMETRY } from "../../../src/app/sidebar/tokens.ts";

describe("computeStickyPlateBudget", () => {
  const padTop = SIDEBAR_GEOMETRY.container.paddingTop;

  it("leaves bands uncapped and sticky when the viewport height is unknown", () => {
    expect(
      computeStickyPlateBudget({
        viewportHeight: 0,
        showUpNext: true,
        showPinned: true,
        pinnedHeight: null,
      }),
    ).toEqual({
      upNextMaxHeight: null,
      pinnedMaxHeight: null,
      unstick: false,
    });
  });

  it("caps Up Next alone so at least 35% of the scrollport stays clear below", () => {
    const budget = computeStickyPlateBudget({
      viewportHeight: 900,
      showUpNext: true,
      showPinned: false,
      pinnedHeight: null,
    });
    const expected =
      Math.floor(900 * STICKY_PLATE_MAX_SHARE) - padTop - STICKY_CARD_GAP_PX;
    expect(budget).toEqual({
      upNextMaxHeight: expected,
      pinnedMaxHeight: null,
      unstick: false,
    });
    expect(expected + padTop + STICKY_CARD_GAP_PX).toBeLessThanOrEqual(
      900 * STICKY_PLATE_MAX_SHARE,
    );
  });

  it("caps Pinned alone with the full plate budget when Up Next is hidden", () => {
    const budget = computeStickyPlateBudget({
      viewportHeight: 800,
      showUpNext: false,
      showPinned: true,
      pinnedHeight: 500,
    });
    expect(budget).toEqual({
      upNextMaxHeight: null,
      pinnedMaxHeight:
        Math.floor(800 * STICKY_PLATE_MAX_SHARE) - padTop - STICKY_CARD_GAP_PX,
      unstick: false,
    });
  });

  it("gives Up Next the unused share when Pinned is shorter than its ceiling", () => {
    const viewportHeight = 900;
    const plateBudget =
      Math.floor(viewportHeight * STICKY_PLATE_MAX_SHARE) -
      padTop -
      STICKY_CARD_GAP_PX;
    const available = plateBudget - STICKY_CARD_GAP_PX;
    const pinnedCap = Math.floor(available * PINNED_SHARED_MAX_SHARE);

    const shortPinned = computeStickyPlateBudget({
      viewportHeight,
      showUpNext: true,
      showPinned: true,
      pinnedHeight: 90,
    });
    expect(shortPinned).toEqual({
      upNextMaxHeight: available - 90,
      pinnedMaxHeight: pinnedCap,
      unstick: false,
    });

    const tallPinned = computeStickyPlateBudget({
      viewportHeight,
      showUpNext: true,
      showPinned: true,
      pinnedHeight: 400,
    });
    expect(tallPinned).toEqual({
      upNextMaxHeight: available - pinnedCap,
      pinnedMaxHeight: pinnedCap,
      unstick: false,
    });
  });

  it("reserves Pinned's ceiling until its rendered height has been measured", () => {
    const budget = computeStickyPlateBudget({
      viewportHeight: 900,
      showUpNext: true,
      showPinned: true,
      pinnedHeight: null,
    });
    expect(budget.pinnedMaxHeight).not.toBeNull();
    expect(budget.upNextMaxHeight).not.toBeNull();
    expect(
      budget.upNextMaxHeight! + budget.pinnedMaxHeight! + STICKY_CARD_GAP_PX,
    ).toBeLessThanOrEqual(
      Math.floor(900 * STICKY_PLATE_MAX_SHARE) - padTop - STICKY_CARD_GAP_PX,
    );
  });

  it("unsticks the plate when the scrollport is too short to share with rows below", () => {
    const shortViewport = Math.floor(
      (MIN_STICKY_PLATE_BUDGET_PX + padTop + STICKY_CARD_GAP_PX - 1) /
        STICKY_PLATE_MAX_SHARE,
    );
    expect(
      computeStickyPlateBudget({
        viewportHeight: shortViewport,
        showUpNext: true,
        showPinned: false,
        pinnedHeight: null,
      }),
    ).toEqual({
      upNextMaxHeight: null,
      pinnedMaxHeight: null,
      unstick: true,
    });
  });
});
