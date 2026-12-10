/**
 * Server-side cache and in-flight coordinator for fetching GitHub pull request
 * and issue metadata from a connected machine's `gh` CLI.
 *
 * Keystrokes in the New thread composer cancel prior preview requests, so
 * in-flight `gh` lookups run on their own bounded timeout and are shared across
 * subsequent previews and the thread's start call. Aborting a caller's signal
 * stops that caller waiting right away without restarting the shared fetch.
 */
import {
  extractGitHubUrls,
  type GitHubContextFailure,
  type GitHubContextLookup,
  type GitHubItemContext,
  type GitHubUrlTarget,
} from "../../domain/githubContext.ts";

const CACHE_MAX_ENTRIES = 200;
const FOUND_TTL_MS = 10 * 60_000;
const NEGATIVE_TTL_MS = 2 * 60_000;
const UNAVAILABLE_TTL_MS = 30_000;
const GH_MISSING_TTL_MS = 5 * 60_000;
const DEFAULT_WAIT_TIMEOUT_MS = 5_000;
const FETCH_TIMEOUT_MS = 10_000;

type CacheEntry = {
  readonly lookup: GitHubContextLookup;
  readonly expiresAt: number;
};

function ttlFor(lookup: GitHubContextLookup): number {
  if (lookup.outcome === "found") return FOUND_TTL_MS;
  switch (lookup.failure) {
    case "gh_missing":
      return GH_MISSING_TTL_MS;
    case "rate_limit":
      return Math.min(
        Math.max(lookup.retryAfterMs ?? 60_000, 10_000),
        10 * 60_000,
      );
    case "not_found":
    case "auth":
      return NEGATIVE_TTL_MS;
    case "unavailable":
      return UNAVAILABLE_TTL_MS;
  }
}

function failedLookup(
  url: string,
  failure: GitHubContextFailure,
  message: string,
): GitHubContextLookup {
  return { outcome: "failed", url, failure, message, retryAfterMs: null };
}

/**
 * Awaits `promise` while racing against a caller's `signal` and a wait budget.
 * Caller abort rejects with `signal.reason` so canceled previews exit cleanly;
 * wait timeout resolves with `null` so classification proceeds without waiting.
 */
function raceWait<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T | null> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(signal!.reason));
    const timer = setTimeout(() => finish(() => resolve(null)), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}

export class GitHubContextFetcher {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<GitHubContextLookup>>();
  private readonly hostMissingUntil = new Map<string, number>();
  private readonly controllers = new Set<AbortController>();
  private disposed = false;

  constructor(
    private readonly deps: {
      /** Picks a connected, active machine to run `gh` on, or null when none is available. */
      host: (preferredHostId?: string | null) => Promise<string | null>;
      read: (
        hostId: string,
        request: { hostname: string; urls: string[] },
        signal?: AbortSignal,
      ) => Promise<GitHubContextLookup[]>;
      now?: () => number;
      log?: (message: string) => void;
      waitTimeoutMs?: number;
    },
  ) {}

  dispose(): void {
    this.disposed = true;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    this.inFlight.clear();
  }

  /** Returns cached GitHub metadata for `url` when fresh, without issuing a fetch. */
  peek(url: string): GitHubItemContext | null {
    const lookup = this.getCached(url, this.now());
    return lookup?.outcome === "found" ? lookup.item : null;
  }

  /**
   * Read-only diagnostic view of non-expired cache entries, in-flight URL
   * fetches, and hosts in a `gh_missing` backoff window.
   */
  debugSnapshot(): {
    entries: { lookup: GitHubContextLookup; expiresAt: number }[];
    inFlightUrls: string[];
    hostMissingUntil: { hostId: string; until: number }[];
  } {
    const now = this.now();
    const entries: { lookup: GitHubContextLookup; expiresAt: number }[] = [];
    for (const [url, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(url);
        continue;
      }
      entries.push({ lookup: entry.lookup, expiresAt: entry.expiresAt });
    }
    const hostMissingUntil: { hostId: string; until: number }[] = [];
    for (const [hostId, until] of this.hostMissingUntil) {
      if (until <= now) {
        this.hostMissingUntil.delete(hostId);
        continue;
      }
      hostMissingUntil.push({ hostId, until });
    }
    return {
      entries: entries.reverse(),
      inFlightUrls: [...this.inFlight.keys()],
      hostMissingUntil,
    };
  }

