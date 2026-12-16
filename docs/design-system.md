# Workstreams design system

Workstreams draws inside BB. BB supplies the visual foundation; Workstreams adds
the visual language for work identity, attention, reported state, and structured
information. A Workstreams surface should look native to BB before its own
semantic cues appear.

This guide records the design contract for new and revised UI.
`src/app/theme/tokens.css`, the vendored BB components, and current component
code are the source for exact values and behavior.

## Three layers

1. **BB foundation:** inherit BB's theme, typeface, theme variables, Markdown
   renderer, interaction conventions, and registry controls.
2. **Workstreams semantics:** use Workstreams tokens for work state and
   workstream identity, with compact layouts that fit BB's sidebar, timeline,
   composer, and plugin page.
3. **Component composition:** choose a layout that makes each field's
   relationship clear without wrapping every piece of text in a card.

A surface may add Workstreams meaning; it must not replace BB's theme or make a
second, competing application shell.

## BB foundation

### Theme and primitives

Use BB's semantic variables: `--background`, `--foreground`,
`--muted-foreground`, `--border`, `--accent`, `--sidebar-accent`, `--ring`,
`--radius`, and the surface and state variables provided by the host. Use
semantic utility classes such as `bg-background`, `text-foreground`,
`border-border`, `bg-state-hover`, and `ring-ring`; don't choose a Tailwind
palette shade or literal color for a component.

Use the vendored `components/ui` registry components for controls, overlays, and
menus. Use the SDK's `Icon` component and BB icon names. Keep BB's focus,
selected, disabled, hover, and open states. A custom control needs a concrete
interaction reason; visual preference alone is not a reason to replace a
registry control.

Do not set a global font stack or reset BB's typography. Body copy and Markdown
inherit the host's font and theme. Set local type only to establish hierarchy or
fit a documented compact surface.

### Density and shape

Workstreams sits in dense areas of BB, so its controls and secondary labels stay
compact on desktop. Use BB's border and radius variables and the existing
`rounded-md`/`rounded-lg` patterns. Reserve bordered, tinted panels for a
distinct action, state, or grouped object; keep ordinary prose and metadata in
the message flow.

Use the host's responsive conventions. On coarse-pointer layouts, raise text and
control targets where BB does; `max-md:pointer-coarse:*` is the established
Tailwind variant. Wrap long paths, URLs, titles, and evidence labels instead of
allowing horizontal overflow. Use container queries when a component's available
width matters more than the window width.

## Workstreams color

### Keep identity and state separate

A workstream color identifies _which workstream_ a thread belongs to. A semantic
status color says _what is happening_ or _what needs attention_. A workstream
hue must not stand in for a completion, review, waiting, failure, or needs-input
state.

Each workstream keeps the hue and lightness step that
`src/domain/workstreamColor.ts` allocates for it. The sidebar, Home, queue, and
thread header use the same workstream color. Keep category labels subordinate to
the workstream identity; categories do not get their own hue or become another
workstream.

On any element with `data-ws-accented` and `workstreamColorStyle`,
`src/app/theme/tokens.css` derives a seven-step workstream accent tint ladder in
OKLCH so surfaces can step emphasis up or down within the workstream's hue
without ad-hoc color mixing:

| Token                  | Role                                                                     |
| ---------------------- | ------------------------------------------------------------------------ |
| `--ws-accent-strong`   | High-contrast emphasis (`-0.08 L` light, `+0.08 L` dark)                 |
| `--ws-accent`          | Primary workstream text (`--ws-color-light` / `-dark`)                   |
| `--ws-accent-muted`    | Quiet legible text (`+0.05 L` light, `-0.11 L` dark)                     |
| `--ws-accent-eyebrow`  | Masthead eyebrow (`min(0.59, +0.12 L)` light, `max(0.54, -0.23 L)` dark) |
| `--ws-accent-rule`     | Prominent structural rule (`55%` accent over `--border`)                 |
| `--ws-accent-hairline` | Subtle divider hairline (`18%` accent over `--border`)                   |
| `--ws-accent-surface`  | Translucent tinted surface wash (`8%` accent)                            |

