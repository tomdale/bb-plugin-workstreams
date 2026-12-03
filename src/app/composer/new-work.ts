/**
 * The New thread composer's state for one draft: the workstream the field
 * shows, the start call's preview of the draft's title and workstream while
 * you type, and whose choice the composer's project is.
 *
 * The model lives as long as its draft, not its banner. BB remounts the
 * banner whenever the composer's project changes, and the same model serves
 * the replacement, so nothing is handed between banners. Sending ends the
 * draft: the next empty draft starts over.
 */
import type { ComposerSelection } from "@get-bb/plugin-sdk/app";
import {
  extractGitHubUrls,
  type PreviewPullRequest,
} from "../../domain/githubContext.ts";
import type { ProjectChoice } from "../../domain/projectChoice.ts";
import type { Preview } from "../../server/preview.ts";
import type { ComposedIdentity } from "../../server/composed-drafts.ts";
import type { DraftWorkstreamProposal } from "../../domain/workstreams.ts";
import { routeDelay } from "./timing.ts";
import type { WorkstreamTarget } from "./preset.ts";

/**
 * The workstream the field shows: one you picked, the start call's preview
 * (`automatic`), or the workstream whose ＋ opened the composer (`inherited`,
 * named by its sidebar section, or directly when it has none). Previews never
 * replace a picked or inherited workstream.
 */
type IdentityChoice = {
  workstreamId: string | null;
  proposal: DraftWorkstreamProposal | null;
  label: string;
  provenance: "manual" | "automatic" | "inherited";
  sectionId?: string | null;
} | null;

type NewWorkEvent = {
  id: number;
  at: number;
  kind: "classify" | "select-identity";
  status: "pending" | "ok" | "failed" | "superseded";
  durationMs: number | null;
  input: unknown;
  output: unknown;
  error: string | null;
};

const EVENT_LIMIT = 100;
/**
 * How long sending waits for a workstream default that never lands, such as
 * a project switch BB abandoned.
 */
const PROJECT_MOVE_TIMEOUT_MS = 5_000;
/** How long a draft no banner shows keeps its model. */
const IDLE_MODEL_MS = 60 * 60_000;

export type NewWorkState = {
  text: string;
  identity: IdentityChoice;
  selection: ComposerSelection | null;
  suppliedProjectId?: string | null;
  /**
   * You chose the composer's project yourself. Workstream defaults leave it
   * alone, including when you pick another workstream. With a workstream you
   * picked, the composer offers to save your project as its default.
   */
  projectOverride?: boolean;
  /** The project you chose, which a late workstream default never replaces. */
  userProjectId?: string | null;
  /** The start call's latest preview of the draft. */
  decision: Preview | null;
  /** Fetched pull requests whose URLs are still in the current draft. */
  pullRequests: readonly PreviewPullRequest[];
  classifying: boolean;
  error: string | null;
  errors: number;
  events: readonly NewWorkEvent[];
};

export type NewWorkViewState = Pick<
  NewWorkState,
  | "identity"
  | "decision"
  | "pullRequests"
  | "projectOverride"
  | "classifying"
  | "error"
  | "errors"
>;

const EMPTY_PULL_REQUESTS: readonly PreviewPullRequest[] = [];

function samePullRequests(
  a: readonly PreviewPullRequest[],
  b: readonly PreviewPullRequest[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.url === b[index]!.url &&
      item.repository === b[index]!.repository &&
      item.number === b[index]!.number &&
      item.title === b[index]!.title &&
      item.state === b[index]!.state &&
      item.isDraft === b[index]!.isDraft,
  );
}

/**
 * Keeps only fetched pull requests still referenced in `text`, returning
 * `previous` when unchanged so typing around a link never forces re-renders.
 */
function activePullRequests(
  text: string,
  candidates: readonly PreviewPullRequest[] | undefined,
  previous: readonly PreviewPullRequest[],
): readonly PreviewPullRequest[] {
  if (!candidates || candidates.length === 0 || !text)
    return EMPTY_PULL_REQUESTS;
  const urls = new Set(
    extractGitHubUrls(text)
      .filter((target) => target.kind === "pull-request")
      .map((target) => target.url),
  );
  if (urls.size === 0) return EMPTY_PULL_REQUESTS;
  const next = candidates.filter((pr) => urls.has(pr.url));
  if (next.length === 0) return EMPTY_PULL_REQUESTS;
  return samePullRequests(next, previous) ? previous : next;
}

