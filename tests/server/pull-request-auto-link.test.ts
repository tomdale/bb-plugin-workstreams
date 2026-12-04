import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import { fakeWorld } from "./fake-bb.ts";
import type { PullRequestRead } from "../../src/domain/pullRequests.ts";
import { READ_DETAILS } from "../domain/pull-request-read.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

const url = (n: number) => `https://github.com/acme/shelves/pull/${n}`;
const read = (number: number): PullRequestRead => ({
  number,
  title: "Add shelf labels",
  body: "",
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: "labels",
  headRefOid: "aaa",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  mergedAt: null,
  closedAt: null,
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  reviewDecision: null,
  ...READ_DETAILS,
  checks: [],
});

async function setup(slow = false) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  world = await fakeWorld({
    readPullRequests: async ({ urls }) => {
      if (slow) await gate;
      return urls.map((u) => ({
        outcome: "found",
        url: u,
        pullRequest: read(Number(u.split("/").pop())),
      }));
    },
  });
  const w = world;
  const thread = w.addThread("t_prompt", { title: "Review" });
  const hook = w.harness.registrations.hooks["message.dispatch"]!;
  const dispatch = (text: string, extra: Record<string, unknown> = {}) =>
    hook(
      makeMessageDispatchHookContext({
        thread,
        input: { text },
        initiator: "user",
        senderThreadId: null,
        parentThreadId: null,
        origin: null,
        experimental_submission: null,
        ...extra,
      } as never),
    );
  const links = async () =>
    (
      (await w.harness.behavior.callRpc("pullRequests", {})) as {
        items: { url: string; links: { threadId: string; source: string }[] }[];
      }
    ).items.map((pr) => [
      pr.url,
      pr.links.map((l) => `${l.threadId}:${l.source}`),
    ]);
  return { w, dispatch, links, release };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("linking pull requests a prompt names", () => {
  it("links each pull request URL in a person's prompt to the thread", async () => {
    const { dispatch, links } = await setup();
    const decision = await dispatch(
      `Review ${url(1)} and ${url(2)}, and see https://github.com/acme/shelves/issues/3`,
    );
    expect(decision).toMatchObject({ action: "proceed" });
    await settle();
    expect(await links()).toEqual([
      [url(1), ["t_prompt:prompt"]],
      [url(2), ["t_prompt:prompt"]],
    ]);
  });

  it("does not wait for GitHub before the message proceeds", async () => {
    const { dispatch, links, release } = await setup(true);
    const decision = await dispatch(`Look at ${url(1)}`);
    expect(decision).toMatchObject({ action: "proceed" });
    expect(await links()).toEqual([]);
    release();
    await settle();
    expect(await links()).toEqual([[url(1), ["t_prompt:prompt"]]]);
  });

  it("ignores messages an agent sent", async () => {
    const { dispatch, links } = await setup();
    await dispatch(`Done: ${url(1)}`, {
      initiator: "agent",
      senderThreadId: "t_parent",
    });
    await settle();
    expect(await links()).toEqual([]);
  });
});

describe("linking pull requests an update card names", () => {
  it("links the pull request of each update draft, by URL or by repository and number", async () => {
    const { w, links } = await setup();
    void w.harness.behavior.callAgentTool(
      "RequestPullRequestApproval",
      {
        pullRequests: [
          {
            action: "update",
            repository: "acme/shelves",
            number: 1,
            url: url(1),
            head: "labels",
            base: "main",
            title: "Add shelf labels",
            body: "",
          },
          {
            action: "update",
            repository: "acme/shelves",
            number: 2,
            head: "racks",
            base: "labels",
            title: "Add rack labels",
            body: "",
          },
        ],
      },
      { threadId: "t_prompt" },
    );
    await vi.waitFor(async () =>
      expect(await links()).toEqual([
        [url(1), ["t_prompt:approval"]],
        [url(2), ["t_prompt:approval"]],
      ]),
    );
  });
});
