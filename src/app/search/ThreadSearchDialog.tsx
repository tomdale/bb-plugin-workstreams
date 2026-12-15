/**
 * Workstreams hybrid thread search dialog, hosted in an `experimental_appOverlay`
 * and opened from the sidebar trigger or `Cmd/Ctrl+Alt+K`.
 *
 * Pairs instant 0-ms local keyword matching over live active threads with a
 * debounced server `searchThreads` RPC that blends summary-embedding semantic
 * retrieval and SQLite lexical matching across active and archived threads.
 * Degrades cleanly to keyword-only matches when the usage spend cap is reached
 * or embeddings are still backfilling.
 */
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  useBbNavigate,
  useRpc,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { relativeAge, slotMarkFor } from "../../domain/presentation.ts";
import { workView } from "../../domain/status.ts";
import {
  expandWorkstreamFilter,
  findHighlightRanges,
  mergeHybridResults,
  pickSearchExcerpt,
  rankLocalThreads,
  selectRecentSearchThreads,
  type HighlightRange,
  type LocalThreadSearchCandidate,
  type ThreadSearchHit,
  type ThreadSearchNotice,
  type ThreadSearchResponse,
  type ThreadSearchScope,
} from "../../domain/threadSearch.ts";
import {
  PATH_SEPARATOR,
  workstreamPath,
} from "../../domain/workstream-path.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import type { RpcContract } from "../../server/contract.ts";
import { useClock } from "../clock.ts";
import { CheckSlot } from "../primitives/RadioMenuGroup.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_LABEL_CLASS,
  MENU_SEPARATOR_CLASS,
  menuSurfaceClass,
} from "../primitives/menu.ts";
import { byThread, usePullRequestSelector } from "../pullRequests/store.ts";
import { useSharedServerStateSelector } from "../serverState.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { useSidebarThreadsSelector } from "../useStableSidebarThreads.ts";
import { splitWorkstreamName, WorkstreamName } from "../WorkstreamName.tsx";
import { PULL_REQUEST_ICON, WORKSTREAM_ICON } from "../workstream-icon.ts";
import {
  registerThreadSearchBridge,
  type ThreadSearchOpenOptions,
} from "./searchStore.ts";

/** Debounce before issuing a remote semantic + archived search RPC. */
export const HYBRID_SEARCH_DEBOUNCE_MS = 320;
/** Minimum non-whitespace query length before issuing a remote search RPC. */
const MIN_REMOTE_QUERY_LEN = 2;
const MAX_RESULTS_PER_GROUP = 20;

type WorkstreamDisplay = {
  readonly id: string;
  readonly name: string;
  readonly color: WorkstreamColor;
  readonly prefixColor?: WorkstreamColor;
};

type FlatEntry = {
  readonly key: string;
  readonly group: "recent" | "active" | "archived";
  readonly hit: ThreadSearchHit;
};

const SCOPE_OPTIONS: readonly {
  readonly value: ThreadSearchScope;
  readonly label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
];

function pullRequestIconForState(state: string | null): string {
  const normalized = (state ?? "").toLowerCase();
  if (normalized === "merged") return PULL_REQUEST_ICON.merged;
  if (normalized === "closed") return PULL_REQUEST_ICON.closed;
  if (normalized === "draft") return PULL_REQUEST_ICON.draft;
  return PULL_REQUEST_ICON.open;
}

function shortPullRequestLabel(
  pr: ThreadSearchHit["pullRequests"][number],
): string {
  if (pr.ref) {
    const hash = pr.ref.lastIndexOf("#");
    if (hash >= 0) return pr.ref.slice(hash);
    return pr.ref;
  }
  const match = /\/pull\/(\d+)/.exec(pr.url);
  return match ? `#${match[1]}` : "PR";
}

