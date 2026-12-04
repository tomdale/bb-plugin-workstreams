import { afterEach, describe, expect, it } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import { openDatabase } from "../../src/server/db.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import type {
  PullRequestFailure,
  PullRequestRead,
} from "../../src/domain/pullRequests.ts";
import { READ_DETAILS } from "../domain/pull-request-read.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

const url = (n: number) => `https://github.com/acme/shelves/pull/${n}`;
const read = (overrides: Partial<PullRequestRead> = {}): PullRequestRead => ({
  number: 1,
  title: "Add shelf labels",
  body: "A long body that scripts do not need.",
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: "labels",
  headRefOid: "aaa",
  additions: 4,
  deletions: 1,
  changedFiles: 2,
  mergedAt: null,
  closedAt: null,
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  reviewDecision: null,
  ...READ_DETAILS,
  checks: [
    {
      id: "c1",
      name: "test",
      state: "passed",
      url: null,
      startedAt: null,
      completedAt: null,
    },
  ],
  ...overrides,
});

type Answer = PullRequestRead | { fail: PullRequestFailure; message: string };

async function setup() {
  const answers = new Map<string, Answer>();
  world = await fakeWorld({
    readPullRequests: ({ urls }) =>
      urls.map((u) => {
        const answer = answers.get(u);
        return answer && "fail" in answer
          ? {
              outcome: "failed",
              url: u,
              failure: answer.fail,
              message: answer.message,
              retryAfterMs: null,
            }
          : answer
            ? { outcome: "found", url: u, pullRequest: answer }
            : {
                outcome: "failed",
                url: u,
                failure: "not_found",
                message: "GitHub reports no such pull request.",
                retryAfterMs: null,
              };
      }),
  });
  const w = world;
  const store = new WorkstreamStore(openDatabase(w.bb));
  const shelves = store.create("Shelves", "", null, []);
  const racks = store.create("Racks", "", null, []);
  const mine = w.addThread("t_mine", { title: "Shelf labels" });
  const other = w.addThread("t_other", { title: "Rack labels" });
  const homeless = w.addThread("t_homeless", { title: "Unfiled" });
  store.assign(mine.id, shelves.id, { provenance: "manual", evidence: null });
  store.assign(other.id, racks.id, { provenance: "manual", evidence: null });
  const run = (argv: string[], threadId?: string) =>
    w.harness.behavior.runCli(["pr", ...argv], threadId ? { threadId } : {});
  const rows = async () =>
    (
      (await w.harness.behavior.callRpc("pullRequests", {})) as {
        items: {
          id: string;
          url: string;
          links: { threadId: string; source: string; role: string | null }[];
          hostId: string;
          status: string;
        }[];
      }
    ).items;
  return {
    w,
    store,
    shelves,
    racks,
    answers,
    run,
    rows,
    mine,
    other,
    homeless,
  };
}

const threadsOf = (row: { links: { threadId: string }[] }) =>
  row.links.map((link) => link.threadId);

describe("bb workstreams pr track", () => {
  it("links the pull request to the running thread and reads it with its machine", async () => {
    const { w, answers, run, rows } = await setup();
    answers.set(url(1), read());
    w.environmentHosts.set("env_1", "host_7");
    const result = await run(["track", url(1)], "t_mine");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      'Tracking acme/shelves#1 "Add shelf labels" for @thread:t_mine: ready (Ready to merge).',
    );
    expect(await rows()).toMatchObject([
      { links: [{ threadId: "t_mine", source: "explicit" }], hostId: "host_7" },
    ]);
    expect(w.pullRequestReads).toEqual([
      { hostId: "host_7", hostname: "github.com", urls: [url(1)] },
    ]);
  });

  it("links a thread in no workstream, and a second thread to the same pull request", async () => {
    const { answers, run, rows } = await setup();
    answers.set(url(1), read());
    expect((await run(["track", url(1)], "t_homeless")).exitCode).toBe(0);
    const second = await run(
      ["track", url(1), "--thread", "@thread:t_other", "--role", "review"],
      "t_mine",
    );
    expect(second.stdout).toContain("Linked acme/shelves#1");
    const [row] = await rows();
    expect(threadsOf(row!)).toEqual(["t_homeless", "t_other"]);
    expect(row!.links[1]!.role).toBe("review");
  });

  it("prints JSON without the body, with checks counted and links listed", async () => {
    const { answers, run } = await setup();
    answers.set(url(1), read());
    const result = await run(["track", url(1), "--json"], "t_mine");
    const parsed = JSON.parse(result.stdout);
    expect(parsed.outcome).toBe("tracked");
    expect(parsed.pullRequest.body).toBeUndefined();
    expect(parsed.pullRequest.checks).toMatchObject({ total: 1, passed: 1 });
    expect(parsed.pullRequest.links).toEqual([
      { threadId: "t_mine", source: "explicit", role: null },
    ]);
  });

  it("refuses a URL that is not a pull request", async () => {
    const { run } = await setup();
    const result = await run(
      ["track", "https://github.com/acme/shelves/issues/1"],
      "t_mine",
    );
    expect(result.exitCode).not.toBe(0);
  });
});