/** What the server moves the thread by: the workstream the field shows. */
export function submittedIdentity(
  state: Pick<NewWorkState, "identity">,
): ComposedIdentity {
  const identity = state.identity;
  if (!identity) return null;
  return {
    workstreamId: identity.workstreamId,
    proposal: identity.proposal,
    provenance: identity.provenance,
    ...(identity.sectionId ? { sectionId: identity.sectionId } : {}),
  };
}

export function submittedProject(state: NewWorkState): ProjectChoice | null {
  const projectId = state.selection?.projectId;
  return projectId
    ? {
        projectId,
        source:
          projectId === state.suppliedProjectId ? "workstreams" : "independent",
      }
    : null;
}

export type NewWorkIdentityReport = {
  text: string;
  identity: ComposedIdentity;
  projectChoice: ProjectChoice | null;
};

export type NewWorkDeps = {
  route(prompt: string, pickedProjectId: string | null): Promise<Preview>;
  cancelRoute(): void;
  reportIdentity?(report: NewWorkIdentityReport): void | Promise<unknown>;
};

export function identityDisplay(
  state: Pick<NewWorkState, "identity" | "decision">,
): {
  id: string | null;
  label: string;
  auto: boolean;
  selected: boolean;
  reason: string | null;
} {
  if (state.identity)
    return {
      id: state.identity.workstreamId,
      label: state.identity.label,
      auto: state.identity.provenance === "automatic",
      selected: true,
      reason:
        state.identity.provenance === "automatic"
          ? (state.decision?.reason ?? null)
          : null,
    };
  return {
    id: null,
    label: "Automatic",
    auto: true,
    selected: false,
    reason: null,
  };
}

/**
 * Why the draft's newest preview gave no answer, when it failed: a pause on
 * Workstreams' model calls reads here. Null while a preview runs or after one
 * answered.
 */
export function previewFailure(events: NewWorkState["events"]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind !== "classify" || event.status === "superseded") continue;
    return event.status === "failed" ? event.error : null;
  }
  return null;
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** How often a preview canceled by another view's model is retried. */
const MAX_PREVIEW_RETRIES = 3;
const RETRY_DELAY_MS = 300;

/**
 * One routing model per composer draft. The host can keep several composer
 * views alive for the same draft (a hidden kept-alive view beside the
 * visible one); a model per banner would let each cancel the others'
 * previews and leave the visible chip stale. Sharing one model keeps one
 * preview pipeline per draft and one identity everywhere it shows.
 *
 * The last release only suspends the model: a project change remounts the
 * banner, and the replacement takes the same model back. A draft no banner
 * shows for an hour is disposed.
 */
const routingModels = new Map<
  string,
  { model: NewWork; refs: number; idle: ReturnType<typeof setTimeout> | null }
>();

function reportsEqual(
  a: NewWorkIdentityReport,
  b: NewWorkIdentityReport,
): boolean {
  if (
    a.text !== b.text ||
    a.projectChoice?.projectId !== b.projectChoice?.projectId ||
    a.projectChoice?.source !== b.projectChoice?.source
  )
    return false;
  const identityA = a.identity;
  const identityB = b.identity;
  if (identityA === null || identityB === null) return identityA === identityB;
  return (
    (identityA.workstreamId ?? null) === (identityB.workstreamId ?? null) &&
    identityA.provenance === identityB.provenance &&
    (identityA.sectionId ?? null) === (identityB.sectionId ?? null) &&
    proposalsEqual(identityA.proposal, identityB.proposal)
  );
}

