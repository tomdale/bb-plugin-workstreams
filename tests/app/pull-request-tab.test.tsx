// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import {
  act,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
import { ThreadPullRequestTab } from "../../src/app/pullRequests/PullRequestTab.tsx";
import { PullRequestsRealtime } from "../../src/app/pullRequests/store.ts";
import type { TrackedPullRequest } from "../../src/domain/pullRequests.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";
import { NOW, link, trackedPullRequest } from "./pull-request-fixtures.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  toast.mockReset();
  vi.useRealTimers();
});

const pr = (overrides: Partial<TrackedPullRequest> = {}) =>
  trackedPullRequest({ links: [link("t1")], ...overrides });

const first = pr({
  number: 46,
  title: "Serve the dial",
  links: [link("t1", { position: 0 })],
});
const second = pr({
  number: 47,
  title: "Retire the old dial",
  status: "ready",
  links: [link("t1", { position: 1 })],
});

function mount(
  initial: TrackedPullRequest[],
  options: {
    params?: unknown;
    openTab?: () => boolean;
    track?: (input: { url: string; threadId: string }) => unknown;
    unlink?: (input: { id: string; threadId: string }) => unknown;
  } = {},
) {
  let items = initial;
  const slot = renderSlot(
    {
      component: (props: { params: never }) => (
        <>
          <ThreadPullRequestTab
            threadId="t1"
            environment={null}
            params={props.params}
          />
          <PullRequestsRealtime />
        </>
      ),
    },
    { params: (options.params ?? null) as never },
    {
      experimental_panel: { openTab: options.openTab ?? (() => true) },
      sidebarThreads: {
        status: "ready",
        threads: [sidebarThread("t1", { title: "Harbor work" })],
        sections: [],
        projects: [],
      },
      rpc: {
        state: () => emptyState(),
        machines: () => ({ machines: [] }),
        pullRequests: () => ({ items }),
        pullRequestRefresh: (input: unknown) => ({
          item:
            items.find((p) => p.id === (input as { id: string }).id) ?? null,
        }),
        pullRequestTrack: (input: unknown) => {
          const result = options.track?.(
            input as { url: string; threadId: string },
          );
          return result;
        },
        pullRequestUnlink: (input: unknown) => {
          const { id } = input as { id: string };
          items = items.filter((p) => p.id !== id);
          return (
            options.unlink?.(input as { id: string; threadId: string }) ?? {
              unlinked: true,
              removed: true,
            }
          );
        },
      } as never,
    },
  );
  return {
    slot,
    setItems: (next: TrackedPullRequest[]) => {
      items = next;
    },
  };
}

const title = (slot: ReturnType<typeof mount>["slot"]) =>
  slot.findByRole("heading", { level: 1 });

