/**
 * The opening message and title for a Workstreams debug feedback thread: the
 * user's report or question at the top, followed by structured diagnostic
 * context gathered from the thread they were viewing (BB metadata, Workstreams
 * assignment, analysis, recap, snooze, linked PRs, pending interactions, recent
 * activity, recent model traces, settings summary, and client UI state).
 *
 * Pure, so the server that builds the opening message, the RPC contract that
 * validates client metadata, and the tests that verify it share one definition.
 */
import { z } from "zod";
import type { StoredAnalysis } from "./analysis.ts";
import { workStateLabel } from "./presentation.ts";
import type { Recap, RecapItem } from "./recap.ts";
import {
  TRACE_KIND_TITLE,
  TRACE_STATUS_TITLE,
  type TraceSummary,
} from "./trace.ts";
import type { WorkstreamAssignment } from "./workstreams.ts";

export const feedbackClientContextSchema = z.object({
  pathname: z.string().max(500).nullable().optional(),
  viewport: z
    .object({
      width: z.number().int().nonnegative(),
      height: z.number().int().nonnegative(),
      devicePixelRatio: z.number().positive().max(8).optional(),
    })
    .nullable()
    .optional(),
  theme: z.enum(["dark", "light"]).nullable().optional(),
  compactViewport: z.boolean().nullable().optional(),
  pointerCoarse: z.boolean().nullable().optional(),
  visibleSurfaces: z.array(z.string().max(80)).max(20).optional(),
});

export type FeedbackClientContext = z.infer<typeof feedbackClientContextSchema>;

export const feedbackScreenshotSchema = z.object({
  path: z.string().min(1).max(2000),
  name: z.string().max(255).optional(),
  mimeType: z.string().max(120).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  sourceProjectId: z.string().max(200).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  kind: z.enum(["clip", "full-window", "upload"]).optional(),
});

export type FeedbackScreenshot = z.infer<typeof feedbackScreenshotSchema>;

export type FeedbackThreadSummary = {
  readonly id: string;
  readonly title: string | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly parentThreadId: string | null;
  readonly status: string | null;
  readonly pinned: boolean | null;
  readonly archived: boolean | null;
  readonly branchName: string | null;
  readonly environmentPath: string | null;
};

export type FeedbackActivityRow = {
  readonly id: string;
  readonly at: number;
  readonly action: string;
  readonly source: string;
  readonly status: string;
  readonly rationale: string;
  readonly detail?: string | null;
};

export type FeedbackPullRequestRow = {
  readonly label: string;
  readonly title: string;
  readonly status: string;
  readonly url: string;
};

export type FeedbackWatchRow = {
  readonly prLabel: string;
  readonly events: readonly string[];
  readonly note: string | null;
};

export type FeedbackSnoozeSummary = {
  readonly until: number | null;
  readonly label: string;
  readonly reason: string | null;
};

export type FeedbackRecapSummary = {
  readonly recap: Recap;
  readonly source: "reported" | "inferred";
  readonly at: number;
  readonly dismissed: boolean;
  readonly waitingCancelled?: boolean;
};

export type FeedbackDiagnosticSnapshot = {
  readonly capturedAt: number;
  readonly pluginVersion: string;
  readonly thread: FeedbackThreadSummary | null;
  readonly threadContextOmitted?: boolean;
  readonly assignment: WorkstreamAssignment | null;
  readonly workstreamPath: string | null;
  readonly sectionId: string | null;
  readonly analysis: StoredAnalysis | null;
  readonly recap: FeedbackRecapSummary | null;
  readonly snooze: FeedbackSnoozeSummary | null;
  readonly pendingInteractions: readonly string[];
  readonly pullRequests: readonly FeedbackPullRequestRow[];
  readonly watches: readonly FeedbackWatchRow[];
  readonly recentEntries: readonly FeedbackActivityRow[];
  readonly recentTraces: readonly TraceSummary[];
  readonly prefsSummary: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly client: FeedbackClientContext | null;
  readonly screenshots: readonly FeedbackScreenshot[];
};

/**
 * Strips thread-identifying client fields (`pathname` and `visibleSurfaces`)
 * when the user opts out of including current thread context, keeping generic
 * display details (viewport, theme, compact/coarse hints).
 */