  /**
   * Extracts GitHub PR and issue URLs from `text` and returns fetched metadata
   * for each URL that `gh` resolved. Never throws on `gh`, host, or network
   * failures; rethrows only when `options.signal` aborts.
   */
  async fetchForText(
    text: string,
    options: {
      hostId?: string | null;
      signal?: AbortSignal;
      explain?: (note: string) => void;
    } = {},
  ): Promise<GitHubItemContext[]> {
    if (this.disposed) return [];
    const targets = extractGitHubUrls(text);
    if (targets.length === 0) return [];
    if (options.signal?.aborted) throw options.signal.reason;

    const now = this.now();
    const explain = options.explain ?? (() => {});
    const resolved = new Map<string, GitHubContextLookup>();
    const pendingPromises = new Map<string, Promise<GitHubContextLookup>>();
    const toFetch: GitHubUrlTarget[] = [];

    for (const target of targets) {
      const cached = this.getCached(target.url, now);
      if (cached) {
        resolved.set(target.url, cached);
        continue;
      }
      const running = this.inFlight.get(target.url);
      if (running) {
        pendingPromises.set(target.url, running);
        continue;
      }
      toFetch.push(target);
    }

    if (toFetch.length > 0) {
      let hostId: string | null = null;
      try {
        hostId = await this.deps.host(options.hostId);
      } catch (error) {
        this.deps.log?.(
          `Choosing a machine for GitHub context failed: ${String(error)}`,
        );
      }
      if (options.signal?.aborted) throw options.signal.reason;
      if (!hostId) {
        explain(
          "Skipped GitHub metadata lookup: no connected active machine is available.",
        );
      } else if ((this.hostMissingUntil.get(hostId) ?? 0) > this.now()) {
        explain(
          "Skipped GitHub metadata lookup: gh is not installed on the active machine.",
        );
      } else {
        const currentNow = this.now();
        const byHost = new Map<string, GitHubUrlTarget[]>();
        for (const target of toFetch) {
          const cached = this.getCached(target.url, currentNow);
          if (cached) {
            resolved.set(target.url, cached);
            continue;
          }
          const running = this.inFlight.get(target.url);
          if (running) {
            pendingPromises.set(target.url, running);
            continue;
          }
          const list = byHost.get(target.hostname) ?? [];
          list.push(target);
          byHost.set(target.hostname, list);
        }
        for (const [hostname, batch] of byHost) {
          const batchPromises = this.startBatch(hostId, hostname, batch);
          for (const [url, promise] of batchPromises)
            pendingPromises.set(url, promise);
        }
      }
    }

    if (pendingPromises.size > 0) {
      const waitTimeoutMs = this.deps.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
      const entries = [...pendingPromises.entries()];
      const awaited = await raceWait(
        Promise.all(
          entries.map(async ([url, promise]) => [url, await promise] as const),
        ),
        waitTimeoutMs,
        options.signal,
      );
      if (awaited === null) {
        explain(
          `Timed out waiting for GitHub metadata after ${waitTimeoutMs} ms; continuing without it.`,
        );
      } else {
        for (const [url, lookup] of awaited) resolved.set(url, lookup);
      }
    }

    const items: GitHubItemContext[] = [];
    for (const target of targets) {
      const lookup = resolved.get(target.url);
      if (!lookup) continue;
      if (lookup.outcome === "found") {
        items.push(lookup.item);
        explain(
          `Fetched GitHub metadata for ${lookup.item.repository}#${lookup.item.number}: "${lookup.item.title}".`,
        );
      } else {
        explain(
          `GitHub metadata unavailable for ${target.repository}#${target.number}: ${lookup.message}`,
        );
      }
    }
    return items;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private getCached(url: string, now: number): GitHubContextLookup | null {
    const entry = this.cache.get(url);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.cache.delete(url);
      return null;
    }
    return entry.lookup;
  }

  private setCached(url: string, lookup: GitHubContextLookup): void {
    if (this.cache.has(url)) this.cache.delete(url);
    this.cache.set(url, { lookup, expiresAt: this.now() + ttlFor(lookup) });
    while (this.cache.size > CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private startBatch(
    hostId: string,
    hostname: string,
    batch: readonly GitHubUrlTarget[],
  ): Map<string, Promise<GitHubContextLookup>> {
    const urls = batch.map((target) => target.url);
    const controller = new AbortController();
    this.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const batchPromise = this.deps
      .read(hostId, { hostname, urls }, controller.signal)
      .then((lookups) => {
        const byUrl = new Map(lookups.map((lookup) => [lookup.url, lookup]));
        return urls.map(
          (url) =>
            byUrl.get(url) ??
            failedLookup(
              url,
              "unavailable",
              "GitHub returned no result for this URL.",
            ),
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.deps.log?.(`Reading GitHub context failed: ${message}`);
        return urls.map((url) => failedLookup(url, "unavailable", message));
      })
      .finally(() => {
        clearTimeout(timer);
        this.controllers.delete(controller);
      });

    const perUrl = new Map<string, Promise<GitHubContextLookup>>();
    urls.forEach((url, index) => {
      const single = batchPromise
        .then((results) => {
          const lookup = results[index]!;
          if (!this.disposed) {
            if (lookup.outcome === "failed" && lookup.failure === "gh_missing")
              this.hostMissingUntil.set(hostId, this.now() + GH_MISSING_TTL_MS);
            this.setCached(url, lookup);
          }
          return lookup;
        })
        .finally(() => {
          if (this.inFlight.get(url) === single) this.inFlight.delete(url);
        });
      this.inFlight.set(url, single);
      perUrl.set(url, single);
    });
    return perUrl;
  }
}
