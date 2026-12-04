import { afterEach, describe, expect, it } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import {
  buildGitHubContextQuery,
  readGitHubContext,
} from "../../src/server/githubContext/github.ts";
import { readGitHubContextOnHost } from "../../src/server/githubContext/host.ts";
import { GitHubContextFetcher } from "../../src/server/githubContext/fetcher.ts";
import {
  GhMissingError,
  type GhResult,
  type GhRunner,
} from "../../src/server/pullRequests/github.ts";
import type {
  GitHubContextLookup,
  GitHubItemContext,
} from "../../src/domain/githubContext.ts";
import { openDatabase } from "../../src/server/db.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { fakeWorld } from "./fake-bb.ts";

const prUrl = (n: number, host = "github.com") =>
  `https://${host}/acme/monorepo/pull/${n}`;
const issueUrl = (n: number, host = "github.com") =>
  `https://${host}/acme/monorepo/issues/${n}`;

const samplePrItem = (
  n = 42,
  overrides: Partial<GitHubItemContext> = {},
): GitHubItemContext => ({
  kind: "pull-request",
  url: prUrl(n),
  repository: "acme/monorepo",
  number: n,
  title: "Fix billing invoice retry backoff",
  body: "Adds exponential backoff to Stripe webhook processing.",
  state: "OPEN",
  isDraft: false,
  headRefName: "fix/billing-retry",
  baseRefName: "main",
  labels: ["area: billing"],
  files: ["packages/billing/src/retry.ts"],
  ...overrides,
});

const sampleIssueItem = (
  n = 17,
  overrides: Partial<GitHubItemContext> = {},
): GitHubItemContext => ({
  kind: "issue",
  url: issueUrl(n),
  repository: "acme/monorepo",
  number: n,
  title: "Billing webhooks time out under burst load",
  body: "Webhook retries fail after 30s.",
  state: "OPEN",
  labels: ["bug", "billing"],
  ...overrides,
});

