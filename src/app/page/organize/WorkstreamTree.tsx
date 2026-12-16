/**
 * The workstreams and groups: every workstream, nested under its group, with
 * its open threads counted. Empty workstreams hide behind Show N empty. Clicking a workstream opens its editor: name,
 * group, project, description, and aliases, with Add workstream and Merge into….
 * Search narrows the tree to matching workstreams and their ancestors.
 */
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { ActionButton, SectionHeading } from "../../primitives/index.ts";
import type { Workstream } from "../../../domain/workstreams.ts";
import { workstreamAncestors } from "../../../domain/workstreams.ts";
import { workstreamPath } from "../../../domain/workstream-path.ts";
import { compareGroupNames } from "../../../domain/group-name-order.ts";
import {
  CreateWorkstreamDialog,
  EditWorkstreamDialog,
  MergeWorkstreamDialog,
} from "../WorkstreamDialogs.tsx";
import { usePrefsSelector } from "../../prefs.ts";
import type { useWorkstreams } from "../../useWorkstreams.ts";

type Workstreams = ReturnType<typeof useWorkstreams>;

const shownPath = (id: string, workstreams: readonly Workstream[]) =>
  workstreamPath(id, workstreams);

/** Open threads per workstream, each group counting its workstreams' threads. */
function workstreamCounts(
  workstreams: readonly Workstream[],
  assignments: Readonly<Record<string, { workstreamId: string | null }>>,
  topThreadIds: Iterable<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of topThreadIds) {
    const workstream = assignments[id]?.workstreamId;
    if (!workstream) continue;
    let ancestors: string[];
    try {
      ancestors = workstreamAncestors(workstream, workstreams);
    } catch {
      continue;
    }
    for (const at of ancestors) counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  return counts;
}

type Dialogs =
  | { kind: "edit"; workstream: Workstream }
  | { kind: "create"; parentId: string | null }
  | { kind: "merge"; workstream: Workstream };

export function WorkstreamTree({
  ws,
  query,
}: {
  ws: Workstreams;
  query: string;
}) {
  const tree = ws.server.tree;
  const defaultProjectId = usePrefsSelector(
    (prefs) => prefs?.newWork.defaultProjectId ?? "",
  );
  const workstreams = useMemo(
    () => tree?.workstreams ?? [],
    [tree?.workstreams],
  );
  const [showEmpty, setShowEmpty] = useState(false);
  // The open flag is separate from the workstream, so a closing dialog keeps its
  // contents while it animates out.
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [open, setOpen] = useState(false);
  const show = (next: Dialogs) => {
    setDialog(next);
    setOpen(true);
  };

  const counts = useMemo(() => {
    const topThreadIds = [...ws.projection.rowOf.values()]
      .filter((row) => row.depth === 0)
      .map((row) => row.thread.id);
    return workstreamCounts(workstreams, tree?.assignments ?? {}, topThreadIds);
  }, [workstreams, tree?.assignments, ws.projection]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = new Set(
      workstreams
        .filter(
          (workstream) =>
            !needle ||
            [
              shownPath(workstream.id, workstreams),
              workstream.description,
              ...workstream.aliases,
            ].some((text) => text.toLowerCase().includes(needle)),
        )
        .map((workstream) => workstream.id),
    );
    if (needle)
      for (const id of [...matches])
        for (const at of safeAncestors(id, workstreams)) matches.add(at);
    const out: { workstream: Workstream; depth: number }[] = [];
    const visit = (parentId: string | null, depth: number) => {
      for (const workstream of workstreams
        .filter((e) => e.parentId === parentId)
        .sort(
          (a, b) =>
            (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) ||
            compareGroupNames(a.name, b.name),
        )) {
        if (!matches.has(workstream.id)) continue;
        if (!needle && !showEmpty && !counts.get(workstream.id)) continue;
        out.push({ workstream, depth });
        visit(workstream.id, depth + 1);
      }
    };
    visit(null, 0);
    return out;
  }, [workstreams, counts, query, showEmpty]);
  const empty = workstreams.filter((e) => !counts.get(e.id)).length;

  return (
    <section aria-label="Workstreams" className="mt-10">
      <SectionHeading className="mb-1.5 flex items-center gap-2">
        Workstreams and groups
        <span className="flex-1" />
        {empty && !query ? (
          <ActionButton
            variant="ghost"
            size="sm"
            className="normal-case tracking-normal"
            onClick={() => setShowEmpty(!showEmpty)}
          >
            {showEmpty ? "Hide" : "Show"} {empty} empty
          </ActionButton>
        ) : null}
        <ActionButton
          variant="ghost"
          size="sm"
          className="normal-case tracking-normal"
          onClick={() => show({ kind: "create", parentId: null })}
        >
          New workstream…
        </ActionButton>
      </SectionHeading>
      {rows.length ? (
        <ul className="-mx-2">
          {rows.map(({ workstream, depth }) => {
            const count = counts.get(workstream.id) ?? 0;
            return (
              <li key={workstream.id}>
                <button
                  type="button"
                  onClick={() => show({ kind: "edit", workstream })}
                  className="flex w-full cursor-pointer items-baseline gap-3 rounded-md py-1 pr-2 text-left hover:bg-state-hover"
                  style={{ paddingLeft: 8 + depth * 16 }}
                >
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate",
                      !count && "text-muted-foreground/70",
                    )}
                  >
                    {workstream.name}
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground/70">
                    {count || ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          {query ? "No matching workstreams." : "No workstreams yet."}
        </p>
      )}
      {dialog?.kind === "edit" ? (
        <EditWorkstreamDialog
          open={open}
          onOpenChange={setOpen}
          workstream={dialog.workstream}
          workstreams={workstreams}
          ws={ws}
          defaultProjectId={defaultProjectId}
          onAddWorkstream={() =>
            show({ kind: "create", parentId: dialog.workstream.id })
          }
          onMerge={() => show({ kind: "merge", workstream: dialog.workstream })}
        />
      ) : null}
      {dialog?.kind === "create" && open ? (
        <CreateWorkstreamDialog
          parentId={dialog.parentId}
          workstreams={workstreams}
          rpc={ws.rpc}
          onSuccess={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      ) : null}
      {dialog?.kind === "merge" && open ? (
        <MergeWorkstreamDialog
          workstream={dialog.workstream}
          workstreams={workstreams}
          rpc={ws.rpc}
          onSuccess={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </section>
  );
}

function safeAncestors(
  id: string,
  workstreams: readonly Workstream[],
): string[] {
  try {
    return workstreamAncestors(id, workstreams);
  } catch {
    return [];
  }
}
