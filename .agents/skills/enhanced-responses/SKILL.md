---
name: enhanced-responses
description: >
  Contract and checklist for building, changing, or reviewing Workstreams
  enhanced response components, schemas, normalizers, prompts, and renderers
  (src/domain/postTurn/, src/server/inference/presentation/,
  src/app/postTurn/DocumentView.tsx). Use before adding or editing any enhanced
  response module, finding block, plan field, or inline text parser.
---

# Enhanced response components

Every enhanced response module renders user-facing text through one shared
pipeline so newlines, inline code, links, thread pills, pull request pills, and
commit hashes behave identically across the document.

## Text-rendering contract

1. In `src/domain/postTurn/document.ts`, declare every prose, title, label,
   summary, description, caption, note, and detail field as `richText` and
   validate it with `text()` or `optional()`. Reserve plain `z.string()` for
   non-prose identifiers, enum tags, raw code or diff strings, file paths,
   URLs, and verbatim button payloads (`replyText`, `plan.replies`).
2. In `src/server/inference/presentation/prompt.ts`, run every `richText`
   field through `parseRichTextWithPrs` (via the local `parse` helper in
   `normalizePresentationOutput`) so `` `code` ``, `[label](path#L1-L2)`,
   `[label](https://...)`, bare PR URLs, and scoped PR mentions parse into
   typed `RichText` spans. Keep verbatim button payloads (`replyText`,
   `plan.replies`) and other plain `z.string()` fields unparsed.
3. In `src/app/postTurn/DocumentView.tsx`, pass every inline `RichText` field
   to `<Rich />` and every block-level prose or detail body to
   `<RichParagraphs />`. Never render user-facing text directly as `{field}`.

Every string rendered through `<Rich />` and `<RichParagraphs />` supports
these behaviors automatically:

- Blank-line paragraphs (`\n\n`): `<RichParagraphs />` splits `RichText` on
  blank lines into separate `<p>` elements with `space-y-2` while preserving
  inline spans and remapping `diffSpanIndices` for file-diff chips.
- Single line breaks (`\n`): `<Literal />` splits on `\r?\n` and renders
  `<br />` between lines so single newlines never collapse into spaces.
- Inline code (`` `code` ``): `<Rich />` renders `<code>` spans, upgrading
  exact `@thread:<id>`, scoped PR mentions, and 7+ lowercase hex commit hashes
  to their interactive chips.
- Thread references: `@thread:<id>` renders as `<ThreadChip />`, a clickable
  pill wired to `interactions.thread`.
- Pull request references: canonical PR links and recognized `owner/repo#N`
  mentions render as `<PullRequestRefChip />`, a clickable pill wired to
  `interactions.pr`.
- Commit hashes: `<Literal />` renders 7+ lowercase hex commit hashes as
  `<CommitHash />`, and `src/domain/postTurn/fileDiffs.ts` extracts them so
  `PostTurnDocuments` can attach commit disclosures.
- File and web links: `[label](path#L1-L2)`, `[label](https://...)`, and bare
  HTTP(S) URLs render through `<InlineFileLink />` and `<InlineUrlLink />`.

## Custom format parsers and explicit exceptions

- Slack and GitHub renderers (`src/domain/postTurn/slackMrkdwn.ts`,
  `src/domain/postTurn/githubMarkdown.ts`, `SlackInlineNodes`,
  `GitHubInlineNodes`): keep `@mention` patterns from consuming `@thread:<id>`,
  render text nodes through `<Literal />`, and render inline code nodes through
  `<InlineCodeOrToken />` so thread pills, PR pills, and commit hashes work
  inside Slack messages and pull request bodies.
- Quote excerpts (`format: "quote"`): paragraphs use `whitespace-pre-wrap` with
  `<Rich text={paragraph} preserveNewlines />` so line breaks display visually
  while `textContent` and browser selection keep literal `\n` characters.
- SVG diagrams (`FlowModule`): SVG `<text>` cannot host HTML elements, so
  `layoutFlowSvg` strips markup with `plainText()` while the compact HTML
  fallback renders full `<Rich />` nodes.
- Interactive `<button>` labels (`PlanReplyText`, appendix tabs): HTML
  accessibility forbids nested interactive elements inside `<button>`, so
  button labels render inline code spans only and omit clickable links or chips.

## Structure inside collapsed and expanded surfaces

- Write resting headlines, finding `summary`, and finding `glance` in plain
  English with zero raw code spans or `file:line` paths; put exact symbols and
  paths inside expanded disclosures and `sources`.
- Keep expanded disclosures structured so they do not collapse into prose
  walls: hold `detail` to 1–2 concise sentences
  (`ENHANCED_RESPONSE_TARGETS.findingDetail`) and place lists of affected
  surfaces, causal traces, and related-ticket comparisons in titled `blocks`
  (`list`, `rows`, `paragraph`, `excerpt`). Untitled `list` or `paragraph`
  continuation blocks directly following `detail` omit the top hairline divider
  so they read as part of that section.
- Declare discriminated block unions in
  `src/server/inference/presentation/prompt.ts` as `anyOf` variants so each
  variant requires only its own fields; flat multi-purpose objects with
  unrelated required fields deter models from emitting structured blocks.
  Confirm schema compilation against OpenAI and Anthropic strict
  structured-output compilers when changing `OUTPUT_SCHEMA`.

## Touchpoint checklist for any module or field change

Update every layer that walks enhanced response documents:

1. `src/domain/postTurn/document.ts`: Zod schema, `ENHANCED_RESPONSE_LIMITS`,
   `validateDocument`, and `documentText`.
2. `src/domain/postTurn/speechText.ts`: Read Aloud serializer (`richSpeech`).
3. `src/domain/postTurn/documentPullRequests.ts`: PR reference extractor
   (`addRichText`).
4. `src/domain/postTurn/fileDiffs.ts`: commit SHA and commit-ref extractors
   (`visitRichTextShas`, `visitRichTextCommitRefs`).
5. `src/server/inference/presentation/prompt.ts`: `ENHANCED_RESPONSE_TARGETS`
   (every key must exist in `ENHANCED_RESPONSE_LIMITS`),
   `PRESENTATION_SYSTEM_PROMPT`, `OUTPUT_SCHEMA`, and
   `normalizePresentationOutput`.
6. `src/app/postTurn/DocumentView.tsx` and `src/app/styles.css`: renderer,
   `data-doc-*` attributes, and narrow/phone container-query stacking rules.
7. `gallery/examples/enhanced-responses.tsx`: add a representative fixture and
   verify it in wide, narrow, and phone modes.
8. Tests: add coverage to `tests/domain/postTurn-document.test.ts`,
   `tests/domain/postTurn-inline-markdown.test.ts`,
   `tests/app/post-turn-documents.test.tsx`, and
   `tests/app/enhanced-response-invariants.test.tsx` (enforced by
   `npm run lint`).
