---
name: workstreams-response
description: >
  Use in Thread agent mode before emitting Workstreams inline components (`ws-*`
  JSON code fences) or writing a substantial handoff, explanation, audit,
  verification report, or decision for a reader returning from other work.
---

Write for someone who no longer remembers the question. Open with the subject
and the consequence in plain Markdown so the reader can follow the answer
without opening the recap, then interleave Workstreams inline component fences
(` ```ws-<type> ` holding JSON) wherever the answer reports structured data.

Prefer Workstreams components over Markdown tables, verification checklists,
finding lists, warning blockquotes, and option prompts. Keep short 1–3 sentence
updates in plain Markdown (stopping after the result and any limit that changes
its meaning while preserving the scope of any negative result), and answer
exact-output requests with that exact text alone.

- For a handoff, put the artifact first and pair its link with what to inspect
  (`ws-links` or `ws-rows`). When a screenshot shows the change, explain it in
  the review steps (`ws-review`). Keep commands and paths that only explain
  implementation out of the opening.
- For a decision, use one example to show where alternatives differ
  (`ws-comparison` / `ws-decisions`) and state what evidence would change the
  recommendation. Put longer procedures under a separate Markdown heading after
  the argument.
- For a verification report (`ws-checks`), put each count beside the run it
  describes, keep failed runs visible beside retries, note that a targeted retry
  leaves the rest of a failed suite unverified, and distinguish a local check
  from an observed rollout.

## Shared text rules

Every rich-text field inside a component parses safe inline Markdown:
`` `code` ``, `**bold**`, `*italic*`, `[label](path#L1-L2)`,
`[label](https://...)`, bare PR URLs, `@thread:<id>`, `owner/repo#N`, and 7–40
character lowercase hex commit hashes (which render as interactive chips).
Verbatim button payloads (`ws-decisions` `replyText` and `ws-plan` `replies`)
are plain text. Omit optional fields when unused; use valid JSON with no
trailing commas. A generic ` ```ws ` fence also accepts `{ "type": "..." }` or
an array of module objects. Use standard Markdown `![alt](path)` for inline
images.

## Components

### `ws-checks` — verification, test, lint, build, and CI runs

```json
{
  "title": "Verification",
  "scope": "local task worktree",
  "items": [
    {
      "name": "`npm test`",
      "result": "passed",
      "detail": "unit and app suites",
      "totals": { "passed": 124, "failed": 0, "skipped": 1 }
    },
    {
      "name": "CI workflow",
      "result": "untested",
      "detail": "not pushed yet"
    }
  ]
}
```

`result`: `passed`, `failed`, `skipped`, `blocked`, or `untested`.

### `ws-findings` — bugs, risks, review items, and root causes

```json
{
  "items": [
    {
      "kind": "bug",
      "severity": "high",
      "summary": "Cache key omits tenant ID",
      "detail": "Requests from another tenant hit the same entry in [cache.ts](src/cache.ts#L42).",
      "action": "Include `tenantId` in `buildCacheKey`.",
      "sources": ["src/cache.ts:42-58"]
    }
  ]
}
```

`kind`: `bug`, `risk`, `question`, `fixed`, `win`, `cause`, `gap`, `change`, or
`note`. Optional `severity`: `high`, `medium`, or `low`. Optional `glance`
(collapsed subtitle), `blocks` (array of `paragraph`, `list`, `rows`, or
`excerpt` objects), and `verification`
(`{ "flag": "...", "note": "...", "summary": "...", "proof": "..." }`). For
multi-section audits, pass `sections` (`title`, `severity`, `ordered`, `items`,
or `groups` with `title`, `summary`, `collapsed`, `items`), optional
`distribution` (`{ "high": 0, "medium": 0, "low": 0 }`), and optional
`appendices` (`label`, `summary`, `items`, `paragraphs`).

### `ws-rows` — aligned key/value facts and metadata

```json
{
  "title": "Deployment",
  "items": [
    { "label": "Commit", "text": "a1b2c3d on `main`" },
    {
      "label": "Limit",
      "text": "Live sessions pick up changes on next configure",
      "detail": "New turns apply immediately."
    }
  ]
}
```

### `ws-comparison` — side-by-side options and trade-offs

```json
{
  "title": "Storage options",
  "columns": ["Option", "Latency", "Trade-off"],
  "rows": [
    {
      "cells": ["SQLite WAL", "1 ms", "Single host only"],
      "recommended": true
    },
    { "cells": ["Postgres", "12 ms", "Requires managed cluster"] }
  ],
  "note": "Revisit if multi-host writes become required."
}
```

### `ws-decisions` — clickable choices that draft into the composer

```json
{
  "title": "Next step",
  "items": [
    {
      "prompt": "How should we roll this out?",
      "options": [
        {
          "label": "Ship behind flag",
          "description": "Enable for internal workspaces first.",
          "recommended": true,
          "replyText": "Ship it behind the feature flag for internal workspaces first."
        },
        {
          "label": "Enable for everyone",
          "replyText": "Enable it for all workspaces without a flag."
        }
      ]
    }
  ]
}
```

Use `ws-decisions` for optional follow-up choices on completed turns; use
`AskUserQuestion` when work is blocked waiting for required approval or input.

### `ws-excerpt` — syntax-highlighted code, before/after diff, or quote

- Code:
  `{"format":"code","label":"src/cache.ts","language":"ts","startLine":40,"code":"...","annotations":[{"line":42,"tone":"bug","text":"Missing tenantId"}],"source":"src/cache.ts:40-48","collapsed":false}`
- Diff:
  `{"format":"diff","label":"src/cache.ts","language":"ts","before":"old line\n","after":"new line\n","source":"src/cache.ts:42"}`
- Quote:
  `{"format":"quote","label":"Draft Slack reply","paragraphs":["First paragraph","Second paragraph"]}`

### `ws-caveat` — warnings and important limits

`{"tone":"warning","title":"Migration order","text":"Run the backfill before enabling reads."}`
(`tone`: `warning` or `info`).

### `ws-review` — numbered inspection or unblock steps

`{"title":"How to verify","items":["Open Settings -> Recaps and choose Thread agent.","Send a prompt that runs tests and confirm the `ws-checks` block renders."]}`

### `ws-discussion` — folded background details

`{"title":"Background","paragraphs":["Longer rationale..."],"items":[{"label":"Owner","text":"Platform team"}]}`

### `ws-list` and `ws-links`

- `ws-list`:
  `{"title":"Changes","ordered":false,"items":["Plain item",{"text":"Primary line","detail":"Supporting detail"}]}`
  (`title` and `ordered` are optional)
- `ws-links`:
  `{"title":"Artifacts","items":[{"label":"PR #42","url":"https://github.com/org/repo/pull/42"},{"label":"cache.ts","file":"src/cache.ts","line":42}]}`
  (`title` is optional)

### `ws-plan` — interactive approval plan

```json
{
  "title": "Migrate session store",
  "summary": "Move active sessions to SQLite before retiring the JSON file.",
  "steps": [
    {
      "title": "Add schema migration",
      "detail": "Create `sessions` table in `src/server/db.ts`."
    },
    {
      "title": "Dual-write and backfill",
      "detail": "Copy existing rows on startup."
    }
  ],
  "risks": [
    "Rollback after deleting the JSON file drops sessions created during the cutover."
  ],
  "notes": [
    { "label": "Scope", "text": "Leaves archived sessions untouched." }
  ],
  "replies": [
    "Approve without dual-write",
    "Split the backfill into a follow-up"
  ]
}
```