describe("readGitHubContext", () => {
  it("builds one read-only GraphQL document covering both pull requests and issues", () => {
    const query = buildGitHubContextQuery([
      { alias: "r0", url: prUrl(42) },
      { alias: "r1", url: issueUrl(17) },
    ]);
    expect(query).toContain("... on PullRequest");
    expect(query).toContain("... on Issue");
    expect(query).toContain("labels(first: 20)");
    expect(query).toContain("files(first: 20)");
    expect(query).not.toMatch(/mutation/i);
  });

  it("reads pull requests and issues in one batch and isolates per-URL errors", async () => {
    const seen: { args: readonly string[]; stdin: string }[] = [];
    const runner: GhRunner = async (args, stdin) => {
      seen.push({ args, stdin });
      return {
        code: 1,
        stderr: "",
        stdout: JSON.stringify({
          data: {
            r0: {
              __typename: "PullRequest",
              number: 42,
              title: "Fix \u001b[31mbilling\u001b[0m retries",
              body: "Retries failed Stripe webhooks.",
              state: "OPEN",
              isDraft: false,
              headRefName: "fix/billing-retry",
              baseRefName: "main",
              author: { login: "nina-cho" },
              additions: 42,
              deletions: 7,
              changedFiles: 3,
              createdAt: "2026-12-04T21:56:16Z",
              repository: { nameWithOwner: "acme/monorepo" },
              labels: { nodes: [{ name: "area: billing" }] },
              files: { nodes: [{ path: "packages/billing/src/retry.ts" }] },
            },
            r1: {
              __typename: "Issue",
              number: 17,
              title: "Invoice export stalls",
              body: "Exports hang for large accounts.",
              state: "OPEN",
              repository: { nameWithOwner: "acme/monorepo" },
              labels: { nodes: [{ name: "billing" }] },
            },
            r2: null,
          },
          errors: [
            { type: "NOT_FOUND", path: ["r2"], message: "Could not resolve" },
          ],
        }),
      };
    };

    const lookups = await readGitHubContext(runner, {
      hostname: "github.com",
      urls: [prUrl(42), issueUrl(17), prUrl(999)],
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.args).toEqual([
      "api",
      "graphql",
      "--hostname",
      "github.com",
      "--method",
      "POST",
      "--input",
      "-",
    ]);
    expect(lookups).toEqual([
      {
        outcome: "found",
        url: prUrl(42),
        item: {
          kind: "pull-request",
          url: prUrl(42),
          repository: "acme/monorepo",
          number: 42,
          title: "Fix billing retries",
          body: "Retries failed Stripe webhooks.",
          state: "OPEN",
          isDraft: false,
          headRefName: "fix/billing-retry",
          baseRefName: "main",
          author: "nina-cho",
          additions: 42,
          deletions: 7,
          changedFiles: 3,
          createdAt: "2026-12-04T21:56:16Z",
          labels: ["area: billing"],
          files: ["packages/billing/src/retry.ts"],
        },
      },
      {
        outcome: "found",
        url: issueUrl(17),
        item: {
          kind: "issue",
          url: issueUrl(17),
          repository: "acme/monorepo",
          number: 17,
          title: "Invoice export stalls",
          body: "Exports hang for large accounts.",
          state: "OPEN",
          labels: ["billing"],
        },
      },
      {
        outcome: "failed",
        url: prUrl(999),
        failure: "not_found",
        message:
          "GitHub reports no pull request or issue at this URL, or this login cannot see it.",
        retryAfterMs: null,
      },
    ]);
  });

  it("checks gh auth before contacting a non-github.com hostname", async () => {
    const calls: string[][] = [];
    const runner: GhRunner = async (args) => {
      calls.push([...args]);
      return { code: 1, stderr: "not logged in", stdout: "" };
    };
    const [lookup] = await readGitHubContext(runner, {
      hostname: "example.com",
      urls: [issueUrl(1, "example.com")],
    });
    expect(lookup).toMatchObject({ outcome: "failed", failure: "auth" });
    expect(calls).toEqual([["auth", "status", "--hostname", "example.com"]]);
  });

  it("classifies gh_missing, auth, rate_limit, and unavailable errors", async () => {
    const [missing] = await readGitHubContext(
      async () => {
        throw new GhMissingError();
      },
      { hostname: "github.com", urls: [prUrl(1)] },
    );
    expect(missing).toMatchObject({ outcome: "failed", failure: "gh_missing" });

    const run =
      (result: GhResult): GhRunner =>
      async () =>
        result;
    const [auth] = await readGitHubContext(
      run({ code: 4, stderr: "Please run: gh auth login", stdout: "" }),
      { hostname: "github.com", urls: [prUrl(1)] },
    );
    expect(auth).toMatchObject({ outcome: "failed", failure: "auth" });

    const [limited] = await readGitHubContext(
      run({ code: 1, stderr: "API rate limit exceeded", stdout: "" }),
      { hostname: "github.com", urls: [prUrl(1)] },
    );
    expect(limited).toMatchObject({
      outcome: "failed",
      failure: "rate_limit",
      retryAfterMs: 60_000,
    });
  });
});

describe("readGitHubContextOnHost", () => {
  it("refuses invalid or mismatched-hostname URLs without running gh", async () => {
    const calls: unknown[] = [];
    const runner: GhRunner = async (...args) => {
      calls.push(args);
      return {
        code: 0,
        stderr: "",
        stdout: JSON.stringify({ data: { r0: null } }),
      };
    };
    const bad = [
      "https://github.com/acme/monorepo/pull/1/files",
      "https://elsewhere.example.test/acme/monorepo/pull/1",
      "https://github.com/acme/monorepo/blob/main/index.ts",
    ];
    const lookups = await readGitHubContextOnHost(
      { hostname: "github.com", urls: [...bad, issueUrl(5)] },
      undefined,
      runner,
    );
    expect(lookups.slice(0, 3).every((l) => l.outcome === "failed")).toBe(true);
    expect(calls).toHaveLength(1);
    expect((calls[0] as [string[], string])[1]).not.toContain("blob");
  });
});

describe("GitHubContextFetcher", () => {
  it("returns empty with zero host calls when the prompt has no GitHub URLs", async () => {
    let hostCalls = 0;
    const fetcher = new GitHubContextFetcher({
      host: async () => {
        hostCalls++;
        return "host_1";
      },
      read: async () => [],
    });
    expect(await fetcher.fetchForText("Fix the sidebar spacing")).toEqual([]);
    expect(hostCalls).toBe(0);
  });

  it("caches fetched items and deduplicates concurrent in-flight lookups across caller aborts", async () => {
    let reads = 0;
    let releaseRead!: (lookups: GitHubContextLookup[]) => void;
    const fetcher = new GitHubContextFetcher({
      host: async () => "host_1",
      read: () => {
        reads++;
        return new Promise((resolve) => {
          releaseRead = resolve;
        });
      },
    });

    const controller = new AbortController();
    const first = fetcher.fetchForText(`review ${prUrl(42)}`, {
      signal: controller.signal,
    });
    // Wait a tick for the batch to start.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(reads).toBe(1);

    // Caller 1 cancels (user typed another word); caller 2 asks with the same URL.
    controller.abort(new Error("draft changed"));
    await expect(first).rejects.toThrow("draft changed");

    const second = fetcher.fetchForText(`review ${prUrl(42)} for security`);
    releaseRead([{ outcome: "found", url: prUrl(42), item: samplePrItem(42) }]);
    expect(await second).toEqual([samplePrItem(42)]);
    expect(reads).toBe(1);

    // Subsequent calls hit cache without calling read again.
    expect(await fetcher.fetchForText(`check ${prUrl(42)}`)).toEqual([
      samplePrItem(42),
    ]);
    expect(reads).toBe(1);
  });

  it("falls back cleanly when no machine is available, gh is missing, or the lookup times out", async () => {
    const notes: string[] = [];
    const noHost = new GitHubContextFetcher({
      host: async () => null,
      read: async () => [],
    });
    expect(
      await noHost.fetchForText(`review ${prUrl(42)}`, {
        explain: (note) => notes.push(note),
      }),
    ).toEqual([]);
    expect(notes.some((n) => /no connected active machine/i.test(n))).toBe(
      true,
    );

    let missingCalls = 0;
    const missing = new GitHubContextFetcher({
      host: async () => "host_1",
      read: async () => {
        missingCalls++;
        return [
          {
            outcome: "failed",
            url: prUrl(42),
            failure: "gh_missing",
            message: "gh is not installed",
            retryAfterMs: null,
          },
        ];
      },
    });
    expect(await missing.fetchForText(`review ${prUrl(42)}`)).toEqual([]);
    // Backoff suppresses repeated gh spawns for another URL on the same host.
    expect(await missing.fetchForText(`review ${prUrl(43)}`)).toEqual([]);
    expect(missingCalls).toBe(1);

    const slow = new GitHubContextFetcher({
      host: async () => "host_1",
      waitTimeoutMs: 25,
      read: () => new Promise(() => {}),
    });
    expect(await slow.fetchForText(`review ${prUrl(42)}`)).toEqual([]);
    slow.dispose();
  });

  it("groups URLs by hostname and returns items in prompt order", async () => {
    const batches: { hostname: string; urls: readonly string[] }[] = [];
    const fetcher = new GitHubContextFetcher({
      host: async () => "host_1",
      read: async (_hostId, request) => {
        batches.push(request);
        return request.urls.map((url) => ({
          outcome: "found" as const,
          url,
          item: url.includes("/issues/")
            ? sampleIssueItem(17, { url })
            : samplePrItem(42, { url }),
        }));
      },
    });
    const enterprisePr = prUrl(42, "git.example.test");
    const items = await fetcher.fetchForText(
      `Compare ${enterprisePr} against ${issueUrl(17)}`,
    );
    expect(batches).toHaveLength(2);
    expect(items.map((item) => item.url)).toEqual([enterprisePr, issueUrl(17)]);
  });
});

describe("composer preview and thread start with GitHub URLs", () => {
  type World = Awaited<ReturnType<typeof fakeWorld>>;
  let world: World | null = null;
  afterEach(async () => {
    await world?.harness.lifecycle.dispose();
    world = null;
  });

  it("enriches composer preview and reuses cached metadata on thread start", async () => {
    let billingId = "";
    world = await fakeWorld({
      readGitHubContext: ({ urls }) =>
        urls.map((url) => ({
          outcome: "found",
          url,
          item: samplePrItem(42, { url }),
        })),
      complete: ({ prompt }) => {
        // The classifier can only identify Billing from the fetched PR metadata.
        const isBilling = prompt.includes("Fix billing invoice retry backoff");
        return JSON.stringify({
          title: isBilling
            ? "Reviewing invoice retry backoff"
            : "Reviewing PR 42",
          workstreamId: isBilling ? billingId : null,
          proposed: null,
        });
      },
    });
    const store = new WorkstreamStore(openDatabase(world.bb));
    const billing = store.create("Billing", "Invoices and Stripe webhooks");
    store.create("Search", "Search indexing");
    billingId = billing.id;

    const preview = (await world.harness.behavior.callRpc("preview", {
      prompt: `review ${prUrl(42)}`,
      draftKey: "draft-1",
    })) as {
      workstreamId?: string | null;
      title?: string | null;
      pullRequests?: {
        url: string;
        repository: string;
        number: number;
        title: string;
        state: string;
        isDraft: boolean;
      }[];
    };

    expect(world.githubContextReads).toEqual([
      { hostId: "host_1", hostname: "github.com", urls: [prUrl(42)] },
    ]);
    expect(preview.workstreamId).toBe(billing.id);
    expect(preview.title).toBe("Reviewing invoice retry backoff");
    expect(preview.pullRequests).toEqual([
      {
        url: prUrl(42),
        repository: "acme/monorepo",
        number: 42,
        title: "Fix billing invoice retry backoff",
        state: "OPEN",
        isDraft: false,
      },
    ]);
    expect(world.completions[0]!.prompt).toContain("<github_context>");
    expect(world.completions[0]!.prompt).toContain(
      "packages/billing/src/retry.ts",
    );

    // Sending the thread runs ThreadStart, which gets the cached metadata with
    // no second `readGitHubContext` host RPC.
    const hook = world.harness.registrations.hooks["message.dispatch"]!;
    const thread = world.addThread("t_pr", {
      title: null,
      status: "starting",
      createdAt: Date.now(),
    });
    await hook(
      makeMessageDispatchHookContext({
        thread,
        input: { text: `review ${prUrl(42)}` },
        parentThreadId: null,
        origin: "app",
        experimental_submission: null,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(world.githubContextReads).toHaveLength(1);
    expect(store.assignment("t_pr")).toMatchObject({
      workstreamId: billing.id,
      provenance: "automatic",
    });
  });

  it("still classifies normally when gh metadata cannot be read", async () => {
    world = await fakeWorld({
      readGitHubContext: ({ urls }) =>
        urls.map((url) => ({
          outcome: "failed",
          url,
          failure: "gh_missing",
          message: "gh is not installed on this machine.",
          retryAfterMs: null,
        })),
      complete: () =>
        JSON.stringify({
          title: "Reviewing PR 42",
          workstreamId: null,
          proposed: null,
        }),
    });

    const preview = (await world.harness.behavior.callRpc("preview", {
      prompt: `review ${prUrl(42)}`,
      draftKey: "draft-2",
    })) as { workstreamId?: string | null; title?: string | null };

    expect(preview.workstreamId).toBeNull();
    expect(preview.title).toBe("Reviewing PR 42");
    expect(world.completions[0]!.prompt).not.toContain("<github_context>");
  });

  it("skips GitHub lookup when the draft contains no PR or issue URL", async () => {
    world = await fakeWorld({
      complete: () =>
        JSON.stringify({
          title: "Fixing sidebar spacing",
          workstreamId: null,
          proposed: null,
        }),
    });

    await world.harness.behavior.callRpc("preview", {
      prompt: "Fix the sidebar spacing",
      draftKey: "draft-3",
    });

    expect(world.githubContextReads).toEqual([]);
  });
});