function HighlightedText({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly HighlightRange[];
}) {
  if (ranges.length === 0) return <>{text}</>;
  const parts: { text: string; hit: boolean; key: number }[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push({
        text: text.slice(cursor, range.start),
        hit: false,
        key: cursor,
      });
    }
    parts.push({
      text: text.slice(range.start, range.end),
      hit: true,
      key: range.start,
    });
    cursor = range.end;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), hit: false, key: cursor });
  }
  return (
    <>
      {parts.map((part) =>
        part.hit ? (
          <mark
            key={part.key}
            className="rounded-xs bg-transparent font-semibold text-foreground underline decoration-foreground/35 underline-offset-2"
          >
            {part.text}
          </mark>
        ) : (
          <Fragment key={part.key}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

const SearchResultRow = memo(function SearchResultRow({
  id,
  hit,
  query,
  selected,
  liveThread,
  workstream,
  onSelect,
  onHover,
}: {
  id: string;
  hit: ThreadSearchHit;
  query: string;
  selected: boolean;
  liveThread: PluginSidebarThread | undefined;
  workstream: WorkstreamDisplay | undefined;
  onSelect: (threadId: string) => void;
  onHover: () => void;
}) {
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[hit.threadId],
  );
  const recap = useSharedServerStateSelector(
    (server) => server.recaps[hit.threadId],
  );
  const hasPendingQuestion = useSharedServerStateSelector(
    (server) => server.pendingQuestions?.includes(hit.threadId) ?? false,
  );
  const effectiveThread =
    liveThread && hasPendingQuestion
      ? { ...liveThread, hasPendingInteraction: true }
      : liveThread;
  const work = effectiveThread
    ? workView(effectiveThread, analysis, recap)
    : undefined;
  const mark =
    effectiveThread && work ? slotMarkFor(effectiveThread, work) : null;

  const timestamp =
    liveThread?.latestAttentionAt ?? hit.archivedAt ?? hit.updatedAt;
  const age = useClock((now) =>
    timestamp !== null ? relativeAge(timestamp, now) : "",
  );

  const titleRanges = useMemo(
    () => findHighlightRanges(hit.title, query),
    [hit.title, query],
  );
  const excerpt = useMemo(() => pickSearchExcerpt(hit, query), [hit, query]);
  const excerptRanges = useMemo(
    () => (excerpt ? findHighlightRanges(excerpt, query) : []),
    [excerpt, query],
  );
  const primaryPr = hit.pullRequests[0] ?? null;

  const isArchived = hit.archivedAt !== null && !liveThread;
  const leading = effectiveThread ? (
    mark ? (
      <StatusMark mark={mark} isUnread={effectiveThread.isUnread} />
    ) : (
      <Icon
        name="UserRound"
        aria-hidden
        className="size-3.5 text-muted-foreground"
      />
    )
  ) : (
    <Icon
      name={isArchived ? "Archive" : "UserRound"}
      aria-hidden
      className="size-3.5 text-muted-foreground"
    />
  );

  return (
    <li role="presentation" className="list-none px-1.5">
      <button
        id={id}
        type="button"
        role="option"
        aria-selected={selected}
        data-selected={selected || undefined}
        tabIndex={-1}
        onPointerMove={onHover}
        onClick={() => onSelect(hit.threadId)}
        className={cn(
          "flex w-full cursor-pointer flex-col rounded-md px-2.5 py-2 text-left transition-[background-color,color] duration-100 focus-visible:outline-none",
          selected
            ? "bg-accent text-accent-foreground"
            : "text-foreground hover:bg-accent/60",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex size-4 shrink-0 items-center justify-center"
          >
            {leading}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium leading-5 text-foreground">
            <HighlightedText text={hit.title} ranges={titleRanges} />
          </span>
          {workstream ? (
            <span
              className="inline-flex max-w-44 shrink-0 text-xs"
              style={workstreamColorStyle(workstream.color) as CSSProperties}
            >
              <WorkstreamName
                name={workstream.name}
                accent
                prefixColor={workstream.prefixColor}
                className="font-medium"
              />
            </span>
          ) : hit.workstream ? (
            <span className="max-w-36 shrink-0 truncate text-xs text-muted-foreground">
              {hit.workstream}
            </span>
          ) : null}
          {age ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {age}
            </span>
          ) : null}
        </div>
        {excerpt || primaryPr ? (
          <div className="mt-0.5 flex min-w-0 items-center gap-2 pl-6">
            {excerpt ? (
              <span className="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground">
                <HighlightedText text={excerpt} ranges={excerptRanges} />
              </span>
            ) : (
              <span className="flex-1" />
            )}
            {primaryPr ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
                <Icon
                  name={pullRequestIconForState(primaryPr.state)}
                  aria-hidden
                  className="size-3"
                />
                <span>{shortPullRequestLabel(primaryPr)}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </button>
    </li>
  );
});

export function ThreadSearchDialog({
  open,
  onOpenChange,
  onNavigate,
  initialQuery = "",
  debounceMs = HYBRID_SEARCH_DEBOUNCE_MS,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate?: () => void;
  initialQuery?: string;
  debounceMs?: number;
}) {
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const listId = useId();

  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<ThreadSearchScope>("all");
  const [workstreamId, setWorkstreamId] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [prevOpen, setPrevOpen] = useState(open);
  const [remoteState, setRemoteState] = useState<{
    readonly requestKey: string;
    readonly response: ThreadSearchResponse | null;
    readonly error: string | null;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Reset transient query state when reopening the dialog.
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setQuery(initialQuery);
      setSelectedIndex(0);
      if (!initialQuery.trim()) {
        setRemoteState(null);
      }
    }
  }

  const liveThreads = useSidebarThreadsSelector(
    useCallback((snapshot) => snapshot.threads, []),
  );
  const sections = useSidebarThreadsSelector(
    useCallback((snapshot) => snapshot.sections, []),
  );
  const tree = useSharedServerStateSelector((server) => server.tree);
  const analysisMap = useSharedServerStateSelector((server) => server.analysis);
  const recapMap = useSharedServerStateSelector((server) => server.recaps);
  const pullRequests = usePullRequestSelector((state) => state.items);

  const liveById = useMemo(
    () => new Map(liveThreads.map((thread) => [thread.id, thread])),
    [liveThreads],
  );
  const prsByThread = useMemo(() => byThread(pullRequests), [pullRequests]);

  const { workstreamList, workstreamById, workstreamIdBySection } =
    useMemo(() => {
      const nodes = tree?.workstreams ?? [];
      const bindings = tree?.groups;
      const treeColors = bindings
        ? { groups: bindings, colors: tree?.colors }
        : undefined;
      const byNodeId = new Map(nodes.map((node) => [node.id, node]));

      const displayById = new Map<string, WorkstreamDisplay>();
      for (const node of nodes) {
        const color = colorForWorkstream(node.id, treeColors, node.id);
        const parent = node.parentId ? byNodeId.get(node.parentId) : undefined;
        const prefixColor = node.parentId
          ? colorForWorkstream(node.parentId, treeColors, node.parentId)
          : undefined;
        const name =
          parent && !splitWorkstreamName(node.name)
            ? `${parent.name}${PATH_SEPARATOR}${node.name}`
            : workstreamPath(node.id, nodes);
        displayById.set(node.id, { id: node.id, name, color, prefixColor });
      }

      const sectionToWs = new Map<string, string>();
      if (bindings) {
        for (const [sectionId, wsId] of Object.entries(bindings)) {
          sectionToWs.set(sectionId, wsId);
        }
      }

      const list = [...displayById.values()].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      );

      // Keep unbound BB sections in `displayById` for row labels, without
      // duplicating or exposing raw `sec_*` IDs in the workstream filter menu.
      for (const section of sections) {
        const mapped = sectionToWs.get(section.id);
        if (mapped && displayById.has(mapped)) continue;
        const color = colorForWorkstream(section.id, treeColors, mapped);
        if (!displayById.has(section.id)) {
          displayById.set(section.id, {
            id: section.id,
            name: section.name,
            color,
          });
        }
      }

      return {
        workstreamList: list,
        workstreamById: displayById,
        workstreamIdBySection: sectionToWs,
      };
    }, [tree, sections]);

  const expandedWorkstreamIds = useMemo(
    () => expandWorkstreamFilter(workstreamId, tree?.workstreams ?? []),
    [workstreamId, tree?.workstreams],
  );

  // Build local active search candidates only while the dialog is open so the
  // mounted overlay stays idle between searches.
  const localCandidates = useMemo<LocalThreadSearchCandidate[]>(() => {
    if (!open) return [];
    return liveThreads.map((thread) => {
      const analysis = analysisMap[thread.id];
      const recap = recapMap[thread.id];
      const wsId = thread.sectionId
        ? (workstreamIdBySection.get(thread.sectionId) ?? thread.sectionId)
        : null;
      const wsDisplay = wsId ? workstreamById.get(wsId) : undefined;
      const linkedPrs = prsByThread.get(thread.id) ?? [];
      return {
        threadId: thread.id,
        title: analysis?.title?.trim() || thread.title || "Untitled thread",
        status: thread.status,
        workstreamId: wsId,
        workstream: wsDisplay?.name ?? null,
        projectId: thread.projectId ?? null,
        branchName: null,
        parentThreadId: thread.parentThreadId ?? null,
        updatedAt: thread.latestAttentionAt ?? thread.createdAt ?? null,
        goal: analysis?.goal ?? null,
        digest: analysis?.digest ?? null,
        recap: recap?.headline ?? analysis?.recap ?? null,
        state: analysis?.state ?? null,
        pullRequests: linkedPrs.map((pr) => ({
          url: pr.url,
          ref: `${pr.repository}#${pr.number}`,
          title: pr.title,
          state: pr.isDraft ? "draft" : pr.status.toLowerCase(),
        })),
      };
    });
  }, [
    open,
    liveThreads,
    analysisMap,
    recapMap,
    workstreamIdBySection,
    workstreamById,
    prsByThread,
  ]);

  const trimmedQuery = query.trim();
  const remoteRequestKey =
    open && trimmedQuery.length >= MIN_REMOTE_QUERY_LEN
      ? `${trimmedQuery}\0${workstreamId ?? ""}`
      : null;
  const searching =
    remoteRequestKey !== null && remoteState?.requestKey !== remoteRequestKey;
  const remote =
    remoteRequestKey !== null && remoteState?.requestKey === remoteRequestKey
      ? remoteState.response
      : null;
  const rpcError =
    remoteRequestKey !== null && remoteState?.requestKey === remoteRequestKey
      ? remoteState.error
      : null;

  // Debounced server hybrid search. Requests `scope: "all"` so toggling
  // Active/Archived reuses the current server response with zero extra calls;
  // when a workstream filter is active, passes `workstreamId` so server limits
  // don't crowd out matches in that workstream.
  useEffect(() => {
    if (!remoteRequestKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void rpc
        .call("searchThreads", {
          query: trimmedQuery,
          scope: "all",
          ...(workstreamId ? { workstreamId } : {}),
          limit: MAX_RESULTS_PER_GROUP,
        })
        .then((response) => {
          if (cancelled) return;
          setRemoteState({
            requestKey: remoteRequestKey,
            response,
            error: null,
          });
        })
        .catch((cause) => {
          if (cancelled) return;
          setRemoteState({
            requestKey: remoteRequestKey,
            response: null,
            error:
              cause instanceof Error
                ? cause.message
                : "Couldn't reach semantic search.",
          });
        });
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [remoteRequestKey, trimmedQuery, workstreamId, rpc, debounceMs]);

  const recentHits = useMemo(() => {
    if (!open || trimmedQuery.length > 0 || scope === "archived") return [];
    return selectRecentSearchThreads(localCandidates, {
      workstreamIds: expandedWorkstreamIds,
      limit: 12,
    });
  }, [open, trimmedQuery, scope, localCandidates, expandedWorkstreamIds]);

  const localActiveHits = useMemo(() => {
    if (!open || trimmedQuery.length === 0 || scope === "archived") return [];
    return rankLocalThreads(trimmedQuery, localCandidates, {
      workstreamIds: expandedWorkstreamIds,
      limit: MAX_RESULTS_PER_GROUP,
    });
  }, [open, trimmedQuery, scope, localCandidates, expandedWorkstreamIds]);

  const remoteMatchesQuery = remote !== null && remote.query === trimmedQuery;

  const { activeHits, archivedHits } = useMemo(() => {
    if (!open || trimmedQuery.length === 0) {
      return {
        activeHits: [] as ThreadSearchHit[],
        archivedHits: [] as ThreadSearchHit[],
      };
    }
    const merged = mergeHybridResults({
      query: trimmedQuery,
      localActive: localActiveHits,
      serverActive: remoteMatchesQuery ? remote.active : [],
      serverArchived: remoteMatchesQuery ? remote.archived : [],
      scope,
      workstreamIds: expandedWorkstreamIds,
      limit: MAX_RESULTS_PER_GROUP,
    });
    return { activeHits: merged.active, archivedHits: merged.archived };
  }, [
    open,
    trimmedQuery,
    localActiveHits,
    remoteMatchesQuery,
    remote,
    scope,
    expandedWorkstreamIds,
  ]);

  const flatEntries = useMemo<FlatEntry[]>(() => {
    if (trimmedQuery.length === 0) {
      return recentHits.map((hit) => ({
        key: `recent:${hit.threadId}`,
        group: "recent",
        hit,
      }));
    }
    return [
      ...activeHits.map((hit) => ({
        key: `active:${hit.threadId}`,
        group: "active" as const,
        hit,
      })),
      ...archivedHits.map((hit) => ({
        key: `archived:${hit.threadId}`,
        group: "archived" as const,
        hit,
      })),
    ];
  }, [trimmedQuery, recentHits, activeHits, archivedHits]);

  const clampedSelectedIndex =
    flatEntries.length === 0
      ? -1
      : Math.min(Math.max(selectedIndex, 0), flatEntries.length - 1);
  if (clampedSelectedIndex >= 0 && clampedSelectedIndex !== selectedIndex) {
    setSelectedIndex(clampedSelectedIndex);
  }

  const activeEntry =
    clampedSelectedIndex >= 0 ? flatEntries[clampedSelectedIndex] : undefined;
  const activeOptionId = activeEntry
    ? `${listId}-opt-${clampedSelectedIndex}`
    : undefined;

  // Keep keyboard-selected row scrolled into view.
  useEffect(() => {
    if (!open || !activeOptionId) return;
    const node = document.getElementById(activeOptionId);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeOptionId]);

  const handleSelectThread = useCallback(
    (threadId: string) => {
      onOpenChange(false);
      navigate.toThread(threadId);
      onNavigate?.();
    },
    [navigate, onNavigate, onOpenChange],
  );

  const handleOpenUsage = useCallback(() => {
    onOpenChange(false);
    navigate.toPluginPanel("home", { subPath: "usage" });
    onNavigate?.();
  }, [navigate, onNavigate, onOpenChange]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const count = flatEntries.length;
    if (
      event.key === "ArrowDown" ||
      (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "n")
    ) {
      if (count === 0) return;
      event.preventDefault();
      setSelectedIndex((idx) => (idx + 1) % count);
      return;
    }
    if (
      event.key === "ArrowUp" ||
      (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "p")
    ) {
      if (count === 0) return;
      event.preventDefault();
      setSelectedIndex((idx) => (idx - 1 + count) % count);
      return;
    }
    if (event.key === "Home" && count > 0) {
      event.preventDefault();
      setSelectedIndex(0);
      return;
    }
    if (event.key === "End" && count > 0) {
      event.preventDefault();
      setSelectedIndex(count - 1);
      return;
    }
    if (event.key === "Enter" && activeEntry) {
      event.preventDefault();
      handleSelectThread(activeEntry.hit.threadId);
    }
  };

  const activeNotice: ThreadSearchNotice | null = useMemo(() => {
    if (trimmedQuery.length < MIN_REMOTE_QUERY_LEN) return null;
    if (remoteMatchesQuery && remote.notice) return remote.notice;
    if (rpcError) {
      return {
        kind: "error",
        message:
          "Semantic search is unavailable right now; showing keyword matches.",
      };
    }
    return null;
  }, [trimmedQuery, remoteMatchesQuery, remote, rpcError]);

  const selectedWorkstream = workstreamId
    ? workstreamById.get(workstreamId)
    : undefined;
  const hasFilters = scope !== "all" || workstreamId !== null;

  const renderGroup = (
    heading: string,
    hits: readonly ThreadSearchHit[],
    groupKey: "recent" | "active" | "archived",
    startIndex: number,
  ) => {
    if (hits.length === 0) return null;
    return (
      <div key={groupKey} role="group" aria-label={heading} className="py-1">
        <div className="px-4 py-1 text-xs font-medium text-muted-foreground">
          {heading}
        </div>
        <ul>
          {hits.map((hit, offset) => {
            const index = startIndex + offset;
            const wsDisplay = hit.workstreamId
              ? workstreamById.get(hit.workstreamId)
              : undefined;
            return (
              <SearchResultRow
                key={`${groupKey}:${hit.threadId}`}
                id={`${listId}-opt-${index}`}
                hit={hit}
                query={trimmedQuery}
                selected={index === clampedSelectedIndex}
                liveThread={liveById.get(hit.threadId)}
                workstream={wsDisplay}
                onSelect={handleSelectThread}
                onHover={() => {
                  if (selectedIndex !== index) setSelectedIndex(index);
                }}
              />
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        data-ws-search-dialog=""
        className="top-[14vh] max-w-2xl translate-y-0 gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
      >
        <DialogTitle className="sr-only">Search threads</DialogTitle>

        {/* Search input band */}
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <Icon
            name="Search"
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search threads"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={query}
            placeholder="Search threads by title, topic, or PR…"
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-md:pointer-coarse:text-base"
          />
          {searching ? (
            <Icon
              name="Spinner"
              aria-label="Searching"
              className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            />
          ) : null}
          {query.length > 0 ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-[background-color,color] duration-100 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Icon name="X" aria-hidden className="size-3.5" />
            </button>
          ) : null}
        </div>

        {/* Filter toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5">
          <div className="flex items-center gap-2">
            <div
              role="radiogroup"
              aria-label="Thread scope"
              className="inline-flex items-center rounded-md bg-muted/60 p-0.5"
            >
              {SCOPE_OPTIONS.map((opt) => {
                const active = scope === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setScope(opt.value);
                      setSelectedIndex(0);
                      inputRef.current?.focus();
                    }}
                    className={cn(
                      "cursor-pointer rounded-sm px-2 py-0.5 text-xs transition-[background-color,color] duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                      active
                        ? "bg-background font-medium text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {workstreamList.length > 0 ? (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    aria-label="Filter by workstream"
                    className="inline-flex h-6 max-w-52 cursor-pointer items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 text-xs text-muted-foreground transition-[background-color,border-color,color] duration-100 hover:border-border hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <Icon
                      name={WORKSTREAM_ICON}
                      aria-hidden
                      className="size-3 shrink-0"
                    />
                    {selectedWorkstream ? (
                      <span
                        className="min-w-0 truncate"
                        style={
                          workstreamColorStyle(
                            selectedWorkstream.color,
                          ) as CSSProperties
                        }
                      >
                        <WorkstreamName
                          name={selectedWorkstream.name}
                          accent
                          prefixColor={selectedWorkstream.prefixColor}
                          className="font-medium"
                        />
                      </span>
                    ) : (
                      <span className="truncate">All workstreams</span>
                    )}
                    <Icon
                      name="ChevronDown"
                      aria-hidden
                      className="size-3 shrink-0 opacity-60"
                    />
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="start"
                    sideOffset={4}
                    onCloseAutoFocus={(event) => {
                      event.preventDefault();
                      inputRef.current?.focus();
                    }}
                    className={cn(
                      menuSurfaceClass("56"),
                      "max-h-72 overflow-y-auto",
                    )}
                  >
                    <DropdownMenu.Label className={MENU_LABEL_CLASS}>
                      Workstream
                    </DropdownMenu.Label>
                    <DropdownMenu.RadioGroup
                      value={workstreamId ?? "__all"}
                      onValueChange={(value) => {
                        setWorkstreamId(value === "__all" ? null : value);
                        setSelectedIndex(0);
                      }}
                    >
                      <DropdownMenu.RadioItem
                        value="__all"
                        className={cn(MENU_ITEM_CLASS, "gap-2")}
                      >
                        <CheckSlot />
                        <span>All workstreams</span>
                      </DropdownMenu.RadioItem>
                      <DropdownMenu.Separator
                        className={MENU_SEPARATOR_CLASS}
                      />
                      {workstreamList.map((ws) => (
                        <DropdownMenu.RadioItem
                          key={ws.id}
                          value={ws.id}
                          className={cn(MENU_ITEM_CLASS, "gap-2")}
                        >
                          <CheckSlot />
                          <span
                            className="min-w-0 flex-1 truncate"
                            style={
                              workstreamColorStyle(ws.color) as CSSProperties
                            }
                          >
                            <WorkstreamName
                              name={ws.name}
                              accent
                              prefixColor={ws.prefixColor}
                            />
                          </span>
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            ) : null}
          </div>

          {searching ? (
            <span className="text-xs text-muted-foreground">
              Searching by meaning…
            </span>
          ) : activeNotice ? (
            <span className="text-xs text-muted-foreground">Keyword only</span>
          ) : null}
        </div>

        {/* Results listbox */}
        <div
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label="Search results"
          className="max-h-96 min-h-48 overflow-y-auto py-1"
        >
          {trimmedQuery.length === 0 ? (
            recentHits.length > 0 ? (
              renderGroup("Recent", recentHits, "recent", 0)
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <p className="text-sm text-muted-foreground">
                  {scope === "archived"
                    ? "Type a query to search archived threads."
                    : "No recent threads match these filters."}
                </p>
                {hasFilters ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setScope("all");
                      setWorkstreamId(null);
                      inputRef.current?.focus();
                    }}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </div>
            )
          ) : flatEntries.length > 0 ? (
            <>
              {renderGroup("Active", activeHits, "active", 0)}
              {renderGroup(
                "Archived",
                archivedHits,
                "archived",
                activeHits.length,
              )}
            </>
          ) : searching ? (
            <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-muted-foreground">
              <Icon
                name="Spinner"
                aria-hidden
                className="size-4 animate-spin motion-reduce:animate-none"
              />
              <span>Searching threads…</span>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <p className="text-sm text-muted-foreground">
                No matching threads
              </p>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setScope("all");
                    setWorkstreamId(null);
                    inputRef.current?.focus();
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          )}
        </div>

        {/* Degraded-mode notice (spend cap, indexing catch-up, or error) */}
        {activeNotice ? (
          <div
            role="status"
            className="flex items-center justify-between gap-3 border-t border-border/70 bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground"
          >
            <span className="min-w-0 flex-1">{activeNotice.message}</span>
            {activeNotice.kind === "spend-cap" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 px-2 text-xs"
                onClick={handleOpenUsage}
              >
                Open Usage
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Quiet keyboard navigation footer */}
        <div className="flex items-center justify-between border-t border-border/60 px-3.5 py-1.5 text-xs text-muted-foreground max-md:pointer-coarse:hidden">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-xs bg-muted px-1 py-0.5 font-sans text-[11px] leading-none">
                ↑↓
              </kbd>
              <span>Move</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-xs bg-muted px-1 py-0.5 font-sans text-[11px] leading-none">
                ↵
              </kbd>
              <span>Open</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded-xs bg-muted px-1 py-0.5 font-sans text-[11px] leading-none">
                Esc
              </kbd>
              <span>Close</span>
            </span>
          </div>
          {trimmedQuery.length >= MIN_REMOTE_QUERY_LEN &&
          remoteMatchesQuery &&
          remote.mode === "hybrid" &&
          !activeNotice ? (
            <span>Keyword and meaning</span>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * App-wide overlay that registers the thread-search command bridge and hosts
 * `ThreadSearchDialog`. Stays mounted so both `Cmd/Ctrl+Alt+K` and the sidebar
 * trigger work from any screen in BB.
 */
export function ThreadSearchOverlay() {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ThreadSearchOpenOptions>({});

  useEffect(() => {
    return registerThreadSearchBridge({
      open: (next) => {
        setOptions(next ?? {});
        setOpen(true);
      },
      toggle: (next) => {
        setOpen((current) => {
          if (!current) setOptions(next ?? {});
          return !current;
        });
      },
    });
  }, []);

  return (
    <ThreadSearchDialog
      open={open}
      onOpenChange={setOpen}
      onNavigate={options.onNavigate}
      initialQuery={options.initialQuery}
    />
  );
}
