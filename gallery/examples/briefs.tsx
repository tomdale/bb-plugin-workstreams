import { DocumentView } from "../../src/app/postTurn/DocumentView";
import type { BriefDocument } from "../../src/domain/postTurn/document";
import { LiveExample, Variant, Variants } from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const COPY = { label: "Copy", icon: null };

const channelThreadBrief: BriefDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "review",
    headline:
      "Webhook relay PR patches one route and leaves the shared proxy exposed",
  },
  lead: "The pull request strips bypass cookies on the webhook handler, while the catch-all proxy route still calls the unmodified helper.",
  leadPoints: [
    "PR 482 wraps the shared proxy helper inside the webhook route only.",
    "A separate catch-all route passes caller headers and query parameters straight through the same helper.",
    "A Slack reply asking to move stripping into the shared helper is drafted and ready for review.",
  ],
  modules: [
    {
      type: "slack",
      channel: "#security-triage",
      channelKind: "channel",
      isThread: true,
      url: "https://example.slack.com/archives/C01234567/p1796409616000100",
      selfHandles: ["alex"],
      messages: [
        {
          author: "Release Bot",
          bot: true,
          timestamp: "Dec 4, 1:40 PM",
          url: "https://example.slack.com/archives/C01234567/p1796409616000100",
          text: "CI green and marked ready for review on PR #482; assigned @alex",
        },
      ],
    },
    {
      type: "findings",
      title: "Blocking exposure",
      items: [
        {
          kind: "bug",
          summary:
            "The catch-all proxy route still forwards caller bypass headers and returns upstream cookies.",
          glance:
            "Caller headers and query strings pass through the shared proxy helper unchanged.",
          detail: [
            { code: "src/routes/proxy.ts" },
            " calls ",
            { code: "forwardRequest" },
            " without stripping ",
            { code: "x-bypass-cookie" },
            " or response ",
            { code: "Set-Cookie" },
            " headers.",
          ],
          action: [
            "Move header and cookie stripping into ",
            { code: "forwardRequest" },
            " so every caller is covered.",
          ],
        },
        {
          kind: "win",
          summary: "Webhook route strips bypass cookies before proxying.",
          glance:
            "Targeted unit tests pass for signed and unsigned webhook calls.",
        },
        {
          kind: "risk",
          summary: "Downstream callers may still rely on forwarded cookies.",
          glance: "Audit internal proxy consumers before rolling out.",
        },
        {
          kind: "note",
          summary: "Draft Slack reply is ready to post in the triage thread.",
          glance: "No code changes were pushed to the branch yet.",
        },
      ],
    },
  ],
};

const multiMessageDmBrief: BriefDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "complete",
    headline: "Identified why mention routing falls back to the support bot",
  },
  lead: "The workspace alias table maps the short handle to the older support integration before checking the engineering bot.",
  modules: [
    {
      type: "slack",
      channel: "Direct message",
      channelKind: "dm",
      url: "https://example.slack.com/archives/D09876543/p1796408985000200",
      selfHandles: ["alex"],
      messages: [
        {
          author: "Jordan Park",
          timestamp: "Dec 4, 1:29 PM",
          url: "https://example.slack.com/archives/D09876543/p1796408985000200",
          text: "Hey @alex, quick question about routing in #eng-tools :eyes:\n> Mentioning @bot in a thread triggered the support integration instead of the code reviewer.",
        },
        {
          author: "Jordan Park",
          timestamp: "Dec 4, 1:30 PM",
          url: "https://example.slack.com/archives/D09876543/p1796409040000300",
          text: "Here is the config line I saw in `mention-router.ts` and the trace link: [routing log](https://example.com/traces/42)",
        },
        {
          author: "Maya Chen",
          timestamp: "Dec 4, 1:32 PM",
          url: "https://example.slack.com/archives/D09876543/p1796409120000400",
          text: "Confirmed the same behavior on *staging* when tagging @alex and @jordan with `fallback=true` :custom-parrot:",
        },
      ],
    },
  ],
};

