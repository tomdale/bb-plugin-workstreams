import { useMemo, useState, type ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../components/ui/icon";
import { Hint } from "../../src/app/Hint";
import { FixedClock } from "../../src/app/clock";
import { applyDecisionDraft } from "../../src/app/commit/panel";
import { PullRequestPopover } from "../../src/app/pullRequests/PullRequestPopover";
import {
  pullRequestShape,
  pullRequestTone,
} from "../../src/app/pullRequests/model";
import { ThreadChip } from "../../src/app/thread/ThreadChip";
import { PULL_REQUEST_ICON } from "../../src/app/workstream-icon";
import {
  DocumentInteractionsContext,
  DocumentView,
  FileChipLabel,
  UrlChipLabel,
  type DocumentFileLinkProps,
  type DocumentInteractions,
  type DocumentPullRequestProps,
  type DocumentShaProps,
  type DocumentUrlLinkProps,
} from "../../src/app/postTurn/DocumentView";
import type {
  EnhancedResponseDocument,
  PlanDocument,
} from "../../src/domain/postTurn/document";
import { Section, Segmented, Stage, Toggle, Variant } from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import {
  samplePrApproved,
  samplePrChangesRequested,
  samplePrFailing,
  samplePrMerged,
  sampleWatchActive,
} from "./fixtures";

const COPY = { label: "Copy", icon: null };
const GALLERY_NOW = Date.parse("2026-12-11T19:33:00Z");
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function gallerySvgImage(
  width: number,
  height: number,
  title: string,
  subtitle: string,
  rows: readonly { label: string; value: string }[],
): string {
  const rowMarkup = rows
    .map(
      (row, index) => `
        <g transform="translate(64, ${248 + index * 116})">
          <line x1="0" y1="0" x2="${width - 128}" y2="0" stroke="#262c36" stroke-width="2" />
          <text x="0" y="42" fill="#9da7b3" font-family="ui-sans-serif, system-ui, sans-serif" font-size="22" font-weight="500">${row.label}</text>
          <text x="0" y="78" fill="#f0f6fc" font-family="ui-sans-serif, system-ui, sans-serif" font-size="24" font-weight="600">${row.value}</text>
        </g>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#14181e" />
    <line x1="64" y1="96" x2="${width - 64}" y2="96" stroke="#7c5cff" stroke-width="4" />
    <text x="64" y="152" fill="#f0f6fc" font-family="ui-sans-serif, system-ui, sans-serif" font-size="38" font-weight="600">${title}</text>
    <text x="64" y="196" fill="#9da7b3" font-family="ui-sans-serif, system-ui, sans-serif" font-size="24">${subtitle}</text>
    ${rowMarkup}
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const GALLERY_ENHANCED_RESPONSE_IMAGES: Readonly<Record<string, string>> = {
  "captures/desktop-dark.png": gallerySvgImage(
    1600,
    960,
    "Enhanced response desktop layout",
    "1600 x 960 capture at 2x density",
    [
      { label: "Header", value: "Top rule aligned with document body" },
      { label: "Spacing", value: "Consistent 20px module rhythm" },
      { label: "Contrast", value: "4.8:1 muted accent on dark surface" },
      { label: "Controls", value: "Fit and 100% zoom toolbar" },
    ],
  ),
  "captures/full-page-scroll.png": gallerySvgImage(
    1200,
    2800,
    "Workstreams design token reference",
    "1200 x 2800 tall capture",
    [
      {
        label: "--ws-accent-strong",
        value: "High-contrast workstream text emphasis",
      },
      {
        label: "--ws-accent",
        value: "Primary workstream hue on thread surfaces",
      },
      {
        label: "--ws-accent-muted",
        value: "Enhanced response margin heading tint",
      },
      {
        label: "--ws-accent-eyebrow",
        value: "Inline uppercase enhanced response eyebrow tint",
      },
      {
        label: "--ws-accent-rule",
        value: "2px top masthead rule mixed 55% with border",
      },
      {
        label: "--ws-accent-hairline",
        value: "Subtle 18% bottom header divider",
      },
      {
        label: "--ws-accent-surface",
        value: "8% accent wash for recommended comparison rows",
      },
      {
        label: "--ws-complete-text",
        value: "Completed status label and passing checks",
      },
      {
        label: "--ws-blocked-text",
        value: "Blocked status label and failing checks",
      },
      {
        label: "--ws-waiting-text",
        value: "Waiting status label for async checks",
      },
      {
        label: "--ws-needs-input-text",
        value: "Attention status label when waiting on reply",
      },
      {
        label: "--ws-t-eyebrow",
        value: "11px semibold uppercase tracked 0.05em",
      },
      {
        label: "--ws-t-h1",
        value: "20px enhanced response headline with balanced wrapping",
      },
      {
        label: "--ws-t-h2",
        value: "14px module title aligned with body measure",
      },
      {
        label: "--ws-t-body",
        value: "13px primary reading copy at 20px line height",
      },
      {
        label: "--ws-t-detail",
        value: "12px supporting detail and key-value rows",
      },
      {
        label: "--ws-t-control",
        value: "12px medium trimmed button and control labels",
      },
      {
        label: "--ws-t-label",
        value: "11px captions, row labels, and table headers",
      },
      {
        label: "--ws-t-code",
        value: "Monospace code spans, paths, and commit hashes",
      },
      {
        label: "--ws-space-module",
        value: "20px vertical rhythm between enhanced response modules",
      },
      {
        label: "--ws-radius-md",
        value: "6px corner radius on frames and controls",
      },
    ],
  ),
  "captures/compact-preview.png": gallerySvgImage(
    420,
    280,
    "Compact badge",
    "420 x 280 capture",
    [],
  ),
};

const GALLERY_PR_BY_NUMBER = new Map([
  [512, samplePrApproved],
  [214, samplePrFailing],
  [42, samplePrChangesRequested],
  [498, samplePrMerged],
]);

function GalleryCodeCopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onClick={() => {
        void navigator.clipboard?.writeText(code).catch(() => {});
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      <Icon name={copied ? "Check" : "Copy"} className="size-3" />
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function GalleryShaChip({ sha, label }: DocumentShaProps) {
  const [copied, setCopied] = useState(false);
  return (
    <Hint label={copied ? "Copied commit SHA" : `Copy ${sha}`}>
      <button
        type="button"
        data-doc-sha={sha}
        data-copied={copied ? "" : undefined}
        className="ws-sha-chip"
        onClick={() => {
          void navigator.clipboard?.writeText(sha).catch(() => {});
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      >
        <span className="ws-sha-chip-icon" aria-hidden="true">
          <Icon
            name={copied ? "Check" : "workstreams/git-commit"}
            className="size-3"
          />
        </span>
        <span>{sha.slice(0, 7)}</span>
        {label ? <span className="ws-sha-chip-label">{label}</span> : null}
      </button>
    </Hint>
  );
}

function GalleryPullRequestChip({
  pr: ref,
  label,
  chip,
}: DocumentPullRequestProps) {
  const number = ref.number;
  const repo = ref.repository;
  const url = ref.url;
  const pr = GALLERY_PR_BY_NUMBER.get(number) ?? {
    ...samplePrApproved,
    id: `pr-gallery-${number}`,
    number,
    repository: repo || samplePrApproved.repository,
    url:
      url ||
      `https://github.com/${repo || samplePrApproved.repository}/pull/${number}`,
    title: label || `Pull request #${number}`,
  };
  const shape = pullRequestShape(pr.status);
  const tone = pullRequestTone(pr);
  const watch = number === 214 ? sampleWatchActive : null;
  const shortRepo = (repo || pr.repository).split("/").pop() ?? pr.repository;
  return (
    <PullRequestPopover pr={pr} watch={watch} shape={shape} tone={tone}>
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0 align-baseline">
          <UrlLink
            href={pr.url}
            data-doc-pr={`${pr.repository}#${pr.number}`}
            data-status={pr.status}
            data-tone={tone}
            data-inline={!chip ? "" : undefined}
            aria-describedby={trigger["aria-describedby"]}
            className="ws-enhanced-pr-chip ws-pr-toned"
            onClick={() => trigger.close()}
            onPointerEnter={trigger.onPointerEnter}
            onPointerLeave={trigger.onPointerLeave}
            onFocus={trigger.onFocus}
            onBlur={trigger.onBlur}
            onKeyDown={trigger.onKeyDown}
          >
            <span className="ws-enhanced-pr-icon" aria-hidden="true">
              <Icon name={PULL_REQUEST_ICON[shape]} className="size-3" />
            </span>
            <span className="ws-enhanced-pr-repo">{shortRepo}</span>
            <span className="ws-enhanced-pr-num">#{pr.number}</span>
            {label ? (
              <span className="ws-enhanced-pr-label">{label}</span>
            ) : null}
          </UrlLink>
        </span>
      )}
    </PullRequestPopover>
  );
}

