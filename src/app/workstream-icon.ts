/**
 * The Workstreams mark: Hugeicons' Wave, declared in the manifest's
 * `bb.branding.experimental_icons` as `workstream` and addressed here by its
 * namespaced name. A declared icon needs no frontend bundle, so the same name
 * works for the nav panel, the plugin's own branding and every `<Icon>` that
 * shows a workstream.
 */
export const WORKSTREAM_ICON = "workstreams/workstream";

/**
 * A price tag, for a workstream. BB's icon set has no tag, and
 * an unknown icon name draws BB's lightning-bolt fallback, so it is declared in
 * the manifest like the marks above.
 */
export const TAG_ICON = "workstreams/tag";

/**
 * The "magic" sparkles, for organizing suggestions. BB's icon set has no
 * sparkles; declared in the manifest like the marks above.
 */
export const SPARKLES_ICON = "workstreams/sparkles";

/**
 * GitHub's pull request shapes, drawn in sidebar badges, thread chips, Info
 * rows, Overview links, and popovers: the branch glyph says open, draft,
 * merged, or closed. BB's icon set has none, so they are declared in the
 * manifest like the marks above.
 */
export const PULL_REQUEST_ICON = {
  open: "workstreams/pr-open",
  draft: "workstreams/pr-draft",
  merged: "workstreams/pr-merged",
  closed: "workstreams/pr-closed",
} as const;

/** A git commit mark for the Commit side-panel tab. */
export const GIT_COMMIT_ICON = "workstreams/git-commit";

/** A viewfinder mark for clipping a screenshot of the current BB window. */
export const CROP_ICON = "workstreams/crop";

/** Staggered trace-spans mark for inspecting recorded model traces. */
export const TRACE_ICON = "workstreams/trace";

/** Eye mark indicating an active pull request watch on a linked PR. */
export const WATCH_ICON = "workstreams/watch";

/** At-sign mark indicating a direct `@thread:` reference between threads. */
export const MENTION_ICON = "workstreams/mention";
