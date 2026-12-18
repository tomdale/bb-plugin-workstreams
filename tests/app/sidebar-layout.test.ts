import { readFileSync } from "node:fs";
import { describe, expect } from "vitest";
import { browserTest, browserUnavailable } from "./browser-fixture.ts";

const styles = readFileSync(
  new URL("../../src/app/styles.css", import.meta.url),
  "utf8",
);

const longText = "A long sidebar label that should truncate ".repeat(8);

/** An oklab color's chroma, hue, and alpha; null for another serialization. */
function oklab(color: string) {
  const match = /^oklab\(\S+ (\S+) (\S+)(?: \/ (\S+))?\)$/.exec(color);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const alpha = match[3] === undefined ? 1 : Number(match[3]);
  return {
    chroma: Math.hypot(a, b),
    hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
    alpha,
  };
}

describe.skipIf(browserUnavailable)(
  "sidebar browser layout",
  { timeout: 30_000 },
  () => {
    browserTest(
      "subdues category labels under their workstream's hue while leaving status and thread titles neutral",
      async ({ page }) => {
        await page.setContent(`<style>${styles}</style>
          <div style="--ws-hue: 47; --ws-color-light: oklch(42% .1 47); --ws-color-dark: oklch(75% .1 47); --muted-foreground: rgb(130, 130, 130); --border: rgb(60, 60, 60); color: rgb(130, 130, 130)">
            <span class="ws-mark ws-mark-draft"></span>
            <span class="ws-mark ws-spin ws-spin-dots"></span>
            <span style="--ws-color-light: oklch(58% .12 200); --ws-color-dark: oklch(72% .12 200)">
              <span class="ws-text-prefix">Prefix</span>
            </span>
            <span class="ws-workstream-name">Workstream</span>
            <li class="ws-category-heading" style="width: 240px; list-style: none;">
              <h4 class="ws-text-category ws-category-label" style="margin: 0">Category</h4>
            </li>
            <span class="thread-title">Thread title</span>
          </div>`);
        for (const dark of [false, true]) {
          await page.evaluate(
            (dark) => document.documentElement.classList.toggle("dark", dark),
            dark,
          );
          const colors = await page.evaluate(() => {
            const heading = document.querySelector(".ws-category-heading")!;
            const rule = getComputedStyle(heading, "::after");
            return {
              status: [...document.querySelectorAll(".ws-mark")].map(
                (el) => getComputedStyle(el).backgroundColor,
              ),
              category: getComputedStyle(
                document.querySelector(".ws-category-label")!,
              ).color,
              categorySize: getComputedStyle(
                document.querySelector(".ws-category-label")!,
              ).fontSize,
              categoryRuleHeight: rule.height,
              categoryRuleWidth: Number.parseFloat(rule.width),
              prefix: getComputedStyle(
                document.querySelector(".ws-text-prefix")!,
              ).color,
              name: getComputedStyle(
                document.querySelector(".ws-workstream-name")!,
              ).color,
              title: getComputedStyle(document.querySelector(".thread-title")!)
                .color,
            };
          });
          expect(colors.status).toEqual([
            "rgba(0, 0, 0, 0)",
            "rgba(0, 0, 0, 0)",
          ]);
          // A category label keeps its workstream's hue at a subdued 35%
          // strength (chroma ~0.035 vs the name's 0.1), paired with a 1px
          // trailing hairline inside the workstream.
          const category = oklab(colors.category)!;
          expect(category.alpha).toBe(1);
          expect(category.chroma).toBeCloseTo(0.035, 2);
          expect(category.hue).toBeCloseTo(47, 0);
          expect(colors.categorySize).toBe("11px");
          expect(colors.categoryRuleHeight).toBe("1px");
          expect(colors.categoryRuleWidth).toBeGreaterThan(20);
          // Setting data-hide-category-hairlines suppresses the trailing rule.
          const hiddenRule = await page.evaluate(() => {
            const container = document.querySelector(".ws-category-heading")!
              .parentElement as HTMLElement;
            container.setAttribute("data-hide-category-hairlines", "");
            const display = getComputedStyle(
              document.querySelector(".ws-category-heading")!,
              "::after",
            ).display;
            container.removeAttribute("data-hide-category-hairlines");
            return display;
          });
          expect(hiddenRule).toBe("none");
          expect(colors.prefix).not.toBe(colors.name);
          // The group in a "Group › Workstream" name wears its own hue,
          // dimmed, rather than the workstream's, so every workstream in
          // one group shows the same group color.
          const prefix = oklab(colors.prefix)!;
          expect(prefix.alpha).toBeCloseTo(0.65, 2);
          expect(prefix.chroma).toBeCloseTo(0.12, 2);
          expect(prefix.hue).toBeCloseTo(200, 0);
          expect(colors.title).toBe("rgb(130, 130, 130)");
          expect(colors.name).toBe(
            dark ? "oklch(0.75 0.1 47)" : "oklch(0.42 0.1 47)",
          );
        }
      },
    );

    browserTest(
      "applies grayscale font smoothing and disables weight synthesis on sidebar text in dark mode",
      async ({ page }) => {
        await page.setContent(`<style>${styles}</style>
          <div class="ws-list"><span class="ws-text-thread">Thread</span></div>
          <div class="ws-sidebar-preview"><span class="ws-text-thread">Preview</span></div>`);
        for (const dark of [false, true]) {
          await page.evaluate(
            (dark) => document.documentElement.classList.toggle("dark", dark),
            dark,
          );
          const text = await page.evaluate(() =>
            [
              ".ws-list .ws-text-thread",
              ".ws-sidebar-preview .ws-text-thread",
            ].map((selector) => {
              const cs = getComputedStyle(document.querySelector(selector)!);
              return {
                smoothing: (
                  cs as CSSStyleDeclaration & { webkitFontSmoothing: string }
                ).webkitFontSmoothing,
                synthesisWeight: cs.fontSynthesisWeight,
              };
            }),
          );
          for (const sample of text) {
            expect(sample.smoothing).toBe(dark ? "antialiased" : "auto");
            expect(sample.synthesisWeight).toBe(dark ? "none" : "auto");
          }
        }
      },
    );

    browserTest(
      "reveals hover timestamps on pointer hover and keyboard focus without reserving space",
      async ({ page }) => {
        await page.setContent(`<style>${styles}</style>
        <div class="ws-row"><a href="#">Task</a><span data-timestamp="hover">10m</span></div>`);
        const age = page.locator("[data-timestamp]");
        await page.mouse.move(0, 500);
        expect(await age.isVisible()).toBe(false);
        await page.locator("a").hover();
        expect(await age.isVisible()).toBe(true);
        await page.mouse.move(0, 500);
        expect(await age.isVisible()).toBe(false);
        await page.keyboard.press("Tab");
        expect(await age.isVisible()).toBe(true);
        await page.locator("a").evaluate((el) => (el as HTMLElement).blur());
        await age.evaluate((el) => el.setAttribute("data-timestamp", "show"));
        expect(await age.isVisible()).toBe(true);
      },
    );

    browserTest(
      "keeps hover and selected fills inside each row without overlapping adjacent rows",
      async ({ page }) => {
        await page.setContent(`<style>${styles}</style>
          <style>
            .ws-row { position: relative; display: flex; height: 21px; }
            .ws-row[data-multiline] { height: 48px; }
          </style>
          <div class="ws-row" style="--sidebar-accent: rgb(100, 100, 100)">First</div>
          <div class="ws-row selected ws-row-active" style="--sidebar-accent: rgb(100, 100, 100)">Selected</div>
          <div class="ws-row neighbor">Neighbor</div>
          <section class="ws-pinned" style="--foreground: rgb(230, 230, 230)">
            <div class="ws-row multi-active ws-row-active" data-multiline="">Pinned active</div>
            <div class="ws-row multi-hover" data-multiline="">Pinned hover</div>
          </section>`);
        const first = page.locator(".ws-row").first();
        const selected = page.locator(".selected");
        const neighbor = page.locator(".neighbor");
        const multiActive = page.locator(".multi-active");
        const multiHover = page.locator(".multi-hover");
        const geometry = async () => ({
          first: await first.boundingBox(),
          selected: await selected.boundingBox(),
          neighbor: await neighbor.boundingBox(),
        });
        const fill = async (row: typeof first) =>
          row.evaluate((el) => {
            const style = getComputedStyle(el, "::before");
            const rect = el.getBoundingClientRect();
            const top = Number.parseFloat(style.top);
            const bottom = Number.parseFloat(style.bottom);
            return {
              position: style.position,
              top: style.top,
              bottom: style.bottom,
              height: style.height,
              pointerEvents: style.pointerEvents,
              backgroundColor: style.backgroundColor,
              paintTop: rect.top + top,
              paintBottom: rect.bottom - bottom,
            };
          });
        const before = await geometry();
        const selectedFill = await fill(selected);

        await first.hover();
        const after = await geometry();
        expect(after).toEqual(before);

        const hoverFill = await fill(first);
        expect(
          await first.evaluate((row) => getComputedStyle(row).zIndex),
        ).toBe("1");
        expect(
          await selected.evaluate((row) => getComputedStyle(row).zIndex),
        ).toBe("auto");
        expect(hoverFill).toMatchObject({
          position: "absolute",
          top: "0px",
          bottom: "0px",
          height: "21px",
          pointerEvents: "none",
        });
        expect(selectedFill).toMatchObject({
          position: "absolute",
          top: "0px",
          bottom: "0px",
          height: "21px",
          pointerEvents: "none",
        });
        expect(hoverFill.paintBottom).toBeLessThanOrEqual(
          selectedFill.paintTop,
        );
        expect(hoverFill.backgroundColor).toContain("0.6");
        expect(selectedFill.backgroundColor).toBe("rgb(100, 100, 100)");

        await multiHover.hover();
        const multiActiveFill = await fill(multiActive);
        const multiHoverFill = await fill(multiHover);
        expect(multiActiveFill).toMatchObject({
          top: "1px",
          bottom: "1px",
          height: "46px",
        });
        expect(multiHoverFill).toMatchObject({
          top: "1px",
          bottom: "1px",
          height: "46px",
        });
        expect(multiHoverFill.paintTop - multiActiveFill.paintBottom).toBe(2);
      },
    );

    browserTest(
      "keeps Up Next row fills inside their slots so a moving slot cannot clip them",
      async ({ page }) => {
        await page.setContent(`<style>${styles}</style>
          <style>
            ul { margin: 0; padding: 0; list-style: none; }
            .ws-row { position: relative; display: flex; height: 48px; }
            .slot { overflow: hidden; }
          </style>
          <section class="ws-needs"><ul>
            <li class="slot"><ul><li><div class="ws-row selected ws-row-active" data-multiline="">Selected</div></li><li><div class="ws-row child" data-multiline="">Child</div></li></ul></li>
            <li class="slot"><ul><li><div class="ws-row hovered" data-multiline="">Hovered</div></li></ul></li>
          </ul></section>`);
        const selected = page.locator(".selected");
        const hovered = page.locator(".hovered");
        await hovered.hover();

        const selectedBox = (await selected.boundingBox())!;
        const hoveredBox = (await hovered.boundingBox())!;
        const childBox = (await page.locator(".child").boundingBox())!;
        expect(childBox.y - selectedBox.y).toBe(48);
        expect(hoveredBox.y - selectedBox.y).toBe(96);

        const fill = (row: typeof selected) =>
          row.evaluate((el) => {
            const style = getComputedStyle(el, "::before");
            const slot = el.closest(".slot")!.getBoundingClientRect();
            const rect = el.getBoundingClientRect();
            const top = Number.parseFloat(style.top);
            const bottom = Number.parseFloat(style.bottom);
            return {
              top: style.top,
              bottom: style.bottom,
              height: style.height,
              insideSlot:
                rect.top + top >= slot.top &&
                rect.bottom - bottom <= slot.bottom,
            };
          });
        const inset = {
          top: "1px",
          bottom: "1px",
          height: "46px",
          insideSlot: true,
        };
        expect(await fill(selected)).toEqual(inset);
        expect(await fill(hovered)).toEqual(inset);
        expect(hoveredBox.y + 1 - (childBox.y + childBox.height - 1)).toBe(2);
      },
    );

    browserTest(
      "keeps nested animated rows within the sidebar and ellipsizes both lines",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`
        <style>
          ${styles}
          * { box-sizing: border-box; }
          .sidebar { width: 260px; display: flex; flex-direction: column; }
          .ws-list { display: flex; flex-direction: column; }
          ul { margin: 0; padding: 0; list-style: none; }
          .ws-row { display: flex; gap: 6px; padding: 4px 8px; }
          .labels { display: flex; flex: 1; min-width: 0; flex-direction: column; }
          .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .age { flex-shrink: 0; }
        </style>
        <div class="sidebar"><div class="ws-list">
          <div class="ws-presence"><section class="ws-needs">
            <ul><li class="ws-presence"><div>
              <div class="ws-row">
                <span class="labels">
                  <span class="truncate">${longText}</span>
                  <span class="truncate">${longText}</span>
                </span>
                <span class="age">10m</span>
              </div>
            </div></li></ul>
          </section></div>
        </div></div>
      `);
        for (const width of [180, 260, 400]) {
          await page.locator(".sidebar").evaluate((el, width) => {
            (el as HTMLElement).style.width = `${width}px`;
          }, width);
          for (const phase of [null, "enter", "leave"]) {
            await page.locator(".ws-presence").evaluateAll((els, phase) => {
              for (const el of els) {
                if (phase) el.setAttribute("data-presence", phase);
                else el.removeAttribute("data-presence");
              }
            }, phase);
            const layout = await page.evaluate(() => {
              const sidebar = document.querySelector(".sidebar")!;
              const row = document.querySelector(".ws-row")!;
              return {
                sidebarWidth: sidebar.clientWidth,
                scrollWidth: sidebar.scrollWidth,
                rowWidth: row.getBoundingClientRect().width,
                lines: [...document.querySelectorAll(".truncate")].map(
                  (el) => ({
                    clipped: el.scrollWidth > el.clientWidth,
                    overflow: getComputedStyle(el).textOverflow,
                  }),
                ),
              };
            });
            expect(layout.scrollWidth).toBe(layout.sidebarWidth);
            expect(layout.rowWidth).toBeLessThanOrEqual(width);
            expect(layout.lines).toEqual([
              { clipped: true, overflow: "ellipsis" },
              { clipped: true, overflow: "ellipsis" },
            ]);
          }
        }
      },
    );

    browserTest(
      "fades rows below Up Next without moving the card or blocking the list",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`<style>${styles}
          * { box-sizing: border-box; }
          body { margin: 0; }
          .scroller { width: 260px; height: 140px; overflow: auto; --sidebar: #0a0a0a; --background: #0a0a0a; background: #0a0a0a; color: white; }
          .ws-list { display: flex; flex-direction: column; padding: 4px 8px 12px; --ws-list-pad-top: 4px; }
          .ws-needs { height: 60px; margin-right: 8px; margin-left: 8px; padding: 0; }
          .heading { height: 13px; margin: 8px 0 0; }
          .row { height: 20px; flex: 0 0 20px; }
        </style>
        <div class="scroller"><div class="ws-list">
          <div class="ws-presence ws-up-next-sticky"><div><section class="ws-needs"></section></div></div>
          <h2 class="heading">Workstreams</h2>
          ${'<div class="row">Thread</div>'.repeat(10)}
        </div></div>`);

        const geometry = await page.evaluate(() => {
          const sticky = document.querySelector(".ws-up-next-sticky")!;
          const card = sticky.querySelector(".ws-needs")!;
          const heading = document.querySelector(".heading")!;
          const fade = getComputedStyle(sticky, "::after");
          return {
            card: card.getBoundingClientRect().toJSON(),
            sticky: sticky.getBoundingClientRect().toJSON(),
            heading: heading.getBoundingClientRect().toJSON(),
            fade: {
              top: Number.parseFloat(fade.top),
              height: Number.parseFloat(fade.height),
              pointerEvents: fade.pointerEvents,
              backgroundImage: fade.backgroundImage,
            },
          };
        });
        expect(geometry.card.top).toBe(4);
        expect(geometry.sticky.bottom).toBe(geometry.card.bottom + 10);
        expect(geometry.heading.top).toBe(geometry.sticky.bottom + 8);
        expect(geometry.fade).toEqual({
          top: geometry.card.bottom - geometry.sticky.top,
          height: geometry.heading.top - geometry.card.bottom,
          pointerEvents: "none",
          backgroundImage: geometry.fade.backgroundImage,
        });
        expect(geometry.fade.backgroundImage).toContain("linear-gradient");

        await page.locator(".scroller").evaluate((el) => {
          el.scrollTop = 24;
        });
        const scrolled = await page.evaluate(() => {
          const sticky = document.querySelector(".ws-up-next-sticky")!;
          const card = sticky.querySelector(".ws-needs")!;
          const hit = document.elementFromPoint(20, 78);
          return {
            cardTop: card.getBoundingClientRect().top,
            hitIsSticky: hit?.closest(".ws-up-next-sticky") != null,
          };
        });
        expect(scrolled).toEqual({ cardTop: 4, hitIsSticky: false });
      },
    );

    browserTest(
      "slides a hovered row under the Up Next plate",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`<style>${styles}
          * { box-sizing: border-box; }
          body { margin: 0; }
          .scroller { width: 260px; height: 200px; overflow: auto; --sidebar: #0a0a0a; --background: #0a0a0a; background: #0a0a0a; color: white; }
          .ws-list { display: flex; flex-direction: column; padding: 4px 8px 12px; --ws-list-pad-top: 4px; }
          .ws-needs { height: 60px; margin-right: 8px; margin-left: 8px; padding: 0; }
          .heading { height: 13px; margin: 8px 0 0; }
          .ws-row { position: relative; height: 20px; flex: 0 0 20px; }
        </style>
        <div class="scroller"><div class="ws-list">
          <div class="ws-presence ws-up-next-sticky"><div><section class="ws-needs"></section></div></div>
          <h2 class="heading">Workstreams</h2>
          ${'<div class="ws-row">Thread</div>'.repeat(20)}
        </div></div>`);
        // The plate ends at 74px and the first row starts at 95px, so this
        // scroll leaves the first row straddling the plate's edge, 64px to
        // 84px. The pointer rests on the row's uncovered part.
        await page.locator(".scroller").evaluate((el) => {
          el.scrollTop = 31;
        });
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(done)),
        );
        await page.mouse.move(20, 80);
        const hits = await page.evaluate(() => {
          const row = document.querySelector(".ws-row")!;
          const covered = document.elementFromPoint(20, 68);
          return {
            rowTop: row.getBoundingClientRect().top,
            // The hover rule lifts the row (see the fill test above).
            rowZ: getComputedStyle(row).zIndex,
            coveredIsSticky: covered?.closest(".ws-up-next-sticky") != null,
          };
        });
        expect(hits).toEqual({
          rowTop: 64,
          rowZ: "1",
          coveredIsSticky: true,
        });
      },
    );

    browserTest(
      "keeps high z-index thread row metadata under the Up Next plate",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`<style>${styles}
          * { box-sizing: border-box; }
          body { margin: 0; }
          .scroller { width: 260px; height: 200px; overflow: auto; --sidebar: #0a0a0a; --background: #0a0a0a; background: #0a0a0a; color: white; }
          .ws-list { display: flex; flex-direction: column; padding: 4px 8px 12px; --ws-list-pad-top: 4px; }
          .ws-needs { height: 60px; margin-right: 8px; margin-left: 8px; padding: 0; }
          .heading { height: 13px; margin: 8px 0 0; }
          .ws-row { position: relative; display: flex; justify-content: space-between; align-items: center; height: 20px; flex: 0 0 20px; }
          .row-link { position: absolute; inset: 0; }
          .ws-row-details { position: relative; display: flex; align-items: center; pointer-events: none; }
          /* Matches BB's experimental_ThreadRowMetadata, which renders at z-[31]. */
          [data-thread-row-metadata] { position: relative; z-index: 31; pointer-events: auto; }
        </style>
        <div class="scroller"><div class="ws-list">
          <div class="ws-presence ws-up-next-sticky"><div><section class="ws-needs"></section></div></div>
          <h2 class="heading">Workstreams</h2>
          ${'<div class="ws-row"><a class="row-link" href="#"></a><span>Thread</span><span class="ws-row-details"><span data-thread-row-metadata data-has-items>#42</span></span></div>'.repeat(20)}
        </div></div>`);
        // Scroll so the first row sits completely underneath the Up Next card
        // while a lower row remains visible below the plate.
        await page.locator(".scroller").evaluate((el) => {
          el.scrollTop = 60;
        });
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(done)),
        );
        const result = await page.evaluate(() => {
          const badges = [
            ...document.querySelectorAll("[data-thread-row-metadata]"),
          ];
          const coveredRect = badges[0]!.getBoundingClientRect();
          const coveredHit = document.elementFromPoint(
            coveredRect.left + coveredRect.width / 2,
            coveredRect.top + coveredRect.height / 2,
          );
          const visibleRect = badges[4]!.getBoundingClientRect();
          const visibleHit = document.elementFromPoint(
            visibleRect.left + visibleRect.width / 2,
            visibleRect.top + visibleRect.height / 2,
          );
          return {
            coveredTop: coveredRect.top,
            coveredBottom: coveredRect.bottom,
            coveredHitIsSticky:
              coveredHit?.closest(".ws-up-next-sticky") != null,
            coveredHitIsMetadata:
              coveredHit?.closest("[data-thread-row-metadata]") != null,
            visibleTop: visibleRect.top,
            visibleHitIsMetadata:
              visibleHit?.closest("[data-thread-row-metadata]") != null,
          };
        });
        expect(result.coveredTop).toBeGreaterThanOrEqual(4);
        expect(result.coveredBottom).toBeLessThanOrEqual(64);
        expect(result.coveredHitIsSticky).toBe(true);
        expect(result.coveredHitIsMetadata).toBe(false);
        expect(result.visibleTop).toBeGreaterThan(74);
        expect(result.visibleHitIsMetadata).toBe(true);
      },
    );

    browserTest(
      "caps an expanded Up Next card with internal scrolling, pinned Show less, and visible workstreams below",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`<style>${styles}
          * { box-sizing: border-box; }
          body { margin: 0; }
          ul { margin: 0; padding: 0; list-style: none; }
          .scroller { width: 280px; height: 400px; overflow-y: auto; --sidebar: #0a0a0a; --background: #0a0a0a; --foreground: #fafafa; --ws-needs-input-band: #e2b659; background: #0a0a0a; color: white; }
          .ws-list { display: flex; flex-direction: column; padding: 4px 8px 12px; --ws-list-pad-top: 4px; --ws-up-next-max-height: 246px; }
          .ws-needs { display: flex; flex-direction: column; margin: 0 8px; padding: 6px 4px 4px; }
          .head { flex-shrink: 0; height: 22px; }
          .body-wrap { position: relative; display: flex; min-height: 0; flex: 1; flex-direction: column; }
          .ws-band-scroll { min-height: 0; flex: 1; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
          .up-next-row { height: 48px; }
          .ws-band-footer { flex-shrink: 0; }
          .show-less { display: block; width: 100%; height: 22px; border: 0; background: transparent; color: #e2b659; text-align: left; }
          .heading { height: 18px; margin: 8px 0 4px; }
          .workstream-row { height: 28px; flex: 0 0 28px; }
        </style>
        <div class="scroller"><div class="ws-list">
          <div class="ws-collapse ws-up-next-sticky">
            <div>
              <section class="ws-needs">
                <div class="head">Up Next</div>
                <div class="body-wrap">
                  <div class="ws-band-scroll">
                    <ul>
                      ${Array.from({ length: 14 }, (_, i) => `<li class="up-next-row" data-up-next="${i}">Up Next ${i}</li>`).join("")}
                    </ul>
                  </div>
                </div>
                <div class="ws-band-footer" data-overflowing="">
                  <button type="button" class="show-less">Show less</button>
                </div>
              </section>
            </div>
          </div>
          <h2 class="heading">Workstreams</h2>
          ${Array.from({ length: 16 }, (_, i) => `<div class="workstream-row" data-ws-row="${i}">Workstream ${i}</div>`).join("")}
        </div></div>`);

        const initial = await page.evaluate(() => {
          const scroller = document.querySelector(".scroller")!;
          const card = document.querySelector(".ws-needs")!;
          const bandScroll = document.querySelector(".ws-band-scroll")!;
          const showLess = document.querySelector(".show-less")!;
          const wsRow0 = document.querySelector('[data-ws-row="0"]')!;
          const scrollerRect = scroller.getBoundingClientRect();
          const cardRect = card.getBoundingClientRect();
          const showLessRect = showLess.getBoundingClientRect();
          const wsRow0Rect = wsRow0.getBoundingClientRect();
          const showLessHit = document.elementFromPoint(
            showLessRect.left + 20,
            showLessRect.top + showLessRect.height / 2,
          );
          const wsRow0Hit = document.elementFromPoint(
            wsRow0Rect.left + 20,
            wsRow0Rect.top + wsRow0Rect.height / 2,
          );
          return {
            cardHeight: cardRect.height,
            bandScrollable: bandScroll.scrollHeight > bandScroll.clientHeight,
            showLessInView:
              showLessRect.top >= scrollerRect.top &&
              showLessRect.bottom <= scrollerRect.bottom,
            showLessClickable: showLessHit === showLess,
            wsRow0InView:
              wsRow0Rect.top >= cardRect.bottom &&
              wsRow0Rect.bottom <= scrollerRect.bottom,
            wsRow0Clickable: wsRow0Hit === wsRow0,
          };
        });
        expect(initial).toEqual({
          cardHeight: 246,
          bandScrollable: true,
          showLessInView: true,
          showLessClickable: true,
          wsRow0InView: true,
          wsRow0Clickable: true,
        });

        // Scrolling inside Up Next reaches the last Up Next row while keeping
        // the header and Show less pinned inside the card.
        const afterInnerScroll = await page.evaluate(() => {
          const bandScroll = document.querySelector(".ws-band-scroll")!;
          bandScroll.scrollTop = bandScroll.scrollHeight;
          const headRect = document
            .querySelector(".head")!
            .getBoundingClientRect();
          const showLessRect = document
            .querySelector(".show-less")!
            .getBoundingClientRect();
          const lastRowRect = document
            .querySelector('[data-up-next="13"]')!
            .getBoundingClientRect();
          const bandRect = bandScroll.getBoundingClientRect();
          return {
            headTop: headRect.top,
            showLessBottom: showLessRect.bottom,
            lastRowVisibleInBand:
              lastRowRect.top >= bandRect.top &&
              lastRowRect.bottom <= bandRect.bottom + 1,
          };
        });
        expect(afterInnerScroll.lastRowVisibleInBand).toBe(true);
        expect(afterInnerScroll.showLessBottom).toBeLessThanOrEqual(250);

        // Scrolling the outer sidebar reveals lower workstreams while Up Next
        // stays pinned above them.
        const afterOuterScroll = await page.evaluate(() => {
          const scroller = document.querySelector(".scroller")!;
          scroller.scrollTop = scroller.scrollHeight;
          const cardRect = document
            .querySelector(".ws-needs")!
            .getBoundingClientRect();
          const lastWs = document.querySelector('[data-ws-row="15"]')!;
          const lastWsRect = lastWs.getBoundingClientRect();
          const scrollerRect = scroller.getBoundingClientRect();
          const lastWsHit = document.elementFromPoint(
            lastWsRect.left + 20,
            lastWsRect.top + lastWsRect.height / 2,
          );
          return {
            cardTop: cardRect.top,
            lastWsInView:
              lastWsRect.top >= cardRect.bottom &&
              lastWsRect.bottom <= scrollerRect.bottom,
            lastWsClickable: lastWsHit === lastWs,
          };
        });
        expect(afterOuterScroll).toEqual({
          cardTop: 4,
          lastWsInView: true,
          lastWsClickable: true,
        });
      },
    );

    browserTest(
      "unsticks the Up Next plate when data-sticky-plate-disabled is set on a very short viewport",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setContent(`<style>${styles}
          * { box-sizing: border-box; }
          body { margin: 0; }
          .scroller { width: 260px; height: 180px; overflow-y: auto; --sidebar: #0a0a0a; --background: #0a0a0a; background: #0a0a0a; color: white; }
          .ws-list { display: flex; flex-direction: column; padding: 4px 8px 12px; --ws-list-pad-top: 4px; }
          .ws-needs { height: 220px; margin: 0 8px; }
          .row { height: 24px; flex: 0 0 24px; }
        </style>
        <div class="scroller"><div class="ws-list" data-sticky-plate-disabled="">
          <div class="ws-collapse ws-up-next-sticky"><div><section class="ws-needs">Up Next</section></div></div>
          ${Array.from({ length: 8 }, (_, i) => `<div class="row" data-row="${i}">Thread ${i}</div>`).join("")}
        </div></div>`);

        const result = await page.evaluate(() => {
          const sticky = document.querySelector(".ws-up-next-sticky")!;
          const scroller = document.querySelector(".scroller")!;
          scroller.scrollTop = 200;
          const cardTop = document
            .querySelector(".ws-needs")!
            .getBoundingClientRect().top;
          const row0 = document.querySelector('[data-row="0"]')!;
          const row0Rect = row0.getBoundingClientRect();
          const hit = document.elementFromPoint(
            row0Rect.left + 20,
            row0Rect.top + row0Rect.height / 2,
          );
          return {
            position: getComputedStyle(sticky).position,
            fadeDisplay: getComputedStyle(sticky, "::after").display,
            scrolledCardAboveView: cardTop < 0,
            row0Clickable: hit === row0,
          };
        });
        expect(result).toEqual({
          position: "static",
          fadeDisplay: "none",
          scrolledCardAboveView: true,
          row0Clickable: true,
        });
      },
    );
  },
);