const GALLERY_CHIP_CLASS =
  "inline-flex max-w-[16rem] min-w-0 items-center gap-1 rounded-[var(--ws-radius-inline)] border border-border/80 bg-surface-recessed/50 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-foreground/90 no-underline transition-colors hover:border-foreground/25 hover:text-foreground";
const GALLERY_INLINE_LINK_CLASS =
  "font-medium text-file-accent underline-offset-2 hover:underline";

const GALLERY_ENHANCED_INTERACTIONS: DocumentInteractions = {
  imageSrc: (file) => GALLERY_ENHANCED_RESPONSE_IMAGES[file] ?? null,
  copyCode: (code) => <GalleryCodeCopyButton code={code} />,
  sha: (props) => <GalleryShaChip {...props} />,
  pr: (props) => <GalleryPullRequestChip {...props} />,
  thread: (threadId, hash) => (
    <ThreadChip
      threadId={threadId}
      hash={hash}
      inline
      preview={{
        title:
          threadId === "thr_gallery_parent"
            ? "Session cache invalidation"
            : `Related thread ${threadId.slice(0, 8)}`,
        status: "complete",
        workstreamName: "Core Storage",
        popover: {
          workstreamColor: { hue: 47, level: 0 },
          projectName: "flag-router",
          age: "12m ago",
          linkedPrs: [samplePrApproved],
          analysis: {
            title: null,
            recap:
              "Moved cache eviction into the post-commit hook with load regression coverage.",
            state: "complete",
            ask: null,
            revision: 1,
            at: GALLERY_NOW,
            model: "gallery",
          },
        },
      }}
    />
  ),
  file: ({ file, label, line, endLine, chip }: DocumentFileLinkProps) => {
    const locationText = line
      ? endLine && endLine !== line
        ? `${file}:${line}-${endLine}`
        : `${file}:${line}`
      : file;
    return (
      <Hint label={locationText}>
        <span
          className={
            chip ? GALLERY_CHIP_CLASS : "font-mono text-[12px] text-file-accent"
          }
        >
          {chip ? <FileChipLabel label={label} /> : label}
        </span>
      </Hint>
    );
  },
  url: ({ url, label, chip }: DocumentUrlLinkProps) => (
    <UrlLink
      href={url}
      className={chip ? GALLERY_CHIP_CLASS : GALLERY_INLINE_LINK_CLASS}
    >
      {chip ? <UrlChipLabel label={label} /> : label}
    </UrlLink>
  ),
};

const verificationImagesEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "UI shipped",
    headline:
      "Enhanced response image gallery opens a zoomable full-size lightbox",
  },
  lead: "Click any thumbnail to inspect it fitted to the pane, then click the image or Full size to inspect at 100% with drag-to-pan.",
  modules: [
    {
      type: "images",
      title: "Rendered captures",
      items: [
        {
          file: "captures/desktop-dark.png",
          caption: "Desktop layout",
          alt: "Desktop enhanced response layout capture",
        },
        {
          file: "captures/full-page-scroll.png",
          caption: "Full-page token audit",
          alt: "Tall full-page token audit capture",
        },
        {
          file: "captures/compact-preview.png",
          caption: "Compact badge",
          alt: "Compact badge capture smaller than viewport",
        },
      ],
    },
  ],
};

const channelThreadEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "PR review",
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
      type: "excerpt",
      format: "quote",
      label: "Draft Slack reply in #security-triage",
      paragraphs: [
        [
          "Took a look at PR #482 before merging:\n• Webhook route strips bypass cookies cleanly\n• Catch-all proxy route still calls ",
          { code: "forwardRequest" },
          " directly\n  • Caller bypass headers and upstream cookies still pass through",
        ],
        "Happy to approve once header stripping moves into the shared helper.",
      ],
    },
    {
      type: "findings",
      sections: [
        {
          title: "Blocking exposure",
          items: [
            {
              kind: "bug",
              summary:
                "The catch-all proxy route still forwards caller bypass headers and returns upstream cookies.",
              glance:
                "Move header and cookie stripping into forwardRequest so every caller is covered.",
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
              sources: [{ file: "src/routes/proxy.ts", line: 42, endLine: 68 }],
            },
            {
              kind: "win",
              summary: "Webhook route strips bypass cookies before proxying.",
              glance:
                "Targeted unit tests pass for signed and unsigned webhook calls.",
            },
            {
              kind: "risk",
              summary:
                "Downstream callers may still rely on forwarded cookies.",
              glance: "Audit internal proxy consumers before rolling out.",
            },
            {
              kind: "note",
              summary:
                "Draft Slack reply is ready to post in the triage thread.",
              glance: "No code changes were pushed to the branch yet.",
            },
          ],
        },
      ],
    },
  ],
};

const multiMessageDmEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Root cause",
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

const privateChannelEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Audit",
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

const multiModuleEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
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

const mixedAuditEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Ready for review",
    headline:
      "Refresh-token rotation leaves child sessions active on token reuse",
  },
  lead: "Rotating refresh tokens closes replay on the parent token, while one revocation bug, a mobile retry trade-off, and an open CLI rollout question remain.",
  modules: [
    {
      type: "caveat",
      tone: "warning",
      title: "Do not merge before fixing family revocation",
      text: [
        "Deploying ",
        { code: "revokeFamily()" },
        " as written leaves compromised child access tokens active until natural expiry.",
      ],
    },
    {
      type: "findings",
      sections: [
        {
          title: "Audit findings",
          items: [
            {
              kind: "bug",
              label: "Blocker",
              summary:
                "Revocation deletes only the parent token ID when reuse is detected.",
              glance: "Revoke every row sharing familyId in one transaction.",
              detail: [
                { code: "revokeFamily()" },
                " deletes the single parent row instead of revoking every row sharing ",
                { code: "familyId" },
                " inside the same transaction.",
              ],
              blocks: [
                {
                  type: "excerpt",
                  format: "diff",
                  label: "Suggested diff",
                  language: "ts",
                  startLine: 148,
                  before:
                    "async function revokeFamily(tx: DbTx, token: RefreshRow) {\n  await tx.delete(refreshTokens).where(eq(refreshTokens.id, token.id));\n}",
                  after:
                    "async function revokeFamily(tx: DbTx, token: RefreshRow) {\n  await tx.delete(refreshTokens).where(eq(refreshTokens.familyId, token.familyId));\n}",
                  source: {
                    file: "src/oauth/refresh.ts",
                    line: 148,
                    endLine: 152,
                  },
                },
              ],
              action: [
                "Delete by ",
                { code: "familyId" },
                " in ",
                { code: "src/oauth/refresh.ts" },
                ".",
              ],
              sources: [
                { file: "src/oauth/refresh.ts", line: 142, endLine: 158 },
              ],
            },
            {
              kind: "question",
              label: "Decision",
              summary:
                "Legacy CLI clients still need a rotation rollout policy.",
              glance:
                "Older v1 binaries can stay exempt behind a flag or rotate immediately.",
              detail:
                "v1 CLI binaries can remain exempt behind allowStaticRefresh, or rotate immediately like web and mobile clients.",
              action: [
                "Confirm whether ",
                { code: "allowStaticRefresh" },
                " stays enabled until older CLI binaries are retired.",
              ],
            },
            {
              kind: "risk",
              label: "Trade-off",
              summary:
                "Concurrent mobile refresh retries can trigger false-positive logouts.",
              glance:
                "Add a 5–10 second overlap window for the immediately preceding token.",
              detail:
                "Offline clients retrying a timed-out request within two seconds present the just-rotated token, which triggers replay detection.",
              action:
                "Accept the immediately preceding token for a 5–10 second overlap window.",
              sources: [{ file: "src/oauth/refresh.ts", line: 96 }],
            },
            {
              kind: "gap",
              label: "Test gap",
              summary:
                "The refresh suite does not exercise simultaneous exchanges on the same token.",
              glance:
                "Send two exchanges of one token at once and expect exactly one to succeed.",
              detail:
                "Sequential rotation and replay are covered, while racing requests on the same token are untested.",
              action:
                "Add a concurrent exchange test verifying that exactly one exchange succeeds and the other revokes the family.",
              sources: [{ file: "tests/oauth/refresh.test.ts" }],
            },
            {
              kind: "fixed",
              summary:
                "Expired token cleanup now runs inside a bounded batch query.",
            },
          ],
        },
        {
          title: "How replay detection triggers",
          ordered: true,
          items: [
            {
              kind: "note",
              summary:
                "The client exchanges a refresh token that already rotated.",
              glance:
                "The lookup sees a replaced timestamp on the incoming token row.",
              detail: [
                "Checked in ",
                { code: "exchangeRefreshToken()" },
                " before minting a replacement pair.",
              ],
            },
            {
              kind: "note",
              summary: "Revocation removes only the parent row and commits.",
              glance:
                "Descendant rows keep their active expiry and pass verification.",
              detail:
                "Every sibling and child token issued earlier in the chain remains accepted until natural TTL expiration.",
            },
          ],
        },
      ],
    },
    {
      type: "review",
      items: [
        "Confirm the mobile retry overlap window duration",
        "Decide whether v1 CLI binaries stay exempt during rollout",
      ],
    },
  ],
};

const shippedSummaryEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    headline: "Persisted queued webhook deliveries across worker restarts",
  },
  lead: "Pending webhook jobs now write to SQLite before waiting on a concurrency slot and resume in arrival order on startup.",
  modules: [
    {
      type: "list",
      title: "What changed",
      items: [
        {
          text: [
            "Added the ",
            { code: "pending_deliveries" },
            " table in ",
            { file: "src/db/schema.ts" },
            ".",
          ],
          detail:
            "Stores serialized payloads and target endpoints until delivery completes.",
        },
        {
          text: [
            "Updated ",
            { file: "src/worker/queue.ts" },
            " to persist queued jobs before awaiting an active slot.",
          ],
          detail:
            "On boot, the worker drains persisted rows in FIFO order before polling new traffic.",
        },
        {
          text: "Added tenant-deletion cleanup without removing historical delivery logs.",
        },
      ],
    },
    {
      type: "rows",
      title: "Rollout details",
      items: [
        { label: "Commit", text: "a1b2c3d4 merged to main" },
        { label: "Owner", text: "Priya Nair (Webhook Delivery)" },
        {
          label: "Backfill",
          text: "Not included",
          detail: "Jobs dropped before this deploy are not replayed.",
        },
      ],
    },
    {
      type: "checks",
      items: [
        { name: "Typecheck", result: "passed" },
        {
          name: "Unit tests",
          result: "passed",
          totals: { passed: 318, failed: 0, skipped: 0 },
        },
        { name: "Build", result: "passed" },
      ],
    },
    {
      type: "caveat",
      tone: "info",
      title: "Linux bundle size still unchecked",
      text: [
        "Verified against macOS SQLite 3.45 only. Production container packaging still needs a check on ",
        { code: "better-sqlite3" },
        " prebuilt binaries.",
      ],
    },
  ],
};

const openPullRequestEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "review",
    headline:
      "Time-window query index needs a regenerated migration before merging",
  },
  lead: "The partial index shape accelerates recent lookups without breaking HOT updates, but migration 0117 collides with main.",
  modules: [
    {
      type: "pull_request",
      repository: "northstar/ledger-db",
      number: 4812,
      url: "https://github.com/northstar/ledger-db/pull/4812",
      title: "Add partial created_at index for recent invoice queries",
      state: "open",
      author: "nina-cho",
      headBranch: "nina/invoice-created-index",
      baseBranch: "main",
      additions: 64,
      deletions: 12,
      changedFiles: 5,
      labels: ["database", "performance"],
      createdAt: "Dec 4, 2026",
      body: [
        "## Why",
        "",
        "- Recent billing exports scan the full `invoices` table when filtering by `created_at` across active accounts.",
        "- Adds a partial B-tree index on `invoices (created_at) WHERE status = 'settled'` built `CONCURRENTLY` outside the migration transaction.",
        "",
        "## Verification",
        "",
        "- [x] Verified `EXPLAIN (ANALYZE, BUFFERS)` uses the partial index on seeded dataset",
        "- [x] Confirmed existing cursor pagination and row ordering stay unchanged",
        "- [ ] Confirm build duration against production table size before deploy",
        "",
        "### Rollback",
        "",
        "Drop the index with `DROP INDEX CONCURRENTLY IF EXISTS invoices_settled_created_idx;`.",
      ].join("\n"),
    },
    {
      type: "findings",
      sections: [
        {
          title: "Review findings",
          items: [
            {
              kind: "bug",
              label: "Blocker",
              summary:
                "Migration 0117 collides with main and can be silently skipped in production.",
              glance:
                "Rebase and regenerate as 0118 so its journal timestamp is newer than main.",
              detail: [
                "Both branches forked from snapshot ",
                { code: "0116" },
                " with an earlier ",
                { code: "when" },
                " timestamp on this PR.",
              ],
            },
            {
              kind: "win",
              summary:
                "Partial index predicate avoids blocking HOT updates on invoice totals.",
              glance:
                "Neither indexed column changes after settlement, keeping write overhead minimal.",
            },
          ],
        },
      ],
    },
  ],
};

const collapsedReferencePrEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "complete",
    headline:
      "Prefix index reader skips corrupted segment footers during warm startup",
  },
  lead: "Builds on the merged compressed snapshot format while preserving backwards-compatible segment headers.",
  modules: [
    {
      type: "pull_request",
      repository: "northstar/search-index",
      number: 412,
      url: "https://github.com/northstar/search-index/pull/412",
      title: "Store prefix index snapshots as compressed segment files",
      state: "merged",
      author: "devon-wu",
      headBranch: "devon/compressed-segments",
      baseBranch: "main",
      additions: 348,
      deletions: 112,
      changedFiles: 9,
      createdAt: "Nov 30, 2026",
      collapsed: true,
      body: "Writes zstd-compressed segment files with a fixed CRC32 footer so cold boots verify integrity before memory-mapping postings.",
    },
  ],
};

const mergedReferencePrEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "complete",
    headline:
      "Webhook retries use bounded exponential backoff with per-endpoint circuit breakers",
  },
  lead: "The merged dispatch refactor isolates failing endpoints in a separate queue so healthy webhooks keep draining.",
  modules: [
    {
      type: "pull_request",
      repository: "northstar/webhooks",
      number: 918,
      url: "https://github.com/northstar/webhooks/pull/918",
      title: "Isolate slow webhook destinations behind per-endpoint backoff",
      state: "merged",
      author: "devon-wu",
      headBranch: "devon/endpoint-backoff",
      baseBranch: "main",
      additions: 412,
      deletions: 185,
      changedFiles: 14,
      labels: ["reliability"],
      createdAt: "Nov 28, 2026",
      body: "Moves retry scheduling out of the shared delivery loop and opens a short circuit after 5 consecutive timeouts. Coordinate with @nina-cho before raising the concurrency cap.",
    },
  ],
};

const draftAndClosedPrEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    state: "complete",
    headline:
      "Draft branch replaces the closed buffered approach with streaming token counters",
  },
  modules: [
    {
      type: "pull_request",
      repository: "northstar/cli",
      number: 304,
      url: "https://github.com/northstar/cli/pull/304",
      title: "Stream token counts incrementally during long runs",
      state: "draft",
      author: "samira-patel",
      headBranch: "samira/stream-tokens",
      baseBranch: "main",
      additions: 128,
      deletions: 19,
      changedFiles: 6,
      body: "Early draft splitting the usage accumulator from the final summary flush.",
    },
    {
      type: "pull_request",
      repository: "northstar/cli",
      number: 289,
      url: "https://github.com/northstar/cli/pull/289",
      title: "Buffer usage events in memory until turn end",
      state: "closed",
      author: "samira-patel",
      headBranch: "samira/buffer-usage",
      baseBranch: "main",
      additions: 94,
      deletions: 41,
      changedFiles: 4,
    },
  ],
};

const groupedAuditEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Audit findings",
    headline:
      "Two review-card bugs can post unseen or duplicate comments to GitHub",
  },
  lead: "2 High and 5 Medium findings across two subsystems. No command injection or usage-ledger bypass found.",
  modules: [
    {
      type: "findings",
      distribution: { high: 2, medium: 5, low: 14 },
      sections: [
        {
          title: "High severity",
          severity: "high",
          items: [
            {
              kind: "bug",
              severity: "high",
              summary:
                "Joining a pending review publishes its unseen draft comments and replaces its summary",
              glance:
                "Block Submit while a pending review exists, then show and count its drafts.",
              detail:
                "When a pending review already exists on the PR, Submit adds the card's comments to it and publishes the entire review, including earlier draft comments the card never displayed.",
              blocks: [
                {
                  type: "excerpt",
                  format: "code",
                  label: "Code excerpt",
                  language: "ts",
                  startLine: 106,
                  code: [
                    'if (review.event !== "PENDING" && (pendingId || threads.length))',
                    "  plan.submit = {",
                    "    query: submitReview,",
                    "    variables: { input: { pullRequestReviewId: pendingId, body } },",
                    "  };",
                  ].join("\n"),
                  annotations: [
                    {
                      line: 109,
                      tone: "bug",
                      text: [
                        "Publishes every unseen draft comment and replaces the draft summary with ",
                        { code: "body" },
                        ".",
                      ],
                    },
                  ],
                  source: {
                    file: "src/server/prReview/github-builder.ts",
                    line: 106,
                    endLine: 110,
                  },
                },
              ],
              action:
                "Block Submit and Save as pending while a pending review exists, or fetch and show its summary and comments before approval.",
              sources: [
                {
                  file: "src/server/prReview/github-builder.ts",
                  line: 107,
                  endLine: 125,
                },
                {
                  file: "src/server/prReview/pending-review.ts",
                  line: 35,
                  endLine: 53,
                },
              ],
              verification: {
                flag: "Static proof",
                note: "Static proof: confirmed from the generated GitHub calls and GraphQL schema. No live review was written.",
                summary: "Found by both model families",
              },
            },
            {
              kind: "bug",
              severity: "high",
              summary:
                "Retrying a partly applied submit posts every approved comment a second time",
              glance:
                "Record which operations succeeded and plan only the rest.",
              detail:
                "If creating the review succeeds but a later operation fails, retrying finds the pending review left behind and adds every approved comment again.",
              blocks: [
                {
                  type: "list",
                  title: "Failure trace",
                  ordered: true,
                  items: [
                    "First attempt opens a pending review and posts inline comments.",
                    {
                      text: "Final submit call times out or returns 502.",
                      detail:
                        "Session store keeps no record of which operations landed.",
                    },
                    "Retry rebuilds the full plan against the same pending review ID.",
                  ],
                },
                {
                  type: "rows",
                  title: "Affected operations",
                  items: [
                    {
                      label: "Line comments",
                      text: "Duplicated on retry",
                      detail: "Posted via addPullRequestReviewThread again.",
                    },
                    {
                      label: "Review summary",
                      text: "Overwritten",
                      detail: "Replaced by the retry submit call.",
                    },
                  ],
                },
              ],
              action:
                "Persist which submission operations succeeded on an optional retry record and refuse to plan when retry state is missing.",
              sources: [
                {
                  file: "src/server/prReview/github-builder.ts",
                  line: 55,
                  endLine: 90,
                },
                {
                  file: "src/server/prReview/session-store.ts",
                  line: 199,
                  endLine: 235,
                },
              ],
            },
          ],
        },
        {
          title: "Medium across 2 areas",
          severity: "medium",
          groups: [
            {
              title: "PR watches and waiting checks",
              summary:
                "Watches wake threads for bot comments and sleep through Comment reviews.",
              items: [
                {
                  kind: "bug",
                  severity: "medium",
                  summary:
                    "Bot comments wake re-review watches because the bot filter never matches",
                  glance:
                    "Ask GraphQL for the author's type and skip bot authors.",
                  detail: [
                    "The filter checks for a ",
                    { code: "[bot]" },
                    " login suffix that GitHub's GraphQL API never returns.",
                  ],
                  blocks: [
                    {
                      type: "excerpt",
                      format: "diff",
                      label: "Suggested diff",
                      language: "ts",
                      startLine: 167,
                      before:
                        'const COMMENT = "id author { login } createdAt updatedAt body";',
                      after:
                        'const COMMENT = "id author { __typename login } createdAt updatedAt body";',
                      source: {
                        file: "src/server/pullRequests/github.ts",
                        line: 167,
                      },
                    },
                  ],
                  action: [
                    "Select ",
                    { code: "__typename" },
                    " on comment authors and skip ",
                    { code: "Bot" },
                    " accounts in ",
                    { code: "evaluatePrWatch" },
                    ".",
                  ],
                  sources: [
                    { file: "src/server/pullRequests/github.ts", line: 167 },
                    {
                      file: "src/domain/prWatch.ts",
                      line: 249,
                      endLine: 257,
                    },
                  ],
                },
                {
                  kind: "bug",
                  severity: "medium",
                  summary:
                    "Comment reviews never trigger review-submitted watches",
                  glance:
                    "Read every submitted review, not only approvals and change requests.",
                  sources: [
                    { file: "src/server/pullRequests/github.ts", line: 174 },
                  ],
                },
                {
                  kind: "gap",
                  severity: "medium",
                  summary:
                    "Watches miss replies on older review threads beyond the last 30",
                  glance:
                    "Treat a thread as new only when the total thread count grew.",
                  sources: [
                    {
                      file: "src/server/pullRequests/github.ts",
                      line: 176,
                      endLine: 178,
                    },
                  ],
                },
              ],
            },
            {
              title: "Review card: submitting to GitHub",
              summary:
                "Review calls can target the wrong host or skip the auth check.",
              items: [
                {
                  kind: "bug",
                  severity: "medium",
                  summary:
                    "Enterprise PR review plans drop the hostname and send calls to github.com",
                  glance:
                    "Keep the hostname in the plan and pass it on every call.",
                  verification: { flag: "Rated High by finder" },
                  sources: [
                    {
                      file: "src/server/prReview/github-builder.ts",
                      line: 54,
                      endLine: 55,
                    },
                  ],
                },
                {
                  kind: "risk",
                  severity: "medium",
                  summary:
                    "Pending-review reads call gh against any supplied host without checking auth",
                  glance: "Run gh auth status for the host before reading.",
                  verification: { flag: "Rated High by finder" },
                  sources: [
                    {
                      file: "src/server/prReview/pending-review.ts",
                      line: 33,
                      endLine: 41,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      appendices: [
        {
          label: "14 Low findings",
          summary: "6 downgraded by checkers; 8 started Low.",
          items: [
            {
              text: "Retired PR viewer helpers and unused RPCs remain in the server contract.",
            },
          ],
        },
        {
          label: "Method and limits",
          paragraphs: [
            "Blind reviewers inspected each subsystem independently and a cross-family checker attempted reproductions in disposable worktrees.",
          ],
        },
      ],
    },
  ],
};

const DOCUMENT_VIEW = "src/app/postTurn/DocumentView.tsx";

type Accent = "amber" | "violet" | "teal" | "none";

const accents = [
  { value: "amber", label: "Amber", hue: 47 },
  { value: "violet", label: "Violet", hue: 295 },
  { value: "teal", label: "Teal", hue: 175 },
  { value: "none", label: "No color", hue: null },
] as const satisfies readonly {
  value: Accent;
  label: string;
  hue: number | null;
}[];

const enhancedResponseSource = `import { DocumentView } from "../src/app/postTurn/DocumentView";

<DocumentView
  document={brief}
  workstream={{ name: "Core Storage", color: { hue: 47, level: 0 } }}
  showVerdict
  copy={{ label: "Copy", icon: null }}
/>`;

/** An enhanced response at the width BB's timeline gives it, or a phone's. */
function EnhancedResponseFrame({
  narrow = false,
  children,
}: {
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={narrow ? "max-w-[360px]" : "max-w-[700px]"}>{children}</div>
  );
}

/**
 * A section's enhanced responses, one stage each: a masthead rule would otherwise
 * run into the response above it. The section's source links close the last one.
 */
function EnhancedResponseStages({
  sources,
  children,
}: {
  sources: readonly string[];
  children: readonly ReactNode[];
}) {
  return (
    <div className="gallery-stage-stack">
      {children.map((child, index) => (
        <Stage
          key={index}
          sources={index === children.length - 1 ? sources : undefined}
        >
          {child}
        </Stage>
      ))}
    </div>
  );
}

function ProposalWithDecisionsPreview({
  narrow = false,
}: {
  narrow?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const interactions = useMemo<DocumentInteractions>(
    () => ({
      ...GALLERY_ENHANCED_INTERACTIONS,
      draftReply: (nextDraft, previousDraft) => {
        setDraft(
          (current) =>
            applyDecisionDraft(
              { text: current, mentions: [], attachments: [] },
              nextDraft,
              previousDraft,
            ).text,
        );
        return true;
      },
    }),
    [],
  );
  return (
    <EnhancedResponseFrame narrow={narrow}>
      <DocumentInteractionsContext.Provider value={interactions}>
        <DocumentView
          document={proposalDecisionsEnhancedResponse}
          workstream={{
            name: "Queue policy",
            color: { hue: 214, level: 0 },
          }}
          createdAt={GALLERY_NOW - 12 * MINUTE_MS}
          copy={COPY}
        />
      </DocumentInteractionsContext.Provider>
      <div className="mt-4 rounded-md border border-border/70 bg-surface-recessed/40 px-3 py-2">
        <div className="ws-t-label text-muted-foreground">
          Simulated follow-up composer draft
        </div>
        <pre className="ws-t-detail m-0 mt-1 whitespace-pre-wrap font-sans text-foreground">
          {draft || "Select an option above to draft a reply."}
        </pre>
      </div>
    </EnhancedResponseFrame>
  );
}

const longCodePeekEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Architecture sketch",
    headline: "A forkable router script groups CI failures into queue items",
  },
  lead: "The TypeScript sketch routes failed main builds into deduplicated tasks and resolves them once a green run clears the signature.",
  modules: [
    {
      type: "excerpt",
      format: "code",
      label: "src/sync/event-router.ts",
      language: "ts",
      startLine: 1,
      code: [
        "export const config = {",
        "  name: 'Route CI events to work queue',",
        "  branches: ['main'],",
        "  maxRetries: 2,",
        "};",
        "",
        "export async function handleEvent(event: QueueEvent, store: QueueStore) {",
        "  if (event.kind === 'ci.failed') {",
        "    if (!config.branches.includes(event.branch)) return { skipped: true };",
        "    for (const job of event.failedJobs) {",
        "      const signature = job.errorSignature ?? `${job.name}:${job.step}`;",
        "      const open = await store.findOpen({ branch: event.branch, signature });",
        "      if (open) {",
        "        await store.appendNote(open.id, `Failed again at ${event.sha.slice(0, 7)}`);",
        "        continue;",
        "      }",
        "      await store.createTask({",
        "        branch: event.branch,",
        "        signature,",
        "        firstSha: event.sha.slice(0, 7),",
        "        summary: job.summary,",
        "      });",
        "    }",
        "    return { handled: event.failedJobs.length };",
        "  }",
        "",
        "  if (event.kind === 'ci.passed') {",
        "    const open = await store.listOpen({ branch: event.branch });",
        "    for (const task of open) {",
        "      if (event.passedJobs.some((job) => task.signature.startsWith(`${job.name}:`))) {",
        "        await store.resolve(task.id, { sha: event.sha });",
        "      }",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    },
    {
      type: "excerpt",
      format: "code",
      label: "Short customization snippet",
      language: "ts",
      code: [
        "// Skip a known flaky job before grouping:",
        "if (job.name === 'slow-browser-suite') continue;",
      ].join("\n"),
    },
  ],
};

function EnhancedResponseExample() {
  const [accent, setAccent] = useState<Accent>("amber");
  const [verdict, setVerdict] = useState(true);
  const hue = accents.find((option) => option.value === accent)!.hue;
  return (
    <FixedClock.Provider value={GALLERY_NOW}>
      <DocumentInteractionsContext.Provider
        value={GALLERY_ENHANCED_INTERACTIONS}
      >
        <div className="gallery-section">
          <Stage
            size="lg"
            label="Enhanced response"
            sources={[
              DOCUMENT_VIEW,
              "src/domain/postTurn/document.ts",
              "src/app/postTurn/post-turn.css",
            ]}
            source={enhancedResponseSource}
            controls={
              <>
                <Segmented
                  showLabel
                  label="Workstream color"
                  value={accent}
                  onChange={setAccent}
                  options={accents}
                />
                <Toggle
                  label="Artifacts"
                  checked={verdict}
                  onChange={setVerdict}
                />
              </>
            }
          >
            <EnhancedResponseFrame>
              <DocumentView
                document={multiModuleEnhancedResponse}
                workstream={{
                  name: "Core Storage",
                  color: hue === null ? null : { hue, level: 0 },
                }}
                showVerdict={verdict}
                copy={COPY}
              />
            </EnhancedResponseFrame>
          </Stage>
        </div>

        <Section
          title="Images"
          description="Thumbnails open a lightbox fitted to the pane; clicking the image or Full size shows it at 100%."
        >
          <Stage
            sources={["src/app/postTurn/ImageLightbox.tsx", DOCUMENT_VIEW]}
          >
            <Variant label="Wide, tall, and compact captures" hideLabel>
              <EnhancedResponseFrame>
                <DocumentView
                  document={verificationImagesEnhancedResponse}
                  workstream={{
                    name: "Workstreams",
                    color: { hue: 265, level: 0 },
                  }}
                  createdAt={GALLERY_NOW - 12 * MINUTE_MS}
                  copy={COPY}
                />
              </EnhancedResponseFrame>
            </Variant>
          </Stage>
        </Section>

        <Section title="Structured prose">
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/server/inference/presentation/prompt.ts",
            ]}
          >
            {[
              <Variant
                key="Structured prose sections"
                label="Structured prose sections"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={structuredProseEnhancedResponse}
                    workstream={{
                      name: "Billing",
                      color: { hue: 28, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 31 * MINUTE_MS}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Structured prose, narrow"
                label="Structured prose, narrow"
              >
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={structuredProseEnhancedResponse}
                    workstream={{
                      name: "Billing",
                      color: { hue: 28, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 31 * MINUTE_MS}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Long code excerpt peek">
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/domain/postTurn/codeBlocks.ts",
              "src/app/postTurn/post-turn.css",
            ]}
          >
            {[
              <Variant
                key="Long open code excerpt with 9-line fade peek"
                label="Long open code excerpt with 9-line fade peek"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={longCodePeekEnhancedResponse}
                    workstream={{
                      name: "Platform",
                      color: { hue: 214, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 4 * MINUTE_MS}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Design proposal with decisions and specs">
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/app/commit/panel.ts",
              "src/server/inference/presentation/prompt.ts",
            ]}
          >
            {[
              <Variant
                key="Design proposal with interactive decisions and folded specs"
                label="Design proposal with interactive decisions and folded specs"
              >
                <ProposalWithDecisionsPreview />
              </Variant>,
              <Variant
                key="Design proposal, narrow"
                label="Design proposal, narrow"
              >
                <ProposalWithDecisionsPreview narrow />
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Declarative flow diagrams and segmented bars">
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/domain/postTurn/document.ts",
              "src/server/inference/presentation/prompt.ts",
            ]}
          >
            {[
              <Variant
                key="Lifecycle flow SVG, slot cells, and proportional bars"
                label="Lifecycle flow SVG, slot cells, and proportional bars"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={flowAndBarsEnhancedResponse}
                    workstream={{
                      name: "Queue policy",
                      color: { hue: 214, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 7 * MINUTE_MS}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Flow and bars, narrow"
                label="Flow and bars, narrow"
              >
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={flowAndBarsEnhancedResponse}
                    workstream={{
                      name: "Queue policy",
                      color: { hue: 214, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 7 * MINUTE_MS}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Findings, lists, and rows">
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/server/inference/presentation/prompt.ts",
            ]}
          >
            {[
              <Variant
                key="Grouped deep audit with excerpts and appendices"
                label="Grouped deep audit with excerpts and appendices"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={groupedAuditEnhancedResponse}
                    workstream={{ name: "Workstreams Plugin", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Findings and a numbered trace"
                label="Findings and a numbered trace"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={mixedAuditEnhancedResponse}
                    workstream={{ name: "Security", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="List, rows, and checks"
                label="List, rows, and checks"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={shippedSummaryEnhancedResponse}
                    workstream={{ name: "Platform", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Findings, narrow" label="Findings, narrow">
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={mixedAuditEnhancedResponse}
                    workstream={{ name: "Security", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section
          title="Pull requests"
          description="A pull request given as task context renders as a card with its description collapsed."
        >
          <EnhancedResponseStages
            sources={[
              DOCUMENT_VIEW,
              "src/domain/postTurn/pullRequestTrigger.ts",
              "src/domain/postTurn/githubMarkdown.ts",
            ]}
          >
            {[
              <Variant key="Open, under review" label="Open, under review">
                <EnhancedResponseFrame>
                  <DocumentView
                    document={openPullRequestEnhancedResponse}
                    workstream={{ name: "Pull Request Reviews", color: null }}
                    showVerdict
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Collapsed reference PR"
                label="Collapsed reference PR"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={collapsedReferencePrEnhancedResponse}
                    workstream={{
                      name: "Search Index",
                      color: { hue: 265, level: 0 },
                    }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Collapsed reference PR, narrow"
                label="Collapsed reference PR, narrow"
              >
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={collapsedReferencePrEnhancedResponse}
                    workstream={{
                      name: "Search Index",
                      color: { hue: 265, level: 0 },
                    }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Merged" label="Merged">
                <EnhancedResponseFrame>
                  <DocumentView
                    document={mergedReferencePrEnhancedResponse}
                    workstream={{
                      name: "Webhooks",
                      color: { hue: 215, level: 0 },
                    }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Draft and closed" label="Draft and closed">
                <EnhancedResponseFrame>
                  <DocumentView
                    document={draftAndClosedPrEnhancedResponse}
                    workstream={{ name: "CLI", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Open, narrow" label="Open, narrow">
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={openPullRequestEnhancedResponse}
                    workstream={{ name: "Pull Request Reviews", color: null }}
                    showVerdict
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Slack messages">
          <EnhancedResponseStages sources={[DOCUMENT_VIEW]}>
            {[
              <Variant
                key="Channel thread from a bot"
                label="Channel thread from a bot"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={channelThreadEnhancedResponse}
                    workstream={{
                      name: "Security",
                      color: { hue: 295, level: 0 },
                    }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Direct messages" label="Direct messages">
                <EnhancedResponseFrame>
                  <DocumentView
                    document={multiMessageDmEnhancedResponse}
                    workstream={{
                      name: "Platform",
                      color: { hue: 175, level: 0 },
                    }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant
                key="Private channel, narrow"
                label="Private channel, narrow"
              >
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={privateChannelEnhancedResponse}
                    workstream={{ name: "Release", color: null }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>

        <Section title="Approval plan">
          <EnhancedResponseStages sources={[DOCUMENT_VIEW]}>
            {[
              <Variant
                key="Accented plan awaiting approval"
                label="Accented plan awaiting approval"
              >
                <EnhancedResponseFrame>
                  <DocumentView
                    document={rolloutPlan}
                    workstream={{
                      name: "Core Storage",
                      color: { hue: 47, level: 0 },
                    }}
                    createdAt={GALLERY_NOW - 2 * HOUR_MS}
                    original={{ label: "Original" }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
              <Variant key="Plan, narrow" label="Plan, narrow">
                <EnhancedResponseFrame narrow>
                  <DocumentView
                    document={rolloutPlan}
                    workstream={{ name: "Core Storage", color: null }}
                    createdAt={GALLERY_NOW - 2 * HOUR_MS}
                    original={{ label: "Original" }}
                    copy={COPY}
                  />
                </EnhancedResponseFrame>
              </Variant>,
            ]}
          </EnhancedResponseStages>
        </Section>
      </DocumentInteractionsContext.Provider>
    </FixedClock.Provider>
  );
}

const structuredProseEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Proposal",
    headline:
      "Consolidate webhook signature fixes into one billing-api PR plus a thin proxy PR",
  },
  lead: "Folding the three overlapping backend patches into one PR removes rebase churn, while a small web proxy change preserves raw request bytes on manual replays.",
  modules: [
    {
      type: "prose",
      title: "Why consolidate",
      blocks: [
        {
          type: "paragraph",
          text: [
            "All three open backend PRs (",
            {
              url: "https://github.com/acme/billing-api/pull/410",
              label: "acme/billing-api#410",
            },
            ", ",
            {
              url: "https://github.com/acme/billing-api/pull/415",
              label: "acme/billing-api#415",
            },
            ", and ",
            {
              url: "https://github.com/acme/billing-api/pull/419",
              label: "acme/billing-api#419",
            },
            ") edit ",
            { code: "services/webhooks/src/verify.ts" },
            ". Landing them separately creates rebase conflicts and leaves legacy timestamp-skew parsing active between deploys.",
          ],
        },
        {
          type: "paragraph",
          text: [
            "Enforcing HMAC verification, the ",
            { code: "300s" },
            " replay window, and tenant-scoped secret lookup centrally in ",
            { code: "services/webhooks" },
            " protects dashboard, CLI, and batch replay callers at once without duplicating checks in the BFF.",
          ],
        },
      ],
    },
    {
      type: "prose",
      title: "Repo-boundary catch",
      blocks: [
        {
          type: "paragraph",
          text: [
            "Live webhook deliveries already forward raw bytes and ",
            { code: "X-Acme-Signature" },
            " to ",
            { code: "billing-api" },
            ", so the backend PR closes that path alone. Manual replays in ",
            {
              file: "apps/billing-web/src/routes/replay.ts",
              label: "replay.ts",
              line: 94,
              endLine: 112,
            },
            " re-serialize parsed JSON before calling ",
            { code: "POST /v2/webhooks/replay" },
            ", breaking raw-body signature verification.",
          ],
        },
        {
          type: "list",
          items: [
            {
              text: "Fold into the consolidated backend PR",
              detail:
                "Close #410 (tenant secret lookup), #415 (replay window), and #419 (failed-delivery audit logs) as superseded.",
            },
            {
              text: "Pair with a thin billing-web proxy PR",
              detail:
                "Forward raw request bytes verbatim and remove duplicated BFF signature checks once billing-api enforces them.",
            },
            {
              text: "Keep acme/billing-api#422 separate",
              detail:
                "Its standalone retry backoff helper has no file overlap and can land independently as a dependency.",
            },
          ],
        },
      ],
    },
    {
      type: "caveat",
      tone: "info",
      title: "Not yet applied",
      text: "No GitHub pull requests have been edited or closed.",
    },
  ],
};

const proposalDecisionsEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Proposal",
    headline:
      "Waiting reviews can stay visible without interrupting urgent work",
  },
  lead: "Opening a waiting review marks it read and lets new arrivals bury it within minutes. Holding waiting handoffs in reserved slots and promoting them after a short wait keeps them visible while protecting incoming work.",
  modules: [
    {
      type: "prose",
      title: "Opening a review once hides it",
      blocks: [
        {
          type: "paragraph",
          text: "When you inspect a colleague's pull request and jump back to an incident, the queue marks the review read. Under newest-first ordering, five incoming threads push it behind Show more before you return.",
        },
        {
          type: "paragraph",
          text: "Each tier below pairs a wait window with a protected slot floor so waiting handoffs stay on screen without jumping ahead of urgent work on arrival.",
        },
      ],
    },
    {
      type: "comparison",
      title: "Priority tiers",
      columns: ["Tier", "What it protects", "Moves to #1 after"],
      rows: [
        {
          cells: [
            "Colleague waiting",
            "Unposted reviews and unsent teammate replies",
            "15 min",
          ],
          recommended: true,
        },
        {
          cells: [
            "Staged handoff",
            "Finished pull requests ready to open or merge",
            "30 min",
          ],
        },
        {
          cells: [
            "Normal",
            "Completed work, lookups, and exploratory threads",
            "Never",
          ],
        },
      ],
      note: "Protected tiers expire after seven days so abandoned threads clear automatically.",
    },
    {
      type: "decisions",
      title: "Confirm before coding",
      intro:
        "Pick your preferences below to draft the follow-up reply without sending.",
      items: [
        {
          prompt:
            "Wait window or immediate top placement for colleague reviews",
          options: [
            {
              label: "Wait 15 min with two reserved slots",
              description:
                "Lets you finish an urgent interruption first while keeping waiting reviews above Show more.",
              recommended: true,
              replyText:
                "Use the 15-minute wait window with two reserved slots.",
            },
            {
              label: "Always jump straight to #1, oldest first",
              description:
                "Simpler rule with no timers; waiting colleague reviews move to the top immediately.",
              replyText:
                "Place waiting colleague reviews straight at #1, oldest first, with no wait timer.",
            },
          ],
        },
        {
          prompt: "How overdue reviews interact with the recency window",
          options: [
            {
              label: "Overdue reviews beat the recency window",
              description:
                "A two-hour-old waiting review stays above normal recent threads.",
              recommended: true,
              replyText:
                "Let overdue colleague reviews beat the recency window.",
            },
            {
              label: "Recency window always wins",
              description:
                "Fresh threads inside the recency window stay ahead of overdue tiers.",
              replyText:
                "Let the recency window always win over overdue tiers.",
            },
          ],
        },
      ],
    },
    {
      type: "discussion",
      title: "Thresholds, slot formulas, and stored fields",
      paragraphs: [
        "Normal threads still clear on read. Protected threads stay on the list until you reply, archive, snooze, or dismiss that revision.",
      ],
      items: [
        {
          label: "Slot formulas",
          text: [
            "Protected floor uses ",
            { code: "Math.min(2, Math.floor(shownCount / 2))" },
            "; overdue cap uses ",
            { code: "Math.min(3, Math.ceil(shownCount / 2))" },
            ".",
          ],
          detail:
            "Leaves at least two of five visible slots open for live work.",
        },
        {
          label: "Stored record",
          text: [
            "Keyed to ",
            { code: "revision: latestAttentionAt" },
            " with raw classifier scores, timestamp, model, and optional ",
            { code: "dismissedRevision" },
            ".",
          ],
        },
        {
          label: "Auto-promotion",
          text: [
            { code: "nextDeadline" },
            " schedules the earliest escalation boundary (",
            { code: "latestAttentionAt + escalationDelayMs + 1" },
            ") so surfaces update on time without user interaction.",
          ],
        },
      ],
    },
  ],
};

const flowAndBarsEnhancedResponse: EnhancedResponseDocument = {
  version: 2,
  kind: "brief",
  verdict: {
    label: "Proposal",
    headline:
      "Protected reviews survive a quick glance while slot caps protect live work",
  },
  lead: "Normal threads still clear on read, while waiting reviews stay visible in reserved slots until you act and never take more than three of five visible rows.",
  modules: [
    {
      type: "flow",
      title: "Read lifecycle",
      intro:
        "Opening a thread never posts a review or opens a pull request, so protected threads clear on action instead of read state.",
      lanes: [
        {
          label: "Normal or completed thread",
          tone: "neutral",
          steps: ["Turn finishes", "Open and read", "Cleared immediately"],
        },
        {
          label: "Protected thread (waiting review or staged handoff)",
          tone: "attention",
          steps: ["Turn finishes", "Open and read", "Stays on your list"],
          exits: [
            { label: "Reply or pick a Next action" },
            { label: "Archive or snooze the thread" },
            {
              label: "Row menu: Dismiss from Up Next",
              detail: "Clears this turn if handled outside BB",
            },
          ],
        },
      ],
    },
    {
      type: "bars",
      title: "Slot guardrails",
      intro:
        "Two symmetric bounds inside the five visible rows keep waiting reviews above Show more without starving incoming work.",
      items: [
        {
          label: "Protected slot floor",
          summary: "Up to 2 of 5 slots",
          caption:
            "During the wait window, up to two protected threads hold the bottom visible slots.",
          segments: [
            { label: "Active", count: 3, tone: "neutral" },
            { label: "Reserved", count: 2, tone: "attention" },
          ],
        },
        {
          label: "Overdue review cap",
          summary: "At most 3 of 5 slots",
          caption:
            "Even when four or more reviews go overdue at once, live work always keeps at least two slots.",
          segments: [
            { label: "Overdue", count: 3, tone: "attention" },
            { label: "Live", count: 2, tone: "accent" },
          ],
        },
      ],
    },
    {
      type: "bars",
      title: "Trace and rollout",
      items: [
        {
          label: "Turn wall-clock breakdown",
          summary: "42.3s total",
          caption: "Parallel build subagents accounted for 71% of the turn.",
          segments: [
            { label: "Subagents (30.1s)", count: 30.1, tone: "accent" },
            { label: "Tests (7.4s)", count: 7.4, tone: "attention" },
            { label: "Model (3.9s)", count: 3.9, tone: "neutral" },
            { label: "Writing (0.9s)", count: 0.9, tone: "complete" },
          ],
        },
        {
          label: "Tenant backfill status",
          summary: "493 tenants",
          segments: [
            { label: "Migrated (420)", count: 420, tone: "complete" },
            { label: "Running (58)", count: 58, tone: "accent" },
            { label: "Retrying (12)", count: 12, tone: "attention" },
            { label: "Failed (3)", count: 3, tone: "failed" },
          ],
        },
      ],
    },
  ],
};

const rolloutPlan: PlanDocument = {
  version: 1,
  plan: {
    title: "Move workspace preferences from JSON to SQLite",
    summary:
      "Prevent concurrent windows from overwriting shared preference keys while keeping one release of rollback compatibility.",
    steps: [
      {
        title: "Create the preference table and dual-write helper",
        detail:
          "Introduce durable SQLite storage while mirroring writes for one release so rollbacks stay lossless.",
        blocks: [
          {
            type: "list",
            items: [
              {
                text: "Add schema migration",
                detail: [
                  "Create ",
                  { code: "ws_preferences" },
                  " with primary key ",
                  { code: "scope_key" },
                  ", JSON payload column ",
                  { code: "value_json" },
                  ", and monotonic ",
                  { code: "updated_at" },
                  ".",
                ],
              },
              {
                text: "Update dual-write helper",
                detail: [
                  "Change ",
                  { code: "src/storage/prefs.ts" },
                  " so writes commit to SQLite first and mirror to ",
                  { code: "prefs.json" },
                  " until the next minor release.",
                ],
              },
            ],
          },
          {
            type: "paragraph",
            text: [
              { bold: "Rollback guarantee:" },
              " keep read behavior untouched in this step so the migration can ship behind a ",
              { italic: "low-risk" },
              " commit.",
            ],
          },
        ],
      },
      {
        title: "Switch reads to SQLite with one-time backfill",
        detail: [
          "On startup in ",
          { code: "src/server/boot.ts" },
          ", copy existing keys from ",
          { code: "prefs.json" },
          " inside a single transaction when ",
          { code: "ws_preferences" },
          " is empty, then read exclusively from SQLite.",
        ],
      },
      {
        title: "Verify concurrent writes and remove legacy fallback",
        detail: [
          "Run ",
          { code: "npm test -- tests/storage/prefs.test.ts" },
          " with two simulated writers, confirm zero lost updates, and remove ",
          { code: "prefs.json" },
          " mirroring in the following minor release.",
        ],
      },
    ],
    risks: [
      [
        "Downgrading after step 2 reads the last mirrored ",
        { code: "prefs.json" },
        " snapshot instead of newer SQLite writes.",
      ],
    ],
    notes: [
      {
        label: "Alternative",
        text: "Advisory file locks on JSON avoid a migration, but still race across network-mounted home directories.",
      },
    ],
    replies: [
      "Skip the JSON mirror",
      "What if backfill fails?",
      "Keep both for two releases",
    ],
  },
};

export const enhancedResponseExample: GalleryExample = {
  id: "enhanced-response",
  title: "Enhanced response",
  group: "Components",
  description:
    "Enhanced responses with workstream accents, composable modules, Slack messages, and GitHub pull request cards.",
  render: () => <EnhancedResponseExample />,
};
