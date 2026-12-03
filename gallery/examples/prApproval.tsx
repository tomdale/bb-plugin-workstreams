import { useState } from "react";
import { Button } from "../../components/ui/button";
import { PrApprovalForm } from "../../src/app/prApproval/PrApprovalForm";
import { PrApprovalHistoryCard } from "../../src/app/prApproval/PrApprovalHistory";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";
import type {
  PrApprovalDraft,
  PrApprovalResponse,
} from "../../src/server/prApproval/contracts";
import type { PrApprovalHistory } from "../../src/server/prApproval/history";
import {
  GalleryControls,
  GalleryNotes,
  LiveExample,
  Variant,
  Variants,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const singlePr: PrApprovalDraft = {
  id: "pr0",
  action: "create",
  repository: "tomdale/bb-plugin-workstreams",
  head: "tomdale/pr-review-card",
  base: "main",
  title: "Add dedicated pull request approval card",
  draft: false,
  pushed: true,
  stats: { filesChanged: 6, additions: 412, deletions: 28, totalCommits: 3 },
  commits: [
    {
      sha: "8b17f04",
      subject:
        "feat(pr-approval): add RequestPullRequestApproval tool and card",
    },
    {
      sha: "e682bdc",
      subject: "fix(pr-approval): keep review card below sticky header",
    },
    {
      sha: "e90637a",
      subject: "feat(pr-approval): add stack rail, diffs, and expand dialog",
    },
  ],
  files: [
    {
      path: "src/server/prApproval/contracts.ts",
      additions: 148,
      deletions: 0,
      status: "added",
    },
    {
      path: "src/app/prApproval/PrApprovalForm.tsx",
      additions: 196,
      deletions: 14,
      status: "modified",
    },
    {
      path: "src/app/prApproval/PrDiffView.tsx",
      additions: 68,
      deletions: 14,
      status: "added",
    },
  ],
  body: `Replaces generic \`AskUserQuestion\` artifacts with a pull request review card built for approving GitHub PRs before publishing.

## What changed

- Added \`RequestPullRequestApproval\` tool for single PRs, updates, and multi-PR stacks
- Inline title editing, Preview/Edit Markdown body toggle, and Ready/Draft switch directly in the card
- Inline Request changes box with file and image attachments

## Verification

- \`npm run typecheck\` and \`npm test\` pass
- Verified light, dark, and narrow layouts in the gallery and running BB app`,
};

const draftPr: PrApprovalDraft = {
  id: "pr0",
  action: "create",
  repository: "tomdale/bb-plugin-workstreams",
  head: "tomdale/sidebar-scroll-window",
  base: "main",
  title: "Virtualize long workstream groups in the sidebar",
  draft: true,
  pushed: false,
  stats: { filesChanged: 4, additions: 185, deletions: 42, totalCommits: 2 },
  commits: [
    { sha: "4a19d2b", subject: "wip(sidebar): add row window calculator" },
    {
      sha: "7c02f1e",
      subject: "wip(sidebar): wire virtualized list container",
    },
  ],
  body: `Work-in-progress virtualization for workstreams holding more than 40 open threads.

## Still to check

- Keyboard navigation across collapsed categories
- Drag-and-drop autoscroll near the top edge`,
};

const updatePr: PrApprovalDraft = {
  id: "pr0",
  action: "update",
  repository: "tomdale/bb-plugin-workstreams",
  head: "tomdale/recap-card-timing",
  base: "main",
  number: 184,
  url: "https://github.com/tomdale/bb-plugin-workstreams/pull/184",
  draft: false,
  title: "Settle thread headings immediately on detached open",
  body: `Updated the summary after adding the regression test for mid-scroll thread opens.

- Skips the reveal transition when BB restores a detached scroll position
- Adds a browser test covering scroll-restored threads`,
  existing: {
    title: "Fix heading transition on thread switch",
    draft: true,
    body: `Fixes a visual glitch when switching threads.

- Skips the reveal transition when BB restores a detached scroll position`,
  },
};

const emptyBodyPr: PrApprovalDraft = {
  id: "pr0",
  action: "create",
  repository: "tomdale/toolbelt",
  head: "tomdale/bump-prettier",
  base: "main",
  title: "Bump prettier to 3.9.6",
  draft: false,
  body: "",
};

const stackedPrs: readonly PrApprovalDraft[] = [
  {
    id: "pr0",
    action: "create",
    repository: "tomdale/bb-plugin-workstreams",
    head: "tomdale/pr-approval-contracts",
    base: "main",
    title: "Add pull request approval contracts and tool registration",
    draft: false,
    body: `First PR in a two-part stack.

- Adds \`RequestPullRequestApproval\` schemas, payload translation, and durable storage support in \`QuestionStore\`
- Keeps existing \`AskUserQuestion\` records and RPC shapes unchanged`,
  },
  {
    id: "pr1",
    action: "create",
    repository: "tomdale/bb-plugin-workstreams",
    head: "tomdale/pr-approval-ui",
    base: "tomdale/pr-approval-contracts",
    title: "Render dedicated pull request approval card and history",
    draft: false,
    body: `Second PR in the stack, stacked on \`tomdale/pr-approval-contracts\`.

- Adds \`PrApprovalForm\`, \`PrApprovalInteraction\`, and \`PrApprovalHistoryCard\`
- Wires Queue and composer anchor support for pending and recovered PR reviews`,
  },
];

function historySample(
  kind: "approved" | "edited" | "changes" | "dismissed",
): PrApprovalHistory {
  const basePayload = {
    kind: "pull-request-approval" as const,
    pullRequests: [singlePr],
  };
  if (kind === "dismissed") {
    return {
      kind: "pull-request-approval",
      id: "gallery-pr-dismissed",
      at: null,
      status: "dismissed",
      payload: basePayload,
      result: null,
    };
  }
  if (kind === "changes") {
    return {
      kind: "pull-request-approval",
      id: "gallery-pr-changes",
      at: null,
      status: "answered",
      payload: basePayload,
      result: {
        kind: "pull-request-approval",
        decision: "changes_requested",
        edited: false,
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: singlePr.repository,
            head: singlePr.head,
            base: singlePr.base,
            title: singlePr.title,
            body: singlePr.body,
            draft: false,
          },
        ],
        feedback:
          "Split the Verification section to note which tests ran in jsdom versus the live app.",
        instruction: "Changes requested.",
      },
    };
  }
  if (kind === "edited") {
    return {
      kind: "pull-request-approval",
      id: "gallery-pr-edited",
      at: null,
      status: "answered",
      payload: basePayload,
      result: {
        kind: "pull-request-approval",
        decision: "approved",
        edited: true,
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: singlePr.repository,
            head: singlePr.head,
            base: singlePr.base,
            title: "Add purpose-built pull request approval card",
            body: `${singlePr.body}\n- Verified stack rail and diff views`,
            draft: true,
            editedFields: ["title", "body", "draft"],
            original: {
              title: singlePr.title,
              body: singlePr.body,
              draft: false,
            },
          },
        ],
        instruction: "Approved with user edits.",
      },
    };
  }
  return {
    kind: "pull-request-approval",
    id: "gallery-pr-approved",
    at: null,
    status: "answered",
    payload: basePayload,
    result: {
      kind: "pull-request-approval",
      decision: "approved",
      edited: false,
      pullRequests: [
        {
          id: "pr0",
          action: "create",
          repository: singlePr.repository,
          head: singlePr.head,
          base: singlePr.base,
          title: singlePr.title,
          body: singlePr.body,
          draft: false,
        },
      ],
      instruction: "Approved as shown.",
    },
  };
}

