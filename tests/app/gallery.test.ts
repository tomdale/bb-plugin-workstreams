import { describe, expect, vi } from "vitest";
import { browserTest, browserUnavailable } from "./browser-fixture.ts";
import { galleryServer } from "./gallery-fixture.ts";

vi.setConfig({ maxConcurrency: 5 });

describe.skipIf(browserUnavailable)("gallery specimens", () => {
  const server = galleryServer();
  browserTest.concurrent(
    "navigates real specimens, filters pages, and shows source",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(server.url);
      await page
        .getByRole("heading", { name: "Introduction", exact: true })
        .waitFor();
      await page
        .getByRole("navigation", { name: "Design system" })
        .getByRole("link", { name: "Recap card", exact: true })
        .click();
      await page
        .getByRole("heading", { name: "Recap card", exact: true })
        .waitFor();
      expect(new URL(page.url()).hash).toBe("#recap-card");
      await page.getByText("View source", { exact: true }).click();
      expect(
        await page.getByLabel("Example source code").textContent(),
      ).toContain("RecapCardPreview");
      await page.getByLabel("Search pages").fill("question form");
      const navigation = page.getByRole("navigation", {
        name: "Design system",
      });
      expect(await navigation.getByRole("link").allTextContents()).toEqual([
        "Question form",
      ]);
      await navigation.getByRole("link", { name: "Question form" }).click();
      await page
        .getByRole("heading", { name: "Question form", exact: true })
        .waitFor();
      await page.goBack();
      await page
        .getByRole("heading", { name: "Recap card", exact: true })
        .waitFor();
      await page.goto(`${server.url}#not-a-page`);
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      await page.getByRole("link", { name: "Back to introduction" }).click();
      await page
        .getByRole("heading", { name: "Introduction", exact: true })
        .waitFor();
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "documents each primitive with its variants side by side",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const pages: Record<string, string[]> = {
        "status-dot": ["State tones", "Sizes", "Workstream and hollow"],
        "count-pill": ["Compact", "Roomy", "Mono", "Wide count"],
        "key-chip": ["Default", "Bright", "Inline", "Quiet", "Inverse"],
        "section-heading": [
          "Title only",
          "With a count",
          "With an action",
          "Card title",
          "Eyebrow and card title",
        ],
        "menu-classes": ["Items", "Wider surface"],
        badge: ["Tones", "Sizes", "Beside a title"],
        callout: [
          "Title and description",
          "Tones",
          "With actions",
          "With an icon",
          "Compact",
          "Body content",
        ],
        "copy-button": [
          "Ghost",
          "Outline",
          "Custom labels",
          "Icon only",
          "Disabled",
        ],
        "empty-state": [
          "Centered",
          "Inline",
          "Dashed",
          "With a description and action",
          "Centered with an action",
        ],
        "loading-state": ["Inline", "Centered", "Custom label"],
        "floating-restore-pill": [
          "Bottom right",
          "Tones",
          "Labels",
          "Announced error",
        ],
        "header-action-button": [
          "Default",
          "Active",
          "Header actions",
          "Split button",
          "With a label",
        ],
        "inline-error": ["Inline", "Boxed", "Sizes"],
        "time-hint": ["Relative time", "Hint side", "In a list"],
        diffstat: [
          "Additions and deletions",
          "One side",
          "Zero counts",
          "Wide counts",
        ],
        "file-change-badge": ["Change kinds", "In a file list"],
        switch: ["Default", "Sizes", "Tones", "Inline labeled", "Disabled"],
        "segmented-control": [
          "Pill radiogroup",
          "Variants",
          "With counts",
          "Full width",
        ],
        "radio-card-group": [
          "Visual cards",
          "Color swatches",
          "Titled rows",
          "Neutral radio group",
        ],
        "action-button": [
          "Action button variants",
          "Sizes",
          "Icon buttons",
          "Text button",
        ],
        "combobox-picker": [
          "Searchable picker",
          "Choice dropdown without search",
          "Disabled",
        ],
        "search-input": [
          "Default with shortcut hint",
          "With query and clear",
          "Loading",
          "Small size",
          "Bare variant",
        ],
        "underline-tabs": [
          "Default page tabs with divider and badge",
          "Recessed card tabs",
        ],
        "pagination-controls": [
          "Paired show more and show less",
          "Collapsed",
          "Expanded only",
          "Home toggle",
        ],
        stepper: [
          "Boxed stepper",
          "Sizes",
          "With prefix and unit",
          "Ghost variant",
          "Disabled",
        ],
        "field-layout": [
          "Field group and rows",
          "Compact rows with accessory",
          "Field disclosure",
          "Form field",
        ],
        "hover-popover": [
          "Hover or focus trigger",
          "With footer rail",
          "Placement sides",
        ],
        chip: [
          "Inline chips with semantic tones",
          "Bar variant",
          "Truncated inline",
        ],
        "expandable-list-row": [
          "Expandable diagnostic list",
          "With trailing actions",
        ],
        "json-disclosure": ["Collapsed by default", "Initially open"],
        drawer: ["Slide-over drawer", "Widths md, lg, and xl"],
        "menu-trigger": ["Sizes xs and sm", "Inside a dropdown menu"],
        "meter-bar": ["Progress toward a cap", "Tones", "Threshold tick"],
        "code-frame": [
          "Framed patch with copy and diffstat",
          "Plain code without header",
        ],
        "file-diff-row": [
          "Changed file summary rows",
          "With leading and trailing slots",
        ],
      };
      for (const [id, variants] of Object.entries(pages)) {
        await page.goto(`${server.url}#${id}`);
        for (const name of variants)
          await page.getByRole("group", { name, exact: true }).waitFor();
      }
      await page.goto(`${server.url}#status-dot`);
      const compact = page.getByRole("group", { name: "Sizes" });
      const widths = await compact
        .locator("span[aria-hidden=true]")
        .evaluateAll((dots) =>
          dots.map((dot) => Math.round(dot.getBoundingClientRect().width)),
        );
      expect(widths).toEqual([6, 7, 8]);
      await page.goto(`${server.url}#count-pill`);
      const roomy = await page
        .getByRole("group", { name: "Roomy" })
        .getByText("2", { exact: true })
        .evaluate((pill) => {
          const style = getComputedStyle(pill);
          return [
            style.paddingLeft,
            style.fontSize,
            style.fontWeight,
            style.lineHeight,
            style.borderRadius,
          ];
        });
      expect(roomy.slice(0, 4)).toEqual(["8px", "12px", "500", "22px"]);
      expect(parseFloat(roomy[4]!)).toBeGreaterThan(100);
      await page.goto(`${server.url}#menu-classes`);
      expect(
        await page
          .getByRole("menu", { name: "Menu, width 48" })
          .getByRole("menuitem")
          .count(),
      ).toBe(4);
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "Wave 2 primitives respond to clicks, typing, and keys",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      await page.goto(`${server.url}#switch`);
      const toggle = page.getByRole("switch", {
        name: "Auto-archive finished threads",
      });
      await toggle.waitFor();
      expect(await toggle.getAttribute("aria-checked")).toBe("true");
      await toggle.click();
      expect(await toggle.getAttribute("aria-checked")).toBe("false");
      expect(
        await page.getByRole("switch", { name: "Locked on" }).isDisabled(),
      ).toBe(true);

      await page.goto(`${server.url}#segmented-control`);
      const sort = page.getByRole("radiogroup", {
        name: "Sort threads",
        exact: true,
      });
      await sort.getByRole("radio", { name: "Recent" }).waitFor();
      await sort.getByRole("radio", { name: "Name" }).click();
      expect(
        await sort
          .getByRole("radio", { name: "Name" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(
        await sort
          .getByRole("radio", { name: "Recent" })
          .getAttribute("aria-checked"),
      ).toBe("false");
      await sort.getByRole("radio", { name: "Name" }).press("ArrowRight");
      expect(
        await sort
          .getByRole("radio", { name: "Status" })
          .getAttribute("aria-checked"),
      ).toBe("true");

      await page.goto(`${server.url}#underline-tabs`);
      const pages = page.getByRole("tablist", { name: "Workstream pages" });
      await pages.getByRole("tab", { name: "Threads" }).waitFor();
      expect(
        await pages
          .getByRole("tab", { name: "Threads" })
          .getAttribute("aria-selected"),
      ).toBe("true");
      await pages.getByRole("tab", { name: /^Activity/ }).click();
      expect(
        await pages
          .getByRole("tab", { name: /^Activity/ })
          .getAttribute("aria-selected"),
      ).toBe("true");
      await pages.getByRole("tab", { name: /^Activity/ }).press("End");
      expect(
        await pages
          .getByRole("tab", { name: "Debug" })
          .getAttribute("aria-selected"),
      ).toBe("true");

      await page.goto(`${server.url}#combobox-picker`);
      const picker = page.getByRole("button", {
        name: "Workstream",
        exact: true,
      });
      await picker.waitFor();
      expect(await picker.textContent()).toBe("Design system");
      await picker.click();
      await page
        .getByRole("textbox", { name: "Search Workstream" })
        .fill("bil");
      const options = page.getByRole("listbox", { name: "Workstream" });
      expect(await options.getByRole("option").allTextContents()).toEqual([
        "Billing",
      ]);
      await options.getByRole("option", { name: "Billing" }).click();
      await options.waitFor({ state: "detached" });
      expect(await picker.textContent()).toBe("Billing");

      await page.goto(`${server.url}#search-input`);
      const search = page.getByRole("searchbox", {
        name: "Search threads",
        exact: true,
      });
      await search.waitFor();
      await search.fill("release");
      expect(await search.inputValue()).toBe("release");
      await page.getByRole("button", { name: "Clear search" }).first().click();
      expect(await search.inputValue()).toBe("");
      expect(
        await search.evaluate((node) => node === document.activeElement),
      ).toBe(true);

      await page.goto(`${server.url}#stepper`);
      const count = page.getByRole("spinbutton", {
        name: "Visible threads",
        exact: true,
      });
      await count.waitFor();
      expect(await count.getAttribute("aria-valuenow")).toBe("5");
      await page
        .getByRole("button", { name: "Increase Visible threads" })
        .click();
      expect(await count.getAttribute("aria-valuenow")).toBe("6");
      await count.press("Shift+ArrowDown");
      expect(await count.getAttribute("aria-valuenow")).toBe("1");

      await page.goto(`${server.url}#pagination-controls`);
      const list = page.getByRole("group", {
        name: "Paired show more and show less",
        exact: true,
      });
      await list.getByRole("button", { name: "Show 4 more" }).click();
      expect(await list.getByRole("listitem").count()).toBe(8);
      await list.getByRole("button", { name: "Show less" }).click();
      expect(await list.getByRole("listitem").count()).toBe(4);
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "Wave 3 primitives open overlays, rows, and drawers",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      await page.goto(`${server.url}#expandable-list-row`);
      const list = page.getByRole("list", {
        name: "Diagnostic passes",
        exact: true,
      });
      const toggle = list.getByRole("button", { name: "Title pass" });
      await toggle.waitFor();
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");
      await toggle.click();
      expect(await toggle.getAttribute("aria-expanded")).toBe("true");
      await list.getByText("Kept 12 titles unchanged.").waitFor();
      await toggle.click();
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");
      expect(await list.getByText("Kept 12 titles unchanged.").count()).toBe(0);

      await page.goto(`${server.url}#json-disclosure`);
      const json = page.getByRole("group", {
        name: "Collapsed by default",
        exact: true,
      });
      const disclosure = json.getByRole("button", { name: "Raw payload" });
      await disclosure.waitFor();
      expect(await json.getByRole("button", { name: "Copy" }).count()).toBe(0);
      await disclosure.click();
      expect(await disclosure.getAttribute("aria-expanded")).toBe("true");
      const formatted = await json
        .locator("pre[aria-label='Raw payload']")
        .textContent();
      expect(formatted).toContain('  "state": "failed"');
      expect(JSON.parse(formatted!)).toMatchObject({ thread: "thr_abc123" });
      await json.getByRole("button", { name: "Copy" }).waitFor();

      await page.goto(`${server.url}#drawer`);
      const opener = page
        .getByRole("group", { name: "Slide-over drawer", exact: true })
        .getByRole("button", { name: "Open xl drawer" });
      await opener.click();
      const drawer = page.getByRole("dialog", { name: "Thread notes, xl" });
      await drawer.waitFor();
      await drawer.getByRole("button", { name: "Close xl drawer" }).click();
      await drawer.waitFor({ state: "detached" });
      await opener.click();
      await drawer.waitFor();
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });

      await page.goto(`${server.url}#hover-popover`);
      const anchor = page
        .getByRole("group", { name: "Hover or focus trigger", exact: true })
        .getByRole("button", { name: "Release notes" });
      await anchor.waitFor();
      await anchor.focus();
      const tooltip = page.getByRole("tooltip");
      await tooltip.waitFor();
      await tooltip.getByText("Opens after a short delay").waitFor();
      await anchor.press("Escape");
      await tooltip.waitFor({ state: "detached" });

      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "renders every specimen with real tokens and bounded controls",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 1000 });
      for (const id of [
        "colors",
        "typography",
        "layout-system",
        "work-identity",
        "settings",
        "actions-overlays",
        "recap-card",
        "question-form",
        "bb-controls",
      ]) {
        await page.goto(`${server.url}#${id}`);
        await page.locator(".gallery-specimen-content").waitFor();
        await page
          .getByRole("radiogroup", { name: "Preview width" })
          .getByRole("radio", { name: "Phone", exact: true })
          .check();
        const bounds = await page
          .locator("[data-gallery-specimen]")
          .evaluateAll((elements) =>
            elements.map((element) => ({
              width: element.clientWidth,
              scroll: element.scrollWidth,
              token: getComputedStyle(element)
                .getPropertyValue("--ws-blocked-border")
                .trim(),
            })),
          );
        expect(
          bounds.length,
          `${id} has labeled live examples`,
        ).toBeGreaterThan(0);
        for (const bound of bounds) {
          expect(bound.token, `${id} loads Workstreams tokens`).not.toBe("");
          expect(
            bound.width,
            `${id} applies Phone width to live examples`,
          ).toBeLessThanOrEqual(360);
          expect(
            bound.scroll,
            `${id} stays within the Phone preview`,
          ).toBeLessThanOrEqual(bound.width + 1);
        }
        expect(
          await page
            .locator(
              "[data-gallery-specimen] [data-gallery-controls], [data-gallery-specimen] [data-gallery-documentation]",
            )
            .count(),
        ).toBe(0);
        if (id === "typography") {
          expect(
            await page
              .locator(".ws-text-section")
              .evaluate((element) => getComputedStyle(element).fontSize),
          ).toBe("11px");
        }
      }
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "reviews suggestions with ribbons between the two sidebars, keys, Undo, and a compact drop-down",
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#suggestions-review`);
      const group = (name: string) =>
        page.getByRole("group", { name, exact: true });
      const wide = group("Seven suggestions");
      await wide
        .getByRole("button", {
          name: "Split Support Tools into 5 workstreams",
          exact: true,
        })
        .waitFor();
      // The split's five flows are ribbons laid out between the two sidebars.
      const ribbons = wide.getByRole("button", {
        name: /^\d+ threads? to Support Tools › /,
      });
      expect(await ribbons.count()).toBe(5);
      const box = await ribbons.first().boundingBox();
      expect(box!.width).toBeGreaterThan(100);
      expect(box!.height).toBeGreaterThan(4);
      // On desktop, the first flow's moving threads show by default beside the
      // ribbons and switch as each ribbon is hovered.
      const card = wide.getByRole("region", { name: "Moving threads" });
      await card.waitFor();
      const firstText = await card.textContent();
      expect(firstText).toMatch(/\d+ threads/);
      await ribbons.nth(1).hover();
      await expect.poll(() => card.textContent()).not.toBe(firstText);
      await page.mouse.move(0, 0);
      await expect.poll(() => card.textContent()).toBe(firstText);

      // A decision keeps its row's place, with Undo, and the keys step.
      await wide
        .getByRole("button", {
          name: "Merge Release Notes into Docs",
          exact: true,
        })
        .click();
      await page.keyboard.press("a");
      await wide.getByRole("button", { name: /^Undo/ }).waitFor();
      // The decided row stays where it was in the list, the rest unmoved.
      const rows = wide.getByRole("listitem");
      const texts = await rows.allTextContents();
      expect(texts).toHaveLength(9);
      expect(texts[0]).toBe("Split Support Tools into 5 workstreams");
      expect(texts.filter((t) => t.startsWith("Accepted: Merge"))).toHaveLength(
        1,
      );
      // The keys belong to the review that holds the focus.
      expect(
        await group("One suggestion")
          .getByRole("button", { name: /^Undo/ })
          .count(),
      ).toBe(0);
      await page.keyboard.press("u");
      await wide
        .getByRole("button", { name: "Accept: Merge Release Notes into Docs" })
        .waitFor();

      const compact = group("Compact viewport");
      const trigger = compact.getByRole("button", { name: /1 of 3/ });
      await trigger.click();
      await page
        .getByRole("menuitem", { name: /Rename User Research/ })
        .click();
      await compact
        .getByRole("button", { name: /^Rename User Research/ })
        .waitFor();
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "changes themes and widths without overflowing a narrow viewport",
    async ({ page }) => {
      await page.goto(`${server.url}#recap-card`);
      await page
        .getByRole("heading", { name: "Recap card", exact: true })
        .waitFor();
      await page
        .getByRole("radiogroup", { name: "Theme", exact: true })
        .getByRole("radio", { name: "Dark", exact: true })
        .check();
      expect(await page.locator("html").getAttribute("class")).toContain(
        "dark",
      );
      await page
        .getByRole("radiogroup", { name: "Preview width" })
        .getByRole("radio", { name: "Phone", exact: true })
        .check();
      const specimenWidths = await page
        .locator(".gallery-specimen-container")
        .evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().width),
        );
      expect(specimenWidths.length).toBeGreaterThan(0);
      for (const width of specimenWidths)
        expect(width).toBeLessThanOrEqual(360);
      await page
        .getByRole("radiogroup", { name: "Theme", exact: true })
        .getByRole("radio", { name: "Light", exact: true })
        .check();
      expect(await page.locator("html").getAttribute("class")).toContain(
        "light",
      );
      await page.emulateMedia({
        colorScheme: "dark",
        reducedMotion: "reduce",
      });
      await page
        .getByRole("radiogroup", { name: "Theme", exact: true })
        .getByRole("radio", { name: "System", exact: true })
        .check();
      await page.waitForFunction(() =>
        document.documentElement.classList.contains("dark"),
      );
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.getByRole("button", { name: "Pages", exact: true }).click();
      await page
        .getByRole("navigation", { name: "Design system" })
        .getByRole("link", { name: "Question form" })
        .click();
      await page
        .getByRole("heading", { name: "Question form", exact: true })
        .waitFor();
      expect(
        await page
          .getByRole("button", { name: "Pages", exact: true })
          .getAttribute("aria-expanded"),
      ).toBe("false");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    },
    60_000,
  );

  browserTest.concurrent(
    "keeps a mounted answer across viewport and pointer changes",
    async ({ page, expect }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1200, height: 1000 });
      await page.goto(`${server.url}#question-form`);
      const answer = page
        .getByRole("group", { name: "Freeform only", exact: true })
        .getByRole("textbox", { name: "Context answer" });
      await answer.fill("Keep payment approval visible");
      const input = await answer.elementHandle();
      const cdp = await page.context().newCDPSession(page);
      for (const [width, coarse] of [
        [390, false],
        [390, true],
        [1200, true],
        [1200, false],
        [390, true],
      ] as const) {
        await cdp.send("Emulation.setTouchEmulationEnabled", {
          enabled: coarse,
          maxTouchPoints: 1,
        });
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForFunction(
          ({ width, coarse }) =>
            matchMedia("(max-width: 767px)").matches === width <= 767 &&
            matchMedia("(pointer: coarse)").matches === coarse,
          { width, coarse },
        );
        await page.waitForFunction(
          ({ soft }) =>
            document.body.textContent!.includes("Enter to submit") === !soft,
          { soft: width <= 767 && coarse },
        );
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        expect(await input!.evaluate((el) => el.isConnected)).toBe(true);
        expect(await answer.inputValue()).toBe("Keep payment approval visible");
        await answer.press("Shift+Enter");
        expect(await answer.inputValue()).toBe(
          "Keep payment approval visible\n",
        );
        await answer.fill("Keep payment approval visible");
        if (width <= 767 && coarse) {
          await answer.press("Enter");
          await expect
            .poll(() => answer.inputValue())
            .toBe("Keep payment approval visible\n");
          expect(await page.getByRole("status").count()).toBe(0);
          await answer.fill("Keep payment approval visible");
        }
      }
      await cdp.send("Emulation.setTouchEmulationEnabled", {
        enabled: false,
      });
      await page.setViewportSize({ width: 1200, height: 1000 });
      await page.getByText(/Enter to submit/).waitFor();
      await answer.press("Enter");
      await page
        .getByRole("status")
        .filter({ hasText: "Answer: Keep payment approval visible" })
        .waitFor();
      expect(await answer.inputValue()).toBe("Keep payment approval visible");
      expect(errors).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "shows interaction outcomes outside specimens and discloses earlier actions",
    async ({ page }) => {
      await page.goto(`${server.url}#settings`);
      const notes = page.locator("[data-gallery-documentation]");
      expect(await notes.count()).toBe(0);
      await page.getByRole("button", { name: "Set minimum to 1" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Recents: 1 threads" })
        .waitFor();
      await page.getByRole("button", { name: "Set maximum to 10" }).click();
      const history = page.getByText("Earlier actions", { exact: true });
      expect(await notes.locator("details").getAttribute("open")).toBeNull();
      await history.click();
      expect(await notes.locator("ol").innerText()).toContain(
        "Recents: 1 threads",
      );
      expect(
        await page.locator("[data-gallery-specimen] [role=status]").count(),
      ).toBe(0);

      await page.goto(`${server.url}#actions-overlays`);
      expect(await page.locator("[data-gallery-documentation]").count()).toBe(
        0,
      );
      const trigger = page
        .getByRole("group", { name: "Follow viewport", exact: true })
        .getByRole("button", { name: "Rename thread…" });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Rename thread" });
      const name = dialog.getByRole("textbox", { name: "Thread name" });
      await name.fill("");
      expect(
        await dialog
          .getByRole("button", { name: "Save", exact: true })
          .isDisabled(),
      ).toBe(true);
      await name.fill("Review checkout changes");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Name saved: Review checkout changes" })
        .waitFor();
      expect(
        await trigger.evaluate((el) => el === document.activeElement),
      ).toBe(true);
      await trigger.click();
      expect(await name.inputValue()).toBe("Review checkout changes");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      const saving = page.getByRole("group", {
        name: "Dialog, saving",
        exact: true,
      });
      await saving
        .getByRole("status")
        .filter({ hasText: "Saving thread name…" })
        .waitFor();
      expect(
        await saving
          .getByRole("button", { name: "Save", exact: true })
          .isDisabled(),
      ).toBe(true);
      await page
        .getByRole("group", { name: "Dialog, save rejected", exact: true })
        .getByRole("alert")
        .waitFor();
      await trigger.click();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Rename cancelled" })
        .waitFor();
    },
    60_000,
  );

  browserTest.concurrent(
    "removes color overrides when leaving the color example",
    async ({ page }) => {
      await page.goto(`${server.url}#colors`);
      await page
        .getByRole("radiogroup", { name: "Color choice" })
        .getByRole("radio", { name: "Custom hex" })
        .click();
      expect(
        await page.locator("style[data-ws-color-tokens]").textContent(),
      ).toContain("--ws-needs-input");
      await page
        .getByRole("navigation", { name: "Design system" })
        .getByRole("link", { name: "Overlays" })
        .click();
      await page
        .getByRole("heading", {
          name: "Overlays",
          exact: true,
        })
        .waitFor();
      await page
        .locator("style[data-ws-color-tokens]")
        .waitFor({ state: "detached" });
      expect(await page.locator("style[data-ws-color-tokens]").count()).toBe(0);
      const options = page
        .getByRole("group", { name: "Follow viewport", exact: true })
        .getByRole("button", { name: "Open options" });
      await options.click();
      const popover = page.getByRole("dialog");
      await popover
        .getByRole("button", { name: "Review release notes" })
        .waitFor();
      expect(
        await popover.evaluate(
          (el) => el.closest('[data-bb-plugin="workstreams"]') !== null,
        ),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await options.waitFor();
    },
    60_000,
  );

  browserTest.concurrent(
    "runs recap and question controls locally without BB requests",
    async ({ page }) => {
      const requests: string[] = [];
      page.on("request", (request) => {
        if (
          request.url().includes("/api/") ||
          ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())
        )
          requests.push(request.url());
      });
      await page.goto(`${server.url}#recap-card`);
      await page
        .getByText("Added the compact release summary", { exact: true })
        .waitFor();
      await page
        .getByText("Waiting for the release checks", { exact: true })
        .first()
        .waitFor();
      await page.goto(`${server.url}#question-form`);
      const single = page.getByRole("group", {
        name: "Single choice",
        exact: true,
      });
      await single.getByRole("radio", { name: /Compact summary/ }).click();
      await single.getByRole("button", { name: /Submit/ }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Answer: Compact summary" })
        .waitFor();
      await page.getByRole("button", { name: "Reset form" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Form reset" })
        .waitFor();
      expect(requests).toEqual([]);
    },
    60_000,
  );

  browserTest.concurrent(
    "aligns every enhanced response finding mark or semantic label with the first line of its summary",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      await page
        .locator("[data-doc-findings] .ws-finding-row")
        .first()
        .waitFor();
      const offsets = await page.evaluate(() => {
        const firstLineMid = (summary: Element): number | null => {
          const tw = document.createTreeWalker(summary, NodeFilter.SHOW_TEXT);
          const textNode = tw.nextNode();
          if (!textNode || !textNode.textContent?.trim()) return null;
          const range = document.createRange();
          range.setStart(textNode, 0);
          range.setEnd(textNode, Math.min(8, textNode.textContent.length));
          const rect = range.getBoundingClientRect();
          return (rect.top + rect.bottom) / 2;
        };
        const out: Array<{
          kind: string;
          markDelta: number;
          trailingDelta: number;
        }> = [];
        for (const row of document.querySelectorAll(
          "[data-doc-findings] .ws-finding-row",
        )) {
          // Narrow (<24rem) containers stack margin labels above the summary.
          if (row.getBoundingClientRect().width <= 384) continue;
          const rail = row.getAttribute("data-rail");
          const summary = row.querySelector(".ws-enhanced-finding-summary");
          const trailing =
            row.getAttribute("data-trailing") === "true"
              ? row.lastElementChild
              : null;
          if (!summary) continue;
          const lineMid = firstLineMid(summary);
          if (lineMid === null) continue;
          const leadEl =
            rail === "kind"
              ? row.querySelector("[data-doc-finding-label]")
              : rail === "num"
                ? row.querySelector("[data-doc-finding-num]")
                : null;
          if (!leadEl) continue;
          const leadRect = leadEl.getBoundingClientRect();
          const leadMid = (leadRect.top + leadRect.bottom) / 2;
          const trailingRect = trailing?.getBoundingClientRect() ?? null;
          const trailingMid = trailingRect
            ? (trailingRect.top + trailingRect.bottom) / 2
            : null;
          out.push({
            kind: rail === "kind" ? "label" : "mark",
            // 15px medium margin label/number is baseline-aligned to the 15px
            // summary, so its vertical center sits close to the summary's.
            markDelta: Math.abs(leadMid - lineMid),
            trailingDelta:
              trailingMid === null ? 0 : Math.abs(trailingMid - lineMid),
          });
        }
        return out;
      });
      expect(offsets.filter((o) => o.kind === "mark").length).toBeGreaterThan(
        0,
      );
      expect(offsets.filter((o) => o.kind === "label").length).toBeGreaterThan(
        0,
      );
      for (const entry of offsets) {
        expect(entry.markDelta).toBeLessThanOrEqual(3);
        expect(entry.trailingDelta).toBeLessThanOrEqual(1);
      }
    },
    60_000,
  );

  browserTest.concurrent(
    "keeps enhanced response disclosure and finding row hovers flush with dividers and quiet in fill",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      const gutterRow = page
        .locator('[data-doc-findings] .ws-finding-row[data-interactive="true"]')
        .first();
      const numRow = page
        .locator(
          '[data-doc-findings] .ws-finding-row[data-rail="num"][data-interactive="true"]',
        )
        .first();
      const discussionSummary = page
        .locator("[data-doc-discussion] > summary")
        .first();
      const checksSummary = page.locator("[data-doc-checks] > summary").first();
      await gutterRow.waitFor();
      await numRow.waitFor();
      await discussionSummary.waitFor();
      await checksSummary.waitFor();

      let findingHoverBg: string | null = null;
      for (const row of [gutterRow, numRow]) {
        const before = await row.evaluate((el) => {
          const summary = el.querySelector(".ws-enhanced-finding-summary");
          const chevron = el.querySelector("svg");
          return {
            summaryColor: summary ? getComputedStyle(summary).color : null,
            chevronColor: chevron ? getComputedStyle(chevron).color : null,
          };
        });
        await row.hover();
        await page.waitForTimeout(160);
        const after = await row.evaluate((el) => {
          const li = el.closest("li");
          const rowRect = el.getBoundingClientRect();
          const liRect = li?.getBoundingClientRect();
          const cs = getComputedStyle(el, "::after");
          const summary = el.querySelector(".ws-enhanced-finding-summary");
          const chevron = el.querySelector("svg");
          return {
            leftDelta: liRect ? Math.abs(rowRect.left - liRect.left) : 99,
            rightDelta: liRect ? Math.abs(rowRect.right - liRect.right) : 99,
            borderRadius: cs.borderRadius,
            backgroundColor: cs.backgroundColor,
            summaryColor: summary ? getComputedStyle(summary).color : null,
            chevronColor: chevron ? getComputedStyle(chevron).color : null,
          };
        });
        expect(after.leftDelta).toBeLessThanOrEqual(1);
        expect(after.rightDelta).toBeLessThanOrEqual(1);
        expect(after.borderRadius).toBe("0px");
        expect(after.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
        expect(after.summaryColor).toBe(before.summaryColor);
        expect(after.chevronColor).not.toBe(before.chevronColor);
        findingHoverBg = after.backgroundColor;
      }

      await discussionSummary.scrollIntoViewIfNeeded();
      await discussionSummary.hover();
      await page.waitForTimeout(160);
      const discAfter = await discussionSummary.evaluate((el) => {
        const details = el.closest("details");
        const rowRect = el.getBoundingClientRect();
        const detailsRect = details?.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          leftDelta: detailsRect
            ? Math.abs(rowRect.left - detailsRect.left)
            : 99,
          rightDelta: detailsRect
            ? Math.abs(rowRect.right - detailsRect.right)
            : 99,
          borderRadius: cs.borderRadius,
          backgroundColor: cs.backgroundColor,
        };
      });
      expect(discAfter.leftDelta).toBeLessThanOrEqual(1);
      expect(discAfter.rightDelta).toBeLessThanOrEqual(1);
      expect(discAfter.borderRadius).toBe("0px");
      expect(discAfter.backgroundColor).toBe(findingHoverBg);

      await checksSummary.scrollIntoViewIfNeeded();
      await checksSummary.hover();
      await page.waitForTimeout(160);
      const checksAfter = await checksSummary.evaluate((el) => {
        const cs = getComputedStyle(el);
        const chevron = el.querySelector('[aria-hidden="true"]');
        return {
          backgroundColor: cs.backgroundColor,
          chevronColor: chevron ? getComputedStyle(chevron).color : null,
          summaryColor: cs.color,
        };
      });
      expect(checksAfter.backgroundColor).toBe(findingHoverBg);
      expect(checksAfter.chevronColor).toBe(checksAfter.summaryColor);
    },
    60_000,
  );

  browserTest.concurrent(
    "preserves enhanced response typographic hierarchy across headline, module headings, body, discussion, and labels",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-comparison] figcaption").first().waitFor();
      const metrics = await page.evaluate(() => {
        const px = (selector: string) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          return parseFloat(getComputedStyle(el).fontSize);
        };
        const styleOf = (selector: string) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const cs = getComputedStyle(el);
          return {
            fontWeight: cs.fontWeight,
            textTransform: cs.textTransform,
          };
        };
        return {
          sizes: {
            headline: px("[data-ws-enhanced-response] [data-doc-headline]"),
            findingsTitle: px(
              "[data-ws-enhanced-response] [data-doc-findings] .ws-t-h2",
            ),
            rowsTitle: px(
              "[data-ws-enhanced-response] [data-doc-rows] .ws-t-h2",
            ),
            comparisonTitle: px(
              "[data-ws-enhanced-response] [data-doc-comparison] figcaption .ws-t-h2",
            ),
            lead: px("[data-ws-enhanced-response] [data-doc-lead]"),
            leadPoint: px(
              "[data-ws-enhanced-response] [data-doc-lead-points] li",
            ),
            rowLead: px(
              "[data-ws-enhanced-response] [data-doc-rows] .ws-enhanced-row-lead",
            ),
            findingSummary: px(
              "[data-ws-enhanced-response] [data-doc-findings] summary .ws-enhanced-finding-summary",
            ),
            findingGlance: px(
              "[data-ws-enhanced-response] [data-doc-findings] summary .ws-t-detail",
            ),
            tableCell: px(
              "[data-ws-enhanced-response] [data-doc-comparison] td",
            ),
            discussionSummary: px(
              "[data-ws-enhanced-response] [data-doc-discussion] summary",
            ),
            verdictLabel: px(
              "[data-ws-enhanced-response] [data-doc-verdict-label]",
            ),
            findingLabel: px(
              "[data-ws-enhanced-response] [data-doc-finding-label]",
            ),
            rowLabel: px("[data-ws-enhanced-response] [data-doc-rows] dt"),
            tableHeader: px(
              "[data-ws-enhanced-response] [data-doc-comparison] th",
            ),
          },
          rowLabelStyle: styleOf(
            "[data-ws-enhanced-response] [data-doc-rows] dt",
          ),
          findingLabelStyle: styleOf(
            "[data-ws-enhanced-response] [data-doc-finding-label]",
          ),
        };
      });
      const { sizes, rowLabelStyle, findingLabelStyle } = metrics;
      // Every role renders and obeys headline > module heading = row/finding leads = margin labels > body = detail = discussion > table header > eyebrow.
      expect(Object.values(sizes).every((v) => typeof v === "number")).toBe(
        true,
      );
      expect(sizes.headline).toBe(18);
      expect(sizes.findingsTitle).toBe(15);
      expect(sizes.rowsTitle).toBe(15);
      expect(sizes.comparisonTitle).toBe(15);
      expect(sizes.rowLead).toBe(15);
      expect(sizes.findingSummary).toBe(15);
      expect(sizes.lead).toBe(13);
      expect(sizes.leadPoint).toBe(13);
      expect(sizes.findingGlance).toBe(13);
      expect(sizes.tableCell).toBe(13);
      expect(sizes.discussionSummary).toBe(13);
      expect(sizes.verdictLabel).toBe(11);
      expect(sizes.findingLabel).toBe(15);
      expect(sizes.rowLabel).toBe(15);
      expect(sizes.tableHeader).toBe(12);
      expect(rowLabelStyle).toEqual({
        fontWeight: "500",
        textTransform: "none",
      });
      expect(findingLabelStyle).toEqual({
        fontWeight: "500",
        textTransform: "none",
      });
    },
    60_000,
  );

  browserTest.concurrent(
    "renders enhanced response headers as open top-ruled document mastheads with inline uppercase eyebrows and workstream accent tints",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      await page
        .locator("[data-ws-enhanced-response] [data-doc-enhanced-header]")
        .first()
        .waitFor();
      const metrics = await page.evaluate(() => {
        const unlabeled = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response][data-ws-accented]:has([data-doc-rows])",
        );
        const labeled = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response][data-ws-accented]:has([data-doc-verdict-label])",
        );
        if (!unlabeled || !labeled) return null;
        const uHeader = unlabeled.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        );
        const uHeadline = unlabeled.querySelector<HTMLElement>(
          "[data-doc-headline]",
        );
        const uBodyHeading = unlabeled.querySelector<HTMLElement>(
          "[data-doc-rows] .ws-t-h2",
        );
        const uRowValue =
          unlabeled.querySelector<HTMLElement>("[data-doc-rows] dd");
        const uLeadingRule = unlabeled.querySelector<HTMLElement>(
          "[data-doc-rows] .ws-enhanced-head-rule[data-leading-rule]",
        );
        const lHeader = labeled.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        );
        const lEyebrow = labeled.querySelector<HTMLElement>(
          "[data-doc-verdict-label]",
        );
        const lHeadline = labeled.querySelector<HTMLElement>(
          "[data-doc-headline]",
        );
        const lBodyHeading = labeled.querySelector<HTMLElement>(
          ".ws-enhanced-gutter-title, .ws-enhanced-head .ws-t-h2",
        );
        const lRule = labeled.querySelector<HTMLElement>(
          ".ws-enhanced-top-rule",
        );
        if (
          !uHeader ||
          !uHeadline ||
          !uBodyHeading ||
          !uRowValue ||
          !uLeadingRule ||
          !lHeader ||
          !lEyebrow ||
          !lHeadline ||
          !lBodyHeading ||
          !lRule
        )
          return null;
        const ucs = getComputedStyle(uHeader);
        const lcs = getComputedStyle(lHeader);
        const ecs = getComputedStyle(lEyebrow);
        const hcs = getComputedStyle(lHeadline);
        const bcs = getComputedStyle(lBodyHeading);
        return {
          backgroundColor: ucs.backgroundColor,
          unlabeledTopBorder: parseFloat(ucs.borderTopWidth),
          unlabeledRightBorder: parseFloat(ucs.borderRightWidth),
          unlabeledBottomBorder: parseFloat(ucs.borderBottomWidth),
          unlabeledLeftBorder: parseFloat(ucs.borderLeftWidth),
          unlabeledLeadingRuleHeight:
            uLeadingRule.getBoundingClientRect().height,
          unlabeledLeadingRuleWidth: uLeadingRule.getBoundingClientRect().width,
          borderRadius: ucs.borderRadius,
          enhancedResponseLeft: unlabeled.getBoundingClientRect().left,
          headlineLeft: uHeadline.getBoundingClientRect().left,
          bodyHeadingRight: uBodyHeading.getBoundingClientRect().right,
          rowValueLeft: uRowValue.getBoundingClientRect().left,
          labeledTopBorder: parseFloat(lcs.borderTopWidth),
          labeledBottomBorder: parseFloat(lcs.borderBottomWidth),
          eyebrowTransform: ecs.textTransform,
          eyebrowColor: ecs.color,
          bodyHeadingColor: bcs.color,
          headlineColor: hcs.color,
          inlineRuleHeight: lRule.getBoundingClientRect().height,
          inlineRuleWidth: lRule.getBoundingClientRect().width,
        };
      });
      expect(metrics).not.toBeNull();
      expect(metrics!.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(metrics!.unlabeledTopBorder).toBe(2);
      expect(metrics!.unlabeledRightBorder).toBe(0);
      // Titled leading rows supply the single divider via .ws-enhanced-head-rule.
      expect(metrics!.unlabeledBottomBorder).toBe(0);
      expect(metrics!.unlabeledLeadingRuleHeight).toBe(1);
      expect(metrics!.unlabeledLeadingRuleWidth).toBeGreaterThan(20);
      expect(metrics!.unlabeledLeftBorder).toBe(0);
      expect(metrics!.borderRadius).toBe("0px");
      // Margin gutter: masthead and row values share the 144px spine while the
      // module heading hangs right-aligned in the 128px margin (16px gap).
      expect(
        Math.abs(metrics!.headlineLeft - (metrics!.enhancedResponseLeft + 144)),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(metrics!.headlineLeft - metrics!.rowValueLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(metrics!.headlineLeft - (metrics!.bodyHeadingRight + 16)),
      ).toBeLessThanOrEqual(1);
      expect(metrics!.labeledTopBorder).toBe(0);
      expect(metrics!.labeledBottomBorder).toBe(1);
      expect(metrics!.eyebrowTransform).toBe("uppercase");
      // Eyebrow tint sits quieter than both the primary headline accent and muted section headings.
      expect(metrics!.eyebrowColor).not.toBe(metrics!.headlineColor);
      expect(metrics!.eyebrowColor).not.toBe(metrics!.bodyHeadingColor);
      expect(metrics!.inlineRuleHeight).toBe(2);
      expect(metrics!.inlineRuleWidth).toBeGreaterThan(20);
    },
    60_000,
  );

  browserTest.concurrent(
    "suppresses the enhanced response top rule when BB's unread divider precedes its timeline row",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      await page
        .locator("[data-ws-enhanced-response] [data-doc-enhanced-header]")
        .first()
        .waitFor();
      const result = await page.evaluate(() => {
        const unlabeled = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response][data-ws-accented]:has([data-doc-rows])",
        );
        const labeled = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response][data-ws-accented]:has([data-doc-verdict-label])",
        );
        if (!unlabeled || !labeled) return null;

        const measure = (source: HTMLElement) => {
          const list = document.createElement("div");
          list.setAttribute("data-timeline-items", "");

          const divider = document.createElement("div");
          divider.setAttribute(
            "data-scroll-landmark-id",
            "thread-unread-divider",
          );
          divider.setAttribute(
            "data-timeline-window-key",
            "divider:thread-unread-divider",
          );
          const inner = document.createElement("div");
          inner.setAttribute("data-testid", "thread-unread-divider");
          divider.appendChild(inner);

          const row = document.createElement("div");
          row.setAttribute("data-timeline-row-id", "msg_1");
          const postTurn = document.createElement("div");
          postTurn.setAttribute("data-ws-post-turn", "");
          postTurn.className = "mt-4 mb-2 px-2";
          const clone = source.cloneNode(true) as HTMLElement;
          postTurn.appendChild(clone);
          row.appendChild(postTurn);

          list.appendChild(divider);
          list.appendChild(row);
          document.body.appendChild(list);

          const header = clone.querySelector<HTMLElement>(
            "[data-doc-enhanced-header]",
          )!;
          const topRule = clone.querySelector<HTMLElement>(
            ".ws-enhanced-top-rule",
          );
          const withDivider = {
            borderTopWidth: parseFloat(getComputedStyle(header).borderTopWidth),
            borderBottomWidth: parseFloat(
              getComputedStyle(header).borderBottomWidth,
            ),
            marginTop: parseFloat(getComputedStyle(postTurn).marginTop),
            topRuleDisplay: topRule ? getComputedStyle(topRule).display : null,
          };

          divider.remove();
          const withoutDivider = {
            borderTopWidth: parseFloat(getComputedStyle(header).borderTopWidth),
            borderBottomWidth: parseFloat(
              getComputedStyle(header).borderBottomWidth,
            ),
            marginTop: parseFloat(getComputedStyle(postTurn).marginTop),
            topRuleDisplay: topRule ? getComputedStyle(topRule).display : null,
          };

          list.remove();
          return { withDivider, withoutDivider };
        };

        return {
          unlabeled: measure(unlabeled),
          labeled: measure(labeled),
        };
      });
      expect(result).not.toBeNull();
      expect(result!.unlabeled.withDivider.borderTopWidth).toBe(0);
      expect(result!.unlabeled.withDivider.borderBottomWidth).toBe(0);
      expect(result!.unlabeled.withDivider.marginTop).toBe(0);
      expect(result!.unlabeled.withoutDivider.borderTopWidth).toBe(2);
      expect(result!.unlabeled.withoutDivider.borderBottomWidth).toBe(0);
      expect(result!.unlabeled.withoutDivider.marginTop).toBe(16);
      expect(result!.labeled.withDivider.topRuleDisplay).toBe("none");
      expect(result!.labeled.withDivider.borderBottomWidth).toBe(1);
      expect(result!.labeled.withDivider.marginTop).toBe(0);
      expect(result!.labeled.withoutDivider.topRuleDisplay).toBe("block");
      expect(result!.labeled.withoutDivider.borderBottomWidth).toBe(1);
      expect(result!.labeled.withoutDivider.marginTop).toBe(16);
    },
    60_000,
  );

  browserTest.concurrent(
    "renders the calculated workstream accent tint ladder in the Colors gallery",
    async ({ page }) => {
      await page.goto(`${server.url}#colors`);
      const tintLists = page.locator("[data-ws-workstream-tints]");
      await tintLists.first().waitFor();
      expect(await tintLists.count()).toBeGreaterThanOrEqual(2);
      const colors = await tintLists.first().evaluate((el) => {
        const swatches = [...el.querySelectorAll<HTMLElement>("span")];
        return swatches.slice(0, 4).map((s) => getComputedStyle(s).color);
      });
      // Strong, Accent, Muted, and Eyebrow resolve to four distinct colors in the family.
      expect(new Set(colors).size).toBe(4);
    },
    60_000,
  );

  browserTest.concurrent(
    "renders single-newline lines and nested indentation on separate visual lines in quote excerpts",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      const quoteParagraph = page
        .locator('[data-doc-excerpt-format="quote"] [data-doc-excerpt-quote] p')
        .first();
      await quoteParagraph.waitFor();
      const layout = await quoteParagraph.evaluate((el) => {
        const cs = getComputedStyle(el);
        const lineHeight = parseFloat(cs.lineHeight);
        const rectOfSubstring = (needle: string) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let node: Node | null;
          while ((node = walker.nextNode())) {
            const text = node.textContent ?? "";
            const idx = text.indexOf(needle);
            if (idx === -1) continue;
            const range = document.createRange();
            range.setStart(node, idx);
            range.setEnd(node, idx + needle.length);
            const rect = range.getBoundingClientRect();
            return { x: rect.left, y: rect.top };
          }
          return null;
        };
        return {
          whiteSpace: cs.whiteSpace,
          height: el.getBoundingClientRect().height,
          lineHeight,
          intro: rectOfSubstring("Took a look"),
          bullet1: rectOfSubstring("• Webhook route"),
          bullet2: rectOfSubstring("• Catch-all proxy"),
          nested: rectOfSubstring("• Caller bypass"),
        };
      });
      expect(layout.whiteSpace).toBe("pre-wrap");
      expect(layout.height).toBeGreaterThanOrEqual(layout.lineHeight * 4 - 1);
      expect(layout.intro).not.toBeNull();
      expect(layout.bullet1).not.toBeNull();
      expect(layout.bullet2).not.toBeNull();
      expect(layout.nested).not.toBeNull();
      expect(layout.bullet1!.y).toBeGreaterThan(layout.intro!.y + 10);
      expect(layout.bullet2!.y).toBeGreaterThan(layout.bullet1!.y + 10);
      expect(layout.nested!.y).toBeGreaterThan(layout.bullet2!.y + 10);
      expect(layout.nested!.x).toBeGreaterThan(layout.bullet2!.x + 3);
    },
    60_000,
  );

  browserTest.concurrent(
    "spaces enhanced response modules via Stack and suppresses dividers after boxed modules",
    async ({ page }) => {
      await page.goto(`${server.url}#enhanced-response`);
      const body = page.locator("[data-doc-enhanced-body]").first();
      await body.waitFor();
      const metrics = await page.evaluate(() => {
        const bodies = [
          ...document.querySelectorAll<HTMLElement>("[data-doc-enhanced-body]"),
        ];
        const firstBody = bodies[0];
        if (!firstBody) return null;
        const bodyStyle = getComputedStyle(firstBody);
        const childMargins = [...firstBody.children].map((child) => ({
          marginTop: parseFloat(getComputedStyle(child).marginTop),
          marginBottom: parseFloat(getComputedStyle(child).marginBottom),
        }));

        // Verify sibling-aware dividers in a synthetic brief-body Stack:
        // 1) first child [data-enhanced-divided] -> no top rule
        // 2) [data-enhanced-boxed] + [data-enhanced-divided] -> no top rule
        // 3) unboxed + [data-enhanced-divided] -> 1px top rule + 20px symmetric padding
        const probe = document.createElement("div");
        probe.setAttribute("data-ws-stack", "");
        probe.setAttribute("data-gap", "module");
        probe.setAttribute("data-doc-enhanced-body", "");
        probe.className = "ws-stack ws-enhanced-body";

        const firstDivided = document.createElement("div");
        firstDivided.setAttribute("data-enhanced-divided", "");
        const boxed = document.createElement("div");
        boxed.setAttribute("data-enhanced-boxed", "");
        const afterBoxed = document.createElement("div");
        afterBoxed.setAttribute("data-enhanced-divided", "");
        const unboxed = document.createElement("div");
        const afterUnboxed = document.createElement("div");
        afterUnboxed.setAttribute("data-enhanced-divided", "");

        probe.append(firstDivided, boxed, afterBoxed, unboxed, afterUnboxed);
        firstBody.parentElement!.appendChild(probe);

        const measure = (el: HTMLElement) => {
          const cs = getComputedStyle(el);
          return {
            borderTopWidth: parseFloat(cs.borderTopWidth),
            paddingTop: parseFloat(cs.paddingTop),
          };
        };
        const dividerRules = {
          firstChild: measure(firstDivided),
          afterBoxed: measure(afterBoxed),
          afterUnboxed: measure(afterUnboxed),
        };
        probe.remove();

        return {
          gap: parseFloat(bodyStyle.rowGap),
          paddingTop: parseFloat(bodyStyle.paddingTop),
          childMargins,
          dividerRules,
        };
      });

      expect(metrics).not.toBeNull();
      expect(metrics!.gap).toBe(20);
      expect(metrics!.paddingTop).toBe(16);
      for (const m of metrics!.childMargins) {
        expect(m.marginTop).toBe(0);
        expect(m.marginBottom).toBe(0);
      }
      expect(metrics!.dividerRules.firstChild).toEqual({
        borderTopWidth: 0,
        paddingTop: 0,
      });
      expect(metrics!.dividerRules.afterBoxed).toEqual({
        borderTopWidth: 0,
        paddingTop: 0,
      });
      expect(metrics!.dividerRules.afterUnboxed).toEqual({
        borderTopWidth: 1,
        paddingTop: 20,
      });
    },
    60_000,
  );

  browserTest.concurrent(
    "opens the enhanced response image lightbox in fit mode and zooms tall captures to full size",
    async ({ page, expect }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-images] button").first().waitFor();

      // Open the second thumbnail: 1200x2800 tall full-page capture.
      await page.locator("[data-doc-images] button").nth(1).click();
      const lightbox = page.locator("[data-doc-image-lightbox]");
      await lightbox.waitFor();

      const img = lightbox.locator("img");

      // Fit mode scales the tall image into the stage without vertical overflow.
      await expect
        .poll(async () =>
          img.evaluate((el: HTMLImageElement) => el.naturalHeight),
        )
        .toBe(2800);

      const fitMetrics = await page.evaluate(() => {
        const dialog = document.querySelector("[data-doc-image-lightbox]")!;
        const s = dialog.querySelector<HTMLElement>("[data-doc-image-stage]")!;
        const i = dialog.querySelector<HTMLImageElement>("img")!;
        const zoomText =
          dialog.querySelector("[data-doc-image-zoom]")?.textContent ?? "";
        return {
          mode: i.dataset.docImageZoomMode,
          renderedWidth: Math.round(i.getBoundingClientRect().width),
          renderedHeight: Math.round(i.getBoundingClientRect().height),
          stageHeight: s.clientHeight,
          scrollHeight: s.scrollHeight,
          zoomText,
        };
      });
      expect(fitMetrics.mode).toBe("fit");
      expect(fitMetrics.renderedHeight).toBeLessThanOrEqual(
        fitMetrics.stageHeight,
      );
      expect(fitMetrics.renderedWidth).toBeLessThan(1200);
      expect(fitMetrics.zoomText).toMatch(/^\d+%$/);

      // Clicking the image toggles to 100% full size (1200x2800) and scrolls.
      await img.click();
      const fullMetrics = await page.evaluate(() => {
        const dialog = document.querySelector("[data-doc-image-lightbox]")!;
        const s = dialog.querySelector<HTMLElement>("[data-doc-image-stage]")!;
        const i = dialog.querySelector<HTMLImageElement>("img")!;
        const zoomText =
          dialog.querySelector("[data-doc-image-zoom]")?.textContent ?? "";
        return {
          mode: i.dataset.docImageZoomMode,
          renderedWidth: Math.round(i.getBoundingClientRect().width),
          renderedHeight: Math.round(i.getBoundingClientRect().height),
          stageHeight: s.clientHeight,
          scrollHeight: s.scrollHeight,
          zoomText,
        };
      });
      expect(fullMetrics.mode).toBe("zoomed");
      expect(fullMetrics.zoomText).toBe("100%");
      expect(fullMetrics.renderedWidth).toBe(1200);
      expect(fullMetrics.renderedHeight).toBe(2800);
      expect(fullMetrics.scrollHeight).toBeGreaterThan(2800);

      // Clicking Fit returns to fit mode.
      await lightbox.getByRole("button", { name: "Fit", exact: true }).click();
      expect(await img.getAttribute("data-doc-image-zoom-mode")).toBe("fit");
      expect(Math.round((await img.boundingBox())!.height)).toBeLessThanOrEqual(
        fitMetrics.stageHeight,
      );

      // Switching to the compact 420x280 image resets zoom and disables Full size (already 100%).
      await lightbox.getByRole("button", { name: "Next", exact: true }).click();
      await expect
        .poll(async () =>
          img.evaluate((el: HTMLImageElement) => el.naturalWidth),
        )
        .toBe(420);
      expect(
        await lightbox
          .getByRole("button", { name: "Full size", exact: true })
          .isDisabled(),
      ).toBe(true);
      // Clicking the small image still zooms to 200% (840px wide).
      await img.click();
      expect(
        await lightbox.locator("[data-doc-image-zoom]").textContent(),
      ).toBe("200%");
      expect(Math.round((await img.boundingBox())!.width)).toBe(840);

      // Narrow mobile viewport wraps toolbar controls inside the dialog without clipping Close.
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(() => {
        const dialog = document.querySelector<HTMLElement>(
          "[data-doc-image-lightbox] > div",
        )!;
        const dialogRight = dialog.getBoundingClientRect().right;
        return [...dialog.querySelectorAll("button")].filter(
          (btn) => btn.getBoundingClientRect().right > dialogRight + 0.5,
        ).length;
      });
      expect(overflow).toBe(0);
    },
    60_000,
  );

  browserTest.concurrent(
    "aligns enhanced response structured prose titles in the margin gutter on desktop and stacks them flush-left when narrow",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-prose]").first().waitFor();

      const layout = await page.evaluate(() => {
        const measure = (variantLabel: string) => {
          const group = [
            ...document.querySelectorAll<HTMLElement>("[role='group']"),
          ].find((el) => el.getAttribute("aria-label") === variantLabel);
          if (!group) return null;
          const header = group.querySelector<HTMLElement>(
            "[data-doc-enhanced-header]",
          );
          const prose = group.querySelector<HTMLElement>(
            "[data-doc-prose][data-enhanced-gutter]",
          );
          const title = prose?.querySelector<HTMLElement>(
            ".ws-enhanced-prose-title",
          );
          const body = prose?.querySelector<HTMLElement>(
            ".ws-enhanced-prose-body",
          );
          if (!header || !prose || !title || !body) return null;
          const h = header.getBoundingClientRect();
          const t = title.getBoundingClientRect();
          const b = body.getBoundingClientRect();
          const p = prose.getBoundingClientRect();
          return {
            headerLeft: Math.round(h.left),
            titleLeft: Math.round(t.left),
            titleRight: Math.round(t.right),
            titleTop: Math.round(t.top),
            titleBottom: Math.round(t.bottom),
            bodyLeft: Math.round(b.left),
            bodyTop: Math.round(b.top),
            overflow: Math.max(0, Math.round(prose.scrollWidth - p.width)),
          };
        };
        return {
          wide: measure("Structured prose sections"),
          narrow: measure("Structured prose, narrow"),
        };
      });

      expect(layout.wide).not.toBeNull();
      expect(layout.wide!.titleRight).toBeLessThan(layout.wide!.bodyLeft);
      expect(
        Math.abs(layout.wide!.bodyLeft - layout.wide!.headerLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(layout.wide!.titleTop - layout.wide!.bodyTop),
      ).toBeLessThanOrEqual(4);
      expect(layout.wide!.overflow).toBe(0);

      expect(layout.narrow).not.toBeNull();
      expect(layout.narrow!.titleBottom).toBeLessThanOrEqual(
        layout.narrow!.bodyTop,
      );
      expect(
        Math.abs(layout.narrow!.titleLeft - layout.narrow!.bodyLeft),
      ).toBeLessThanOrEqual(1);
      expect(layout.narrow!.overflow).toBe(0);
    },
    60_000,
  );

  browserTest.concurrent(
    "top-aligns titled list, comparison, and image enhanced response sections with their bodies and stacks them when narrow",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page
        .locator("[data-doc-list][data-enhanced-gutter]")
        .first()
        .waitFor();

      const measureAll = () =>
        page.evaluate(() => {
          const specs: Array<{
            name: string;
            rootSel: string;
            bodySel: string;
          }> = [
            {
              name: "list",
              rootSel:
                "[data-ws-enhanced-response] [data-doc-list][data-enhanced-gutter]",
              bodySel: "ul, ol",
            },
            {
              name: "comparison",
              rootSel:
                "[data-ws-enhanced-response] [data-doc-comparison][data-enhanced-gutter]",
              bodySel: "[data-doc-scroll]",
            },
            {
              name: "images",
              rootSel:
                "[data-ws-enhanced-response] [data-doc-images][data-enhanced-gutter]",
              bodySel: ".grid",
            },
            {
              name: "review",
              rootSel:
                "[data-ws-enhanced-response] [data-doc-review][data-enhanced-gutter]",
              bodySel: "ol.ws-enhanced-steps",
            },
          ];
          return specs.map(({ name, rootSel, bodySel }) => {
            const root = document.querySelector<HTMLElement>(rootSel);
            const brief = root?.closest<HTMLElement>(
              "[data-ws-enhanced-response]",
            );
            const header = brief?.querySelector<HTMLElement>(
              "[data-doc-enhanced-header]",
            );
            const title = root?.querySelector<HTMLElement>(
              ".ws-enhanced-gutter-title",
            );
            const body = root?.querySelector<HTMLElement>(bodySel);
            if (!root || !header || !title || !body) {
              return { name, found: false as const };
            }
            const h = header.getBoundingClientRect();
            const t = title.getBoundingClientRect();
            const b = body.getBoundingClientRect();
            const r = root.getBoundingClientRect();
            return {
              name,
              found: true as const,
              headerLeft: Math.round(h.left),
              titleLeft: Math.round(t.left),
              titleRight: Math.round(t.right),
              titleTop: Math.round(t.top),
              titleBottom: Math.round(t.bottom),
              bodyLeft: Math.round(b.left),
              bodyTop: Math.round(b.top),
              overflow: Math.max(0, Math.round(root.scrollWidth - r.width)),
            };
          });
        });

      const wide = await measureAll();
      for (const m of wide) {
        expect(m.found, `${m.name} section missing`).toBe(true);
        if (!m.found) continue;
        expect(m.titleRight, `${m.name} title right of body`).toBeLessThan(
          m.bodyLeft,
        );
        expect(
          Math.abs(m.bodyLeft - m.headerLeft),
          `${m.name} body spine`,
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(m.titleTop - m.bodyTop),
          `${m.name} title/body top alignment`,
        ).toBeLessThanOrEqual(4);
        expect(m.overflow, `${m.name} overflow`).toBe(0);
      }

      // Narrow container width (<= 24rem) stacks titles above their bodies.
      await page.setViewportSize({ width: 360, height: 1000 });
      const narrow = await measureAll();
      for (const m of narrow) {
        expect(m.found, `${m.name} narrow section missing`).toBe(true);
        if (!m.found) continue;
        expect(
          m.titleBottom,
          `${m.name} narrow stacked vertically`,
        ).toBeLessThanOrEqual(m.bodyTop);
        expect(
          Math.abs(m.titleLeft - m.bodyLeft),
          `${m.name} narrow flush left`,
        ).toBeLessThanOrEqual(1);
        expect(m.overflow, `${m.name} narrow overflow`).toBe(0);
      }
    },
    60_000,
  );

  browserTest.concurrent(
    "overhangs enhanced response margin headings left of the column edge when data-ws-enhanced-overhang is set",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page
        .locator("[data-doc-list][data-enhanced-gutter]")
        .first()
        .waitFor();

      const overhang = await page.evaluate(() => {
        const list = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response] [data-doc-list][data-enhanced-gutter]",
        );
        const brief = list?.closest<HTMLElement>("[data-ws-enhanced-response]");
        if (!list || !brief || !brief.parentElement) return null;

        // Wrap the brief inside a simulated centered post-turn column with wide overhang enabled.
        const host = document.createElement("div");
        host.setAttribute("data-ws-post-turn", "");
        host.setAttribute("data-ws-has-enhanced-response", "");
        host.setAttribute("data-ws-enhanced-overhang", "");
        host.style.setProperty("--ws-enhanced-margin", "224px");
        host.style.width = "712px";
        host.style.marginLeft = "280px";
        brief.parentElement.insertBefore(host, brief);
        host.appendChild(brief);

        const header = brief.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        );
        const title = list.querySelector<HTMLElement>(
          ".ws-enhanced-gutter-title",
        );
        const body = list.querySelector<HTMLElement>("ul, ol");
        if (!header || !title || !body) return null;

        const hostRect = host.getBoundingClientRect();
        const headerRect = header.getBoundingClientRect();
        const titleRect = title.getBoundingClientRect();
        const bodyRect = body.getBoundingClientRect();
        return {
          hostLeft: Math.round(hostRect.left),
          hostRight: Math.round(hostRect.right),
          headerLeft: Math.round(headerRect.left),
          headerRight: Math.round(headerRect.right),
          titleLeft: Math.round(titleRect.left),
          titleRight: Math.round(titleRect.right),
          titleWidth: Math.round(titleRect.width),
          titleTop: Math.round(titleRect.top),
          bodyLeft: Math.round(bodyRect.left),
          bodyTop: Math.round(bodyRect.top),
        };
      });

      expect(overhang).not.toBeNull();
      // Header and body align flush with the centered column's left edge.
      expect(
        Math.abs(overhang!.headerLeft - overhang!.hostLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(overhang!.bodyLeft - overhang!.hostLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(overhang!.headerRight - overhang!.hostRight),
      ).toBeLessThanOrEqual(1);
      // Widened gutter heading overhangs 224px into the left margin outside the column.
      expect(overhang!.titleWidth).toBe(224);
      expect(overhang!.titleRight).toBeLessThan(overhang!.hostLeft);
      expect(overhang!.titleLeft).toBeLessThan(overhang!.hostLeft);
      expect(
        Math.abs(overhang!.titleTop - overhang!.bodyTop),
      ).toBeLessThanOrEqual(4);
    },
    60_000,
  );

  browserTest.concurrent(
    "keeps finding section severity dots adjacent to and centered on the first word even when titles wrap",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-finding-section]").first().waitFor();

      const dots = await page.evaluate(() => {
        const results: Array<{
          text: string;
          gapPx: number;
          midDiffY: number;
        }> = [];
        for (const section of document.querySelectorAll(
          "[data-doc-finding-section]",
        )) {
          const head = section.querySelector(".ws-enhanced-head");
          const dot = head?.querySelector<HTMLElement>(".rounded-full");
          if (!dot || !head) continue;
          const dr = dot.getBoundingClientRect();
          let node: Node | null = dot.nextSibling;
          while (node && node.nodeType !== Node.TEXT_NODE) {
            node = node.firstChild ?? node.nextSibling;
          }
          if (!node || !node.textContent) continue;
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, Math.min(6, node.textContent.length));
          const tr = range.getBoundingClientRect();
          results.push({
            text: head.textContent?.trim() ?? "",
            gapPx: Math.round(tr.left - dr.right),
            midDiffY: Math.abs(
              dr.top + dr.height / 2 - (tr.top + tr.height / 2),
            ),
          });
        }
        return results;
      });

      expect(dots.length).toBeGreaterThanOrEqual(2);
      for (const dot of dots) {
        expect(dot.gapPx, `${dot.text} dot-to-word gap`).toBeGreaterThanOrEqual(
          4,
        );
        expect(dot.gapPx, `${dot.text} dot-to-word gap`).toBeLessThanOrEqual(
          10,
        );
        expect(dot.midDiffY, `${dot.text} vertical center`).toBeLessThanOrEqual(
          2,
        );
      }
    },
    60_000,
  );

  browserTest.concurrent(
    "avoids stacking horizontal rules below enhanced response headers and finding distribution bars",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-finding-distribution]").first().waitFor();

      const desktop = await page.evaluate(() => {
        const audit = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response]:has([data-doc-finding-distribution])",
        );
        const rowsDoc = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response][data-ws-accented]:has([data-doc-rows])",
        );
        if (!audit || !rowsDoc) return null;
        const auditHeader = audit.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        )!;
        const distBar = audit.querySelector<HTMLElement>(
          "[data-doc-finding-distribution]",
        )!;
        const sections = audit.querySelectorAll<HTMLElement>(
          "[data-doc-finding-section]",
        );
        const sec0Rule = sections[0]?.querySelector(".ws-enhanced-head-rule");
        const sec1Rule = sections[1]?.querySelector<HTMLElement>(
          ".ws-enhanced-head-rule",
        );

        const rowsHeader = rowsDoc.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        )!;
        const rowsRule = rowsDoc.querySelector<HTMLElement>(
          "[data-doc-rows] .ws-enhanced-head-rule[data-leading-rule]",
        );

        // Measure narrow container fallback (<= 24rem) where .ws-enhanced-head-rule hides.
        const narrowHost = document.createElement("div");
        narrowHost.style.width = "320px";
        const narrowRows = rowsDoc.cloneNode(true) as HTMLElement;
        const narrowAudit = audit.cloneNode(true) as HTMLElement;
        narrowHost.append(narrowRows, narrowAudit);
        document.body.appendChild(narrowHost);
        const narrowRowsHeader = narrowRows.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        )!;
        const narrowRowsRule = narrowRows.querySelector<HTMLElement>(
          "[data-doc-rows] .ws-enhanced-head-rule",
        )!;
        const narrowAuditHeader = narrowAudit.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        )!;
        const narrow = {
          rowsHeaderBottom: parseFloat(
            getComputedStyle(narrowRowsHeader).borderBottomWidth,
          ),
          rowsRuleDisplay: getComputedStyle(narrowRowsRule).display,
          auditHeaderBottom: parseFloat(
            getComputedStyle(narrowAuditHeader).borderBottomWidth,
          ),
        };
        narrowHost.remove();

        return {
          auditHeaderBottom: parseFloat(
            getComputedStyle(auditHeader).borderBottomWidth,
          ),
          distHeight: distBar.getBoundingClientRect().height,
          sec0HasRule: Boolean(sec0Rule),
          sec1RuleHeight: sec1Rule
            ? sec1Rule.getBoundingClientRect().height
            : 0,
          rowsHeaderBottom: parseFloat(
            getComputedStyle(rowsHeader).borderBottomWidth,
          ),
          rowsRuleHeight: rowsRule
            ? rowsRule.getBoundingClientRect().height
            : 0,
          narrow,
        };
      });

      expect(desktop).not.toBeNull();
      expect(desktop!.auditHeaderBottom).toBe(0);
      expect(desktop!.distHeight).toBe(3);
      expect(desktop!.sec0HasRule).toBe(false);
      expect(desktop!.sec1RuleHeight).toBe(1);
      expect(desktop!.rowsHeaderBottom).toBe(0);
      expect(desktop!.rowsRuleHeight).toBe(1);
      expect(desktop!.narrow.rowsRuleDisplay).toBe("none");
      expect(desktop!.narrow.rowsHeaderBottom).toBe(1);
      expect(desktop!.narrow.auditHeaderBottom).toBe(0);
    },
    60_000,
  );

  browserTest.concurrent(
    "aligns discussion disclosure, artifact link, and toggle-row icons and labels on one spine",
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${server.url}#enhanced-response`);
      await page.locator("[data-doc-discussion] > summary").first().waitFor();

      const metrics = await page.evaluate(() => {
        const discussion = document.querySelector<HTMLElement>(
          "[data-ws-enhanced-response] [data-doc-discussion]",
        );
        const doc = discussion?.closest<HTMLElement>(
          "[data-ws-enhanced-response]",
        );
        if (!discussion || !doc || !doc.parentElement) return null;

        // Wrap in a simulated overhanging post-turn host with a matching toggle button.
        const host = document.createElement("div");
        host.setAttribute("data-ws-post-turn", "");
        host.setAttribute("data-ws-has-enhanced-response", "");
        host.setAttribute("data-ws-enhanced-overhang", "");
        host.style.setProperty("--ws-enhanced-margin", "224px");
        host.style.width = "712px";
        host.style.marginLeft = "280px";
        doc.parentElement.insertBefore(host, doc);
        host.appendChild(doc);

        const toggleRow = document.createElement("div");
        toggleRow.className = "ws-enhanced-toggle-row flex items-center gap-3";
        const toggleBtn = document.createElement("button");
        toggleBtn.className =
          "-ml-1 inline-flex items-center gap-1.5 rounded px-1 py-0.5 text-[12px] leading-[18px]";
        const toggleIcon = document.createElement("span");
        toggleIcon.className = "size-3.5 shrink-0 inline-block";
        const toggleLabel = document.createElement("span");
        toggleLabel.textContent = "Show agent response";
        toggleBtn.append(toggleIcon, toggleLabel);
        toggleRow.appendChild(toggleBtn);
        host.appendChild(toggleRow);

        const header = doc.querySelector<HTMLElement>(
          "[data-doc-enhanced-header]",
        )!;
        const discSvg = discussion.querySelector<SVGElement>("summary svg")!;
        const discLabel =
          discussion.querySelector<HTMLElement>("summary span")!;
        const artItem = doc.querySelector<HTMLElement>(
          "[data-doc-artifacts] > span",
        );
        const artIcon = artItem?.querySelector<SVGElement>("svg");
        const artLabel = artItem?.querySelector<HTMLElement>(":scope > span");

        return {
          headerLeft: Math.round(header.getBoundingClientRect().left),
          discIconLeft: Math.round(discSvg.getBoundingClientRect().left),
          discLabelLeft: Math.round(discLabel.getBoundingClientRect().left),
          toggleIconLeft: Math.round(toggleIcon.getBoundingClientRect().left),
          toggleLabelLeft: Math.round(toggleLabel.getBoundingClientRect().left),
          artIconLeft: artIcon
            ? Math.round(artIcon.getBoundingClientRect().left)
            : null,
          artLabelLeft: artLabel
            ? Math.round(artLabel.getBoundingClientRect().left)
            : null,
        };
      });

      expect(metrics).not.toBeNull();
      expect(
        Math.abs(metrics!.discIconLeft - metrics!.headerLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(metrics!.toggleIconLeft - metrics!.discIconLeft),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(metrics!.toggleLabelLeft - metrics!.discLabelLeft),
      ).toBeLessThanOrEqual(1);
      if (metrics!.artIconLeft !== null && metrics!.artLabelLeft !== null) {
        expect(
          Math.abs(metrics!.artIconLeft - metrics!.discIconLeft),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(metrics!.artLabelLeft - metrics!.discLabelLeft),
        ).toBeLessThanOrEqual(1);
      }
    },
    60_000,
  );

  browserTest.concurrent(
    "collapses PR cards and controlled findings without a full-height flash at animation end",
    async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`${server.url}#enhanced-response`);

      const card = page
        .locator(
          "[data-doc-pull-request]:not([data-doc-pull-request-collapsed])",
        )
        .first();
      await card.waitFor();
      await card.scrollIntoViewIfNeeded();

      const prHeights = await page.evaluate(async () => {
        const section = document.querySelector<HTMLElement>(
          "[data-doc-pull-request]:not([data-doc-pull-request-collapsed])",
        )!;
        const toggle = section.querySelector<HTMLButtonElement>(
          "[data-ghpr-collapse-toggle]",
        )!;
        const heights: number[] = [];
        const summaryOpacities: number[] = [];
        let running = true;
        const tick = () => {
          heights.push(section.getBoundingClientRect().height);
          const summary = section.querySelector<HTMLElement>(
            "[data-ghpr-collapsed-summary]",
          );
          if (summary) {
            const style = getComputedStyle(summary);
            summaryOpacities.push(
              style.display === "none" ? 0 : Number(style.opacity),
            );
          }
          if (running) requestAnimationFrame(tick);
        };
        heights.push(section.getBoundingClientRect().height);
        requestAnimationFrame(tick);
        toggle.click();
        await new Promise((r) => setTimeout(r, 520));
        running = false;
        const settledSummary = section.querySelector<HTMLElement>(
          "[data-ghpr-collapsed-summary]",
        );
        return {
          heights,
          summaryOpacities,
          collapsed: section.hasAttribute("data-doc-pull-request-collapsed"),
          closing: section.hasAttribute("data-ghpr-closing"),
          contentMounted: section.querySelector("[data-ghpr-content]") !== null,
          settledSummaryDisplay: settledSummary
            ? getComputedStyle(settledSummary).display
            : null,
          settledSummaryOpacity: settledSummary
            ? Number(getComputedStyle(settledSummary).opacity)
            : null,
        };
      });

      expect(prHeights.collapsed).toBe(true);
      expect(prHeights.closing).toBe(false);
      expect(prHeights.contentMounted).toBe(false);
      expect(prHeights.settledSummaryDisplay).toBe("flex");
      expect(prHeights.settledSummaryOpacity).toBe(1);
      // Inline summary starts hidden while the body begins collapsing and fades
      // in smoothly across multiple frames instead of popping from 0 to 1.
      expect(prHeights.summaryOpacities[0]).toBe(0);
      expect(
        prHeights.summaryOpacities.some((op) => op > 0.05 && op < 0.9),
      ).toBe(true);
      expect(prHeights.heights[0]!).toBeGreaterThan(
        prHeights.heights.at(-1)! + 50,
      );
      for (let i = 1; i < prHeights.heights.length; i += 1) {
        expect(prHeights.heights[i]!).toBeLessThanOrEqual(
          prHeights.heights[i - 1]! + 0.5,
        );
      }

      // Narrow width where the collapsed header wraps onto two lines must also
      // collapse and expand monotonically without a +20px jump or -20px snap.
      await page.setViewportSize({ width: 900, height: 750 });
      await card.scrollIntoViewIfNeeded();
      const narrowCycle = await page.evaluate(async () => {
        const section = document.querySelector<HTMLElement>(
          "[data-doc-pull-request][data-doc-pull-request-collapsed]",
        )!;
        const toggle = section.querySelector<HTMLButtonElement>(
          "[data-ghpr-collapse-toggle]",
        )!;
        const expandHeights: number[] = [];
        let running = true;
        let tick = () => {
          expandHeights.push(section.getBoundingClientRect().height);
          if (running) requestAnimationFrame(tick);
        };
        expandHeights.push(section.getBoundingClientRect().height);
        requestAnimationFrame(tick);
        toggle.click();
        await new Promise((r) => setTimeout(r, 450));
        running = false;

        const collapseHeights: number[] = [];
        const closingSummaryOpacities: number[] = [];
        const overlapPairs: Array<{ bodyOp: number; sumOp: number }> = [];
        running = true;
        tick = () => {
          collapseHeights.push(section.getBoundingClientRect().height);
          const summary = section.querySelector<HTMLElement>(
            "[data-ghpr-collapsed-summary]",
          );
          const body = section.querySelector<HTMLElement>(
            "[data-ghpr-content]",
          )?.parentElement;
          if (section.hasAttribute("data-ghpr-closing") && summary) {
            const style = getComputedStyle(summary);
            const sumOp = style.display === "none" ? 0 : Number(style.opacity);
            closingSummaryOpacities.push(sumOp);
            if (body) {
              overlapPairs.push({
                bodyOp: Number(getComputedStyle(body).opacity),
                sumOp,
              });
            }
          }
          if (running) requestAnimationFrame(tick);
        };
        collapseHeights.push(section.getBoundingClientRect().height);
        requestAnimationFrame(tick);
        toggle.click();
        await new Promise((r) => setTimeout(r, 520));
        running = false;

        return {
          expandHeights,
          collapseHeights,
          closingSummaryOpacities,
          overlapPairs,
        };
      });

      // Wrapped narrow header begins fading in during the collapse tail (no
      // dead pause waiting for settle) while avoiding double-exposed text
      // while the body is still visibly opaque.
      expect(narrowCycle.closingSummaryOpacities[0]).toBe(0);
      expect(narrowCycle.closingSummaryOpacities.some((op) => op > 0.05)).toBe(
        true,
      );
      for (const pair of narrowCycle.overlapPairs) {
        expect(pair.bodyOp > 0.15 && pair.sumOp > 0.1).toBe(false);
      }
      expect(narrowCycle.expandHeights.at(-1)!).toBeGreaterThan(
        narrowCycle.expandHeights[0]! + 50,
      );
      for (let i = 1; i < narrowCycle.expandHeights.length; i += 1) {
        expect(narrowCycle.expandHeights[i]!).toBeGreaterThanOrEqual(
          narrowCycle.expandHeights[i - 1]! - 0.5,
        );
      }
      expect(narrowCycle.collapseHeights[0]!).toBeGreaterThan(
        narrowCycle.collapseHeights.at(-1)! + 50,
      );
      for (let i = 1; i < narrowCycle.collapseHeights.length; i += 1) {
        expect(narrowCycle.collapseHeights[i]!).toBeLessThanOrEqual(
          narrowCycle.collapseHeights[i - 1]! + 0.5,
        );
      }

      await page.setViewportSize({ width: 1280, height: 900 });

      const expandAll = page
        .getByRole("button", { name: "Expand all" })
        .first();
      await expandAll.scrollIntoViewIfNeeded();
      await expandAll.click();
      await page.waitForTimeout(400);

      const detailsHeights = await page.evaluate(async () => {
        const collapseAll = Array.from(
          document.querySelectorAll("button"),
        ).find((b) => b.textContent?.trim() === "Collapse all")!;
        const scope =
          collapseAll.closest("section") ??
          collapseAll.parentElement!.parentElement!;
        const details =
          scope.querySelector<HTMLDetailsElement>("details[open]")!;
        const heights: number[] = [];
        let running = true;
        const tick = () => {
          heights.push(details.getBoundingClientRect().height);
          if (running) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        collapseAll.click();
        await new Promise((r) => setTimeout(r, 450));
        running = false;
        return {
          heights,
          open: details.open,
          closing: details.hasAttribute("data-ws-closing"),
        };
      });

      expect(detailsHeights.open).toBe(false);
      expect(detailsHeights.closing).toBe(false);
      expect(detailsHeights.heights[0]!).toBeGreaterThan(
        detailsHeights.heights.at(-1)! + 50,
      );
      for (let i = 1; i < detailsHeights.heights.length; i += 1) {
        expect(detailsHeights.heights[i]!).toBeLessThanOrEqual(
          detailsHeights.heights[i - 1]! + 0.5,
        );
      }
    },
    60_000,
  );
});
