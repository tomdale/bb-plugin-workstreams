/**
 * The workstreams and groups: every workstream, nested under its group, with
 * its open threads counted. Empty workstreams hide behind Show N empty. Clicking a workstream opens its editor: name,
<<<<<<< HEAD
 * group, project, description, and aliases, with Add workstream and Merge into….
 * Search narrows the tree to matching workstreams and their ancestors.
||||||| parent of c61af23a (chore: remove retired remnants, dead exports, and unused markdown deps)
 * parent, description, and aliases, with Add workstream and Merge into….
 * Search narrows the tree to matching workstreams and their ancestors.
=======
 * parent, description, and aliases, with Add workstream and Merge into….
>>>>>>> c61af23a (chore: remove retired remnants, dead exports, and unused markdown deps)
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

export function WorkstreamTree({ ws }: { ws: Workstreams }) {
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
    const out: { workstream: Workstream; depth: number }[] = [];
    const visit = (parentId: string | null, depth: number) => {
      for (const workstream of workstreams
        .filter((e) => e.parentId === parentId)
        .sort(
          (a, b) =>
            (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) ||
            compareGroupNames(a.name, b.name),
        )) {
        if (!showEmpty && !counts.get(workstream.id)) continue;
        out.push({ workstream, depth });
        visit(workstream.id, depth + 1);
      }
    };
    visit(null, 0);
    return out;
  }, [workstreams, counts, showEmpty]);
  const empty = workstreams.filter((e) => !counts.get(e.id)).length;

  return (
    <section aria-label="Workstreams" className="mt-10">
      <SectionHeading className="mb-1.5 flex items-center gap-2">
        Workstreams and groups
        <span className="flex-1" />
        {empty ? (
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
        <p className="text-muted-foreground">No workstreams yet.</p>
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
<<<<<<< HEAD
||||||| parent of c61af23a (chore: remove retired remnants, dead exports, and unused markdown deps)

/** Name, parent, description, and aliases, saved together. */
const AUTOMATIC_PROJECT = "__automatic__";
const projectValue = (workstream: Workstream) =>
  workstream.projectSource === "disabled"
    ? ""
    : !workstream.projectId
      ? AUTOMATIC_PROJECT
      : workstream.projectId;

function automaticProjectLabel(
  workstream: Workstream,
  workstreams: readonly Workstream[],
  unanimousProjects: Readonly<Record<string, string>> | undefined,
  projects: readonly { id: string; name: string }[],
  defaultProjectId: string,
): string {
  const inherited = explicitProject(workstream.parentId, workstreams);
  let projectId: string | null = null;
  if (inherited?.kind === "project") projectId = inherited.projectId;
  else if (inherited === null) {
    const shared = unanimousProjects?.[workstream.id];
    if (shared && shared !== NO_PROJECT) projectId = shared;
    else if (defaultProjectId && defaultProjectId !== NO_PROJECT)
      projectId = defaultProjectId;
  }
  if (!projectId) return "Automatic · No project";
  const name = projects.find((project) => project.id === projectId)?.name;
  return `Automatic · ${name ?? "Unavailable project"}`;
}