const privateChannelBrief: BriefDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "review",
    headline: "Scoped the feature flag audit to three remaining views",
  },
  lead: "Only three components still read the legacy preview flag after last month's cleanup.",
  modules: [
    {
      type: "slack",
      channel: "#release-ops",
      channelKind: "private_channel",
      url: "https://example.slack.com/archives/G01122334/p1796406495000500",
      selfHandles: ["alex"],
      messages: [
        {
          author: "Samira Patel",
          timestamp: "Dec 4, 12:48 PM",
          url: "https://example.slack.com/archives/G01122334/p1796406495000500",
          text: "@alex @devon do you know if `legacy-preview-ui` is still referenced anywhere before we delete the flag?",
        },
      ],
    },
  ],
};

const multiModuleBrief: BriefDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "complete",
    headline:
      "Migrated session cache invalidation to publish on commit instead of request end",
  },
  lead: "Invalidation now runs inside the post-commit hook so concurrent readers never observe pre-commit snapshots.",
  leadPoints: [
    "Moved cache eviction into the transaction commit callback in src/session/store.ts.",
    "Added a regression test covering overlapping write and read calls under load.",
  ],
  modules: [
    {
      type: "rows",
      title: "Summary",
      items: [
        { label: "Changed", text: "src/session/store.ts and 2 test files" },
        { label: "Rollout", text: "Safe to deploy without schema migration" },
      ],
    },
    {
      type: "comparison",
      title: "Invalidation timing",
      columns: ["Approach", "Stale window", "Write latency"],
      rows: [
        { cells: ["Request-end hook", "Up to 40 ms", "0.2 ms"] },
        {
          cells: ["Post-commit hook", "0 ms", "0.3 ms"],
          recommended: true,
        },
      ],
    },
    {
      type: "review",
      items: [
        "Open a session across two tabs and update profile preferences.",
        "Confirm the second tab reflects the change on its next fetch.",
      ],
    },
    {
      type: "discussion",
      title: "Why post-commit avoids double eviction",
      paragraphs: [
        "Evicting on request end ran even when a rolled-back transaction left the database unchanged, causing unnecessary cold reads.",
      ],
    },
  ],
  artifacts: [
    { label: "src/session/store.ts", file: "src/session/store.ts", line: 42 },
    { label: "PR #512", url: "https://github.com/acme/app/pull/512" },
  ],
};

function TurnBriefExample() {
  return (
    <div className="space-y-8">
      <LiveExample
        name="Turn briefs with workstream accents"
        sources={[
          "src/app/postTurn/DocumentView.tsx",
          "src/app/styles.css",
          "src/app/theme/tokens.css",
        ]}
      >
        <Variants minWidth="100%">
          <Variant label="Multi-module brief (amber workstream)">
            <div className="max-w-[700px]">
              <DocumentView
                document={multiModuleBrief}
                workstream={{
                  name: "Core Storage",
                  color: { hue: 47, level: 0 },
                }}
                showVerdict
                copy={COPY}
              />
            </div>
          </Variant>
          <Variant label="Channel thread from bot (violet workstream)">
            <div className="max-w-[700px]">
              <DocumentView
                document={channelThreadBrief}
                workstream={{ name: "Security", color: { hue: 295, level: 0 } }}
                copy={COPY}
              />
            </div>
          </Variant>
          <Variant label="Multi-message direct message (teal workstream)">
            <div className="max-w-[700px]">
              <DocumentView
                document={multiMessageDmBrief}
                workstream={{ name: "Platform", color: { hue: 175, level: 0 } }}
                copy={COPY}
              />
            </div>
          </Variant>
          <Variant label="Private channel, narrow width (no workstream color)">
            <div className="max-w-[360px]">
              <DocumentView
                document={privateChannelBrief}
                workstream={{ name: "Release", color: null }}
                copy={COPY}
              />
            </div>
          </Variant>
        </Variants>
      </LiveExample>
    </div>
  );
}

export const briefExample: GalleryExample = {
  id: "turn-brief",
  title: "Turn brief",
  group: "Components",
  description:
    "Turn briefs with workstream accents, composable modules, and Slack message UI.",
  source: `import { DocumentView } from "../src/app/postTurn/DocumentView";\n\n<DocumentView document={brief} workstream={{ name: "Security", color: null }} copy={{ label: "Copy", icon: null }} />`,
  render: () => <TurnBriefExample />,
};
