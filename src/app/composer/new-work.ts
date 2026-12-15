/**
 * The New thread composer's state for one draft: the workstream the field
 * shows and the unified start call's preview of the draft's title and
 * workstream while you type.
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
/** How long a draft no banner shows keeps its model. */
const IDLE_MODEL_MS = 60 * 60_000;

export type NewWorkState = {
  text: string;
  identity: IdentityChoice;
  selection: ComposerSelection | null;
  /** The project the user explicitly chose for this draft, if any. */
  userProjectId?: string | null;
  /** The start call's latest preview of the draft. */
  decision: Preview | null;
  /** The draft text `decision` answered for. */
  decisionText: string | null;
  /** The `pickedProjectId` `decision` answered for. */
  decisionProjectId: string | null;
  /** Fetched pull requests whose URLs are still in the current draft. */
  pullRequests: readonly PreviewPullRequest[];
  classifying: boolean;
  error: string | null;
  errors: number;
  events: readonly NewWorkEvent[];
};

export type NewWorkViewState = Pick<
  NewWorkState,
  "identity" | "decision" | "pullRequests" | "classifying" | "error" | "errors"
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

/**
 * What the server files the new thread by: a workstream you picked or opened
 * from ＋, or a settled start-model preview for the exact current draft.
 */
export function submittedIdentity(
  state: Pick<
    NewWorkState,
    | "text"
    | "identity"
    | "decision"
    | "decisionText"
    | "decisionProjectId"
    | "userProjectId"
  >,
): ComposedIdentity {
  const identity = state.identity;
  if (identity && identity.provenance !== "automatic") {
    return {
      workstreamId: identity.workstreamId,
      proposal: identity.proposal,
      provenance: identity.provenance,
      ...(identity.sectionId ? { sectionId: identity.sectionId } : {}),
    };
  }
  const pickedProjectId = state.userProjectId ?? null;
  const settled =
    state.decision !== null &&
    state.text.length > 0 &&
    state.decisionText === state.text &&
    state.decisionProjectId === pickedProjectId;
  if (!settled) return null;
  return {
    workstreamId: identity?.workstreamId ?? null,
    proposal: identity?.proposal ?? null,
    provenance: "automatic",
    settled: true,
    title: state.decision!.title ?? null,
    traceId: state.decision!.traceId ?? null,
    ...(state.decision!.trackPullRequests?.length
      ? { trackPullRequests: [...state.decision!.trackPullRequests] }
      : {}),
  };
}

export type NewWorkIdentityReport = {
  text: string;
  identity: ComposedIdentity;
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

function sameStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  return (
    listA.length === listB.length &&
    listA.every((value, index) => value === listB[index])
  );
}

