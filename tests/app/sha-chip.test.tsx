// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitRepositoryLabel,
  formatCommitRelativeDate,
  formatParentSummary,
  normalizeCommitBody,
} from "../../src/app/commit/commitMetadata.ts";
import { CommitScopeProvider, Sha } from "../../src/app/recap/Sha.tsx";
import type { CommitMetadata } from "../../src/domain/commit.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("commit metadata formatting helpers", () => {
  it("extracts owner/repo from GitHub commit URLs and ignores non-GitHub URLs", () => {
    expect(
      commitRepositoryLabel(
        "https://github.com/tomdale/bb-plugin-workstreams/commit/e2b460a1b5cd334e6106ca1fc76587d431ed729c",
      ),
    ).toBe("tomdale/bb-plugin-workstreams");
    expect(
      commitRepositoryLabel("https://gitlab.com/acme/repo/-/commit/a1b2c3d"),
    ).toBeNull();
    expect(commitRepositoryLabel(null)).toBeNull();
  });

  it("formats recent commits as relative ages and older commits as calendar dates", () => {
    const now = Date.parse("2026-12-04T18:00:00Z");
    expect(formatCommitRelativeDate("2026-12-04T17:48:00Z", now)).toBe(
      "12 minutes ago",
    );
    expect(formatCommitRelativeDate("2026-12-02T18:00:00Z", now)).toBe(
      "2 days ago",
    );
    const old = formatCommitRelativeDate("2025-03-10T12:00:00Z", now);
    expect(old).toBeTruthy();
    expect(old).not.toContain("ago");
    expect(formatCommitRelativeDate("not-a-date", now)).toBeNull();
  });

  it("summarizes single, merge, and octopus parent lists", () => {
    expect(formatParentSummary([])).toBeNull();
    expect(formatParentSummary(["a1b2c3d4e5f6"])).toEqual({
      label: "Parent",
      shas: ["a1b2c3d"],
      extra: 0,
    });
    expect(
      formatParentSummary(["a1b2c3d4e5f6", "4d5e6f7a8b9c", "9e8d7c6b5a4f"]),
    ).toEqual({
      label: "Parents",
      shas: ["a1b2c3d", "4d5e6f7"],
      extra: 1,
    });
  });

  it("trims and normalizes commit bodies", () => {
    expect(normalizeCommitBody(null)).toBeNull();
    expect(normalizeCommitBody("   \n\t  ")).toBeNull();
    expect(normalizeCommitBody("  Line one\n\n\n\nLine two  ")).toBe(
      "Line one\n\nLine two",
    );
  });
});

