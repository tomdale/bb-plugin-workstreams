import { useCallback, useMemo, useSyncExternalStore } from "react";

const KEY = "workstreams:v2:collapsed";
const CHANGED = "workstreams:collapse-changed";
type Stored = Record<string, boolean>;
let fallback = "{}";
let failedAgainst: string | undefined;
function snapshot(): string {
  try {
    const stored = window.localStorage.getItem(KEY) ?? "{}";
    if (stored === failedAgainst) return fallback;
    failedAgainst = undefined;
    return stored;
  } catch {
    return fallback;
  }
}
function parse(raw: string): Stored {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([, v]) => typeof v === "boolean"),
        )
      : {};
  } catch {
    return {};
  }
}
const skipSubscription = () => () => {};
const EMPTY: Stored = {};
let cachedRaw: string | undefined;
let cachedState: Stored = {};
function storedState(): Stored {
  const raw = snapshot();
  if (cachedRaw !== raw) {
    cachedRaw = raw;
    cachedState = parse(raw);
  }
  return cachedState;
}

/** A workstream body depends only on the disclosures and nested headers it draws. */
export function useScopedCollapse(keys: readonly string[]) {
  const read = useMemo(() => {
    if (!keys.length) return () => EMPTY;
    let previous: Stored | undefined;
    return () => {
      const state = storedState();
      const held = previous;
      if (
        held &&
        (held === state || keys.every((key) => held[key] === state[key]))
      )
        return held;
      previous = state;
      return state;
    };
  }, [keys]);
  const state = useSyncExternalStore(
    keys.length ? subscribe : skipSubscription,
    read,
    () => EMPTY,
  );
  return useCallback(
    (id: string, byDefault = false) => state[id] ?? byDefault,
    [state],
  );
}

function subscribe(listener: () => void) {
  const storageChanged = () => {
    failedAgainst = undefined;
    listener();
  };
  window.addEventListener("storage", storageChanged);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("storage", storageChanged);
    window.removeEventListener(CHANGED, listener);
  };
}
/** Workstream identity survives native section deletion and recreation. */
export function groupCollapseKey(
  sectionId: string,
  workstreamId?: string,
): string {
  return workstreamId ? `workstream:${workstreamId}` : sectionId;
}

function writeCollapsed(update: (current: Stored) => Stored) {
  const current = parse(snapshot());
  const next = update(current);
  if (next === current) return;
  fallback = JSON.stringify(next);
  let stored: string | undefined;
  try {
    stored = window.localStorage.getItem(KEY) ?? "{}";
    window.localStorage.setItem(KEY, fallback);
    failedAgainst = undefined;
  } catch {
    // Quota failures can leave reads working but returning the old snapshot.
    failedAgainst = stored;
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Shared per-client visual state, independent of automatic workstream grouping. */
export function useCollapsed() {
  const state = useSyncExternalStore(subscribe, storedState, () => EMPTY);
  const isCollapsed = useCallback(
    (id: string, byDefault = false) => state[id] ?? byDefault,
    [state],
  );
  const toggle = useCallback((id: string, byDefault = false) => {
    writeCollapsed((current) => ({
      ...current,
      [id]: !(current[id] ?? byDefault),
    }));
  }, []);
  const toggleAll = useCallback(
    (id: string, ids: readonly string[], byDefault = false) => {
      writeCollapsed((current) => {
        const nextCollapsed = !(current[id] ?? byDefault);
        const next = { ...current, [id]: nextCollapsed };
        for (const target of ids) next[target] = nextCollapsed;
        return next;
      });
    },
    [],
  );
  const expand = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    writeCollapsed((current) => {
      let next: Stored | undefined;
      for (const id of ids) {
        if (current[id] !== false) {
          next ??= { ...current };
          next[id] = false;
        }
      }
      return next ?? current;
    });
  }, []);
  return { isCollapsed, toggle, toggleAll, expand };
}