export function omitThreadClientContext(
  client: FeedbackClientContext | null | undefined,
): FeedbackClientContext | null {
  if (!client) return null;
  const stripped: FeedbackClientContext = {
    ...(client.viewport !== undefined ? { viewport: client.viewport } : {}),
    ...(client.theme !== undefined ? { theme: client.theme } : {}),
    ...(client.compactViewport !== undefined
      ? { compactViewport: client.compactViewport }
      : {}),
    ...(client.pointerCoarse !== undefined
      ? { pointerCoarse: client.pointerCoarse }
      : {}),
  };
  return Object.keys(stripped).length > 0 ? stripped : null;
}

const PREFIX = "Feedback: ";
const TITLE_MAX = 88;
const FALLBACK_TITLE = "Workstreams issue";

const PROVENANCE_LABEL: Record<string, string> = {
  manual: "set by user",
  inherited: "inherited",
  automatic: "chosen automatically",
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** `Feedback: ` plus the first non-empty line of the user's message (or thread title). */
export function debugFeedbackTitle(
  userMessage: string,
  threadTitle?: string | null,
): string {
  const firstLine =
    userMessage
      .split(/\r?\n/)
      .map(oneLine)
      .find((line) => line.length > 0) ?? "";
  const basis = firstLine || oneLine(threadTitle ?? "") || FALLBACK_TITLE;
  const room = TITLE_MAX - PREFIX.length;
  return `${PREFIX}${clip(basis, room)}`;
}

function formatRecapItem(item: RecapItem): string {
  if (typeof item === "string") return oneLine(item);
  return item.detail
    ? `${oneLine(item.text)} (${oneLine(item.detail)})`
    : oneLine(item.text);
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString();
}

function formatScreenshotMeta(shot: FeedbackScreenshot, index: number): string {
  const name = shot.name || shot.path.split("/").at(-1) || `image-${index + 1}`;
  const kind =
    shot.kind === "clip"
      ? "window clip"
      : shot.kind === "full-window"
        ? "full window"
        : "attached image";
  const dims =
    shot.width && shot.height ? `, ${shot.width}×${shot.height}` : "";
  return `${name} (${kind}${dims})`;
}

/**
 * Composes the opening prompt for a Workstreams debug feedback thread.
 * Leads with the user's own message, then appends structured diagnostic context
 * so an agent working in `bb-plugin-workstreams` can investigate immediately.
 */
export function debugFeedbackMessage(
  userMessage: string,
  snapshot: FeedbackDiagnosticSnapshot,
): string {
  const trimmed = userMessage.trim();
  const lines: string[] = [];

  if (trimmed) {
    lines.push(trimmed);
  } else {
    lines.push(
      "Workstreams debug feedback (see attached screenshots and diagnostic context below).",
    );
  }

  if (snapshot.screenshots.length > 0) {
    lines.push(
      "",
      `Attached screenshots (${snapshot.screenshots.length}): ${snapshot.screenshots.map(formatScreenshotMeta).join("; ")}`,
    );
  }

  lines.push(
    "",
    "---",
    "",
    "## Workstreams debug context",
    "Reported from the Workstreams debug feedback composer. Investigate the issue or question above against the current Workstreams plugin code and runtime state.",
  );

  // Thread & environment context (when invoked from a thread) or source view
  const { thread } = snapshot;
  if (thread) {
    lines.push("", "### Source thread");
    lines.push(`- Thread: @thread:${thread.id} (\`${thread.id}\`)`);
    if (thread.title) lines.push(`- Title: ${oneLine(thread.title)}`);
    if (thread.projectId) {
      lines.push(
        `- Project: ${thread.projectName ? `${thread.projectName} (\`${thread.projectId}\`)` : `\`${thread.projectId}\``}`,
      );
    }
    if (thread.parentThreadId) {
      lines.push(
        `- Parent thread: @thread:${thread.parentThreadId} (\`${thread.parentThreadId}\`)`,
      );
    }
    const flags: string[] = [];
    if (thread.status) flags.push(thread.status);
    if (thread.pinned) flags.push("pinned");
    if (thread.archived) flags.push("archived");
    if (flags.length > 0) lines.push(`- BB state: ${flags.join(" · ")}`);
    if (thread.branchName) lines.push(`- Branch: \`${thread.branchName}\``);
    if (thread.environmentPath)
      lines.push(`- Workspace path: \`${thread.environmentPath}\``);
    lines.push(
      `- Captured: ${formatTimestamp(snapshot.capturedAt)} · plugin v${snapshot.pluginVersion}`,
    );
  } else {
    lines.push("", "### Source view");
    lines.push(
      snapshot.threadContextOmitted
        ? "- Thread context: omitted"
        : "- Thread: none (invoked away from a thread)",
    );
    lines.push(
      `- Captured: ${formatTimestamp(snapshot.capturedAt)} · plugin v${snapshot.pluginVersion}`,
    );
  }

  if (snapshot.client) {
    const { client } = snapshot;
    const uiParts: string[] = [];
    if (client.pathname) uiParts.push(`route \`${client.pathname}\``);
    if (client.viewport) {
      const dpr = client.viewport.devicePixelRatio
        ? ` @${client.viewport.devicePixelRatio}x`
        : "";
      uiParts.push(
        `viewport ${client.viewport.width}×${client.viewport.height}${dpr}`,
      );
    }
    if (client.theme) uiParts.push(`${client.theme} theme`);
    if (client.compactViewport) uiParts.push("compact viewport");
    if (client.pointerCoarse) uiParts.push("coarse pointer");
    if (uiParts.length > 0) lines.push(`- Client UI: ${uiParts.join(" · ")}`);
    if (client.visibleSurfaces && client.visibleSurfaces.length > 0) {
      lines.push(
        `- Visible Workstreams surfaces: ${client.visibleSurfaces.join(", ")}`,
      );
    }
  }

  // Workstreams state (only applicable when tied to a source thread)
  if (thread) {
    lines.push("", "### Workstreams state");
    if (snapshot.assignment) {
      const provenance = snapshot.assignment.provenance
        ? ` (${PROVENANCE_LABEL[snapshot.assignment.provenance] ?? snapshot.assignment.provenance})`
        : "";
      const wsName =
        snapshot.assignment.status === "none"
          ? "None"
          : (snapshot.workstreamPath ?? snapshot.assignment.label ?? "None");
      const ids = [
        snapshot.assignment.workstreamId
          ? `ws \`${snapshot.assignment.workstreamId}\``
          : null,
        snapshot.sectionId ? `section \`${snapshot.sectionId}\`` : null,
      ].filter(Boolean);
      lines.push(
        `- Workstream: ${wsName}${provenance}${ids.length ? ` · ${ids.join(", ")}` : ""}`,
      );
    } else {
      lines.push("- Workstream: (no assignment record)");
    }

    if (snapshot.analysis) {
      const a = snapshot.analysis;
      if (a.title) lines.push(`- Settled title: ${oneLine(a.title)}`);
      if (a.goal) lines.push(`- Goal: ${oneLine(a.goal)}`);
      if (a.digest) lines.push(`- Digest: ${oneLine(a.digest)}`);
      lines.push(
        `- Work status: ${workStateLabel(a.state)}${a.ask ? ` — ${oneLine(a.ask)}` : ""} (${a.reported ? "reported by agent" : "inferred"})`,
      );
      lines.push(
        `- Last analysis: ${formatTimestamp(a.at)} · ${a.model}${a.traceId ? ` · trace \`${a.traceId}\`` : ""}`,
      );
      if (a.workstreamError) {
        lines.push(`- Workstream error: ${oneLine(a.workstreamError)}`);
      }
    } else {
      lines.push("- Analysis: none recorded");
    }

    if (snapshot.recap) {
      const { recap, source, at, dismissed, waitingCancelled } = snapshot.recap;
      const headline = recap.headline ? `: ${oneLine(recap.headline)}` : "";
      const flags = [
        source,
        ...(dismissed ? ["dismissed"] : []),
        ...(waitingCancelled || recap.cancelled ? ["waiting cancelled"] : []),
        formatTimestamp(at),
      ];
      lines.push(
        `- Latest recap: ${recap.state}${headline} (${flags.join(", ")})`,
      );
      if (recap.latest && recap.latest.length > 0) {
        lines.push(
          `  - Latest: ${recap.latest.map(formatRecapItem).join(" | ")}`,
        );
      }
      if (recap.review && recap.review.length > 0) {
        const items = Array.isArray(recap.review)
          ? recap.review
          : [recap.review];
        lines.push(`  - Review: ${items.map(formatRecapItem).join(" | ")}`);
      }
      if (recap.unblock && recap.unblock.length > 0) {
        lines.push(
          `  - Unblock: ${recap.unblock.map(formatRecapItem).join(" | ")}`,
        );
      }
      if (recap.links && recap.links.length > 0) {
        lines.push(
          `  - Links: ${recap.links.map((link) => oneLine(link.title)).join(", ")}`,
        );
      }
      if (recap.next && recap.next.length > 0) {
        const labels = recap.next.map((item) =>
          typeof item === "string" ? oneLine(item) : oneLine(item.title),
        );
        lines.push(`  - Next actions: ${labels.join(", ")}`);
      }
    } else {
      lines.push("- Latest recap: none (WorkstreamsRecap not called)");
      if (snapshot.analysis && !snapshot.analysis.reported) {
        const fallbackNext = snapshot.analysis.next ?? [];
        if (fallbackNext.length > 0) {
          const labels = fallbackNext.map((item) =>
            typeof item === "string" ? oneLine(item) : oneLine(item.title),
          );
          const suffix = snapshot.analysis.nextDismissed
            ? " (from turn-end analysis, dismissed)"
            : " (from turn-end analysis)";
          lines.push(`- Fallback next actions: ${labels.join(", ")}${suffix}`);
        } else {
          lines.push("- Fallback next actions: none");
        }
      }
    }

    if (snapshot.snooze) {
      const until = snapshot.snooze.until
        ? formatTimestamp(snapshot.snooze.until)
        : "indefinite";
      lines.push(
        `- Snoozed: ${snapshot.snooze.label} (until ${until})${snapshot.snooze.reason ? ` — ${oneLine(snapshot.snooze.reason)}` : ""}`,
      );
    }

    if (snapshot.pendingInteractions.length > 0) {
      lines.push(
        `- Pending interactions: ${snapshot.pendingInteractions.join(", ")}`,
      );
    }

    if (snapshot.pullRequests.length > 0) {
      lines.push("- Linked pull requests:");
      for (const pr of snapshot.pullRequests) {
        lines.push(
          `  - [${pr.label}](${pr.url}) — ${oneLine(pr.title)} (${pr.status})`,
        );
      }
    }

    if (snapshot.watches.length > 0) {
      lines.push("- Active pull request watches:");
      for (const watch of snapshot.watches) {
        lines.push(
          `  - ${watch.prLabel}: ${watch.events.join(", ")}${watch.note ? ` — ${oneLine(watch.note)}` : ""}`,
        );
      }
    }
  }

  // Recent activity
  if (snapshot.recentEntries.length > 0) {
    lines.push("", "### Recent Workstreams activity");
    for (const entry of snapshot.recentEntries) {
      const detail = entry.detail ? ` — ${oneLine(entry.detail)}` : "";
      lines.push(
        `- ${formatTimestamp(entry.at)} · ${entry.action} (${entry.source}, ${entry.status}): ${oneLine(entry.rationale)}${detail}`,
      );
    }
  }

  // Recent traces
  if (snapshot.recentTraces.length > 0) {
    lines.push("", "### Recent model traces");
    for (const trace of snapshot.recentTraces) {
      const kind = TRACE_KIND_TITLE[trace.kind] ?? trace.kind;
      const status = TRACE_STATUS_TITLE[trace.status] ?? trace.status;
      const dur = `${(trace.durationMs / 1000).toFixed(1)}s`;
      const outcome = trace.error
        ? `error: ${clip(oneLine(trace.error), 160)}`
        : trace.summary
          ? clip(oneLine(trace.summary), 160)
          : oneLine(trace.label);
      lines.push(
        `- \`${trace.id}\` · ${kind} · ${trace.model} · ${dur} · ${status} — ${outcome}`,
      );
    }
  }

  // Useful CLI commands
  lines.push("", "### Diagnostic commands");
  if (thread) {
    lines.push(`- \`bb workstreams thread show ${thread.id}\``);
  }
  lines.push(`- \`bb workstreams log --limit 20\``);
  if (thread) {
    lines.push(`- \`bb workstreams reply ${thread.id}\``);
  }
  const firstTrace = snapshot.recentTraces[0];
  if (firstTrace) {
    lines.push(
      `- \`bb workstreams trace ${firstTrace.id}\` (prints full prompt, raw response, and parsed result)`,
    );
  }

  // Settings summary
  if (snapshot.prefsSummary.length > 0) {
    lines.push("", "### Relevant settings");
    for (const item of snapshot.prefsSummary) {
      lines.push(`- ${item.label}: ${item.value}`);
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