function EditWorkstreamDialog({
  open,
  onOpenChange,
  workstream,
  workstreams,
  ws,
  defaultProjectId,
  onAddWorkstream,
  onMerge,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workstream: Workstream;
  workstreams: readonly Workstream[];
  ws: Workstreams;
  defaultProjectId: string;
  onAddWorkstream: () => void;
  onMerge: () => void;
}) {
  const [name, setName] = useState(workstream.name);
  const [parentId, setParentId] = useState(workstream.parentId ?? "");
  const [description, setDescription] = useState(workstream.description);
  const [projectId, setProjectId] = useState(projectValue(workstream));
  const [aliases, setAliases] = useState(workstream.aliases.join(", "));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(workstream.id);
  if (editing !== workstream.id) {
    setEditing(workstream.id);
    setName(workstream.name);
    setParentId(workstream.parentId ?? "");
    setDescription(workstream.description);
    setProjectId(projectValue(workstream));
    setAliases(workstream.aliases.join(", "));
    setError(null);
  }
  // A workstream can't move under itself or, as a group, under its own workstreams.
  const parents = workstreams.filter(
    (e) => !safeAncestors(e.id, workstreams).includes(workstream.id),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = aliases
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
      if (list.some((alias) => alias.length > 80))
        throw new Error("Keep each alias to 80 characters or fewer.");
      if (name.trim() && name.trim() !== workstream.name)
        await ws.rpc.call("workstreamRename", {
          workstreamId: workstream.id,
          name: name.trim(),
        });
      if ((parentId || null) !== workstream.parentId)
        await ws.rpc.call("workstreamMove", {
          workstreamId: workstream.id,
          parentId: parentId || null,
        });
      if (
        description.trim() !== workstream.description ||
        list.join("\n") !== workstream.aliases.join("\n") ||
        projectId !== projectValue(workstream)
      )
        await ws.rpc.call("workstreamUpdate", {
          workstreamId: workstream.id,
          description: description.trim(),
          aliases: list,
          ...(projectId !== projectValue(workstream)
            ? projectId === AUTOMATIC_PROJECT
              ? { projectId: null, projectAutomatic: true }
              : { projectId: projectId || null }
            : {}),
        });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          className="space-y-3"
        >
          <DialogHeader>
            <DialogTitle>Edit workstream</DialogTitle>
            <DialogDescription>
              {shownPath(workstream.id, workstreams)}
            </DialogDescription>
          </DialogHeader>
          {error ? <InlineError variant="boxed">{error}</InlineError> : null}
          <label className="block text-xs font-medium">
            Name
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <div className="text-xs font-medium">
            Group
            <SelectField
              label="Group"
              value={parentId}
              options={[
                { value: "", label: "No group" },
                ...parents.map((e) => ({
                  value: e.id,
                  label: shownPath(e.id, workstreams),
                })),
              ]}
              onChange={setParentId}
              className="mt-1 h-8 text-xs"
            />
          </div>
          <div className="text-xs font-medium">
            Project
            <SelectField
              label="Project"
              value={projectId}
              options={[
                {
                  value: AUTOMATIC_PROJECT,
                  label: automaticProjectLabel(
                    workstream,
                    workstreams,
                    ws.server.tree?.unanimousProjects,
                    ws.projects,
                    defaultProjectId,
                  ),
                },
                { value: "", label: "No project" },
                ...ws.projects.map((project) => ({
                  value: project.id,
                  label: project.name,
                })),
                ...(projectId &&
                projectId !== AUTOMATIC_PROJECT &&
                !ws.projects.some((project) => project.id === projectId)
                  ? [{ value: projectId, label: "Unavailable project" }]
                  : []),
              ]}
              onChange={setProjectId}
              className="mt-1 h-8 text-xs"
            />
          </div>
          <label className="block text-xs font-medium">
            Description
            <DraftTextarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="What belongs here"
              className="mt-1 w-full rounded-md border border-input bg-transparent p-2 text-xs font-normal"
            />
          </label>
          <label className="block text-xs font-medium">
            Aliases
            <Input
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="Other names, separated by commas"
              className="mt-1 h-8 text-xs"
            />
          </label>
          <DialogFooter className="items-center gap-1 sm:justify-between">
            <div className="flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onAddWorkstream}
              >
                Add workstream…
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onMerge}>
                Merge into…
              </Button>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
=======

/** Name, parent, description, and aliases, saved together. */
const AUTOMATIC_PROJECT = "__automatic__";
const projectValue = (workstream: Workstream) =>
  workstream.projectSource === "disabled"
    ? ""
    : !workstream.projectId
      ? AUTOMATIC_PROJECT
      : workstream.projectId;

function automaticProjectLabel(
  workstream: Workstream,
  workstreams: readonly Workstream[],
  unanimousProjects: Readonly<Record<string, string>> | undefined,
  projects: readonly { id: string; name: string }[],
  defaultProjectId: string,
): string {
  const inherited = explicitProject(workstream.parentId, workstreams);
  let projectId: string | null = null;
  if (inherited?.kind === "project") projectId = inherited.projectId;
  else if (inherited === null) {
    const shared = unanimousProjects?.[workstream.id];
    if (shared && shared !== NO_PROJECT) projectId = shared;
    else if (defaultProjectId && defaultProjectId !== NO_PROJECT)
      projectId = defaultProjectId;
  }
  if (!projectId) return "Automatic · No project";
  const name = projects.find((project) => project.id === projectId)?.name;
  return `Automatic · ${name ?? "Unavailable project"}`;
}

function EditWorkstreamDialog({
  open,
  onOpenChange,
  workstream,
  workstreams,
  ws,
  defaultProjectId,
  onAddWorkstream,
  onMerge,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workstream: Workstream;
  workstreams: readonly Workstream[];
  ws: Workstreams;
  defaultProjectId: string;
  onAddWorkstream: () => void;
  onMerge: () => void;
}) {
  const [name, setName] = useState(workstream.name);
  const [parentId, setParentId] = useState(workstream.parentId ?? "");
  const [description, setDescription] = useState(workstream.description);
  const [projectId, setProjectId] = useState(projectValue(workstream));
  const [aliases, setAliases] = useState(workstream.aliases.join(", "));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(workstream.id);
  if (editing !== workstream.id) {
    setEditing(workstream.id);
    setName(workstream.name);
    setParentId(workstream.parentId ?? "");
    setDescription(workstream.description);
    setProjectId(projectValue(workstream));
    setAliases(workstream.aliases.join(", "));
    setError(null);
  }
  // A workstream can't move under itself or, as a group, under its own workstreams.
  const parents = workstreams.filter(
    (e) => !safeAncestors(e.id, workstreams).includes(workstream.id),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = aliases
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
      if (list.some((alias) => alias.length > 80))
        throw new Error("Keep each alias to 80 characters or fewer.");
      if (name.trim() && name.trim() !== workstream.name)
        await ws.rpc.call("workstreamRename", {
          workstreamId: workstream.id,
          name: name.trim(),
        });
      if ((parentId || null) !== workstream.parentId)
        await ws.rpc.call("workstreamMove", {
          workstreamId: workstream.id,
          parentId: parentId || null,
        });
      if (
        description.trim() !== workstream.description ||
        list.join("\n") !== workstream.aliases.join("\n") ||
        projectId !== projectValue(workstream)
      )
        await ws.rpc.call("workstreamUpdate", {
          workstreamId: workstream.id,
          description: description.trim(),
          aliases: list,
          ...(projectId !== projectValue(workstream)
            ? projectId === AUTOMATIC_PROJECT
              ? { projectId: null, projectAutomatic: true }
              : { projectId: projectId || null }
            : {}),
        });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          className="space-y-3"
        >
          <DialogHeader>
            <DialogTitle>Edit workstream</DialogTitle>
            <DialogDescription>
              {workstreamPath(workstream.id, workstreams)}
            </DialogDescription>
          </DialogHeader>
          {error ? <InlineError variant="boxed">{error}</InlineError> : null}
          <label className="block text-xs font-medium">
            Name
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <div className="text-xs font-medium">
            Group
            <SelectField
              label="Group"
              value={parentId}
              options={[
                { value: "", label: "No group" },
                ...parents.map((e) => ({
                  value: e.id,
                  label: workstreamPath(e.id, workstreams),
                })),
              ]}
              onChange={setParentId}
              className="mt-1 h-8 text-xs"
            />
          </div>
          <div className="text-xs font-medium">
            Project
            <SelectField
              label="Project"
              value={projectId}
              options={[
                {
                  value: AUTOMATIC_PROJECT,
                  label: automaticProjectLabel(
                    workstream,
                    workstreams,
                    ws.server.tree?.unanimousProjects,
                    ws.projects,
                    defaultProjectId,
                  ),
                },
                { value: "", label: "No project" },
                ...ws.projects.map((project) => ({
                  value: project.id,
                  label: project.name,
                })),
                ...(projectId &&
                projectId !== AUTOMATIC_PROJECT &&
                !ws.projects.some((project) => project.id === projectId)
                  ? [{ value: projectId, label: "Unavailable project" }]
                  : []),
              ]}
              onChange={setProjectId}
              className="mt-1 h-8 text-xs"
            />
          </div>
          <label className="block text-xs font-medium">
            Description
            <DraftTextarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="What belongs here"
              className="mt-1 w-full rounded-md border border-input bg-transparent p-2 text-xs font-normal"
            />
          </label>
          <label className="block text-xs font-medium">
            Aliases
            <Input
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="Other names, separated by commas"
              className="mt-1 h-8 text-xs"
            />
          </label>
          <DialogFooter className="items-center gap-1 sm:justify-between">
            <div className="flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onAddWorkstream}
              >
                Add workstream…
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onMerge}>
                Merge into…
              </Button>
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
>>>>>>> c61af23a (chore: remove retired remnants, dead exports, and unused markdown deps)