`workstreamAccentTints` in `src/domain/workstreamColor.ts` mirrors the text
steps in TypeScript, and unit tests verify that `strong`, `base`, and `muted`
each keep at least 4.5:1 contrast on BB's light and dark canvases across every
allocated hue and level, while `eyebrow` steps further toward the canvas beside
the top rule at 3.4:1 or higher.

State colors use the six configurable tokens in `src/domain/colors.ts` and
`src/app/theme/tokens.css`:

| Token        | Setting label | Meaning                                       | Typical use                                                                 |
| ------------ | ------------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| `complete`   | Complete      | Work reported complete                        | Complete dots, complete recaps, passed checks, done stages                  |
| `review`     | Review        | Work ready for review                         | Ready for review dots and review recaps                                     |
| `waiting`    | Waiting       | The agent waits on an external task           | Waiting recaps, running subagents, pending stages                           |
| `needsInput` | Needs input   | The person has a decision or response to make | Needs input dots, Blocked marks and recaps, Up Next, question cards, counts |
| `failed`     | Failed        | A failed or invalid operation                 | Failed marks, errors, failed check panels                                   |
| `automatic`  | Automatic     | Something Workstreams did or proposed         | The organizing suggestions count and their Undo control                     |

Each token's CSS variable is `--ws-` plus its kebab-case name
(`--ws-needs-input`). Blocked has no token of its own: it uses the `needsInput`
color with its own mark and label.

Each token has mode-aware steps for solid marks, readable text, strong fills,
text on fills, quiet marks, bands, borders, surfaces, footers, and rules. Use
the step that matches the role instead of using the solid color for every
element. Keep body text and unrelated controls in BB's neutral colors. Users can
follow a BB theme color or choose a custom color, so components must use the
token variables rather than assume the default hue.

Pair each colored state with a word, icon, or shape. Do not color a
recommendation as a review state unless the work itself is awaiting review.

## Type and hierarchy

The host font remains the default. Workstreams uses small, legible type for
dense navigation and reserves larger type for the question, goal, or answer that
should lead the reader.

Existing role examples—not a global scale—include 13px sidebar rows, 12px
category labels and sidebar card titles, 11px uppercase sidebar section
headings, a 15px semibold plugin-page heading, and a 20px question prompt that
grows to 22px on coarse-pointer phone layouts. Recap and question cards use
local type roles and container-aware sizing. Preserve those component-specific
scales instead of making every surface share one font size.

Use weight, size, spacing, and position before color to establish hierarchy. A
headline states the answer; supporting explanation follows at normal message
weight; labels and metadata are smaller and quieter. Keep labels sentence case
and concise. Card titles in the sidebar (Up Next, Pinned) are title case;
sidebar section headings (RECENTS, WORKSTREAMS, DORMANT, ARCHIVED, SNOOZED) and
the enhanced response inline eyebrow (`.ws-t-eyebrow`, 11px semibold tracked
uppercase in `--ws-accent-eyebrow` inline with the 2px `--ws-accent-rule` top
masthead rule) are uppercase. Use monospace for code, paths when they need code
treatment, and compact identifiers such as commit hashes—not for ordinary
metadata.

## Surfaces and signature idioms

### Up Next

Up Next is Workstreams' strongest sidebar surface because it collects threads
that need the person's attention. It uses a flat, lightly tinted panel, a fine
state-colored border, a clear heading, and compact rows. Its arrival cue and
slow shimmer are restrained and stop under `prefers-reduced-motion`. Do not
spread this treatment to ordinary workstream groups.

### Recap and question cards

A recap uses the token for its state on the border, faint surface, state label,
and internal rules; its explanation stays neutral. The card is centered and
constrained to the available thread width. Its compact layout steps its type and
spacing down together.