describe("the thread's Pull request tab", () => {
  it("shows the pull request its params name", async () => {
    const { slot } = mount([first, second], { params: { id: second.id } });
    expect((await title(slot)).textContent).toBe("Retire the old dial");
  });

  it("shows the thread's first pull request when opened without params", async () => {
    const { slot } = mount([second, first]);
    expect((await title(slot)).textContent).toBe("Serve the dial");
  });

  it("leaves focus in the thread when it opens", async () => {
    const { slot } = mount([first]);
    const heading = await title(slot);
    expect(document.activeElement).not.toBe(heading);
  });

  it("does not auto-refresh a merged pull request when the tab opens", async () => {
    const merged = pr({
      number: 55,
      title: "Already shipped",
      status: "merged",
    });
    const { slot } = mount([merged], { params: { id: merged.id } });
    expect((await title(slot)).textContent).toBe("Already shipped");
    expect(
      slot.inspection.rpcCalls.filter(
        (call) => call.method === "pullRequestRefresh",
      ),
    ).toEqual([]);
  });

  it("switches between the thread's pull requests, each in its own tab", async () => {
    const { slot } = mount([first, second], { params: { id: first.id } });
    await title(slot);
    const switcher = slot.getByRole("group", { name: "Linked pull requests" });
    const buttons = within(switcher).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["#46", "#47"]);
    expect(buttons[0]!.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(buttons[1]!);
    expect(slot.inspection.experimental_panelCalls).toContainEqual({
      method: "openTab",
      options: {
        tab: {
          id: "pull-request",
          context: { kind: "thread" },
          availability: "action",
        },
        params: { id: second.id },
        title: "#47",
      },
    });
  });

  it("flips in place when the side panel can't open another tab", async () => {
    const { slot } = mount([first, second], {
      params: { id: first.id },
      openTab: () => false,
    });
    await title(slot);
    fireEvent.click(
      within(
        slot.getByRole("group", { name: "Linked pull requests" }),
      ).getAllByRole("button")[1]!,
    );
    await waitFor(async () =>
      expect((await title(slot)).textContent).toBe("Retire the old dial"),
    );
  });

  it("draws no switcher for a thread with one pull request", async () => {
    const { slot } = mount([first]);
    await title(slot);
    expect(
      slot.queryByRole("group", { name: "Linked pull requests" }),
    ).toBeNull();
  });

  it("links a pull request by its URL and shows it", async () => {
    const linked = pr({ number: 90, title: "Light the pier" });
    const track = vi.fn(() => ({
      outcome: "tracked",
      item: linked,
      readError: null,
    }));
    const { slot, setItems } = mount([first], { track });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    const input = within(form).getByRole("textbox", {
      name: "Pull request URL",
    });
    setItems([first, { ...linked, links: [link("t1", { position: 1 })] }]);
    fireEvent.change(input, {
      target: {
        value: " https://github.example/tidewater/harbor/pull/90/files ",
      },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith({
        url: "https://github.example/tidewater/harbor/pull/90",
        threadId: "t1",
      }),
    );
    await waitFor(async () =>
      expect((await title(slot)).textContent).toBe("Light the pier"),
    );
    expect(slot.queryByRole("form", { name: "Link pull request" })).toBeNull();
  });

  it("says why a URL can't be linked, without asking the server", async () => {
    const track = vi.fn();
    const { slot } = mount([first], { track });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: "https://github.example/tidewater/harbor/issues/4" },
    });
    fireEvent.submit(form);
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toContain("Use a pull request URL like");
    expect(track).not.toHaveBeenCalled();
  });

  it("shows the server's reason when linking fails, and keeps the URL", async () => {
    const { slot } = mount([first], {
      track: () => {
        throw new Error("gh can’t read that pull request");
      },
    });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    const input = within(form).getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: "https://github.example/tidewater/harbor/pull/91" },
    });
    fireEvent.submit(form);
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toContain("gh can’t read that pull request");
    expect(input.value).toBe("https://github.example/tidewater/harbor/pull/91");
  });

  it("offers the link field at once for a thread that links none", async () => {
    const { slot } = mount([]);
    await slot.findByText("No pull requests are linked to this thread.");
    expect(slot.getByRole("form", { name: "Link pull request" })).toBeTruthy();
  });

  it("keeps a numbered tab on its pull request after unlinking it", async () => {
    const unlink = vi.fn(() => ({ unlinked: true, removed: false }));
    const { slot } = mount([first, second], {
      params: { id: first.id },
      unlink,
    });
    await title(slot);
    expect(slot.queryByRole("button", { name: "Untrack" })).toBeNull();
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Unlink" }));
    });
    await waitFor(() =>
      expect(unlink).toHaveBeenCalledWith({ id: first.id, threadId: "t1" }),
    );
    const gone = await slot.findByText("No longer linked to this thread.");
    expect(gone.hasAttribute("data-unlinked")).toBe(true);
    // Nothing else is shown, or offered to unlink, in its place.
    expect(slot.queryByRole("article")).toBeNull();
    expect(slot.queryByRole("button", { name: "Unlink" })).toBeNull();
    // The thread's other pull request is one press away.
    const switcher = slot.getByRole("group", { name: "Linked pull requests" });
    const buttons = within(switcher).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["#47"]);
    expect(buttons[0]!.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(buttons[0]!);
    expect(slot.inspection.experimental_panelCalls).toContainEqual(
      expect.objectContaining({
        method: "openTab",
        options: expect.objectContaining({ params: { id: second.id } }),
      }),
    );
  });

  it("says a numbered tab's pull request is gone when the thread links nothing else", async () => {
    const { slot } = mount([pr({ number: 70, links: [link("other")] })], {
      params: { id: first.id },
    });
    await slot.findByText("No longer linked to this thread.");
    expect(
      slot.queryByRole("group", { name: "Linked pull requests" }),
    ).toBeNull();
    expect(
      slot.queryByText("No pull requests are linked to this thread."),
    ).toBeNull();
  });

  it("opens a pull request linked from a numbered tab in its own tab", async () => {
    const linked = pr({
      number: 90,
      title: "Light the pier",
      links: [link("t1", { position: 2 })],
    });
    const { slot, setItems } = mount([first], {
      params: { id: first.id },
      track: () => ({ outcome: "tracked", item: linked, readError: null }),
    });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    setItems([first, linked]);
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: linked.url },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(slot.inspection.experimental_panelCalls).toContainEqual({
        method: "openTab",
        options: {
          tab: {
            id: "pull-request",
            context: { kind: "thread" },
            availability: "action",
          },
          params: { id: linked.id },
          title: "#90",
        },
      }),
    );
    // This tab keeps its own pull request.
    expect((await title(slot)).textContent).toBe("Serve the dial");
  });

  it("shows a pull request linked from a numbered tab in place when no tab can open", async () => {
    const linked = pr({
      number: 90,
      title: "Light the pier",
      links: [link("t1", { position: 2 })],
    });
    const { slot, setItems } = mount([first], {
      params: { id: first.id },
      openTab: () => false,
      track: () => ({ outcome: "tracked", item: linked, readError: null }),
    });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    setItems([first, linked]);
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: linked.url },
    });
    fireEvent.submit(form);
    await waitFor(async () =>
      expect((await title(slot)).textContent).toBe("Light the pier"),
    );
  });

  it("links even when GitHub couldn't be read, and says so", async () => {
    const linked = pr({ number: 91, links: [link("t1", { position: 1 })] });
    const { slot, setItems } = mount([first], {
      track: () => ({
        outcome: "tracked",
        item: linked,
        readError: "gh isn’t signed in",
      }),
    });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    setItems([first, linked]);
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: linked.url },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        "Linked, but couldn’t read it yet: gh isn’t signed in",
      ),
    );
    await waitFor(() =>
      expect(
        slot.queryByRole("form", { name: "Link pull request" }),
      ).toBeNull(),
    );
  });

  it("holds Cancel while a link is being made", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { slot } = mount([first], {
      track: () => new Promise((resolve) => (finish = resolve)),
    });
    await title(slot);
    fireEvent.click(slot.getByRole("button", { name: "Link pull request" }));
    const form = slot.getByRole("form", { name: "Link pull request" });
    fireEvent.change(within(form).getByRole("textbox"), {
      target: { value: "https://github.example/tidewater/harbor/pull/92" },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(
        within(form)
          .getByRole("button", { name: "Cancel" })
          .hasAttribute("disabled"),
      ).toBe(true),
    );
    await act(async () => {
      finish({
        outcome: "tracked",
        item: pr({ number: 92 }),
        readError: null,
      });
    });
  });
});
