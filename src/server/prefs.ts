import type { Prefs, PrefsPatch } from "../domain/prefs.ts";
import { mergePrefs, parsePrefs } from "../domain/prefs.ts";
import { takesThreads, type Workstream } from "../domain/workstreams.ts";
import { getMeta, setMeta, type Database } from "./db.ts";

const KEY = "prefs";

/** Reads the stored shape, repairing malformed or older partial values. */
export function loadPrefs(db: Database): Prefs {
  const raw = getMeta(db, KEY);
  try {
    return parsePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return parsePrefs(null);
  }
}

/** Writes the default snapshot once; later reads keep whatever is stored. */
export function seedPrefs(db: Database): Prefs {
  if (getMeta(db, KEY) !== null) return loadPrefs(db);
  const defaults = parsePrefs(null);
  setMeta(db, KEY, JSON.stringify(defaults));
  return defaults;
}

/** Merges a validated patch and persists the clamped complete preference set. */
export function savePrefs(db: Database, patch: PrefsPatch): Prefs {
  const saved = mergePrefs(loadPrefs(db), patch);
  setMeta(db, KEY, JSON.stringify(saved));
  return saved;
}

/**
 * Keeps `prefs.advanced.debugWorkstreamId` pointing at an existing leaf
 * workstream (or `""` for Automatic). Follows optional `redirects` (such as
 * merge source → target) before checking whether the target takes threads;
 * clears to `""` when the workstream was removed or became a group.
 *
 * Returns the saved preferences when changed, or null when already valid.
 */
export function reconcileDebugWorkstreamPref(
  db: Database,
  workstreams: readonly Workstream[],
  redirects?: ReadonlyMap<string, string>,
): Prefs | null {
  const prefs = loadPrefs(db);
  const current = prefs.advanced.debugWorkstreamId.trim();
  if (!current) return null;

  let next = current;
  if (redirects && redirects.size > 0) {
    const seen = new Set<string>();
    while (redirects.has(next) && !seen.has(next)) {
      seen.add(next);
      next = redirects.get(next)!;
    }
  }

  const target = workstreams.find((ws) => ws.id === next);
  const resolved =
    target && takesThreads(target.id, workstreams) ? target.id : "";
  if (resolved === current && prefs.advanced.debugWorkstreamId === current) {
    return null;
  }
  return savePrefs(db, { advanced: { debugWorkstreamId: resolved } });
}