A question card uses a neutral lifted surface, a lightly tinted `needsInput`
border, and foreground text, leaving visual prominence to the timeline
explanation above it; the `needsInput` accent marks the active tab underline,
answered checkmarks, and selected controls. The `15px` semibold question leads
the card; option labels, optional muted details, and optional descriptions step
down in that order. Options expose radio or checkbox roles, keyboard navigation,
a clear selected state, and visible keyboard focus. Phone controls and text meet
the coarse-pointer and iOS input-size constraints in
`question/question-presentation.tsx`.

### Navigation and work identity

Sidebar rows keep BB's thread title primary. Each row draws at most one status
mark in its leading slot (`src/app/sidebar/StatusMark.tsx`), for the status
`threadStatus` resolves in `src/domain/presentation.ts`:

| Status           | Mark                                                          |
| ---------------- | ------------------------------------------------------------- |
| Working          | The spinner chosen under **Working indicator**                |
| Failed           | An exclamation circle in the `failed` color                   |
| Needs input      | A dot in the `needsInput` color                               |
| Blocked          | A struck-through circle (no-symbol) in the `needsInput` color |
| Ready for review | A dot in the `review` color                                   |
| Waiting          | The spinner in grey                                           |
| Complete         | A dot in the `complete` color, shown only while unread        |

A dot is solid while the thread is unread and a ring once read. Workstreams also
adds the workstream color, category context, and actions. Hover actions take no
resting layout space and appear on row hover, keyboard focus, or while a menu is
open. The thread's workstream hue marks identity and never fills the row.

### Plugin pages and settings

The Workstreams page opens on Queue and puts a top tab bar across every view for
direct switching between Queue, Activity, Organize, and Usage. With the debug UI
on, the tab bar adds Traces and Gallery after a vertical hairline, each badged
with BB's `Bug` icon. Overview keeps a Back affordance to return to Queue
alongside the top tabs. Secondary views use a constrained reading width and
compact typography; Gallery fills the pane below the tab bar with live
Workstreams components inside BB's own theme and renderer. Settings use BB
registry controls and group related rows in neutral bordered surfaces. A preview
shows the result of a choice in context. Keep its controls in the same
vocabulary as the rest of BB.

## Interaction and motion

Use semantic HTML and the BB registry's keyboard behavior. Provide an accessible
name for icon-only controls, preserve visible keyboard focus, and keep touch
targets large enough for coarse pointers. Tooltips use the shared `Hint`
wrapper; BB does not display native `title` tooltips.

Motion should clarify a state change, preserve continuity, or orient the reader.
Prefer small changes to opacity, transform, or a measured layout track; avoid
motion that makes surrounding content jump. Follow `prefers-reduced-motion` for
every nonessential animation and transition. A static state must still
communicate the same information.

## Layout, spacing, and grids

`src/app/theme/tokens.css` defines a 4px (`0.25rem`) spatial scale
(`--ws-space-0-5` at 2px for stacked text pairs, then 4, 6, 8, 10, 12, 16, 20,
24, 32, and 48px) mapped to semantic rhythm roles (`--ws-gap-micro` through
`--ws-gap-section`), paired surface insets (`compact` 12×8px, `card` 16×12px,
`page` 20px widening to 32px at 44rem), row tracks (`--ws-track-mark` 16px
stepping to 18px on coarse pointers, `--ws-track-label`
`minmax(4.5rem, max-content)`), canonical widths (`58ch` prose measure, `48rem`
reading pages, `56rem` timeline cards, `75rem` wide overviews), and concentric
radii (`--ws-radius-surface` 8px, `--ws-radius-control` 6px,
`--ws-radius-inline` 4px).

Three container breakpoints govern responsive layout across resizable BB panes:
Compact (`< 24rem`), Medium (`24rem` to `44rem`), and Wide (`44rem+`). Headings
keep asymmetric vertical spacing (`24px` above a section, `8px` below its
heading) so each heading attaches visually to what follows.

