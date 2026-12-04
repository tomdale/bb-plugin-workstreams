# Workstreams design system

Workstreams draws inside BB. BB supplies the visual foundation; Workstreams adds
the visual language for work identity, attention, reported state, and structured
information. A Workstreams surface should look native to BB before its own
semantic cues appear.

This guide records the design contract for new and revised UI.
`src/app/theme/tokens.css`, the vendored BB components, and current component
code are the source for exact values and behavior. The reply-component section
describes how `src/app/reply/` draws each component of a structured reply, which
BB shows only with the tomdale/bb fork and the **Structured replies** setting
on.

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

State colors use the six configurable tokens in `src/domain/colors.ts` and
`src/app/theme/tokens.css`:

| Token        | Setting label | Meaning                                       | Typical use                                                                 |
| ------------ | ------------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| `complete`   | Complete      | Work reported complete                        | Complete dots, complete recaps, passed checks, done stages                  |
| `review`     | Review        | Work ready for review                         | Ready for review dots and review recaps                                     |
| `waiting`    | Waiting       | The agent waits on an external task           | Waiting recaps, running subagents, pending stages                           |
| `needsInput` | Needs input   | The person has a decision or response to make | Needs input dots, Blocked marks and recaps, Up Next, question cards, counts |
| `failed`     | Failed        | A failed or invalid operation                 | Failed marks, errors, failing reply panels                                  |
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
sidebar section headings (RECENTS, WORKSTREAMS, DORMANT, ARCHIVED, SNOOZED) are
uppercase. Use monospace for code, paths when they need code treatment, and
compact identifiers such as commit hashes—not for ordinary metadata.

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

The queue is the primary Workstreams page. Activity, Organize, and Overview are
secondary views, and with the debug UI on the ⋯ menu adds Model traces and
Gallery. Each secondary view has a clear Back affordance, a constrained reading
width, and compact typography. Settings use BB registry controls and group
related rows in neutral bordered surfaces. A preview shows the result of a
choice in context. Keep its controls in the same vocabulary as the rest of BB.

## Reply component vocabulary

Reply components express different kinds of information. Their presentation
makes those differences visible while keeping the reply part of BB's message
timeline. `PlainBody` draws each component with its own body and shared Markdown
and text behavior, and adds structure where the component's data calls for it.

A component whose data is a list of parallel rows draws in the shared reply
panel (`src/app/reply/Panel.tsx`): checks, delivery, sequence, comparison,
change, table, references, review, actions, and a supporting group. The panel is
the recessed, bordered frame subagent deliveries use, with a header for the
title, scope, and any totals. When a panel holds a failed or blocked row, its
border, header strip, and title take the `failed` tone; other panels stay
neutral. A component with one subject (context, recommendation, details) draws
its label and no frame, and prose is never framed. Inside a supporting group,
children draw their rows flush, with no panel of their own.

The reply accent is the thread's workstream color (`ws-reply-accent`), muted
when the thread has no workstream. It marks reply labels as part of the thread's
workstream, never as a work state.

- **Context:** A compact orientation line: the `topic` field as a small semibold
  label in the reply accent, the way the sticky goal header shows its workstream
  above the goal, with the reported location muted beneath it. Any background
  follows as ordinary prose.
- **Text:** Ordinary Markdown prose, unboxed. Preserve the author's paragraphs,
  lists, and inline formatting.
- **Sequence:** Recap card steps in order, in the panel: each step number sits
  in the mark column as a small muted tabular figure, sized and placed like a
  stroked mark, with a thin rail joining the numbers in order. The step title
  comes first, with any detail muted beneath it. An attention step shows the
  word Attention beside its title in the reply accent, never a state color.
- **Comparison:** Each option reads in one order: its name, the summary, any
  qualification, then any detail, muted and smaller. Options sit in columns only
  when all of them fit in one row at about 13rem each (two, three, or four
  options); otherwise, and always for five or more, they stack. In columns every
  field shares a row across the options, so summaries, qualifications, and
  details start at the same height. A hairline rule sits above each option; the
  recommended option's rule is heavier and in the reply accent, and a small
  accent "Recommended" label sits beside its name, so the recommendation never
  rests on color alone.