function PrApprovalExample() {
  const [reset, setReset] = useState(0);
  const [result, setResult] = useState<string | null>(null);
  const handleSubmit = (response: PrApprovalResponse) => {
    const summary =
      response.decision === "approved"
        ? `Approved ${response.pullRequests.map((pr) => pr.title).join(", ")}`
        : `Requested changes: ${response.feedback ?? "(attachments)"}`;
    setResult(summary);
  };
  return (
    <div className="space-y-5">
      <GalleryControls label="Pull request review">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setReset(reset + 1);
            setResult("Form reset");
          }}
        >
          Reset form
        </Button>
      </GalleryControls>
      <LiveExample
        name="PrApprovalForm"
        sources={["src/app/prApproval/PrApprovalForm.tsx"]}
      >
        <Variants>
          <Variant label="New pull request (ready)" wide>
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`single-${reset}`}
                pullRequests={[singlePr]}
                disabled={false}
                cancelDisabled={false}
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
          <Variant label="New pull request (draft)" wide>
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`draft-${reset}`}
                pullRequests={[draftPr]}
                disabled={false}
                cancelDisabled={false}
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
          <Variant label="Update existing PR" wide>
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`update-${reset}`}
                pullRequests={[updatePr]}
                disabled={false}
                cancelDisabled={false}
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
          <Variant label="Stacked pull requests" wide>
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`stack-${reset}`}
                pullRequests={stackedPrs}
                summary="Two-PR stack in base-to-tip order. Both branches are pushed and ready."
                disabled={false}
                cancelDisabled={false}
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
          <Variant label="Empty description">
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`empty-${reset}`}
                pullRequests={[emptyBodyPr]}
                disabled={false}
                cancelDisabled={false}
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
          <Variant label="Submit error">
            <div className={QUESTION_CARD_CLASS}>
              <PrApprovalForm
                key={`error-${reset}`}
                pullRequests={[singlePr]}
                disabled={false}
                cancelDisabled={false}
                error="Couldn't submit your review. Try again."
                onSubmit={handleSubmit}
                onCancel={() => setResult("Dismissed")}
              />
            </div>
          </Variant>
        </Variants>
      </LiveExample>
      <LiveExample
        name="PrApprovalHistoryCard"
        sources={["src/app/prApproval/PrApprovalHistory.tsx"]}
      >
        <Variants>
          <Variant label="Approved">
            <PrApprovalHistoryCard record={historySample("approved")} />
          </Variant>
          <Variant label="Approved with edits">
            <PrApprovalHistoryCard record={historySample("edited")} />
          </Variant>
          <Variant label="Changes requested">
            <PrApprovalHistoryCard record={historySample("changes")} />
          </Variant>
          <Variant label="Dismissed">
            <PrApprovalHistoryCard record={historySample("dismissed")} />
          </Variant>
        </Variants>
      </LiveExample>
      {result ? (
        <GalleryNotes>
          <p role="status">{result}</p>
        </GalleryNotes>
      ) : null}
    </div>
  );
}

export const prApprovalExample: GalleryExample = {
  id: "pr-approval",
  title: "Pull request review",
  group: "Components",
  description:
    "Dedicated pull request review and approval card for single PRs, updates, and stacks.",
  source: `import { PrApprovalForm } from "../../src/app/prApproval/PrApprovalForm";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";

<div className={QUESTION_CARD_CLASS}>
  <PrApprovalForm
    pullRequests={[${JSON.stringify(singlePr, null, 2)}]}
    disabled={false}
    cancelDisabled={false}
    onSubmit={submit}
    onCancel={dismiss}
  />
</div>`,
  render: () => <PrApprovalExample />,
};
