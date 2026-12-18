Workstreams is Tom's BB plugin that keeps each open thread's title, goal,
status, workstream, and activity current and derives BB's sidebar sections from
workstreams. The package is the repository root: `src/{app,domain,server}`
(React UI, pure rules shared by both sides, plugin server), `tests/` mirroring
`src/`, `eval/` (paid model evals), `components/ui/` (vendored BB registry
components), `stream-deck/` (optional Stream Deck plugin, its own npm package).
The Stream Deck plugin bundles `src/domain/streamDeck.ts`, the Up Next wire
format that `src/server/streamDeck.ts` serves, so that file imports nothing.

The code and its doc comments are the authority on current behavior; read them
rather than relying on summaries. These product rules are Tom's decisions:
change one only when he asks, never route around it. A thread's workstream
determines its sidebar section: a move in BB's sidebar is recorded and reverted,
and a thread changes workstream only through the user's action, an accepted
suggestion, or the workstream choice after a new request. A group holds
workstreams and never nests; a workstream holds threads, never workstreams, and
a group holds no visible threads. A workstream with visible threads becomes a
group only through a reviewed split that moves every visible thread; historical
archived threads remain on the parent group. Categories organize the current
threads of a workstream, in a group or not, separately from workstream
membership and BB's native sections: create at six threads and discard at three
or fewer. A departure only prunes the arrangement. Every arrival or substantive
work change is checked against the current categories, with no throttle, and the
whole collection is rearranged only when a changed thread fits none, most
categories hold one thread, or the check fails. Automatic changes and observed
outside changes are recorded in Activity, with undo where supported. Invalid
model output never moves a thread or clears a valid workstream. Up Next is the
short ranked list of threads most worth the user's attention, shared by the
sidebar, phone Home, and the next-Up-Next command (`src/domain/upNext.ts`).
`docs/organization.md` details the organizer. User documentation lives in
`README.md` (overview, quick start, core vocabulary), `docs/guide/` (workflow
manual with animated WebP demos in `docs/media/`), and `docs/reference.md`
(settings, CLI, and behavior reference); update whichever of those a
user-visible change or addition affects, and regenerate affected `docs/media/`
demos. In UI copy, questions, and reports, use the terms `README.md` and the app
already use; do not coin new ones. `ISSUES.md` records known limits. When a
feature is retired, delete its code, settings, and tests rather than leaving
compatibility shims. Measure before optimizing analysis: check live traces and
costs, and evaluate prompt or model changes with `eval/` (see `eval/README.md`).
For profiling, benchmarking, or a speedup claim, follow
`.agents/skills/measuring-performance/SKILL.md`; it holds the recipes for Chrome
CDP counters and traces, frame capture, the real-scale fixture, and server pass
and payload benchmarks.

Every attempt that can spend provider money (a model call, an enhanced-response
composition, a debug thread, a waiting check, or a pull request watch wake)
calls `UsageGate.admit` before it is sent and `UsageGate.record` after it ends,
so the usage ledger (`src/server/usage.ts`, `docs/usage.md`) holds every one. A
new spending path joins the allowlist in
`tests/server/usage-instrumentation.test.ts`. A cost the provider did not report
is `null`, never `0`. A refused call (`SpendCapError`) changes no thread state
and counts no retry attempt; work it deferred restarts through
`SpendGuard.onLift`.

An agent tool's input schema is a contract with threads already running: a
thread keeps the tool list it started with, while BB validates each call against
the plugin's current schema. Change a field's name by accepting the old and new
names in the schema, with a test that calls the tool with each; a handler-side
alias alone never runs, because BB rejects the call first.

Before changing UI, agent tools or instructions, or the SDK dependency, read
`.agents/skills/bb-plugin-guidelines/SKILL.md`, installed from
tomdale/bb-plugins by the skills CLI (`skills-lock.json`; refresh with
`npx skills update`). Before adding or changing enhanced response modules,
finding blocks, plan fields, schemas, normalizers, prompts, inline text parsers,
or renderers, read `.agents/skills/enhanced-responses/SKILL.md`. Every
`<Icon name>` must be a name BB's icon registry has: BB draws any other string
as a lightning bolt with no warning. Pick from `VERIFIED_BB_ICONS` in
`tests/app/icons.test.ts`; when none fits, declare an SVG in `package.json`
`bb.branding.experimental_icons`, export its `workstreams/<key>` name from
`src/app/workstream-icon.ts`, and use that. Add a name to the verified list only
after seeing it render in the running app. Whenever you add a UI component or
component variant under `src/app/`, add or update its preview in
`gallery/examples/` (registered in `gallery/examples.tsx`) and verify with
`npm run gallery:build`. Record BB Plugin SDK limits in tomdale/bb-plugins
`docs/bb-sdk-wishlist.md`.

Render every textarea in `src/app/` through `DraftTextarea`
(`src/app/DraftTextarea.tsx`), never a raw `<textarea>`: React rewrites
`defaultValue` on controlled and non-empty `defaultValue` textareas, mutating
the element's `#text` child (`childList`) and triggering Blink style
invalidation and ancestor observers across BB's thread DOM. Keep keystroke
drafts in heavy forms (`QuestionForm`, `PrApprovalForm`, `PrReviewForm`) inside
refs or local child state, committing to parent state only on visible state
flips (empty, edited, counter thresholds), mode or step changes, and submission,
and memoize sibling `Markdown`, `Diff`, and `SourceCode` subtrees. In CSS under
`src/app/`, put `:has()` on the subject or pair it with a specific attribute or
class subject, never a universal or negated child subject (`:has(...) > *`,
`:has(...) > :not(...)`) or an unscoped tag (`section:has(...)`), which makes
Blink invalidate the enclosing thread container on DOM edits.
`tests/app/typing-invariants.test.tsx` (run by `npm run lint`) enforces the
textarea, code-viewer prop, and `:has()` selector rules.

Checks (repository root): `npm ci`, `npm run lint`, `npm run typecheck`,
`npm test`, `npm run build`, `npx prettier --check <changed files>`, then
`scripts/bb-plugin-smoke <checkout>`, which activates the build in a throwaway
BB server. A change under `stream-deck/` or to `src/domain/streamDeck.ts` also
runs, in `stream-deck/`: `npm ci`, `npm run typecheck`, `npm test`,
`npm run build`, `npm run validate`. The canonical checkout
`~/Code/Repos/bb-plugin-workstreams/main` is live (the daily BB app loads the
plugin from it), so work in a Workforest task and follow the
`personal-repo-lifecycle` skill.