- **Change:** Recap card rows in the panel: Before, After, Unchanged, and
  Limitation each take a small label in the card's label gutter beside the
  value, stacked above it when narrow. The gutter is at least the card's 3.25rem
  and widens to fit the longest label so every value starts at the same edge.
  Labels take the reply accent.
- **Checks:** The panel header shows the title, the scope, and the reported
  totals at its right edge; a zero total is muted. Each check is a row with a
  stroked status mark, the name, any detail muted beneath it, any evidence, and
  the status word at the right edge, so one scan down that column finds every
  failure. Passed is a check, failed a cross, skipped a dash, blocked a struck
  circle, and untested a dashed ring. A failed row takes the `failed` surface
  tint, a blocked row the `needsInput` tint, and both set the name in medium
  weight.
- **Delivery:** The stages in order in the panel, each with a stroked status
  mark, the name, any detail and evidence beneath it, and the status word at the
  right edge, with a thin rail joining the marks in order. Done is a check,
  pending a ring, blocked a struck circle, and not started and unknown a dashed
  ring. A blocked stage takes the `needsInput` tint. Do not imply that a
  reported stage was independently verified.
- **Recommendation:** The choice leads in semibold text. The reason and any
  qualification follow as recap card rows, labeled "Reason" and "Qualification"
  in the card's label gutter beside each value and stacked above it when narrow.
  Labels take the reply accent, like Change; do not borrow `review` or
  `complete` color to make advice appear like a work state.
- **Details:** The title as a component heading, then the body as ordinary
  Markdown at full contrast, unboxed and never collapsed, because the answer or
  essential caveats may land there. A `Details` heading in prose renders the
  same way.
- **Table:** Column headers and Markdown cells in the panel, with fine row
  rules. Scope states units or conditions above it. A wide table scrolls within
  its own keyboard-focusable region; its cells and long references wrap. An
  empty table keeps its headers and says "No rows".
- **References:** A complete list in the panel, with native file previews, line
  ranges, web links, thread links, and supporting Markdown, drawn the same way
  as the links under a check. Keep the supplied revision and each reference's
  purpose; do not replace a pinned link with current main. Long lists remain
  complete in the reply body.
- **Review:** The sequence's ordered marks and rail in the panel, with explicit
  Requires and Expected rows beneath each instruction. Scope gives the review
  environment or version. All steps remain visible; these instructions have no
  pass/fail toggles.
- **Actions:** Rows in the panel, separated by fine rules. The title leads, with
  a "Recommended" label in the reply accent when the action is recommended,
  followed by the detail and labeled Owner, When, Permission, and Request rows
  when supplied. The Request row shows the exact message before its controls so
  the user can inspect it. **Add to message** appends the message to the end of
  the matching thread's draft and focuses the composer, and never submits;
  **Copy** copies the message and then reads Copied. Both controls describe
  themselves through the action's title. Without a matching thread composer, Add
  to message is disabled and Copy is still available. A failure prints "Couldn't
  add it to your message" or "Couldn't copy it" in the `failed` text color. A
  row without a message has no controls. All supplied actions remain visible;
  the recap card's limit of three Next actions does not apply to the reply body.
- **Group:** Peers share one row in equal columns when the message column fits
  every peer at its minimum width, and otherwise each takes the full width; they
  never wrap into a ragged second row. Peers get no frame. A supporting group
  draws one panel: the first child, the point the rest qualify, and beneath it
  the other children, indented under one thin rule in the reply accent. A child
  that is a list of components stays together in one cell.

A reply headline is the answer's first reading stop. Keep component headings
below it. Make evidence, status, qualifications, and recommendation easy to
scan, but do not let decoration imply truth, test results, or delivery that the
report does not claim.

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
surface (the reply accent chips, empty-state messages) stays local.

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
