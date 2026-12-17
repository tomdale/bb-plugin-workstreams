import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { browserTest, browserUnavailable } from "./browser-fixture.ts";

const styles = readFileSync(
  new URL("../../src/app/composer/composer-crown.css", import.meta.url),
  "utf8",
);

browserTest.skipIf(browserUnavailable)(
  "fuses only the follow-up promptbox and replaces only the thread footer fade",
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setContent(`<style>
      [data-promptbox] { border-radius: 12px; }
      [data-overflow-fade] { transition: opacity 1s; }
      ${styles}
    </style>
      <div data-scroll-footer>
        <div class="relative">
          <div id="footer-fade" data-overflow-fade="above"></div>
          <div class="prompt-area">
            <div data-app-composer>
              <div>
                <div data-ws-composer-crown class="ws-composer-crown"></div>
                <div class="relative">
                  <div id="queue-fade" data-overflow-fade="above"></div>
                  <form id="queue-editor" data-promptbox></form>
                </div>
              </div>
              <div data-follow-up-composer-anchor>
                <form id="follow-up" data-promptbox></form>
              </div>
            </div>
          </div>
        </div>
      </div>`);
    const radius = (id: string) =>
      page
        .locator(id)
        .evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    expect(await radius("#follow-up")).toBe("0px");
    expect(await radius("#queue-editor")).toBe("12px");
    const fade = (id: string) =>
      page.locator(id).evaluate((el) => {
        const style = getComputedStyle(el);
        return { opacity: style.opacity, duration: style.transitionDuration };
      });
    expect(await fade("#footer-fade")).toEqual({
      opacity: "0",
      duration: "0s",
    });
    expect(await fade("#queue-fade")).toEqual({ opacity: "1", duration: "1s" });
  },
);
