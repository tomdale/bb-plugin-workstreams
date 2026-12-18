// @vitest-environment jsdom
// Renders the real sidebar and Home markup in jsdom, then measures computed
// typography in Chrome with the plugin's stylesheets, so the cascade between
// the semantic `ws-text-*` roles, caller classes, and Tailwind utilities is
// checked the way BB applies it.
import { readFileSync } from "node:fs";
import {
  ReadableStream,
  TransformStream,
  WritableStream,
} from "node:stream/web";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { Row } from "../../src/app/sidebar/Row.tsx";
import { afterEach, beforeEach, describe, expect } from "vitest";
import { SIDEBAR_GEOMETRY } from "../../src/app/sidebar/tokens.ts";
import { section, sidebarThread } from "./fixtures.ts";
import { link, trackedPullRequest } from "./pull-request-fixtures.ts";
import { decisionFor, mountHome } from "./home-mount.tsx";
import { mountWithBands } from "./sidebar-fixture.tsx";

// jsdom's environment leaves out Node's web streams, which Playwright needs
// when it loads, so the fixture is imported after they are restored.
Object.assign(globalThis, { TransformStream, ReadableStream, WritableStream });
const { browserTest, browserUnavailable } =
  await import("./browser-fixture.ts");

const css = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const pluginStyles =
  css("../../src/app/home/home.css") + css("../../src/app/styles.css");

/**
 * `bb plugin build` compiles Tailwind, which is not installed for tests.
 * These are the utilities the measured elements use, as Tailwind v4 emits
 * them: inside the `utilities` cascade layer, which the plugin's unlayered
 * stylesheets outrank whatever their specificity.
 */
const utilities = `@layer utilities {
  .relative { position: relative; }
  .absolute { position: absolute; }
  .inset-0 { inset: 0; }
  .flex { display: flex; }
  .flex-col { flex-direction: column; }
  .flex-1 { flex: 1; }
  .shrink-0 { flex-shrink: 0; }
  .gap-1\\.5 { gap: 0.375rem; }
  .gap-2 { gap: 0.5rem; }
  .gap-x-1\\.5 { column-gap: 0.375rem; }
  .gap-y-\\[1px\\] { row-gap: 1px; }
  .items-center { align-items: center; }
  .items-start { align-items: flex-start; }
  .items-end { align-items: flex-end; }
  .items-baseline { align-items: baseline; }
  .min-w-0 { min-width: 0; }
  .min-h-4 { min-height: 1rem; }
  .h-4 { height: 1rem; }
  .h-5 { height: 1.25rem; }
  .h-6 { height: 1.5rem; }
  .h-7 { height: 1.75rem; }
  .h-\\[15px\\] { height: 15px; }
  .h-\\[19px\\] { height: 19px; }
  .h-\\[21px\\] { height: 21px; }
  .size-5 { width: 1.25rem; height: 1.25rem; }
  .max-w-0 { max-width: 0; }
  .max-w-\\[45\\%\\] { max-width: 45%; }
  .overflow-hidden { overflow: hidden; }
  .-ml-1\\.5 { margin-left: -0.375rem; }
  .ml-auto { margin-left: auto; }
  .pr-2 { padding-right: 0.5rem; }
  .py-1\\.5 { padding-block: 0.375rem; }
  .group\\/row:hover .group-hover\\/row\\:max-w-6 { max-width: 1.5rem; }
  .group\\/row:hover .group-hover\\/row\\:ml-0 { margin-left: 0; }
  .group\\/row:hover .group-hover\\/row\\:opacity-100 { opacity: 1; }
  .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .text-\\[11px\\] { font-size: 11px; }
  .text-\\[12px\\] { font-size: 12px; }
  .text-\\[13px\\] { font-size: 13px; }
  .font-normal { font-weight: 400; }
  .font-\\[450\\] { font-weight: 450; }
  .font-medium { font-weight: 500; }
  .font-semibold { font-weight: 600; }
  .leading-none { line-height: 1; }
  .leading-\\[14px\\] { line-height: 14px; }
  .leading-\\[18px\\] { line-height: 18px; }
  .leading-4 { line-height: 1rem; }
  .leading-5 { line-height: 1.25rem; }
  .leading-\\[1\\.2\\] { line-height: 1.2; }
  .uppercase { text-transform: uppercase; }
}`;

