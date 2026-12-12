import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { browserTest, browserUnavailable } from "./browser-fixture.ts";

const styles = readFileSync(
  new URL("../../src/app/styles.css", import.meta.url),
  "utf8",
);

browserTest.skipIf(browserUnavailable)(
  "hides empty metadata, keeps populated details visible, and reveals actions on hover, focus, and open menus",
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setContent(`<style>${styles}
      :root { --spacing: .25rem; }
      .ws-row { position: relative; display: flex; gap: 6px; height: 24px; }
      .ws-row-details { display: flex; align-items: center; pointer-events: none; }
      [data-thread-row-metadata] { display: none; }
      [data-thread-row-metadata][data-has-items] { display: flex; pointer-events: auto; }
      .ws-row-hover-action { width: 24px; max-width: 0; opacity: 0; overflow: hidden; padding: 0; border: 0; }
      .ws-row-actions { display: flex; margin-left: -6px; }
      .ws-edit-hint { opacity: 0; }
    </style>
      <button>Before</button>
      <div class="ws-row group/row" data-has-actions="">
        <span class="ws-row-compact-overlay"><span class="ws-row-aside ws-row-actions"><button class="ws-row-hover-action">Menu</button></span></span>
        <span class="ws-row-aside ws-row-details"><span data-thread-row-metadata><span role="img" aria-label="Pull request #42">#42</span></span></span>
      </div>
      <div class="header group/row">
        <span class="ws-row-actions"><button class="ws-row-hover-action">Header action</button></span>
      </div>
      <div class="group/replies"><button>Reply</button><span class="ws-edit-hint">Edit</span></div>`);
    const action = page.getByRole("button", { name: "Menu" });
    const headerAction = page.getByRole("button", { name: "Header action" });
    const details = page.locator(".ws-row-details");
    const metadata = details.locator("[data-thread-row-metadata]");
    expect(await details.isVisible()).toBe(false);
    await metadata.evaluate((node) => node.setAttribute("data-has-items", ""));
    expect(await details.isVisible()).toBe(true);
    expect(
      await details.getByRole("img", { name: "Pull request #42" }).isVisible(),
    ).toBe(true);
    expect(
      await details.evaluate((node) => node.getBoundingClientRect().height),
    ).toBe(24);
    const row = (await page.locator(".ws-row").boundingBox())!;
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    // Compact row actions float beside populated details rather than hiding them.
    expect(await details.isVisible()).toBe(true);
    expect(
      await page
        .locator(".ws-row .ws-row-actions")
        .evaluate((node) => getComputedStyle(node).opacity),
    ).toBe("1");
    await page.mouse.move(0, 0);
    await page.getByRole("button", { name: "Before" }).focus();
    await page.keyboard.press("Tab");
    expect(
      await page
        .locator(".ws-row .ws-row-actions")
        .evaluate((node) => getComputedStyle(node).opacity),
    ).toBe("1");
    expect(await details.isVisible()).toBe(true);
    await action.evaluate((node) => node.setAttribute("data-state", "open"));
    await page.getByRole("button", { name: "Before" }).focus();
    expect(
      await page
        .locator(".ws-row .ws-row-actions")
        .evaluate((node) => getComputedStyle(node).opacity),
    ).toBe("1");
    expect(await details.isVisible()).toBe(true);
    await action.evaluate((node) => node.removeAttribute("data-state"));

    // In-flow header actions still expand on keyboard focus and open menus.
    const headerSnapshot = () =>
      headerAction.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        width: node.getBoundingClientRect().width,
      }));
    expect(await headerSnapshot()).toEqual({ opacity: "0", width: 0 });
    await headerAction.focus();
    expect(await headerSnapshot()).toEqual({ opacity: "1", width: 24 });
    expect(
      await page
        .locator(".header .ws-row-actions")
        .evaluate((node) => getComputedStyle(node).marginLeft),
    ).toBe("0px");
    await headerAction.evaluate((node) =>
      node.setAttribute("data-state", "open"),
    );
    await page.getByRole("button", { name: "Before" }).focus();
    expect(await headerSnapshot()).toEqual({ opacity: "1", width: 24 });
    await headerAction.evaluate((node) => node.removeAttribute("data-state"));
    expect(await headerSnapshot()).toEqual({ opacity: "0", width: 0 });

    await page.getByRole("button", { name: "Reply", exact: true }).focus();
    expect(
      await page
        .locator(".ws-edit-hint")
        .evaluate((node) => getComputedStyle(node).opacity),
    ).toBe("1");
  },
);

browserTest.skipIf(browserUnavailable)(
  "hits the disclosure button inside a pointer-events-none multiline title line instead of the row link",
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setContent(`<style>${styles}
      .relative { position: relative; }
      .absolute { position: absolute; }
      .inset-0 { inset: 0; }
      .inset-y-0 { top: 0; bottom: 0; }
      .-inset-x-\\[3px\\] { left: -3px; right: -3px; }
      .flex { display: flex; }
      .flex-col { flex-direction: column; }
      .items-center { align-items: center; }
      .justify-center { justify-content: center; }
      .pointer-events-none { pointer-events: none; }
      .ws-row { width: 240px; padding: 6px 8px; }
      .ws-row-title-line { height: 19px; gap: 6px; }
    </style>
      <div class="ws-row relative flex flex-col" data-multiline="">
        <a id="multi-link" href="#multi" class="absolute inset-0"></a>
        <div class="ws-row-title-line pointer-events-none relative flex items-center">
          <span class="ws-status-slot ws-has-disclosure" style="--ws-slot-width: 14px;">
            <span class="ws-dot ws-dot-complete"></span>
            <button id="multi-disclosure" type="button" aria-label="Hide child threads" class="ws-disclosure absolute inset-y-0 -inset-x-[3px] flex items-center justify-center">v</button>
          </span>
          <span>Parent thread</span>
        </div>
      </div>
      <div class="ws-row relative flex items-center" style="height: 24px;">
        <a id="compact-link" href="#compact" class="absolute inset-0"></a>
        <span class="ws-status-slot" style="--ws-slot-width: 14px;">
          <span id="compact-dot" class="ws-dot ws-dot-complete"></span>
        </span>
        <span>Leaf thread</span>
      </div>
      <script>
        window.__clicks = [];
        for (const id of ["multi-link", "multi-disclosure", "compact-link"]) {
          document.getElementById(id).addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.__clicks.push(id);
          });
        }
      </script>`);

    // Real pointer click (no force) on the disclosure button inside a
    // pointer-events-none multiline title line must hit the button, not <a>.
    const disclosure = page.locator("#multi-disclosure");
    expect(
      await disclosure.evaluate((node) => getComputedStyle(node).pointerEvents),
    ).toBe("auto");
    const box = (await disclosure.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    expect(
      await disclosure.evaluate((node) => getComputedStyle(node).opacity),
    ).toBe("1");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    // Clicking a non-disclosure status dot in a compact row passes through to <a>.
    const dotBox = (await page.locator("#compact-dot").boundingBox())!;
    await page.mouse.click(
      dotBox.x + dotBox.width / 2,
      dotBox.y + dotBox.height / 2,
    );

    expect(
      await page.evaluate(
        () => (window as unknown as { __clicks: string[] }).__clicks,
      ),
    ).toEqual(["multi-disclosure", "compact-link"]);
  },
);
