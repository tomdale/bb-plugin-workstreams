import { describe, expect, it } from "vitest";
import {
  WORKSTREAM_ACCENT_ROLES,
  allocateChildColor,
  allocateFamilyColor,
  colorForWorkstream,
  workstreamAccentTints,
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../src/domain/workstreamColor.ts";
import { workstreamHue } from "../../src/domain/workstreamHue.ts";

describe("workstream colors", () => {
  it("chooses stable, separated family anchors and related sibling variants", () => {
    const first = allocateFamilyColor([]);
    const second = allocateFamilyColor([first]);
    expect(first).toEqual({ hue: 47, level: 0 });
    expect(second).toEqual(allocateFamilyColor([first]));
    expect(second.hue).not.toBe(first.hue);
    const siblings: WorkstreamColor[] = [
      allocateChildColor(first, [], [first, second]),
    ];
    for (let i = 1; i < 15; i++)
      siblings.push(allocateChildColor(first, siblings, [...siblings, second]));
    expect(new Set(siblings.map((c) => JSON.stringify(c))).size).toBe(15);
    expect(
      siblings.every(
        (c) =>
          Math.min(
            Math.abs(c.hue - first.hue),
            360 - Math.abs(c.hue - first.hue),
          ) <= 24,
      ),
    ).toBe(true);
  });
  it("resolves workstream identity across section recreation and gives unbound sections a fallback", () => {
    const tree = {
      groups: { old: "workstream", recreated: "workstream" },
      colors: { workstream: { hue: 25, level: 1 as const } },
    };
    expect(colorForWorkstream("old", tree)).toEqual(tree.colors.workstream);
    expect(colorForWorkstream("recreated", tree)).toEqual(
      tree.colors.workstream,
    );
    expect(colorForWorkstream("unbound", tree)).toEqual({
      hue: workstreamHue("unbound"),
      level: 0,
    });
    expect(colorForWorkstream("section:section", tree, "workstream")).toEqual(
      tree.colors.workstream,
    );
  });
  it("provides both theme colors and a matching dot without changing the hue", () => {
    const style = workstreamColorStyle({ hue: 95, level: -1 });
    expect(style["--ws-hue"]).toBe("95");
    expect(style["--ws-color-light"]).toMatch(/^oklch\(42\.00% .+ 95\)$/);
    expect(style["--ws-color-dark"]).toMatch(/^oklch\(75\.00% .+ 95\)$/);
    expect(style["--ws-color-dot"]).toMatch(/^oklch\(60\.00% .+ 95\)$/);
  });
  it("calculates ordered OKLCH workstream accent tints that preserve 4.5:1 contrast across hues", () => {
    const parseL = (value: string) => {
      const match = value.match(/^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/);
      if (!match) throw new Error(`Invalid OKLCH: ${value}`);
      return {
        l: Number(match[1]) / 100,
        c: Number(match[2]),
        h: Number(match[3]),
      };
    };
    const linearRgb = (L: number, C: number, H: number) => {
      const rad = (H * Math.PI) / 180;
      const a = C * Math.cos(rad);
      const b = C * Math.sin(rad);
      const ll = L + 0.3963377774 * a + 0.2158037573 * b;
      const mm = L - 0.1055613458 * a - 0.0638541728 * b;
      const ss = L - 0.0894841775 * a - 1.291485548 * b;
      const l = ll ** 3;
      const m = mm ** 3;
      const s = ss ** 3;
      return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
      ];
    };
    const luminance = (rgb: number[]) =>
      rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
    const contrast = (a: number, b: number) =>
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const lightCanvas = luminance(linearRgb(1, 0, 0));
    const darkCanvas = luminance(linearRgb(0.195, 0, 0));

    expect(WORKSTREAM_ACCENT_ROLES.map((r) => r.variable)).toEqual([
      "--ws-accent-strong",
      "--ws-accent",
      "--ws-accent-muted",
      "--ws-accent-eyebrow",
      "--ws-accent-rule",
      "--ws-accent-hairline",
      "--ws-accent-surface",
    ]);

    for (let hue = 0; hue < 360; hue += 15) {
      for (const level of [-1, 0, 1] as const) {
        const tints = workstreamAccentTints({ hue, level });
        const ls = parseL(tints.light.strong);
        const lb = parseL(tints.light.base);
        const lm = parseL(tints.light.muted);
        const le = parseL(tints.light.eyebrow);
        const ds = parseL(tints.dark.strong);
        const db = parseL(tints.dark.base);
        const dm = parseL(tints.dark.muted);
        const de = parseL(tints.dark.eyebrow);

        // Light mode steps darker -> lighter (strong < base < muted < eyebrow).
        expect(ls.l).toBeLessThan(lb.l);
        expect(lb.l).toBeLessThan(lm.l);
        expect(lm.l).toBeLessThan(le.l);
        // Dark mode steps brighter -> dimmer (strong > base > muted > eyebrow).
        expect(ds.l).toBeGreaterThan(db.l);
        expect(db.l).toBeGreaterThan(dm.l);
        expect(dm.l).toBeGreaterThan(de.l);

        for (const step of [ls, lb, lm]) {
          expect(
            contrast(luminance(linearRgb(step.l, step.c, step.h)), lightCanvas),
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const step of [ds, db, dm]) {
          expect(
            contrast(luminance(linearRgb(step.l, step.c, step.h)), darkCanvas),
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrast(luminance(linearRgb(le.l, le.c, le.h)), lightCanvas),
        ).toBeGreaterThanOrEqual(4.2);
        expect(
          contrast(luminance(linearRgb(de.l, de.c, de.h)), darkCanvas),
        ).toBeGreaterThanOrEqual(4.0);
      }
    }
  });
});