describe("bb workstreams pr unlink and untrack", () => {
  it("unlinks one thread and keeps the pull request for the others", async () => {
    const { answers, run, rows } = await setup();
    answers.set(url(1), read());
    await run(["track", url(1)], "t_mine");
    await run(["track", url(1)], "t_other");
    const unlinked = await run(["unlink", url(1)], "t_mine");
    expect(unlinked.stdout).toBe(
      "Unlinked acme/shelves#1 from @thread:t_mine.",
    );
    expect(threadsOf((await rows())[0]!)).toEqual(["t_other"]);
    const untracked = await run(["untrack", url(1)], "t_other");
    expect(untracked.stdout).toContain("no longer tracked");
    expect(await rows()).toEqual([]);
  });

  it("prints the pull request as it is after the unlink, or null once untracked", async () => {
    const { answers, run } = await setup();
    answers.set(url(1), read());
    await run(["track", url(1)], "t_mine");
    await run(["track", url(1)], "t_other");
    const first = JSON.parse(
      (await run(["unlink", url(1), "--json"], "t_mine")).stdout,
    );
    expect(first).toMatchObject({ unlinked: true, removed: false });
    expect(first.pullRequest.links).toEqual([
      { threadId: "t_other", source: "explicit", role: null },
    ]);
    const last = JSON.parse(
      (await run(["unlink", url(1), "--json"], "t_other")).stdout,
    );
    expect(last).toEqual({ unlinked: true, removed: true, pullRequest: null });
  });

  it("stops tracking for every thread with --all", async () => {
    const { answers, run, rows } = await setup();
    answers.set(url(1), read());
    await run(["track", url(1)], "t_mine");
    await run(["track", url(1)], "t_other");
    const [row] = await rows();
    const result = await run(["untrack", row!.id, "--all", "--json"]);
    expect(JSON.parse(result.stdout)).toMatchObject({ removed: true });
    expect(await rows()).toEqual([]);
  });

  it("asks for a thread or --all outside a thread", async () => {
    const { answers, run } = await setup();
    answers.set(url(1), read());
    await run(["track", url(1)], "t_mine");
    const result = await run(["untrack", url(1)]);
    expect(result.exitCode).not.toBe(0);
  });
});

describe("bb workstreams pr list", () => {
  async function three() {
    const ctx = await setup();
    ctx.answers.set(url(1), read());
    ctx.answers.set(url(2), read({ number: 2, title: "Rack labels" }));
    ctx.answers.set(
      url(3),
      read({
        number: 3,
        state: "MERGED",
        mergedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
      }),
    );
    await ctx.run(["track", url(1)], "t_mine");
    await ctx.run(["track", url(2)], "t_other");
    await ctx.run(["track", url(3)], "t_mine");
    return ctx;
  }
  const numbers = (stdout: string) =>
    (JSON.parse(stdout).pullRequests as { number: number }[]).map(
      (p) => p.number,
    );

  it("leaves out pull requests that ended over an hour ago unless asked", async () => {
    const { run } = await three();
    expect(numbers((await run(["list", "--json"])).stdout)).toEqual([1, 2]);
    expect(
      numbers((await run(["list", "--include-ended", "--json"])).stdout),
    ).toEqual([1, 2, 3]);
  });

  it("filters to one thread's pull requests", async () => {
    const { run } = await three();
    expect(
      numbers(
        (await run(["list", "--thread", "t_mine", "--include-ended", "--json"]))
          .stdout,
      ),
    ).toEqual([1, 3]);
  });

  it("filters to pull requests linked from threads in a workstream", async () => {
    const { run } = await three();
    expect(
      numbers((await run(["list", "--workstream", "Racks", "--json"])).stdout),
    ).toEqual([2]);
    expect(
      numbers(
        (await run(["list", "--workstream", "Shelves", "--json"])).stdout,
      ),
    ).toEqual([1]);
  });
});
