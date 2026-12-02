/**
 * The machine side of GitHub context reads for new-thread classification.
 * Re-validates every URL before running `gh`: only canonical pull request or
 * issue URLs matching the requested hostname are queried.
 */
import {
  parseGitHubUrl,
  type GitHubContextLookup,
} from "../../domain/githubContext.ts";
import { runGh, type GhRunner } from "../pullRequests/github.ts";
import { readGitHubContext } from "./github.ts";

/** Lightweight metadata lookup budget on the machine. */
const GITHUB_CONTEXT_GH_TIMEOUT_MS = 8_000;

const defaultRunner: GhRunner = (args, stdin, signal) =>
  runGh(args, stdin, signal, GITHUB_CONTEXT_GH_TIMEOUT_MS);

export async function readGitHubContextOnHost(
  request: { hostname: string; urls: readonly string[] },
  signal?: AbortSignal,
  run: GhRunner = defaultRunner,
): Promise<GitHubContextLookup[]> {
  const refused = new Map<string, GitHubContextLookup>();
  const valid: string[] = [];
  for (const url of request.urls) {
    const parsed = parseGitHubUrl(url);
    if (
      parsed.ok &&
      parsed.target.url === url &&
      parsed.target.hostname === request.hostname
    )
      valid.push(url);
    else
      refused.set(url, {
        outcome: "failed",
        url,
        failure: "unavailable",
        message: "Not a pull request or issue URL on this hostname.",
        retryAfterMs: null,
      });
  }
  const read = valid.length
    ? await readGitHubContext(
        run,
        { hostname: request.hostname, urls: valid },
        signal,
      )
    : [];
  const byUrl = new Map(read.map((lookup) => [lookup.url, lookup]));
  return request.urls.map((url) => refused.get(url) ?? byUrl.get(url)!);
}