function proposalsEqual(
  a: DraftWorkstreamProposal | null | undefined,
  b: DraftWorkstreamProposal | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ancestorsA = a.ancestors ?? [];
  const ancestorsB = b.ancestors ?? [];
  return (
    a.name === b.name &&
    a.description === b.description &&
    (a.parentId ?? null) === (b.parentId ?? null) &&
    ancestorsA.length === ancestorsB.length &&
    ancestorsA.every(
      (ancestor, index) =>
        ancestor.name === ancestorsB[index]!.name &&
        ancestor.description === ancestorsB[index]!.description,
    )
  );
}

export function acquireRoutingModel(key: string, create: () => NewWork) {
  const existing = routingModels.get(key);
  if (existing) {
    if (existing.idle) clearTimeout(existing.idle);
    existing.idle = null;
    if (existing.refs++ === 0) existing.model.resume();
    return existing.model;
  }
  const model = create();
  routingModels.set(key, { model, refs: 1, idle: null });
  return model;
}

/** Releases one view's hold on the draft's model. */
export function releaseRoutingModel(key: string, model: NewWork) {
  const entry = routingModels.get(key);
  if (!entry || entry.model !== model || entry.refs === 0) return;
  if (--entry.refs > 0) return;
  model.suspend();
  entry.idle = setTimeout(() => {
    if (routingModels.get(key) !== entry || entry.refs > 0) return;
    routingModels.delete(key);
    model.dispose();
  }, IDLE_MODEL_MS);
}

/** Disposes every draft's model, as a plugin reload or a test ends. */
export function disposeRoutingModels() {
  for (const entry of routingModels.values()) {
    if (entry.idle) clearTimeout(entry.idle);
    entry.model.dispose();
  }
  routingModels.clear();
}

export class NewWork {
  private state: NewWorkState;
  private viewState: NewWorkViewState;
  private listeners = new Set<() => void>();
  private viewListeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private pending = false;
  private eventIds = 0;
  private pendingReport: NewWorkIdentityReport | undefined;
  private lastReport: NewWorkIdentityReport | undefined;
  private reportQueued = false;
  private reportingDisposed = false;
  /**
   * The last project the composer showed. BB shows none while it resolves
   * the composer's project, and resolving one is not a choice.
   */
  private shownProjectId: string | null = null;
  /**
   * The project a preview reads: the composer's own, or the one you chose,
   * never a default a preview's workstream supplied. Feeding that default back
   * in would have each answer shape the next question, and the workstream and
   * project pickers would keep flipping with no typing.
   */
  private previewProjectId: string | null = null;
  /**
   * Every selection already observed. A kept-alive view can report an older
   * selection after a newer one; BB replaces the object on every change, so a
   * seen object is stale.
   */
  private seenSelections = new WeakSet<ComposerSelection>();
  /**
   * Pending work that will change the composer's project, by the project it
   * moves to once known: a workstream default being looked up or applied, or
   * your project being restored. Sending waits for it.
   */
  private moves = new Map<symbol, string | null>();
  private submitRequested = false;
  /** Your project, to restore after a workstream default landed over it. */
  private restore: string | null = null;
  /** BB sent the draft; the next empty draft starts over. */
  private submitted = false;
  /** A preview was cut off while no banner showed the draft. */
  private previewInterrupted = false;

