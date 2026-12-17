/**
 * Per-RPC on-demand cache of git commit metadata read through the
 * `commitMetadata` RPC (local git checkout first, with optional host `gh`
 * fallback for GitHub commit URLs). Shared by `ShaPopover` and enhanced response
 * commit disclosures so hydrated commits are fetched once per RPC instance and
 * independent test mounts never share state.
 */
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useCallback, useSyncExternalStore } from "react";
import {
  COMMIT_SHA_PATTERN,
  type CommitMetadata,
} from "../../domain/commit.ts";
import { relativeAgeLabel } from "../../domain/presentation.ts";
import type { RpcContract } from "../../server/contract.ts";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

export type CommitMetadataLookup =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly commit: CommitMetadata | null };

const IDLE: CommitMetadataLookup = { status: "idle" };
const LOADING: CommitMetadataLookup = { status: "loading" };
const UNAVAILABLE: CommitMetadataLookup = { status: "ready", commit: null };

function cacheKey(
  environmentId: string | null,
  sha: string,
  url?: string,
): string {
  return `${environmentId ?? ""}\0${sha.trim().toLowerCase()}\0${url ?? ""}`;
}

class CommitMetadataStore {
  private readonly cache = new Map<string, CommitMetadataLookup>();
  private readonly failed = new Set<string>();
  private readonly inFlight = new Set<string>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly rpc: Rpc) {}

  snapshot(
    environmentId: string | null,
    sha: string,
    url?: string,
  ): CommitMetadataLookup {
    const key = cacheKey(environmentId, sha, url);
    if (this.cache.has(key)) return this.cache.get(key)!;
    return this.failed.has(key) ? UNAVAILABLE : LOADING;
  }

  subscribe(
    environmentId: string | null,
    sha: string,
    url: string | undefined,
    listener: () => void,
  ): () => void {
    const key = cacheKey(environmentId, sha, url);
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    this.ensure(key, environmentId, sha.trim(), url);
    return () => {
      const current = this.listeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(key);
    };
  }

  private ensure(
    key: string,
    environmentId: string | null,
    sha: string,
    url?: string,
  ): void {
    if (this.cache.has(key) || this.inFlight.has(key)) return;
    this.failed.delete(key);
    this.inFlight.add(key);
    const input = {
      ...(environmentId ? { environmentId } : {}),
      sha,
      ...(url ? { url } : {}),
    };
    void this.rpc.call("commitMetadata", input).then(
      ({ commit }) => {
        this.inFlight.delete(key);
        this.cache.set(key, commit ? { status: "ready", commit } : UNAVAILABLE);
        this.notify(key);
      },
      () => {
        this.inFlight.delete(key);
        this.failed.add(key);
        this.notify(key);
      },
    );
  }

  private notify(key: string): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) listener();
  }
}

const stores = new WeakMap<Rpc, CommitMetadataStore>();

function storeFor(rpc: Rpc): CommitMetadataStore {
  let store = stores.get(rpc);
  if (!store) {
    store = new CommitMetadataStore(rpc);
    stores.set(rpc, store);
  }
  return store;
}

/**
 * Reads commit metadata for `(environmentId, sha, url)` on demand. When
 * neither `environmentId` nor a GitHub `url` is supplied, no RPC is sent and
 * `idle` is returned immediately.
 */
export function useCommitMetadata(
  environmentId: string | null,
  sha: string,
  url?: string,
): CommitMetadataLookup {
  const rpc = useRpc<RpcContract>();
  const store = storeFor(rpc);
  const trimmed = sha.trim();
  const valid = Boolean(
    (environmentId || url) && COMMIT_SHA_PATTERN.test(trimmed),
  );

  const subscribe = useCallback(
    (listener: () => void) =>
      valid ? store.subscribe(environmentId, trimmed, url, listener) : () => {},
    [store, valid, environmentId, trimmed, url],
  );

  const getSnapshot = useCallback(
    () => (valid ? store.snapshot(environmentId, trimmed, url) : IDLE),
    [store, valid, environmentId, trimmed, url],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Extracts `owner/repo` from a canonical GitHub commit URL when present. */
export function commitRepositoryLabel(githubUrl: string | null): string | null {
  if (!githubUrl) return null;
  try {
    const parsed = new URL(githubUrl);
    const host = parsed.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return null;
    const parts = parsed.pathname.replace(/^\/+/, "").split("/");
    if (parts.length >= 4 && parts[2] === "commit" && parts[0] && parts[1]) {
      return `${parts[0]}/${parts[1]}`;
    }
  } catch {
    return null;
  }
  return null;
}

const TWENTY_EIGHT_DAYS_MS = 28 * 24 * 60 * 60_000;
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

/**
 * Formats an ISO commit timestamp as a relative age for recent commits and a
 * compact calendar date for older ones.
 */
export function formatCommitRelativeDate(
  iso: string | null,
  now: number,
): string | null {
  if (!iso) return null;
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return null;
  const diff = now - timestamp;
  if (diff >= -CLOCK_SKEW_TOLERANCE_MS && diff < TWENTY_EIGHT_DAYS_MS) {
    return relativeAgeLabel(timestamp, now);
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
  }).format(new Date(timestamp));
}

export type ParentSummary = {
  readonly label: "Parent" | "Parents";
  readonly shas: readonly string[];
  readonly extra: number;
};

/** Summarizes commit parent hashes (up to 2 shown, plus overflow count). */
export function formatParentSummary(
  parents: readonly string[],
): ParentSummary | null {
  if (parents.length === 0) return null;
  const shas = parents.slice(0, 2).map((parent) => parent.slice(0, 7));
  return {
    label: parents.length === 1 ? "Parent" : "Parents",
    shas,
    extra: Math.max(0, parents.length - shas.length),
  };
}

/** Normalizes a commit body for compact popover display. */
export function normalizeCommitBody(body: string | null): string | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\n{3,}/g, "\n\n");
}