describe("Sha chip and popover", () => {
  it("renders a borderless chip without issuing RPCs while closed, then fetches and caches commit metadata on open", async () => {
    const fullSha = "e2b460a1b5cd334e6106ca1fc76587d431ed729c";
    const commit: CommitMetadata = {
      found: true,
      sha: fullSha,
      subject: "feat(thread-chips): style thread chips to match PR chips",
      body: "Replace bordered pills with 5px borderless chips and add a two-band popover.",
      authorName: "Tom Dale",
      authorDate: new Date(Date.now() - 8 * 60_000).toISOString(),
      parents: ["2d5b41a76ac0271c3b3500e813e58b0968e6b942"],
      githubUrl: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
      source: "local",
      stats: { filesChanged: 5, additions: 142, deletions: 18 },
      files: [
        {
          path: "src/app/thread/ThreadChip.tsx",
          changeKind: "added",
          additions: 80,
          deletions: 0,
        },
        {
          path: "src/app/thread/ThreadPopover.tsx",
          changeKind: "added",
          additions: 40,
          deletions: 0,
        },
        {
          path: "src/app/styles.css",
          changeKind: "modified",
          additions: 22,
          deletions: 4,
        },
        {
          path: "src/app/page/ActivityThreadLink.tsx",
          changeKind: "deleted",
          additions: 0,
          deletions: 14,
        },
        {
          path: "README.md",
          changeKind: "modified",
          additions: 6,
          deletions: 2,
        },
      ],
    };
    const commitMetadata = vi.fn(async () => ({ commit }));
    const openCommit = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider environmentId="env_1" openCommit={openCommit}>
            <Sha sha="e2b460a1" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("button", { name: "Open commit e2b460a1" });
    expect(chip.classList.contains("ws-sha-chip")).toBe(true);
    expect(chip.dataset.docSha).toBe("e2b460a1");
    expect(chip.textContent).toBe("e2b460a");
    expect(commitMetadata).not.toHaveBeenCalled();

    // Focusing opens the two-band popover and fetches commit metadata once.
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain(
        "feat(thread-chips): style thread chips to match PR chips",
      );
    });
    expect(commitMetadata).toHaveBeenCalledTimes(1);
    expect(commitMetadata).toHaveBeenCalledWith({
      environmentId: "env_1",
      sha: "e2b460a1",
    });
    expect(popover.textContent).toContain("tomdale/bb-plugin-workstreams");
    expect(popover.textContent).toContain("e2b460a");
    expect(popover.textContent).toContain("Tom Dale");
    expect(popover.textContent).toContain("8 minutes ago");
    expect(popover.textContent).toContain("Replace bordered pills");
    expect(popover.textContent).toContain("5 files changed");
    expect(popover.textContent).toContain("+142");
    expect(popover.textContent).toContain("−18");
    expect(popover.textContent).toContain("ThreadChip.tsx");
    expect(popover.textContent).toContain("+1 more file");
    expect(popover.textContent).toContain(fullSha);
    expect(popover.textContent).toContain("Parent");
    expect(popover.textContent).toContain("2d5b41a");

    // Escape closes the popover.
    fireEvent.keyDown(chip, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Re-focusing reuses the cached commit without a second RPC.
    fireEvent.focus(chip);
    const reopened = await screen.findByRole("tooltip");
    expect(reopened.textContent).toContain(
      "feat(thread-chips): style thread chips to match PR chips",
    );
    expect(commitMetadata).toHaveBeenCalledTimes(1);

    // Clicking opens the Commit tab and closes the popover immediately.
    fireEvent.click(chip);
    expect(openCommit).toHaveBeenCalledWith("e2b460a1");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("shows a clean fallback when the commit is missing from the workspace", async () => {
    const commitMetadata = vi.fn(async () => ({
      commit: {
        found: false,
        sha: "deadbeef1234",
        subject: null,
        body: null,
        authorName: null,
        authorDate: null,
        parents: [],
        githubUrl: null,
      },
    }));

    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider environmentId="env_1" openCommit={() => true}>
            <Sha sha="deadbeef1234" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("button", {
      name: "Open commit deadbeef1234",
    });
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain("Not in workspace");
    });
    expect(popover.textContent).toContain("deadbeef1234");
    expect(popover.textContent).toContain("Click to open commit");
  });

  it("shows a copy fallback without issuing RPCs when no workspace is available", async () => {
    const commitMetadata = vi.fn();
    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider environmentId={null} openCommit={null}>
            <Sha sha="cef48186269c" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("button", {
      name: "Copy commit cef48186269c",
    });
    expect(chip.classList.contains("ws-sha-chip")).toBe(true);
    expect(chip.textContent).toBe("cef4818");

    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    expect(popover.textContent).toContain("Commit");
    expect(popover.textContent).toContain("cef48186269c");
    expect(popover.textContent).toContain("Click to copy");
    expect(commitMetadata).not.toHaveBeenCalled();

    fireEvent.click(chip);
    await waitFor(() => {
      expect(slot.inspection.experimental_clipboardWrites).toEqual([
        { text: "cef48186269c" },
      ]);
      expect(chip.hasAttribute("data-copied")).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("falls back cleanly when the commitMetadata RPC fails", async () => {
    const commitMetadata = vi.fn(async () => {
      throw new Error("host offline");
    });
    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider environmentId="env_1" openCommit={() => true}>
            <Sha sha="a1b2c3d4e5" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("button", { name: "Open commit a1b2c3d4e5" });
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain("Click to open commit");
    });
    expect(popover.textContent).toContain("a1b2c3d4e5");
  });

  it("renders GitHub commit links as SHA chips that open Commit tab locally or GitHub when missing/unattached", async () => {
    const githubUrl = "https://github.com/other/repo/commit/deadbeef1234";
    const commitMetadata = vi.fn(async () => ({
      commit: {
        found: false,
        sha: "deadbeef1234",
        subject: null,
        body: null,
        authorName: null,
        authorDate: null,
        parents: [],
        githubUrl:
          "https://github.com/tomdale/bb-plugin-workstreams/commit/deadbeef1234",
      },
    }));
    const openCommit = vi.fn(() => true);
    const openUrl = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider
            environmentId="env_1"
            openCommit={openCommit}
            openUrl={openUrl}
          >
            <Sha
              sha="deadbeef1234"
              url={githubUrl}
              repository="other/repo"
              label="Retry fix"
            />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("link", {
      name: "Open commit deadbeef1234: Retry fix",
    });
    expect(chip.classList.contains("ws-sha-chip")).toBe(true);
    expect(chip.getAttribute("href")).toBe(githubUrl);
    expect(chip.getAttribute("data-doc-sha")).toBe("deadbeef1234");
    expect(chip.getAttribute("data-doc-url")).toBe(githubUrl);
    expect(chip.textContent).toBe("deadbeeRetry fix");

    // Hovering a commit from another repo prefers the linked repo name and shows GitHub hint.
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain("Not in workspace");
    });
    expect(popover.textContent).toContain("other/repo");
    expect(popover.textContent).not.toContain("tomdale/bb-plugin-workstreams");
    expect(popover.textContent).toContain("Click to open on GitHub");

    // Clicking after seeing it is missing locally opens the GitHub URL instead of Commit tab.
    fireEvent.click(chip);
    expect(openCommit).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith(githubUrl);
  });

  it("hydrates GitHub commit links via GitHub fallback when no workspace is available, and falls back cleanly on null", async () => {
    const githubUrl = "https://github.com/acme/web/commit/e2b460a1b5cd";
    const commitMetadata = vi.fn(async () => ({
      commit: {
        found: true,
        sha: "e2b460a1b5cd334e6106ca1fc76587d431ed729c",
        subject: "Hydrated from GitHub",
        body: "",
        authorName: "Octocat",
        authorDate: new Date(Date.now() - 3 * 60_000).toISOString(),
        parents: [],
        githubUrl,
        source: "github" as const,
        stats: { filesChanged: 1, additions: 9, deletions: 2 },
        files: [
          {
            path: "src/index.ts",
            changeKind: "modified" as const,
            additions: 9,
            deletions: 2,
          },
        ],
      },
    }));
    const openCommit = vi.fn(() => true);
    const openUrl = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider
            environmentId={null}
            openCommit={openCommit}
            openUrl={openUrl}
          >
            <Sha sha="e2b460a1b5cd" url={githubUrl} repository="acme/web" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("link", { name: "Open commit e2b460a1b5cd" });
    expect(chip.textContent).toBe("e2b460a");
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain("Hydrated from GitHub");
    });
    expect(commitMetadata).toHaveBeenCalledWith({
      sha: "e2b460a1b5cd",
      url: githubUrl,
    });
    expect(popover.textContent).toContain("1 file changed");
    expect(popover.textContent).toContain("index.ts");

    // Clicking a GitHub-hydrated commit opens GitHub, not the local Commit tab.
    fireEvent.click(chip);
    expect(openCommit).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith(githubUrl);
  });

  it("falls back to Click to open on GitHub when GitHub hydration returns null", async () => {
    const githubUrl = "https://github.com/acme/web/commit/9f8e7d6c5b4a";
    const commitMetadata = vi.fn(async () => ({ commit: null }));
    const openUrl = vi.fn(() => true);

    const slot = renderSlot(
      {
        component: () => (
          <CommitScopeProvider
            environmentId={null}
            openCommit={null}
            openUrl={openUrl}
          >
            <Sha sha="9f8e7d6c5b4a" url={githubUrl} repository="acme/web" />
          </CommitScopeProvider>
        ),
      },
      {},
      { rpc: { commitMetadata } as never },
    );

    const chip = slot.getByRole("link", { name: "Open commit 9f8e7d6c5b4a" });
    fireEvent.focus(chip);
    const popover = await screen.findByRole("tooltip");
    await waitFor(() => {
      expect(popover.textContent).toContain("Click to open on GitHub");
    });
    expect(popover.textContent).toContain("acme/web");
    expect(popover.textContent).toContain("9f8e7d6c5b4a");
  });
});