  constructor(
    private deps: NewWorkDeps,
    choice?: Pick<
      NewWorkState,
      "identity" | "decision" | "suppliedProjectId" | "projectOverride"
    >,
  ) {
    this.state = {
      text: "",
      identity: null,
      selection: null,
      decision: null,
      pullRequests: EMPTY_PULL_REQUESTS,
      classifying: false,
      error: null,
      errors: 0,
      events: [],
      ...choice,
    };
    this.viewState = this.viewSnapshotFromState();
    this.queueIdentityReport();
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  viewSnapshot = () => this.viewState;
  subscribeView = (listener: () => void) => {
    this.viewListeners.add(listener);
    return () => {
      this.viewListeners.delete(listener);
    };
  };

  private viewSnapshotFromState(): NewWorkViewState {
    return {
      identity: this.state.identity,
      decision: this.state.decision,
      pullRequests: this.state.pullRequests,
      projectOverride: this.state.projectOverride,
      classifying: this.state.classifying,
      error: this.state.error,
      errors: this.state.errors,
    };
  }

  private changed() {
    this.listeners.forEach((listener) => listener());
  }

  private set(patch: Partial<NewWorkState>) {
    this.state = { ...this.state, ...patch };
    const viewChanged =
      this.viewState.identity !== this.state.identity ||
      this.viewState.decision !== this.state.decision ||
      this.viewState.pullRequests !== this.state.pullRequests ||
      this.viewState.projectOverride !== this.state.projectOverride ||
      this.viewState.classifying !== this.state.classifying ||
      this.viewState.error !== this.state.error ||
      this.viewState.errors !== this.state.errors;
    if (viewChanged) this.viewState = this.viewSnapshotFromState();
    this.queueIdentityReport();
    this.listeners.forEach((listener) => listener());
    if (viewChanged) this.viewListeners.forEach((listener) => listener());
  }

  private begin(
    kind: NewWorkEvent["kind"],
    input: unknown,
  ): (
    status: Exclude<NewWorkEvent["status"], "pending">,
    result?: { output?: unknown; error?: unknown },
  ) => void {
    const id = ++this.eventIds;
    const at = Date.now();
    const event: NewWorkEvent = {
      id,
      at,
      kind,
      status: "pending",
      durationMs: null,
      input,
      output: null,
      error: null,
    };
    this.set({ events: [...this.state.events, event].slice(-EVENT_LIMIT) });
    return (status, result = {}) => {
      this.set({
        events: this.state.events.map((e) =>
          e.id === id
            ? {
                ...e,
                status,
                durationMs: Date.now() - at,
                output: result.output ?? null,
                error:
                  result.error === undefined ? null : messageOf(result.error),
              }
            : e,
        ),
      });
    };
  }

  observe(text: string) {
    const trimmed = text.trim();
    if (trimmed === this.state.text) return;
    // A native Enter can clear the draft in the same event turn. Emit the last
    // nonempty report synchronously before the empty report forgets it.
    if (!trimmed) this.flushPendingIdentityReport();
    const sent = !trimmed && this.submitted;
    if (sent) this.forgetSentDraft();
    const pullRequests = activePullRequests(
      trimmed,
      this.state.pullRequests,
      this.state.pullRequests,
    );
    this.set({
      text: trimmed,
      error: null,
      pullRequests,
      ...(trimmed
        ? {}
        : {
            decision: null,
            identity:
              sent || this.state.identity?.provenance === "automatic"
                ? null
                : this.state.identity,
          }),
      ...(sent
        ? {
            projectOverride: false,
            userProjectId: null,
            suppliedProjectId: null,
          }
        : {}),
    });
    this.schedule();
  }

  /** BB sent the draft; once it clears, the next draft starts over. */
  markSubmitted() {
    this.submitted = true;
  }

  private forgetSentDraft() {
    this.submitted = false;
    this.submitRequested = false;
    this.restore = null;
    this.moves.clear();
    this.previewProjectId = this.state.selection?.projectId || null;
  }

  observeSelection(selection: ComposerSelection | null) {
    if (selection === this.state.selection) return;
    if (selection && this.seenSelections.has(selection)) return;
    if (selection) this.seenSelections.add(selection);
    const projectId = selection?.projectId || null;
    const previous = this.shownProjectId;
    const changed = !!projectId && projectId !== previous;
    if (projectId) this.shownProjectId = projectId;
    // A workstream default is an effect of the preview, not an input to it.
    const supplied = !!projectId && projectId === this.state.suppliedProjectId;
    const previewInput = changed && !supplied;
    if (projectId && !supplied) this.previewProjectId = projectId;
    // A workstream default or a restored choice landing ends its move.
    let landed = false;
    if (changed)
      for (const [move, target] of this.moves)
        if (target === projectId) {
          this.moves.delete(move);
          landed = true;
        }
    // Any other change after the project resolved is yours.
    const yours =
      changed &&
      !!previous &&
      !landed &&
      projectId !== this.state.suppliedProjectId;
    // A default requested before you chose a project can land after.
    const { projectOverride, userProjectId } = this.state;
    if (
      changed &&
      !yours &&
      projectOverride &&
      userProjectId &&
      projectId !== userProjectId
    )
      this.restore = userProjectId;
    this.set({
      selection,
      ...(yours
        ? {
            projectOverride: true,
            userProjectId: projectId,
            suppliedProjectId: null,
          }
        : {}),
    });
    // The preview reads the project, so a new one asks again.
    if (previewInput && previous) this.schedule();
  }

  /**
   * Starts work that may change the composer's project. Sending waits until
   * `end`, or until the composer shows the project passed to `target`.
   */
  beginProjectMove(): {
    target(projectId: string): void;
    end(): void;
  } {
    const move = Symbol("project move");
    this.moves.set(move, null);
    const end = () => {
      if (this.moves.delete(move)) this.changed();
    };
    setTimeout(end, PROJECT_MOVE_TIMEOUT_MS);
    return {
      target: (projectId) => {
        if (this.moves.has(move)) this.moves.set(move, projectId);
      },
      end,
    };
  }

  /** Whether pending work will change the composer's project. */
  movingProject(to?: string): boolean {
    if (to === undefined) return this.moves.size > 0;
    return [...this.moves.values()].includes(to);
  }

  /** Asks the next banner free of project moves to send the draft. */
  requestSubmit() {
    this.submitRequested = true;
    this.changed();
  }

  /**
   * Claims the project to restore once no project move is pending: yours,
   * after a workstream default landed over it.
   */
  takeRestore(): string | null {
    if (!this.restore || this.moves.size > 0) return null;
    const projectId = this.restore;
    this.restore = null;
    return projectId === this.shownProjectId ? null : projectId;
  }

  /** Claims a requested send once no project move is pending. */
  takeSubmitRequest(): boolean {
    if (!this.submitRequested || this.moves.size > 0) return false;
    this.submitRequested = false;
    return true;
  }

  supplyProject(projectId: string) {
    this.set({ suppliedProjectId: projectId });
  }

  selectIdentity(
    choice: {
      workstreamId?: string | null;
      proposal?: DraftWorkstreamProposal | null;
      label?: string;
    } | null,
    provenance: "manual" | "automatic" = "manual",
  ) {
    const nextChoice: NonNullable<IdentityChoice> = choice
      ? {
          workstreamId: choice.workstreamId ?? null,
          proposal: choice.proposal ?? null,
          label:
            choice.label ??
            (choice.workstreamId ? choice.workstreamId : "No workstream"),
          provenance,
        }
      : {
          workstreamId: null,
          proposal: null,
          label: "No workstream",
          provenance,
        };
    this.begin("select-identity", {
      from: this.state.identity,
      to: nextChoice,
      provenance,
    })("ok");
    this.set({
      identity: nextChoice,
      error: null,
    });
  }

  /**
   * Starts the thread in the workstream whose ＋ opened the composer, named by
   * its sidebar section, or directly when it has none.
   */
  selectWorkstream(target: WorkstreamTarget, label: string) {
    this.begin("select-identity", {
      from: this.state.identity,
      to: { ...target, label },
      provenance: "inherited",
    })("ok");
    this.set({
      identity: {
        workstreamId: target.workstreamId ?? null,
        proposal: null,
        label,
        provenance: "inherited",
        ...(target.sectionId ? { sectionId: target.sectionId } : {}),
      },
      error: null,
    });
  }

  selectAutomaticIdentity() {
    this.begin("select-identity", {
      from: this.state.identity,
      to: "automatic",
    })("ok");
    let identity: IdentityChoice = null;
    if (this.state.decision?.workstreamId) {
      identity = {
        workstreamId: this.state.decision.workstreamId,
        proposal: null,
        label: this.state.decision.subject ?? this.state.decision.workstreamId,
        provenance: "automatic",
      };
    } else if (this.state.decision?.proposal) {
      identity = {
        workstreamId: null,
        proposal: this.state.decision.proposal,
        label: this.state.decision.subject ?? this.state.decision.proposal.name,
        provenance: "automatic",
      };
    }
    this.set({
      identity,
      error: null,
    });
  }

  reportError(error: unknown) {
    this.set({ error: messageOf(error), errors: this.state.errors + 1 });
  }

  /** No banner shows the draft: stop previewing until one does. */
  suspend() {
    this.flushPendingIdentityReport();
    if (this.timer || this.pending) this.previewInterrupted = true;
    this.invalidate();
    if (this.state.classifying) this.set({ classifying: false });
  }

  /** A banner shows the draft again. */
  resume() {
    if (!this.previewInterrupted) return;
    this.previewInterrupted = false;
    if (this.state.text) this.schedule();
  }

  dispose() {
    this.flushPendingIdentityReport();
    this.reportingDisposed = true;
    this.invalidate();
    this.moves.clear();
  }

  private queueIdentityReport() {
    if (!this.deps.reportIdentity || this.reportingDisposed) return;
    const report = {
      text: this.state.text,
      identity: submittedIdentity(this.state),
      projectChoice: submittedProject(this.state),
    };
    if (this.pendingReport && reportsEqual(this.pendingReport, report)) return;
    if (this.lastReport && reportsEqual(this.lastReport, report)) {
      this.pendingReport = undefined;
      return;
    }
    this.pendingReport = report;
    if (this.reportQueued) return;
    this.reportQueued = true;
    // Reporting never waits for preview debounce or an earlier RPC. The single
    // pending payload coalesces only changes made before this microtask.
    queueMicrotask(() => {
      this.reportQueued = false;
      this.flushPendingIdentityReport();
    });
  }

  private flushPendingIdentityReport() {
    const report = this.pendingReport;
    if (!report) return;
    this.pendingReport = undefined;
    this.lastReport = report;
    try {
      void Promise.resolve(this.deps.reportIdentity!(report)).catch(() => {});
    } catch {
      // The submit data or automatic classification still chooses the thread's
      // workstream.
    }
  }

  private invalidate() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.generation++;
    if (this.pending) this.deps.cancelRoute();
    this.pending = false;
  }