/** BB's theme values for the Home group name's text-sm size. */
const theme = `:root { --text-sm: 14px; --text-sm--line-height: 20px; font-size: 16px; font-family: sans-serif; }`;

type Type = { size: string; weight: string; line: string; height: number };

/**
 * Tags each named element with `data-probe` in jsdom, then loads the whole
 * document into Chrome and reads each probe's computed type.
 */
async function measure(
  page: import("playwright-core").Page,
  probes: Record<string, Element>,
): Promise<Record<string, Type>> {
  for (const [name, el] of Object.entries(probes))
    el.setAttribute("data-probe", name);
  await page.setContent(
    `<style>${theme}${utilities}${pluginStyles}</style>${document.body.innerHTML}`,
  );
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("[data-probe]")].map((el) => {
        const style = getComputedStyle(el);
        return [
          el.dataset.probe!,
          {
            size: style.fontSize,
            weight: style.fontWeight,
            line: style.lineHeight,
            height: el.getBoundingClientRect().height,
          },
        ];
      }),
    ),
  );
}

const sections = [
  section("sec_split", "Studio › App"),
  section("sec_plain", "Prompting"),
];

/** The element whose own text is exactly `text`. */
const byText = (root: HTMLElement, text: string) =>
  within(root).getByText(
    (_, el) =>
      el?.textContent === text &&
      [...el.children].every((child) => child.textContent !== text),
  );

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe.skipIf(browserUnavailable)(
  "sidebar typography in the browser",
  { timeout: 30_000 },
  () => {
    browserTest(
      "keeps row emphasis, title lines, and row heights",
      async ({ page }) => {
        const at = Date.now();
        const slot = await mountWithBands(
          [
            sidebarThread("unread", {
              sectionId: "sec_plain",
              title: "Unread thread",
              isUnread: true,
            }),
            sidebarThread("read", {
              sectionId: "sec_plain",
              title: "Read thread",
            }),
            sidebarThread("beta", {
              sectionId: "sec_split",
              title: "Active thread",
            }),
            sidebarThread("child", {
              sectionId: "sec_split",
              parentThreadId: "beta",
              title: "Nested child",
            }),
            sidebarThread("asking", {
              sectionId: "sec_plain",
              title: "Asking thread",
              latestAttentionAt: at,
            }),
          ],
          {
            sections,
            analysis: { asking: decisionFor(at, "Ship it?") },
            settings: { showRecent: false },
          },
        );
        const upNext = await slot.findByRole("region", { name: "Up Next" });
        const plain = slot.getByRole("region", { name: "Prompting" });
        const split = slot.getByRole("region", { name: "Studio › App" });
        await waitFor(() => within(split).getByText("Nested child"));
        const row = (region: HTMLElement, title: string) =>
          within(region).getByRole("link", { name: title }).closest(".ws-row")!;
        const title = (region: HTMLElement, title: string) =>
          row(region, title).querySelector(".ws-text-thread")!;

        const type = await measure(page, {
          unread: title(plain, "Unread thread"),
          read: title(plain, "Read thread"),
          active: title(split, "Active thread"),
          child: title(split, "Nested child"),
          twoLine: title(upNext, "Asking thread, Needs input"),
          rootRow: row(plain, "Read thread"),
          childRow: row(split, "Nested child"),
        });
        slot.lifecycle.unmount();

        for (const name of ["unread", "read", "active", "child", "twoLine"])
          expect(type[name]!.size, name).toBe("13px");
        expect(type.unread!.weight).toBe("500");
        expect(type.active!.weight).toBe("400");
        expect(type.read!.weight).toBe("400");
        expect(type.child!.weight).toBe("400");
        expect(type.read!.line).toBe("18px");
        expect(type.unread!.line).toBe("18px");
        expect(type.child!.line).toBe("18px");
        expect(type.twoLine!.line).toBe("18px");
        expect(type.rootRow!.height).toBe(SIDEBAR_GEOMETRY.row.rootHeight);
        expect(type.childRow!.height).toBe(SIDEBAR_GEOMETRY.row.childHeight);
        expect(type.rootRow!.height).toBe(type.childRow!.height);
      },
    );

    browserTest(
      "keeps read-row title and timestamp geometry when activation changes",
      async ({ page }) => {
        const fontPath =
          "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2";
        const font = readFileSync(new URL(fontPath, import.meta.url)).toString(
          "base64",
        );
        for (const title of [
          "Reading changes",
          "Reviewing a long sidebar title that must truncate at the available width",
        ]) {
          const thread = sidebarThread("stable", { title });
          const props = {
            thread,
            depth: 0,
            active: false,
            onNavigate: () => undefined,
          };
          const slot = renderSlot({ component: Row }, props, {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
            rpc: {
              prefs: () => ({ prefs: { sidebar: { timestamps: "show" } } }),
            },
          });
          await waitFor(() =>
            expect(
              slot.container.querySelector("[data-timestamp]"),
            ).not.toBeNull(),
          );
          const geometry = async () => {
            await page.setContent(
              `<style>${theme}${utilities}${pluginStyles}@font-face { font-family: RowTest; font-weight: 100 900; src: url(data:font/woff2;base64,${font}); } .ws-row { width: 280px; font-family: RowTest; }</style>${slot.container.innerHTML}`,
            );
            await page.evaluate(() => document.fonts.ready);
            return page.evaluate(() => {
              const row = document.querySelector(".ws-row")!;
              const title = row.querySelector(".ws-text-thread")!;
              const range = document.createRange();
              range.selectNodeContents(title);
              const rect = (el: Element | Range) => {
                const { x, y, width, height } = el.getBoundingClientRect();
                return { x, y, width, height };
              };
              return {
                weight: getComputedStyle(title).fontWeight,
                row: rect(row),
                title: rect(title),
                ink: rect(range),
                timestamp: rect(row.querySelector("[data-timestamp]")!),
                status: rect(row.querySelector(".ws-status-slot")!),
              };
            });
          };
          expect(slot.getByText(title)).toBeTruthy();
          const before = await geometry();
          expect(before.weight).toBe("400");
          slot.rerender(<Row {...props} active />);
          expect(slot.getByRole("link").getAttribute("aria-current")).toBe(
            "page",
          );
          expect(await geometry()).toEqual(before);
          slot.rerender(<Row {...props} />);
          expect(slot.getByRole("link").hasAttribute("aria-current")).toBe(
            false,
          );
          expect(await geometry()).toEqual(before);
          slot.lifecycle.unmount();
        }
      },
    );

    browserTest(
      "sets workstream names in the type of each place they appear",
      async ({ page }) => {
        const slot = await mountWithBands(
          [
            sidebarThread("live-split", {
              sectionId: "sec_split",
              title: "Live split",
            }),
            sidebarThread("live-plain", {
              sectionId: "sec_plain",
              title: "Live plain",
            }),
            sidebarThread("arch-split", {
              sectionId: "sec_split",
              title: "Archived split",
              isArchived: true,
              archivedAt: 200,
            }),
            sidebarThread("arch-plain", {
              sectionId: "sec_plain",
              title: "Archived plain",
              isArchived: true,
              archivedAt: 100,
            }),
          ],
          {
            sections,
            settings: {
              showRecent: false,
              showUpNext: false,
              showArchived: true,
            },
            archived: {
              status: "ready",
              hasNextPage: false,
              isFetchingNextPage: false,
              isFetchNextPageError: false,
              fetchNextPage: async () => undefined,
            },
          },
        );
        fireEvent.click(slot.getByRole("button", { name: /^Archived\d*$/ }));
        const group = (region: string) =>
          slot.getByRole("region", { name: region }) as HTMLElement;
        // A live group folds from the chevron beside its name, so the name
        // sits in the chevron's parent.
        const heading = (region: string, name: string) =>
          within(group(region)).getByRole("button", {
            name: new RegExp(`^(Collapse|Expand) ${name}`),
          }).parentElement as HTMLElement;
        // An archived group folds from one compact row button that carries
        // its name and count.
        const archivedHeading = (region: string, name: string) =>
          within(group(region)).getByRole("button", {
            name: new RegExp(`^${name}`),
          }) as HTMLElement;
        const type = await measure(page, {
          headerPlain: byText(heading("Prompting", "Prompting"), "Prompting"),
          headerOwner: byText(
            heading("Studio › App", "Studio › App"),
            "Studio",
          ),
          headerArea: byText(heading("Studio › App", "Studio › App"), "App"),
          archivedPlain: byText(
            archivedHeading("Archived Prompting", "Prompting"),
            "Prompting",
          ),
          archivedOwner: byText(
            archivedHeading("Archived Studio › App", "Studio › App"),
            "Studio",
          ),
          archivedArea: byText(
            archivedHeading("Archived Studio › App", "Studio › App"),
            "App",
          ),
        });
        slot.lifecycle.unmount();

        // Sidebar headers: plain and grouped workstream names use semibold
        // (600) while the group prefix steps down to medium (500), all at 13px
        // on a 1.2 line.
        expect(type.headerPlain).toMatchObject({
          size: "13px",
          weight: "600",
          line: "15.6px",
        });
        expect(type.headerOwner).toMatchObject({
          size: "13px",
          weight: "500",
          line: "15.6px",
        });
        expect(type.headerArea).toMatchObject({
          size: "13px",
          weight: "600",
          line: "15.6px",
        });
        // Archived groups keep their smaller 12px semibold names.
        expect(type.archivedPlain).toMatchObject({
          size: "12px",
          weight: "600",
        });
        for (const part of [type.archivedOwner, type.archivedArea])
          expect(part).toMatchObject({ size: "12px", weight: "600" });
      },
    );

    browserTest(
      "keeps Home's own type for workstream names",
      async ({ page }) => {
        const slot = await mountHome({
          sections,
          threads: [
            sidebarThread("one", { sectionId: "sec_split", title: "One" }),
            sidebarThread("two", { sectionId: "sec_plain", title: "Two" }),
          ],
        });
        await waitFor(() =>
          expect(
            document.querySelectorAll(".ws-home-group-name").length,
          ).toBeGreaterThanOrEqual(2),
        );
        const names = [
          ...document.querySelectorAll<HTMLElement>(".ws-home-group-name"),
        ];
        const plain = names.find((el) => el.textContent === "Prompting")!;
        const split = names.find((el) => el.textContent === "Studio › App")!;
        const type = await measure(page, {
          plain,
          owner: byText(split, "Studio"),
          area: byText(split, "App"),
        });
        slot.lifecycle.unmount();

        for (const name of ["plain", "owner", "area"])
          expect(type[name], name).toMatchObject({
            size: "14px",
            weight: "600",
            line: "20px",
          });
      },
    );

    browserTest(
      "keeps a multi-line row's title and subtitle completely unshifted when floating hover actions reveal",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const thread = sidebarThread("two-line", {
          title: "Preparing the release checklist for Friday",
        });
        const slot = renderSlot(
          { component: Row },
          {
            thread,
            depth: 0,
            active: false,
            placement: "pinned",
            subtitle:
              "Confirm whether to run the full staging verification suite before tagging",
            onNavigate: () => undefined,
          },
          {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
          },
        );
        await page.setContent(
          `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 280px; }</style>${slot.container.innerHTML}`,
        );
        slot.lifecycle.unmount();

        const measureWidths = () =>
          page.evaluate(() => {
            const row = document.querySelector(".ws-row")!;
            const title = row.querySelector(".ws-text-thread")!;
            const subtitle = row.querySelector(".ws-row-sub")!;
            const actions = row.querySelector(".ws-row-actions")!;
            const actionStyle = getComputedStyle(actions);
            return {
              titleWidth: title.getBoundingClientRect().width,
              subtitleWidth: subtitle.getBoundingClientRect().width,
              actionsOpacity: actionStyle.opacity,
              actionsPointerEvents: actionStyle.pointerEvents,
            };
          });

        const rest = await measureWidths();
        expect(rest.actionsOpacity).toBe("0");
        expect(rest.actionsPointerEvents).toBe("none");

        await page.locator(".ws-row").hover();
        const hovered = await measureWidths();
        expect(hovered.actionsOpacity).toBe("1");
        expect(hovered.actionsPointerEvents).toBe("auto");
        // Floating overlay hover actions cause zero width reflow on both title and subtitle.
        expect(hovered.titleWidth).toBe(rest.titleWidth);
        expect(hovered.subtitleWidth).toBe(rest.subtitleWidth);
      },
    );

    browserTest(
      "keeps a row's title vertically steady when a hover timestamp reveals",
      async ({ page }) => {
        const fontPath =
          "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2";
        const font = readFileSync(new URL(fontPath, import.meta.url)).toString(
          "base64",
        );
        const thread = sidebarThread("hover-age", {
          title: "Preparing the release checklist for Friday",
          latestAttentionAt: Date.now() - 60 * 60 * 1000,
        });
        for (const subtitle of [
          "Confirm whether to run the full staging verification suite",
          null,
        ]) {
          const slot = renderSlot(
            { component: Row },
            {
              thread,
              depth: 0,
              active: false,
              placement: "pinned",
              subtitle,
              onNavigate: () => undefined,
            },
            {
              sidebarThreads: {
                status: "ready",
                threads: [thread],
                sections: [],
                projects: [],
              },
              rpc: {
                prefs: () => ({
                  prefs: { sidebar: { timestamps: "hover" } },
                }),
              },
            },
          );
          await waitFor(() =>
            expect(
              slot.container
                .querySelector("[data-timestamp]")
                ?.getAttribute("data-timestamp"),
            ).toBe("hover"),
          );
          await page.setContent(
            `<style>${theme}${utilities}${pluginStyles}@font-face { font-family: RowTest; font-weight: 100 900; src: url(data:font/woff2;base64,${font}); } * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 280px; font-family: RowTest; }</style>${slot.container.innerHTML}`,
          );
          slot.lifecycle.unmount();
          await page.evaluate(() => document.fonts.ready);

          const measureTitle = () =>
            page.evaluate(() => {
              const row = document.querySelector(".ws-row")!;
              const title = row.querySelector(".ws-text-thread")!;
              const age = row.querySelector("[data-timestamp]")!;
              return {
                titleY: title.getBoundingClientRect().y,
                titleHeight: title.getBoundingClientRect().height,
                rowHeight: row.getBoundingClientRect().height,
                ageDisplay: getComputedStyle(age).display,
              };
            });

          await page.mouse.move(0, 500);
          const rest = await measureTitle();
          expect(rest.ageDisplay).toBe("none");

          await page.locator(".ws-row").hover();
          const hovered = await measureTitle();
          expect(hovered.ageDisplay).toBe("flex");
          expect(hovered.titleY).toBe(rest.titleY);
          expect(hovered.rowHeight).toBe(rest.rowHeight);
        }
      },
    );

    browserTest(
      "places workstream inline beside the title and keeps PR status stationary beside bottom-right hover actions",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const thread = sidebarThread("up-next-pr", {
          title: "Fix connection pool leak",
          isUnread: true,
          latestAttentionAt: Date.now() - 5 * 60 * 1000,
        });
        const pr = trackedPullRequest({
          id: "pr_46",
          number: 46,
          status: "ready",
          links: [link("up-next-pr")],
        });
        const slot = renderSlot(
          { component: Row },
          {
            thread,
            depth: 0,
            active: false,
            placement: "up-next",
            multiline: true,
            subtitle:
              "Approve the 30s drain timeout before tagging 2.4 so active connections finish cleanly",
            workstream: {
              name: "Platform › Builds",
              color: { hue: 48, level: 0 },
              prefixColor: { hue: 48, level: 0 },
            },
            onNavigate: () => undefined,
          },
          {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
            rpc: {
              prefs: () => ({
                prefs: {
                  sidebar: { timestamps: "show", showPullRequests: true },
                },
              }),
              pullRequests: () => ({ items: [pr] }),
            } as never,
          },
        );
        await waitFor(() =>
          expect(
            slot.container.querySelector("[data-pr-badge]"),
          ).not.toBeNull(),
        );
        await page.setContent(
          `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 300px; }</style>${slot.container.innerHTML}`,
        );
        slot.lifecycle.unmount();

        const measure = () =>
          page.evaluate(() => {
            const row = document.querySelector(".ws-row")!;
            const title = row
              .querySelector(".ws-text-thread")!
              .getBoundingClientRect();
            const ws = row
              .querySelector(".ws-row-workstream")!
              .getBoundingClientRect();
            const sub = row
              .querySelector(".ws-row-sub")!
              .getBoundingClientRect();
            const prBadge = row
              .querySelector("[data-pr-badge]")!
              .getBoundingClientRect();
            const actions = row
              .querySelector(".ws-row-actions")!
              .getBoundingClientRect();
            const actionsStyle = getComputedStyle(
              row.querySelector(".ws-row-actions")!,
            );
            return {
              title: {
                x: title.x,
                y: title.y,
                right: title.right,
                bottom: title.bottom,
              },
              ws: { x: ws.x, y: ws.y, right: ws.right, bottom: ws.bottom },
              sub: { x: sub.x, y: sub.y, width: sub.width, bottom: sub.bottom },
              prBadge: {
                x: prBadge.x,
                y: prBadge.y,
                right: prBadge.right,
                bottom: prBadge.bottom,
              },
              actions: {
                x: actions.x,
                y: actions.y,
                right: actions.right,
                bottom: actions.bottom,
                opacity: actionsStyle.opacity,
              },
            };
          });

        const rest = await measure();
        // Workstream sits inline to the right of the title, vertically centered.
        expect(rest.ws.x).toBeGreaterThan(rest.title.right);
        const titleMid = (rest.title.y + rest.title.bottom) / 2;
        const wsMid = (rest.ws.y + rest.ws.bottom) / 2;
        expect(Math.abs(wsMid - titleMid)).toBeLessThanOrEqual(1);
        // PR badge sits on the bottom row aligned with the bottom of the description.
        expect(rest.prBadge.y).toBeGreaterThanOrEqual(rest.title.bottom);
        expect(
          Math.abs(rest.prBadge.bottom - rest.sub.bottom),
        ).toBeLessThanOrEqual(2);

        await page.locator(".ws-row").hover();
        const hovered = await measure();
        expect(hovered.actions.opacity).toBe("1");
        // Hover actions sit on the bottom row, immediately left of the stationary PR badge.
        expect(hovered.actions.right).toBeLessThanOrEqual(hovered.prBadge.x);
        expect(
          Math.abs(hovered.actions.bottom - hovered.sub.bottom),
        ).toBeLessThanOrEqual(3);
        expect(hovered.prBadge.x).toBe(rest.prBadge.x);
        expect(hovered.prBadge.y).toBe(rest.prBadge.y);
        expect(hovered.sub.width).toBe(rest.sub.width);
      },
    );

    browserTest(
      "right-aligns workstream labels and lets a long label use remaining title-line space",
      async ({ page }) => {
        const thread = sidebarThread("ws-wide", {
          title: "Reviewing billing",
          latestAttentionAt: Date.now(),
        });
        const slot = renderSlot(
          { component: Row },
          {
            thread,
            depth: 0,
            active: false,
            placement: "up-next",
            work: { kind: "none" },
            workstream: {
              name: "Platform › Compliance and Audit",
              color: { hue: 28, level: 0 },
              prefixColor: { hue: 28, level: 0 },
            },
            multiline: true,
            subtitle: "Checked retention rules",
            onNavigate: () => undefined,
          },
          {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
            rpc: {
              prefs: () => ({
                prefs: { sidebar: { timestamps: "hover" } },
              }),
            } as never,
          },
        );
        await waitFor(() =>
          expect(
            slot.container
              .querySelector("[data-timestamp]")
              ?.getAttribute("data-timestamp"),
          ).toBe("hover"),
        );
        await page.setContent(
          `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 380px; }</style>${slot.container.innerHTML}`,
        );
        slot.lifecycle.unmount();

        const measure = () =>
          page.evaluate(() => {
            const row = document.querySelector(".ws-row")!;
            const titleLine = row
              .querySelector(".ws-row-title-line")!
              .getBoundingClientRect();
            const title = row
              .querySelector(".ws-text-thread")!
              .getBoundingClientRect();
            const ws = row.querySelector(".ws-row-workstream")!;
            const wsRect = ws.getBoundingClientRect();
            const wsText = ws.firstElementChild as HTMLElement;
            const age = row.querySelector("[data-timestamp]") as HTMLElement;
            const ageRect = age.getBoundingClientRect();
            const mask = row.querySelector(
              ".ws-row-title-hover-mask",
            ) as HTMLElement;
            const maskImage =
              getComputedStyle(mask).webkitMaskImage ||
              getComputedStyle(mask).maskImage;
            return {
              titleLineRight: titleLine.right,
              titleRight: title.right,
              wsLeft: wsRect.left,
              wsRight: wsRect.right,
              wsTruncated: wsText.scrollWidth > wsText.clientWidth + 1,
              ageRight: ageRect.right,
              ageVisible: getComputedStyle(age).display !== "none",
              masked: maskImage !== "none" && maskImage !== "",
            };
          });

        const rest = await measure();
        // Workstream is right-aligned to the title line's right edge at rest,
        // with empty breathing room between the short title and the label,
        // and uses the remaining width instead of truncating at 45%.
        expect(rest.ageVisible).toBe(false);
        expect(rest.masked).toBe(false);
        expect(rest.wsLeft - rest.titleRight).toBeGreaterThan(20);
        expect(
          Math.abs(rest.titleLineRight - rest.wsRight),
        ).toBeLessThanOrEqual(1);
        expect(rest.wsTruncated).toBe(false);

        // Hover overlays the timestamp at the right edge and fades Line 1's
        // tail without shifting the title or workstream label.
        await page.locator(".ws-row").hover();
        const hovered = await measure();
        expect(hovered.ageVisible).toBe(true);
        expect(hovered.masked).toBe(true);
        expect(hovered.titleRight).toBe(rest.titleRight);
        expect(hovered.wsLeft).toBe(rest.wsLeft);
        expect(hovered.wsRight).toBe(rest.wsRight);
        expect(
          Math.abs(hovered.titleLineRight - hovered.ageRight),
        ).toBeLessThanOrEqual(1);
        expect(hovered.wsTruncated).toBe(false);
      },
    );

    browserTest(
      "keeps short workstream labels untruncated beside a long overflowing title",
      async ({ page }) => {
        const thread = sidebarThread("ws-short", {
          title:
            "Explaining connector routing across multiple local harnesses and tools",
          latestAttentionAt: Date.now(),
        });
        const slot = renderSlot(
          { component: Row },
          {
            thread,
            depth: 0,
            active: false,
            placement: "up-next",
            work: { kind: "none" },
            workstream: {
              name: "pi",
              color: { hue: 145, level: 0 },
            },
            multiline: true,
            subtitle: "Verified connector setup",
            onNavigate: () => undefined,
          },
          {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
            rpc: {
              prefs: () => ({
                prefs: { sidebar: { timestamps: "hover" } },
              }),
            } as never,
          },
        );
        await waitFor(() =>
          expect(
            slot.container.querySelector(".ws-row-workstream"),
          ).not.toBeNull(),
        );
        await page.setContent(
          `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 280px; }</style>${slot.container.innerHTML}`,
        );
        slot.lifecycle.unmount();

        const measured = await page.evaluate(() => {
          const row = document.querySelector(".ws-row")!;
          const title = row.querySelector(".ws-text-thread") as HTMLElement;
          const wsText = row.querySelector(".ws-row-workstream")!
            .firstElementChild as HTMLElement;
          return {
            titleTruncated: title.scrollWidth > title.clientWidth + 1,
            wsTruncated: wsText.scrollWidth > wsText.clientWidth + 1,
            wsText: wsText.textContent?.trim() ?? "",
          };
        });
        expect(measured.titleTruncated).toBe(true);
        expect(measured.wsTruncated).toBe(false);
        expect(measured.wsText).toBe("pi");
      },
    );

    browserTest(
      "overlays hover metadata on compact 1-line rows without shifting title, workstream, or PR badge",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const pr = trackedPullRequest({
          id: "pr_102",
          number: 102,
          status: "merged",
          links: [link("compact-overlay")],
        });
        for (const placement of ["archived", "pinned"] as const) {
          const thread = sidebarThread("compact-overlay", {
            title: "Reviewing compact review replay",
            isArchived: placement === "archived",
            latestAttentionAt: Date.now() - 24 * 60 * 60 * 1000,
          });
          const slot = renderSlot(
            { component: Row },
            {
              thread,
              depth: 0,
              active: false,
              placement,
              work: { kind: "none" },
              workstream: {
                name: "Vercel Agent › Code Review",
                color: { hue: 28, level: 0 },
                prefixColor: { hue: 28, level: 0 },
              },
              multiline: false,
              onNavigate: () => undefined,
            },
            {
              sidebarThreads: {
                status: "ready",
                threads: [thread],
                sections: [],
                projects: [],
              },
              rpc: {
                prefs: () => ({
                  prefs: {
                    sidebar: { timestamps: "hover", showPullRequests: true },
                  },
                }),
                pullRequests: () => ({ items: [pr] }),
              } as never,
            },
          );
          await waitFor(() => {
            expect(
              slot.container
                .querySelector("[data-timestamp]")
                ?.getAttribute("data-timestamp"),
            ).toBe("hover");
            expect(
              slot.container.querySelector("[data-pr-badge]"),
            ).not.toBeNull();
          });
          await page.setContent(
            `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 300px; }</style>${slot.container.innerHTML}`,
          );
          slot.lifecycle.unmount();

          const measure = () =>
            page.evaluate(() => {
              const row = document.querySelector(".ws-row")!;
              const title = row
                .querySelector(".ws-text-thread")!
                .getBoundingClientRect();
              const ws = row
                .querySelector(".ws-row-workstream")!
                .getBoundingClientRect();
              const badge = row
                .querySelector("[data-pr-badge]")!
                .getBoundingClientRect();
              const age = row.querySelector("[data-timestamp]") as HTMLElement;
              const ageRect = age.getBoundingClientRect();
              const actions = row.querySelector(
                ".ws-row-actions",
              ) as HTMLElement | null;
              const mask = row.querySelector(
                ".ws-row-title-hover-mask",
              ) as HTMLElement;
              const maskImage =
                getComputedStyle(mask).webkitMaskImage ||
                getComputedStyle(mask).maskImage;
              return {
                height: row.getBoundingClientRect().height,
                titleWidth: title.width,
                wsLeft: ws.left,
                wsRight: ws.right,
                badgeLeft: badge.left,
                badgeRight: badge.right,
                ageVisible: getComputedStyle(age).display !== "none",
                ageRight: ageRect.right,
                actionsOpacity: actions
                  ? getComputedStyle(actions).opacity
                  : null,
                masked: maskImage !== "none" && maskImage !== "",
              };
            });

          await page.mouse.move(0, 500);
          const rest = await measure();
          expect(rest.height).toBe(24);
          expect(rest.ageVisible).toBe(false);
          expect(rest.masked).toBe(false);
          if (placement === "pinned") expect(rest.actionsOpacity).toBe("0");

          await page.locator(".ws-row").hover();
          const hovered = await measure();
          expect(hovered.height).toBe(24);
          expect(hovered.ageVisible).toBe(true);
          expect(hovered.masked).toBe(true);
          if (placement === "pinned") expect(hovered.actionsOpacity).toBe("1");
          // Hover overlay never shifts title, workstream label, or PR badge.
          expect(hovered.titleWidth).toBe(rest.titleWidth);
          expect(hovered.wsLeft).toBe(rest.wsLeft);
          expect(hovered.wsRight).toBe(rest.wsRight);
          expect(hovered.badgeLeft).toBe(rest.badgeLeft);
          expect(hovered.badgeRight).toBe(rest.badgeRight);
          expect(hovered.ageRight).toBeLessThanOrEqual(hovered.badgeLeft);
        }
      },
    );

    browserTest(
      "shows only wake time on compact snoozed rows and fades it under hover actions without reflow",
      async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        const thread = sidebarThread("snoozed-compact", {
          title: "Follow up on launch checklist",
          latestAttentionAt: Date.now() - 2 * 60 * 60 * 1000,
        });
        const slot = renderSlot(
          { component: Row },
          {
            thread,
            depth: 0,
            active: false,
            placement: "snoozed",
            context: "9am",
            work: { kind: "none" },
            multiline: false,
            onNavigate: () => undefined,
          },
          {
            sidebarThreads: {
              status: "ready",
              threads: [thread],
              sections: [],
              projects: [],
            },
            rpc: {
              prefs: () => ({
                prefs: { sidebar: { timestamps: "show" } },
              }),
            } as never,
          },
        );
        await waitFor(() =>
          expect(slot.container.textContent).toContain("9am"),
        );
        // Wake time replaces age instead of rendering both.
        expect(slot.container.querySelector("[data-timestamp]")).toBeNull();
        await page.setContent(
          `<style>${theme}${utilities}${pluginStyles} * { box-sizing: border-box; } button { padding: 0; border: 0; } .ws-row { width: 280px; }</style>${slot.container.innerHTML}`,
        );
        slot.lifecycle.unmount();

        const measure = () =>
          page.evaluate(() => {
            const row = document.querySelector(".ws-row")!;
            const title = row
              .querySelector(".ws-text-thread")!
              .getBoundingClientRect();
            const wake = row.querySelector(
              ".ws-row-compact-time",
            ) as HTMLElement;
            const actions = row.querySelector(".ws-row-actions") as HTMLElement;
            return {
              titleWidth: title.width,
              wakeOpacity: getComputedStyle(wake).opacity,
              actionsOpacity: getComputedStyle(actions).opacity,
            };
          });

        await page.mouse.move(0, 500);
        const rest = await measure();
        expect(rest.wakeOpacity).toBe("1");
        expect(rest.actionsOpacity).toBe("0");

        await page.locator(".ws-row").hover();
        const hovered = await measure();
        expect(hovered.titleWidth).toBe(rest.titleWidth);
        expect(hovered.wakeOpacity).toBe("0");
        expect(hovered.actionsOpacity).toBe("1");
      },
    );
  },
);
