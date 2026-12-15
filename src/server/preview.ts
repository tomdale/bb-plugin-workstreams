/**
 * The New thread composer's preview of a draft: the workstream and title the
 * thread's start would give it (see `domain/start.ts`), or a workstream the
 * draft mentions. It changes nothing, and it never sends the draft anywhere:
 * the composer creates the thread. It runs on the same new-thread model as
 * `ThreadStart`, so when the user sends the exact draft it previewed, the
 * server reuses this result instead of running a second classification pass.
 */
import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  previewPullRequestsFromContext,
  type PreviewPullRequest,
} from "../domain/githubContext.ts";
import {
  pullRequestCandidatesFromText,
  type KnownPullRequest,
} from "../domain/promptPullRequests.ts";
import type { ModelChoice } from "../domain/prefs.ts";
import {
  takesThreads,
  type DraftWorkstreamProposal,
} from "../domain/workstreams.ts";
import { proposalPath, workstreamPath } from "../domain/workstream-path.ts";
import { NO_PROJECT } from "../domain/workstreamProject.ts";
import type { GitHubContextFetcher } from "./githubContext/fetcher.ts";
import type { WorkstreamStore } from "./workstreams.ts";
import type { Inference } from "./model.ts";
import type { WorkstreamChoice } from "./workstreamChoice.ts";
import { UserError } from "./service.ts";

type Sdk = BbPluginApi["sdk"];

/** What a new thread from the draft would start with. */
export type Preview = {
  id: string;
  confidence: "high" | "medium" | "low";
  reason: string;
  /** The workstream's label, for display. */
  subject: string | null;
  workstreamId?: string | null;
  proposal?: DraftWorkstreamProposal | null;
  /** The title the thread would start with. */
  title?: string | null;
  /** Pull requests detected in the draft and fetched via `gh`. */
  pullRequests?: PreviewPullRequest[];
  /** Pull request URLs the start call judged relevant to this draft's task. */
  trackPullRequests?: string[];
  /** The debug trace of the model call behind it, if any. */
  traceId: string | null;
  /**
   * How the preview was reached, step by step, and how long it took.
   * Present only for the composer's debug disclosure.
   */
  explanation?: { notes: string[]; durationMs: number };
};

export class ComposerPreview {
  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      workstreamStore: WorkstreamStore;
      workstreamChoice: Pick<WorkstreamChoice, "draft">;
      inference: Inference;
      /** Fetches GitHub PR/issue metadata for URLs in a draft, when `gh` is available. */
      githubContext?: Pick<GitHubContextFetcher, "fetchForText">;
      /** Tracked pull requests across Workstreams, used to resolve shorthand PR mentions. */
      knownPullRequests?: () => readonly KnownPullRequest[];
      /** The new-thread model shared with `ThreadStart`. */
      model: () => Promise<ModelChoice>;
    },
  ) {}

  /**
   * The draft's preview: the workstream of a section it mentions, or the
   * start call's title and workstream.
   */
  async preview(
    prompt: string,
    options: {
      pickedProjectId?: string | null;
      explain?: (note: string) => void;
      signal?: AbortSignal;
    } = {},
  ): Promise<Preview> {
    const text = prompt.trim();
    if (!text) throw new UserError("Describe the work first.");
    const explain = options.explain ?? (() => {});
    const mentioned = this.mentionedWorkstream(text, explain);
    if (mentioned) return mentioned;
    const projects = await this.deps.sdk().projects.list();
    const project =
      options.pickedProjectId && options.pickedProjectId !== NO_PROJECT
        ? (projects.find((p) => p.id === options.pickedProjectId)?.name ?? null)
        : null;
    const choice = this.deps.workstreamChoice.draft(project);
    const githubContext = this.deps.githubContext
      ? await this.deps.githubContext.fetchForText(text, {
          signal: options.signal,
          explain,
        })
      : [];
    const pullRequestCandidates = pullRequestCandidatesFromText([text], {
      githubContext,
      knownPullRequests: this.deps.knownPullRequests?.(),
    });
    const { value, traceId } = await this.deps.inference.run(
      "start",
      {
        request: text,
        project,
        choice,
        ...(githubContext.length > 0 ? { githubContext } : {}),
        ...(pullRequestCandidates.length > 0
          ? { pullRequests: pullRequestCandidates }
          : {}),
      },
      {
        model: await this.deps.model(),
        signal: options.signal,
        label: text.replace(/\s+/g, " "),
      },
    );
    const workstream = value.workstream;
    const workstreams = this.deps.workstreamStore.list();
    const proposed = workstream?.proposed ?? null;
    // A top-level workstream that already holds threads cannot take child
    // workstreams without a reviewed split, so submitting such a proposal
    // routes the thread to that parent instead of creating the child.
    const heldParentId =
      !workstream?.workstreamId &&
      proposed?.parentId &&
      workstreams.some((entry) => entry.id === proposed.parentId) &&
      takesThreads(proposed.parentId, workstreams) &&
      this.deps.workstreamStore.visibleHeldThreads(proposed.parentId) > 0
        ? proposed.parentId
        : null;
    const workstreamId = workstream?.workstreamId ?? heldParentId;
    const proposal = heldParentId ? null : proposed;
    const label = workstreamId
      ? workstreamPath(workstreamId, workstreams)
      : proposal
        ? proposalPath(proposal, workstreams)
        : null;
    explain(
      heldParentId && proposed && label
        ? `The start call proposed "${proposalPath(proposed, workstreams)}", whose parent holds threads, so the draft routes to "${label}".`
        : label
          ? `The start call chose the workstream "${label}".`
          : "The start call found no clear workstream.",
    );
    const pullRequests = previewPullRequestsFromContext(githubContext);
    return {
      id: randomUUID(),
      confidence: label ? "medium" : "low",
      reason: label
        ? "Suggested from the draft."
        : "No workstream is supported by this draft.",
      subject: label,
      workstreamId,
      proposal,
      title: value.title,
      ...(pullRequests.length > 0 ? { pullRequests } : {}),
      ...(value.trackPullRequests && value.trackPullRequests.length > 0
        ? { trackPullRequests: [...value.trackPullRequests] }
        : {}),
      traceId,
    };
  }

  /** The workstream of the section the draft mentions with `@section:<id>`. */
  private mentionedWorkstream(
    text: string,
    explain: (note: string) => void,
  ): Preview | null {
    const sectionId = /@section:([A-Za-z0-9_-]+)/.exec(text)?.[1];
    const workstreamId = sectionId
      ? this.deps.workstreamStore.sectionBindings().get(sectionId)
      : undefined;
    if (!workstreamId) return null;
    const label = workstreamPath(
      workstreamId,
      this.deps.workstreamStore.list(),
    );
    explain(
      `The draft mentions the workstream for "${label}", so no model was asked.`,
    );
    return {
      id: randomUUID(),
      confidence: "high",
      reason: "The draft mentions this workstream.",
      subject: label,
      workstreamId: workstreamId,
      traceId: null,
    };
  }
}