  private schedule() {
    this.invalidate();
    const text = this.state.text;
    if (!text) {
      if (this.state.classifying) this.set({ classifying: false });
      return;
    }
    this.timer = setTimeout(() => void this.classify(), routeDelay(text));
  }

  private async classify(attempt = 0) {
    this.timer = null;
    const mine = ++this.generation;
    this.pending = true;
    this.set({ classifying: true });
    const prompt = this.state.text;
    const pickedProjectId = this.previewProjectId;
    const finish = this.begin("classify", { prompt, pickedProjectId });
    try {
      const decision = await this.deps.route(prompt, pickedProjectId);
      if (mine !== this.generation) {
        finish("superseded", { output: decision });
        return;
      }
      finish("ok", { output: { decision } });

      // A picked or inherited workstream stays when a preview arrives.
      let nextIdentity = this.state.identity;
      if (
        !this.state.identity ||
        this.state.identity.provenance === "automatic"
      ) {
        if (decision.workstreamId) {
          nextIdentity = {
            workstreamId: decision.workstreamId,
            proposal: null,
            label: decision.subject ?? decision.workstreamId,
            provenance: "automatic",
          };
        } else if (decision.proposal) {
          nextIdentity = {
            workstreamId: null,
            proposal: decision.proposal,
            label: decision.subject ?? decision.proposal.name,
            provenance: "automatic",
          };
        } else {
          nextIdentity = null;
        }
      }

      const pullRequests = activePullRequests(
        this.state.text,
        decision.pullRequests,
        this.state.pullRequests,
      );
      this.set({ decision, pullRequests, identity: nextIdentity });
    } catch (error) {
      finish(mine === this.generation ? "failed" : "superseded", { error });
      if (mine === this.generation) {
        console.warn("Workstreams couldn't preview the draft:", error);
        // The server runs one in-flight preview per draft; another composer
        // view's model can abort this one's. Retry a canceled preview rather
        // than leaving the field stale.
        if (
          attempt < MAX_PREVIEW_RETRIES &&
          messageOf(error).includes("Canceled")
        ) {
          this.timer = setTimeout(
            () => void this.classify(attempt + 1),
            RETRY_DELAY_MS,
          );
          return;
        }
      }
    } finally {
      if (mine === this.generation) {
        this.pending = false;
        this.set({ classifying: false });
      }
    }
  }
}
