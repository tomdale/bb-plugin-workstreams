import { readFileSync } from "node:fs";
import { describe, expect } from "vitest";
import { browserTest, browserUnavailable } from "./browser-fixture.ts";

const styles = readFileSync(
  new URL("../../src/app/home/home.css", import.meta.url),
  "utf8",
);

describe.skipIf(browserUnavailable)(
  "Home browser layout",
  { timeout: 30_000 },
  () => {
    browserTest(
      "uses the space above Up Next instead of BB's Recent-list spacer",
      async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.setContent(`<style>
          html, body { margin: 0; height: 100%; }
          .region { position: relative; height: 844px; }
          .viewport { position: absolute; inset: 314px 0 0; overflow-y: auto; }
          .content { display: flex; min-height: 100%; flex-direction: column; justify-content: flex-end; }
          .composer { position: absolute; inset: auto 0 0; height: 188px; }
        </style><style>${styles}</style>
        <div class="region">
          <div class="viewport" data-testid="root-compose-compact-scroll-viewport">
            <div class="content" data-testid="root-compose-compact-scroll-content">
              <div data-testid="root-compose-compact-leading-spacer" style="height: 314px"></div>
              <div>
                <div data-root-compose-mobile-recents style="height: 240px"></div>
                <div data-testid="plugin-homepage-sections">
                  <section>
                    <h2>Workstreams</h2>
                    <div data-bb-plugin-root>
                      <div class="ws-home" data-ws-home="takeover">
                        <section class="ws-home-up-next ws-needs" style="height: 360px"></section>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
              <div data-testid="root-compose-compact-bottom-spacer" style="height: 188px"></div>
            </div>
          </div>
          <div class="composer" data-testid="root-compose-compact-composer"></div>
        </div>`);

        const geometry = await page.evaluate(() => {
          const rect = (testId: string) =>
            document
              .querySelector<HTMLElement>(`[data-testid="${testId}"]`)!
              .getBoundingClientRect();
          const viewport = document.querySelector<HTMLElement>(
            '[data-testid="root-compose-compact-scroll-viewport"]',
          )!;
          const home = document.querySelector<HTMLElement>(".ws-home")!;
          return {
            leadingSpacerDisplay: getComputedStyle(
              document.querySelector<HTMLElement>(
                '[data-testid="root-compose-compact-leading-spacer"]',
              )!,
            ).display,
            homeTop: home.getBoundingClientRect().top,
            upNextBottom: document
              .querySelector<HTMLElement>(".ws-home-up-next")!
              .getBoundingClientRect().bottom,
            composerTop: rect("root-compose-compact-composer").top,
            overflow: viewport.scrollHeight - viewport.clientHeight,
          };
        });

        expect(geometry.leadingSpacerDisplay).toBe("none");
        expect(geometry.homeTop).toBe(56);
        expect(geometry.upNextBottom).toBeLessThan(geometry.composerTop);
        expect(geometry.overflow).toBe(0);
      },
    );

    browserTest(
      "keeps high z-index row descendants under sticky group headers",
      async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 320 });
        await page.setContent(`<style>
          html, body { margin: 0; }
          .scroller { width: 390px; height: 240px; overflow-y: auto; --background: #0a0a0a; --foreground: #fff; --border: #222; background: #0a0a0a; color: #fff; }
          [data-thread-row-metadata] { position: relative; z-index: 31; pointer-events: auto; }
        </style><style>${styles}</style>
        <div class="scroller">
          <div class="ws-home">
            <section class="ws-home-group">
              <h3 class="ws-home-group-head"><button type="button">Workstream</button></h3>
              <ul class="ws-home-rows">
                ${'<li class="ws-home-row"><a class="ws-home-link" href="#"><span>Thread</span><span data-thread-row-metadata>#42</span></a></li>'.repeat(8)}
              </ul>
            </section>
          </div>
        </div>`);

        await page.locator(".scroller").evaluate((el) => {
          el.scrollTop = 56;
        });
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(done)),
        );

        const result = await page.evaluate(() => {
          const head = document.querySelector(".ws-home-group-head")!;
          const headRect = head.getBoundingClientRect();
          const badges = [
            ...document.querySelectorAll("[data-thread-row-metadata]"),
          ];
          const coveredRect = badges[0]!.getBoundingClientRect();
          const coveredHit = document.elementFromPoint(
            coveredRect.left + coveredRect.width / 2,
            coveredRect.top + coveredRect.height / 2,
          );
          const visibleRect = badges[2]!.getBoundingClientRect();
          const visibleHit = document.elementFromPoint(
            visibleRect.left + visibleRect.width / 2,
            visibleRect.top + visibleRect.height / 2,
          );
          return {
            headTop: headRect.top,
            headBottom: headRect.bottom,
            coveredTop: coveredRect.top,
            coveredBottom: coveredRect.bottom,
            coveredHitIsHead:
              coveredHit?.closest(".ws-home-group-head") != null,
            coveredHitIsMetadata:
              coveredHit?.closest("[data-thread-row-metadata]") != null,
            visibleTop: visibleRect.top,
            visibleHitIsMetadata:
              visibleHit?.closest("[data-thread-row-metadata]") != null,
          };
        });

        expect(result.coveredTop).toBeGreaterThanOrEqual(result.headTop);
        expect(result.coveredBottom).toBeLessThanOrEqual(result.headBottom);
        expect(result.coveredHitIsHead).toBe(true);
        expect(result.coveredHitIsMetadata).toBe(false);
        expect(result.visibleTop).toBeGreaterThan(result.headBottom);
        expect(result.visibleHitIsMetadata).toBe(true);
      },
    );
  },
);
