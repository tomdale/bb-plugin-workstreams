import {
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { RpcContract } from "../../server/contract.ts";
import type { Workstream } from "../../domain/workstreams.ts";
import { workstreamAncestors } from "../../domain/workstreams.ts";
import { workstreamPath } from "../../domain/workstream-path.ts";
import { explicitProject, NO_PROJECT } from "../../domain/workstreamProject.ts";
import { DraftTextarea } from "../DraftTextarea.tsx";
import { FormField, InlineError } from "../primitives/index.ts";
import { SelectField } from "../SelectField.tsx";
import type { useWorkstreams } from "../useWorkstreams.ts";

/** A dialog field's select, as tall as its inputs. */
const dialogSelectClass = "h-8 text-xs";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;
type Workstreams = ReturnType<typeof useWorkstreams>;

type SelectOption = { readonly value: string; readonly label: string };

/** What the form held when the user submitted it. */
interface WorkstreamFormValues {
  name: string;
  /** `null` for a top-level workstream or group. */
  parentId: string | null;
  description: string;
  /** The project select's value; `""` when the form has no project field. */
  projectId: string;
  aliases: string[];
}

/** The workstream with every workstream nested beneath it. */
function withDescendants(
  workstreamId: string,
  workstreams: readonly Workstream[],
): Set<string> {
  const ids = new Set<string>([workstreamId]);
  for (const other of workstreams) {
    try {
      if (workstreamAncestors(other.id, workstreams).includes(workstreamId))
        ids.add(other.id);
    } catch {
      // A cycle puts the workstream under no one.
    }
  }
  return ids;
}

/**
 * The fields shared by creating and editing a workstream: name, group,
 * optional project, description, and aliases. The caller supplies how a
 * submission is saved; an error it throws, or an alias over 80 characters,
 * shows above the fields and keeps the dialog open.
 */
function WorkstreamFormDialog({
  open,
  onOpenChange,
  title,
  description,
  initial,
  resetKey,
  parentOptions,
  projectOptions,
  nameRequired = false,
  namePlaceholder,
  descriptionPlaceholder = "What belongs here",
  submitLabel,
  busyLabel,
  failureMessage,
  footerStart,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  initial: {
    name: string;
    parentId: string | null;
    description: string;
    projectId: string;
    aliases: string;
  };
  /** The form restarts from `initial` when this changes. */
  resetKey: string;
  parentOptions: readonly SelectOption[];
  /** Shows the Project field when present. */
  projectOptions?: readonly SelectOption[];
  nameRequired?: boolean;
  namePlaceholder?: string;
  descriptionPlaceholder?: string;
  submitLabel: string;
  busyLabel: string;
  /** Shown when the save fails with something other than an `Error`. */
  failureMessage: string;
  /** Actions on the footer's left edge. */
  footerStart?: ReactNode;
  /** Adds a Cancel button beside the submit button. */
  onCancel?: () => void;
  onSubmit: (values: WorkstreamFormValues) => Promise<void>;
}) {
  const [name, setName] = useState(initial.name);
  const [parentId, setParentId] = useState(initial.parentId ?? "");
  const [projectId, setProjectId] = useState(initial.projectId);
  const [descriptionText, setDescriptionText] = useState(initial.description);
  const [aliasesText, setAliasesText] = useState(initial.aliases);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncedKey, setSyncedKey] = useState(resetKey);
  const nameId = useId();
  const descriptionId = useId();
  const aliasesId = useId();
  if (syncedKey !== resetKey) {
    setSyncedKey(resetKey);
    setName(initial.name);
    setParentId(initial.parentId ?? "");
    setProjectId(initial.projectId);
    setDescriptionText(initial.description);
    setAliasesText(initial.aliases);
    setError(null);
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (nameRequired && !name.trim())) return;
    setBusy(true);
    setError(null);
    try {
      const aliases = aliasesText
        .split(",")
        .map((alias) => alias.trim())
        .filter(Boolean);
      if (aliases.some((alias) => alias.length > 80))
        throw new Error("Keep each alias to 80 characters or fewer.");
      await onSubmit({
        name: name.trim(),
        parentId: parentId || null,
        description: descriptionText.trim(),
        projectId,
        aliases,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failureMessage);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="space-y-3"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          {error ? (
            <InlineError variant="boxed" className="m-0">
              {error}
            </InlineError>
          ) : null}

          <FormField label="Name" htmlFor={nameId} required={nameRequired}>
            <Input
              id={nameId}
              autoFocus={nameRequired}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={namePlaceholder}
              maxLength={200}
              className="h-8 text-xs"
              required={nameRequired}
            />
          </FormField>

          <FormField label="Group">
            <SelectField
              label="Group"
              value={parentId}
              options={parentOptions}
              onChange={setParentId}
              className={dialogSelectClass}
            />
          </FormField>

          {projectOptions ? (
            <FormField label="Project">
              <SelectField
                label="Project"
                value={projectId}
                options={projectOptions}
                onChange={setProjectId}
                className={dialogSelectClass}
              />
            </FormField>
          ) : null}

          <FormField label="Description" htmlFor={descriptionId}>
            <DraftTextarea
              id={descriptionId}
              value={descriptionText}
              onChange={(e) => setDescriptionText(e.target.value)}
              placeholder={descriptionPlaceholder}
              maxLength={1000}
              rows={3}
              className="w-full rounded-md border border-input bg-transparent p-2 text-xs"
            />
          </FormField>

          <FormField label="Aliases" htmlFor={aliasesId}>
            <Input
              id={aliasesId}
              value={aliasesText}
              onChange={(e) => setAliasesText(e.target.value)}
              placeholder="Other names, separated by commas"
              className="h-8 text-xs"
            />
          </FormField>

          <DialogFooter
            className={
              footerStart ? "items-center gap-1 sm:justify-between" : undefined
            }
          >
            {footerStart ? (
              <div className="flex gap-1">{footerStart}</div>
            ) : null}
            {onCancel ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCancel}
                disabled={busy}
              >
                Cancel
              </Button>
            ) : null}
            <Button
              type="submit"
              size="sm"
              disabled={busy || (nameRequired && !name.trim())}
            >
              {busy ? busyLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateWorkstreamDialog({
  parentId,
  workstreams,
  rpc,
  onSuccess,
  onClose,
}: {
  parentId: string | null;
  workstreams: readonly Workstream[];
  rpc: Rpc;
  onSuccess: () => void;
  onClose: () => void;
}) {
  const parentOptions = useMemo(
    () => [
      { value: "", label: "No group" },
      ...workstreams.map((e) => ({
        value: e.id,
        label: workstreamPath(e.id, workstreams),
      })),
    ],
    [workstreams],
  );
  return (
    <WorkstreamFormDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="New workstream"
      description="Workstreams can move threads into it right away."
      initial={{
        name: "",
        parentId,
        description: "",
        projectId: "",
        aliases: "",
      }}
      resetKey="create"
      parentOptions={parentOptions}
      nameRequired
      namePlaceholder="e.g. Workstreams, Sidebar, Billing"
      submitLabel="Create"
      busyLabel="Creating…"
      failureMessage="Couldn't create the workstream."
      onCancel={onClose}
      onSubmit={async (values) => {
        await rpc.call("workstreamCreate", {
          name: values.name,
          description: values.description,
          parentId: values.parentId,
          aliases: values.aliases,
        });
        onSuccess();
      }}
    />
  );
}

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

/** Name, group, project, description, and aliases, saved together. */
export function EditWorkstreamDialog({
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
  /** The new-work default project, which Automatic resolves to. */
  defaultProjectId: string;
  onAddWorkstream: () => void;
  onMerge: () => void;
}) {
  // A workstream can't move under itself or, as a group, under its own workstreams.
  const parentOptions = useMemo(() => {
    const excluded = withDescendants(workstream.id, workstreams);
    return [
      { value: "", label: "No group" },
      ...workstreams
        .filter((e) => !excluded.has(e.id))
        .map((e) => ({
          value: e.id,
          label: workstreamPath(e.id, workstreams),
        })),
    ];
  }, [workstream.id, workstreams]);
  const currentProject = projectValue(workstream);
  const projectOptions = [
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
    ...(currentProject &&
    currentProject !== AUTOMATIC_PROJECT &&
    !ws.projects.some((project) => project.id === currentProject)
      ? [{ value: currentProject, label: "Unavailable project" }]
      : []),
  ];
  return (
    <WorkstreamFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit workstream"
      description={workstreamPath(workstream.id, workstreams)}
      initial={{
        name: workstream.name,
        parentId: workstream.parentId,
        description: workstream.description,
        projectId: currentProject,
        aliases: workstream.aliases.join(", "),
      }}
      resetKey={workstream.id}
      parentOptions={parentOptions}
      projectOptions={projectOptions}
      submitLabel="Save"
      busyLabel="Saving…"
      failureMessage="Couldn't save the workstream."
      footerStart={
        <>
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
        </>
      }
      onSubmit={async (values) => {
        if (values.name && values.name !== workstream.name)
          await ws.rpc.call("workstreamRename", {
            workstreamId: workstream.id,
            name: values.name,
          });
        if (values.parentId !== workstream.parentId)
          await ws.rpc.call("workstreamMove", {
            workstreamId: workstream.id,
            parentId: values.parentId,
          });
        const projectChanged = values.projectId !== currentProject;
        if (
          values.description !== workstream.description ||
          values.aliases.join("\n") !== workstream.aliases.join("\n") ||
          projectChanged
        )
          await ws.rpc.call("workstreamUpdate", {
            workstreamId: workstream.id,
            description: values.description,
            aliases: values.aliases,
            ...(projectChanged
              ? values.projectId === AUTOMATIC_PROJECT
                ? { projectId: null, projectAutomatic: true }
                : { projectId: values.projectId || null }
              : {}),
          });
        onOpenChange(false);
      }}
    />
  );
}

export function MergeWorkstreamDialog({
  workstream,
  workstreams,
  rpc,
  onSuccess,
  onClose,
}: {
  workstream: Workstream;
  workstreams: readonly Workstream[];
  rpc: Rpc;
  onSuccess: () => void;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Exclude self and any descendants
  const invalid = useMemo(
    () => withDescendants(workstream.id, workstreams),
    [workstream.id, workstreams],
  );
  const validTargets = useMemo(
    () => workstreams.filter((e) => !invalid.has(e.id)),
    [workstreams, invalid],
  );
  const targetOptions = useMemo(
    () =>
      validTargets.map((e) => ({
        value: e.id,
        label: workstreamPath(e.id, workstreams),
      })),
    [workstreams, validTargets],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await rpc.call("workstreamMerge", {
        sourceWorkstreamId: workstream.id,
        targetWorkstreamId: targetId,
      });
      onSuccess();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't merge the workstreams.",
      );
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="space-y-3"
        >
          <DialogHeader>
            <DialogTitle>Merge workstream</DialogTitle>
            <DialogDescription>
              Merge &ldquo;{workstream.name}&rdquo; into another workstream or
              group. Its threads or workstreams move there, and &ldquo;
              {workstream.name}&rdquo; is deleted.
            </DialogDescription>
          </DialogHeader>

          {error ? (
            <InlineError variant="boxed" className="m-0">
              {error}
            </InlineError>
          ) : null}

          <FormField label="Merge into" required>
            <SelectField
              label="Merge into *"
              value={targetId}
              placeholder="Choose a workstream…"
              options={targetOptions}
              onChange={setTargetId}
              className={dialogSelectClass}
            />
          </FormField>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!targetId || busy}>
              {busy ? "Merging…" : "Merge"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