function reportsEqual(
  a: NewWorkIdentityReport,
  b: NewWorkIdentityReport,
): boolean {
  if (a.text !== b.text) return false;
  const identityA = a.identity;
  const identityB = b.identity;
  if (identityA === null || identityB === null) return identityA === identityB;
  return (
    (identityA.workstreamId ?? null) === (identityB.workstreamId ?? null) &&
    identityA.provenance === identityB.provenance &&
    (identityA.sectionId ?? null) === (identityB.sectionId ?? null) &&
    Boolean(identityA.settled) === Boolean(identityB.settled) &&
    (identityA.title ?? null) === (identityB.title ?? null) &&
    (identityA.traceId ?? null) === (identityB.traceId ?? null) &&
    sameStringList(identityA.trackPullRequests, identityB.trackPullRequests) &&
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
   * Project applied once by a sidebar/overview/todo workstream ＋ preset so
   * landing it does not count as an explicit user project override.
   */
  private presetProjectId: string | null = null;
  /**
   * Every selection already observed. A kept-alive view can report an older
   * selection after a newer one; BB replaces the object on every change, so a
   * seen object is stale.
   */
  private seenSelections = new WeakSet<ComposerSelection>();
  /** BB sent the draft; the next empty draft starts over. */
  private submitted = false;
  /** A preview was cut off while no banner showed the draft. */
  private previewInterrupted = false;

  constructor(
    private deps: NewWorkDeps,
    choice?: Pick<NewWorkState, "identity" | "decision">,
  ) {
    this.state = {
      text: "",
      identity: null,
      selection: null,
      userProjectId: null,
      decision: null,
      decisionText: null,
      decisionProjectId: null,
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
      classifying: this.state.classifying,
      error: this.state.error,
      errors: this.state.errors,
    };
  }

  private set(patch: Partial<NewWorkState>) {
    this.state = { ...this.state, ...patch };
    const viewChanged =
      this.viewState.identity !== this.state.identity ||
      this.viewState.decision !== this.state.decision ||
      this.viewState.pullRequests !== this.state.pullRequests ||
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
            decisionText: null,
            decisionProjectId: null,
            identity:
              sent || this.state.identity?.provenance === "automatic"
                ? null
                : this.state.identity,
          }),
      ...(sent ? { userProjectId: null } : {}),
    });
    this.schedule();
  }

  /** BB sent the draft; once it clears, the next draft starts over. */
  markSubmitted() {
    this.submitted = true;
  }

  private forgetSentDraft() {
    this.submitted = false;
    this.presetProjectId = null;
  }

  /** Marks a one-shot project seeded by opening the composer from a workstream's ＋. */
  markPresetProject(projectId: string) {
    this.presetProjectId = projectId;
  }

  /** True once the user explicitly changed the composer's project during this draft. */
  hasUserProjectChoice(): boolean {
    return Boolean(this.state.userProjectId);
  }

  observeSelection(selection: ComposerSelection | null) {
    if (selection === this.state.selection) return;
    if (selection && this.seenSelections.has(selection)) return;
    if (selection) this.seenSelections.add(selection);
    const projectId = selection?.projectId || null;
    const previous = this.shownProjectId;
    const changed = !!projectId && projectId !== previous;
    if (projectId) this.shownProjectId = projectId;
    const fromPreset = changed && projectId === this.presetProjectId;
    if (fromPreset) this.presetProjectId = null;
    const yours = changed && !!previous && !fromPreset;
    this.set({
      selection,
      ...(yours ? { userProjectId: projectId } : {}),
    });
    // The preview reads only a project you chose, so picking one asks again
    // while the workstream is still automatic.
    if (
      yours &&
      (!this.state.identity || this.state.identity.provenance === "automatic")
    )
      this.schedule();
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
    const pickedProjectId = this.state.userProjectId ?? null;
    const matchingDecision =
      this.state.decision &&
      this.state.decisionText === this.state.text &&
      this.state.decisionProjectId === pickedProjectId
        ? this.state.decision
        : null;
    let identity: IdentityChoice = null;
    if (matchingDecision?.workstreamId) {
      identity = {
        workstreamId: matchingDecision.workstreamId,
        proposal: null,
        label: matchingDecision.subject ?? matchingDecision.workstreamId,
        provenance: "automatic",
      };
    } else if (matchingDecision?.proposal) {
      identity = {
        workstreamId: null,
        proposal: matchingDecision.proposal,
        label: matchingDecision.subject ?? matchingDecision.proposal.name,
        provenance: "automatic",
      };
    }
    this.set({
      identity,
      error: null,
    });
    if (this.state.text && !matchingDecision) this.schedule();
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
  }

  private queueIdentityReport() {
    if (!this.deps.reportIdentity || this.reportingDisposed) return;
    const report = {
      text: this.state.text,
      identity: submittedIdentity(this.state),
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
    const pickedProjectId = this.state.userProjectId ?? null;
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
      this.set({
        decision,
        decisionText: prompt,
        decisionProjectId: pickedProjectId,
        pullRequests,
        identity: nextIdentity,
      });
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
