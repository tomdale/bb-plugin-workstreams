// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach } from "vitest";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { ThreadCommitTab } from "../../src/app/commit/CommitTab.tsx";

afterEach(cleanup);

const FULL_SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const PARENT_SHA = "0123456789abcdef0123456789abcdef01234567";

const SAMPLE_PATCH = [
  "diff --git a/src/app/recap/Sha.tsx b/src/app/recap/Sha.tsx",
  "index 1111111..2222222 100644",
  "--- a/src/app/recap/Sha.tsx",
  "+++ b/src/app/recap/Sha.tsx",
  "@@ -1,2 +1,2 @@",
  "-old",
  "+new",
].join("\n");

describe("ThreadCommitTab", () => {
  it("renders commit metadata, GitHub link, copy SHA, parent navigation, and file diff", async () => {
    const slot = renderSlot(
      { component: ThreadCommitTab },
      {
        threadId: "thr_1",
        environment: { id: "env_1" },
        params: { sha: "a1b2c3d", environmentId: "env_1" },
      },
      {
        experimental_panel: { openTab: () => true },
        rpc: {
          commitMetadata: () => ({
            commit: {
              found: true,
              sha: FULL_SHA,
              subject: "Remove hash colorization",
              body: "Show commits in BB instead.",
              authorName: "Tom Dale",
              authorDate: "2026-12-02T18:00:00-08:00",
              parents: [PARENT_SHA],
              githubUrl: `https://github.com/tomdale/bb-plugin-workstreams/commit/${FULL_SHA}`,
            },
          }),
          files: () => ({
            outcome: "available",
            files: [
              {
                path: "src/app/recap/Sha.tsx",
                previousPath: null,
                changeKind: "modified",
                additions: 1,
                deletions: 1,
                binary: false,
                origin: "tracked",
                loadMode: "auto",
                revision: "100644:aaa:100644:bbb",
              },
            ],
            truncated: false,
            shortstat: "1 file changed, 1 insertion(+), 1 deletion(-)",
            mergeBaseRef: null,
            initialPatches: [
              {
                path: "src/app/recap/Sha.tsx",
                patch: SAMPLE_PATCH,
                truncated: false,
              },
            ],
          }),
        },
      },
    );

    await slot.findByText("Remove hash colorization");
    expect(slot.getByText("Show commits in BB instead.")).toBeTruthy();
    expect(slot.getByText("Tom Dale")).toBeTruthy();
    expect(slot.getByText("src/app/recap/Sha.tsx")).toBeTruthy();

    const fileToggle = slot.getByRole("button", {
      name: /src\/app\/recap\/Sha\.tsx/,
    });
    expect(fileToggle.getAttribute("aria-expanded")).toBe("true");
    expect(fileToggle.getAttribute("data-state")).toBe("open");
    expect(fileToggle.getAttribute("aria-controls")).toBeTruthy();
    fireEvent.click(fileToggle);
    expect(fileToggle.getAttribute("aria-expanded")).toBe("false");
    expect(fileToggle.getAttribute("data-state")).toBe("closed");
    fireEvent.click(fileToggle);
    expect(fileToggle.getAttribute("aria-expanded")).toBe("true");
    expect(fileToggle.getAttribute("data-state")).toBe("open");

    const ghLink = slot.getByRole("link", { name: "GitHub" });
    expect(ghLink.getAttribute("href")).toBe(
      `https://github.com/tomdale/bb-plugin-workstreams/commit/${FULL_SHA}`,
    );

    fireEvent.click(
      slot.getByRole("button", { name: `Copy commit ${FULL_SHA}` }),
    );
    await waitFor(() =>
      expect(slot.inspection.experimental_clipboardWrites).toEqual([
        { text: FULL_SHA },
      ]),
    );

    fireEvent.click(
      slot.getByRole("button", { name: `Open parent commit ${PARENT_SHA}` }),
    );
    expect(slot.inspection.experimental_panelCalls).toEqual([
      {
        method: "openTab",
        options: {
          tab: {
            id: "commit",
            context: { kind: "thread" },
            availability: "action",
          },
          params: { sha: PARENT_SHA, environmentId: "env_1" },
          title: PARENT_SHA.slice(0, 7),
        },
      },
    ]);
  });

  it("shows a missing-commit message while still offering GitHub and Copy SHA", async () => {
    const slot = renderSlot(
      { component: ThreadCommitTab },
      {
        threadId: "thr_1",
        environment: { id: "env_1" },
        params: { sha: "deadbeef", environmentId: "env_1" },
      },
      {
        rpc: {
          commitMetadata: () => ({
            commit: {
              found: false,
              sha: "deadbeef",
              subject: null,
              body: null,
              authorName: null,
              authorDate: null,
              parents: [],
              githubUrl:
                "https://github.com/tomdale/bb-plugin-workstreams/commit/deadbeef",
            },
          }),
          files: () => ({
            outcome: "unavailable",
            failure: {
              code: "unknown",
              workspacePath: "/work/repo",
              message: "fatal: ambiguous argument 'deadbeef': unknown revision",
            },
          }),
        },
      },
    );

    await slot.findByText(/wasn’t found in this workspace/i);
    expect(
      slot.getByRole("link", { name: "GitHub" }).getAttribute("href"),
    ).toBe("https://github.com/tomdale/bb-plugin-workstreams/commit/deadbeef");
    expect(
      slot.getByRole("button", { name: "Copy commit deadbeef" }),
    ).toBeTruthy();
  });

  it("shows a SHA input form when opened from the launcher without params", async () => {
    const slot = renderSlot(
      { component: ThreadCommitTab },
      {
        threadId: "thr_1",
        environment: { id: "env_1" },
        params: null,
      },
      {
        experimental_panel: { openTab: () => true },
      },
    );

    const input = await slot.findByRole("textbox", { name: "Commit SHA" });
    fireEvent.change(input, { target: { value: "a1b2c3d" } });
    fireEvent.click(slot.getByRole("button", { name: "Open" }));

    expect(slot.inspection.experimental_panelCalls).toEqual([
      {
        method: "openTab",
        options: {
          tab: {
            id: "commit",
            context: { kind: "thread" },
            availability: "action",
          },
          params: { sha: "a1b2c3d", environmentId: "env_1" },
          title: "a1b2c3d",
        },
      },
    ]);
  });
});
