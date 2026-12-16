// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GalleryView } from "../../src/app/page/GalleryView.tsx";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import { emptyState } from "./fixtures.ts";

afterEach(() => {
  cleanup();
  window.location.hash = "";
  document.documentElement.className = "";
  document.documentElement.style.colorScheme = "";
  for (const style of document.head.querySelectorAll(
    "style[data-ws-color-tokens]",
  )) {
    style.remove();
  }
});

describe("GalleryView (in-app debug Gallery)", () => {
  it("renders real components directly with no iframe and navigates without mutating hash or title", async () => {
    document.title = "BB";
    window.location.hash = "#keep-me";
    const slot = renderSlot(
      { component: GalleryView },
      {},
      { context: { projectId: null, threadId: null } },
    );

    expect(
      await slot.findByRole("heading", { name: "Introduction", level: 1 }),
    ).toBeTruthy();
    expect(slot.container.querySelector("iframe")).toBeNull();
    expect(
      slot.container.querySelector('[data-gallery-embedded="true"]'),
    ).not.toBeNull();

    // Embedded mode follows BB's active theme and omits standalone-only chrome.
    expect(slot.queryByRole("radiogroup", { name: "Theme" })).toBeNull();
    expect(slot.queryByRole("link", { name: /Sidebar playground/ })).toBeNull();
    expect(document.documentElement.className).toBe("");

    // Navigate via sidebar link without altering window.location.hash or document.title.
    const nav = slot.getByRole("navigation", { name: "Design system" });
    fireEvent.click(within(nav).getByRole("link", { name: "Question form" }));
    expect(
      await slot.findByRole("heading", { name: "Question form", level: 1 }),
    ).toBeTruthy();
    expect(window.location.hash).toBe("#keep-me");
    expect(document.title).toBe("BB");

    // Preview width control resizes specimen containers.
    const widthGroup = slot.getByRole("radiogroup", { name: "Preview width" });
    fireEvent.click(within(widthGroup).getByRole("radio", { name: "Phone" }));
    const specimens = [
      ...slot.container.querySelectorAll<HTMLElement>(
        "[data-gallery-specimen]",
      ),
    ];
    expect(specimens.length).toBeGreaterThan(0);
    expect(specimens.every((el) => el.dataset.width === "phone")).toBe(true);

    // Search filters pages and Enter selects the first match without mutating hash.
    const search = slot.getByLabelText("Search pages");
    fireEvent.change(search, { target: { value: "settings" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(
      await slot.findByRole("heading", { name: "Settings", level: 1 }),
    ).toBeTruthy();
    expect(window.location.hash).toBe("#keep-me");

    // Interactive widget works locally in the real BB slot runtime.
    fireEvent.click(slot.getByRole("button", { name: "Set minimum to 1" }));
    expect(await slot.findByText("Recents: 1 threads")).toBeTruthy();

    slot.lifecycle.unmount();
  });

  it("scopes Colors page token previews locally instead of mutating global Workstreams tokens", async () => {
    const slot = renderSlot(
      { component: GalleryView },
      { initialPage: "colors" },
      { context: { projectId: null, threadId: null } },
    );

    expect(
      await slot.findByRole("heading", { name: "Colors", level: 1 }),
    ).toBeTruthy();

    // Wait for ColorsExample's scoped style sheet to mount.
    await waitFor(() => {
      const styles = [
        ...document.head.querySelectorAll("style[data-ws-color-tokens]"),
      ];
      expect(styles.length).toBe(1);
      expect(styles[0]!.textContent).toContain("[data-ws-colors-preview]");
      expect(styles[0]!.textContent).not.toMatch(
        /\[data-bb-plugin="workstreams"\]\s*\{/,
      );
    });

    // Leaving the Colors page removes the scoped preview stylesheet.
    const nav = slot.getByRole("navigation", { name: "Design system" });
    fireEvent.click(within(nav).getByRole("link", { name: "Status dot" }));
    expect(
      await slot.findByRole("heading", { name: "Status dot", level: 1 }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(
        document.head.querySelectorAll("style[data-ws-color-tokens]").length,
      ).toBe(0);
    });

    slot.lifecycle.unmount();
  });

  it("opens directly to a deep-linked gallery page via WorkstreamsPage subPath", async () => {
    const slot = renderSlot(
      { component: WorkstreamsPage },
      { subPath: "gallery/pr-review" },
      {
        context: { projectId: null, threadId: null },
        rpc: {
          state: () => emptyState(),
          recapFiles: () => ({ files: {} }),
          recapPrefs: () => ({ prefs: {} }),
          journal: () => ({ entries: [] }),
        },
      },
    );

    expect(
      await slot.findByRole("heading", {
        name: "Pull request review comments",
        level: 1,
      }),
    ).toBeTruthy();
    expect(slot.container.querySelector("iframe")).toBeNull();

    slot.lifecycle.unmount();
  });

  it("renders interactive Recap actions, enabled Question attachments, and all new component pages", async () => {
    const slot = renderSlot(
      { component: GalleryView },
      { initialPage: "recap-card" },
      { context: { projectId: null, threadId: null } },
    );

    expect(
      await slot.findByRole("heading", { name: "Recap card", level: 1 }),
    ).toBeTruthy();

    // Recap card is interactive (not inert): clicking a next action logs it.
    fireEvent.click(
      slot.getAllByRole("button", { name: "Inspect the summary" })[0]!,
    );
    expect(
      await slot.findByText("Sent: Inspect the release summary"),
    ).toBeTruthy();

    // Question form attaches files cleanly even with null projectId.
    const nav = slot.getByRole("navigation", { name: "Design system" });
    fireEvent.click(within(nav).getByRole("link", { name: "Question form" }));
    expect(
      await slot.findByRole("heading", { name: "Question form", level: 1 }),
    ).toBeTruthy();
    expect(slot.queryByText("Attachments need a project.")).toBeNull();

    // Every newly added component page renders cleanly inside BB's slot runtime.
    for (const pageName of [
      "Sidebar rows",
      "Hover cards",
      "Composer banners",
      "Queue and Home",
      "Thread context",
      "Review triage",
    ]) {
      fireEvent.click(within(nav).getByRole("link", { name: pageName }));
      expect(
        await slot.findByRole("heading", { name: pageName, level: 1 }),
      ).toBeTruthy();
    }

    slot.lifecycle.unmount();
  });
});
