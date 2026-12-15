/**
 * Suggestions that were already waiting before suggestions kept the model call
 * that proposed them: this gives each one the call that could have produced it,
 * once, so the debug UI can open the prompt behind a suggestion the user is
 * looking at now rather than only behind the next one Workstreams proposes.
 *
 * The match is by kind and time, because a suggestion is stored right after its
 * call returns: a split names the workstream its call was about, and a tidy edit
 * belongs to the newest tidy pass before it, which that pass's own outcome
 * confirms when the edit names a thread or workstream. A call that has left the
 * trace store leaves the suggestion without one, which the debug thread says.
 */
import { getMeta, setMeta, type Database } from "./db.ts";
import type { TraceStore } from "./trace.ts";
import type { Trace } from "../domain/trace.ts";

const DONE_KEY = "suggestions-trace-backfill";

/** How old a call can be and still have written the row it explains. */
const WINDOW_MS = 5 * 60 * 1000;

type Row = {
  id: string;
  at: number;
  body: string;
};

const isId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^(?:thr_[a-z0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u.test(
    value,
  );

/** The threads and workstreams an edit names, which its call's answer names too. */
function refsOf(body: Record<string, unknown>): string[] {
  return Object.values(body).filter(isId);
}

/** Whether a call's recorded output names anything this row is about. */
function mentions(trace: Trace, refs: readonly string[]): boolean {
  if (!refs.length) return true;
  const text = `${trace.response ?? ""}${JSON.stringify(trace.parsed ?? null)}`;
  return refs.some((ref) => text.includes(ref));
}

/** The newest tidy call before `row` whose recorded answer mentions what it edits. */
function callOf(
  candidates: readonly Trace[],
  body: Record<string, unknown>,
): string | null {
  for (const trace of candidates) {
    if (mentions(trace, refsOf(body))) return trace.id;
  }
  return null;
}

/**
 * Links every suggestion that has no call yet, once per database. Returns how
 * many it linked.
 */
export function linkSuggestionTraces(db: Database, traces: TraceStore): number {
  if (getMeta(db, DONE_KEY)) return 0;
  setMeta(db, DONE_KEY, String(Date.now()));
  const rows = db
    .prepare(
      "SELECT id, at, body FROM ws_suggestion WHERE trace_id IS NULL ORDER BY at",
    )
    .all() as Row[];
  if (!rows.length) return 0;
  const found = traces
    .list({ kinds: ["tidy"], limit: 500 })
    .flatMap((summary) => traces.get(summary.id) ?? []);
  const update = db.prepare(
    "UPDATE ws_suggestion SET trace_id = ? WHERE id = ?",
  );
  let linked = 0;
  db.transaction(() => {
    for (const row of rows) {
      const body = JSON.parse(row.body) as Record<string, unknown>;
      const candidates = found.filter(
        (trace) => trace.at <= row.at && row.at - trace.at <= WINDOW_MS,
      );
      const id = callOf(candidates, body);
      if (!id) continue;
      update.run(id, row.id);
      linked++;
    }
  })();
  return linked;
}