`src/app/layout/` encodes these tokens as reusable React primitives backed by
`@layer components` rules in `src/app/styles.css`:

- `PageFrame`: scrollable plugin page container (`reading`, `card`, or `wide`)
  with centered max-width and responsive horizontal margins.
- `Stack` and `Cluster`: vertical and wrapping horizontal flows accepting
  semantic gap tokens with `min-w-0`.
- `Section`: asymmetric vertical separation (`section` 24px or `module` 20px),
  optional top divider, and title/description/action header.
- `Surface` (`SurfaceHeader`, `SurfaceBody`, `SurfaceFooter`): single bordered
  container with Workstreams tones and paired insets; avoid nesting one
  `Surface` inside another.
- `MarkRow`: unified `[16px mark | minmax(0,1fr) body | optional auto trailing]`
  grid with 10px gutter, coarse-pointer scaling, and optional interactive hover
  bleed.
- `KeyValueList` (`KeyValueRow`): CSS subgrid `<dl>` aligning label gutters
  across rows and collapsing to one column below `24rem`.
- `Split` and `AutoGrid`: container-driven two-column pane (`medium` or `wide`
  collapse) and equal-column responsive grid.

`tests/app/layout-lint.test.ts` scans `src/app/` for arbitrary pixel spacing,
off-scale radii, ad-hoc `grid-cols-[...]` templates, and non-system container
breakpoints outside `src/app/layout/` and an explicit shrinking allowlist.
`RecapCard` keeps its existing datum, and the sidebar uses `SIDEBAR_GEOMETRY`
for spring height calculations.

## Shared primitives

`src/app/primitives/` holds the low-level pieces that several surfaces draw the
same way, and each has a page in the gallery's Primitives group:

- `StatusDot`: a small circle that carries color only. Pair it with a word. It
  takes a state tone, the workstream hue, or a hollow ring.
- `CountPill`: the count of threads that need you (Needs input plus Blocked) on
  group headers, in the `needsInput` color, compact in the sidebar and roomy on
  Home. Its label reads "3 need you" or "1 needs you", and the **Threads that
  need you** setting controls when it shows.
- `KeyChip`: an outlined key for a shortcut, hidden under a coarse pointer
  except in its inline form.
- `SectionHeading`: the small uppercase heading over a page section.
- `menu.ts`: the surface, item, label, and separator classes of Workstreams' own
  Radix menus, matching BB's menu surface.

Use a primitive instead of repeating its classes. Add one only when a pattern
appears in three or more places with the same look; a pattern that varies by
surface (empty-state messages) stays local.

## Implementation and review

- Use BB theme variables for neutral surfaces and Workstreams variables for
  semantic state. Do not add raw Tailwind palette classes or literal colors in
  `src/app`.
- Keep Workstreams tokens scoped to Workstreams roots and portals. Add or change
  a semantic token only when a stable role needs it; do not add one per
  component.
- Use shared BB components, icons, Markdown, and interaction wrappers. Do not
  recreate a BB primitive for cosmetic reasons.
- Keep current product terms from `README.md` and the UI. A visual distinction
  must not invent a new user-facing state or organization concept.
- Check light and dark themes, a narrow desktop pane, a coarse-pointer phone
  layout, keyboard focus, and reduced motion. Check custom state colors when a
  surface uses them.
- Tests establish structure, semantics, and interaction. Inspect the rendered UI
  in BB or a throwaway BB server before shipping; a passing DOM test does not
  establish visual quality.

Useful source references: `src/app/theme/tokens.css`, `src/domain/colors.ts`,
`src/app/styles.css`, `src/app/layout/index.ts`, `src/app/sidebar/tokens.ts`,
`components/ui/`, `src/app/composer/RecapCard.tsx`,
`src/app/question/question-presentation.tsx`, `src/app/sidebar/Row.tsx`, and
`src/app/page/Page.tsx`.
