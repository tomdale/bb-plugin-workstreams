/**
 * Workstreams builds UI from its 4px spatial tokens (src/app/theme/tokens.css),
 * canonical container breakpoints (24rem and 44rem), concentric radii, and the
 * shared primitives in src/app/layout/. This scans src/app/ for arbitrary pixel
 * spacing, off-scale border radii, ad-hoc grid-cols templates, and non-system
 * container breakpoints so new UI stays consistent over time. Existing legacy
 * occurrences and intentionally separate surfaces (RecapCard, sidebar geometry)
 * live in the shrinking allowlist below; every entry must still match.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../..", import.meta.url).pathname;
const APP = join(ROOT, "src/app");

const RULES: { name: string; pattern: RegExp }[] = [
  {
    name: "arbitrary spacing",
    pattern:
      /(?<![\w-])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[\d+(?:\.\d+)?(?:px|rem)\]/g,
  },
  {
    name: "arbitrary radius",
    pattern: /(?<![\w-])rounded(?:-[trbl]{1,2})?-\[\d+(?:\.\d+)?(?:px|rem)\]/g,
  },
  {
    name: "ad-hoc grid template",
    pattern: /(?<![\w-])grid-cols-\[[^\]]+\]/g,
  },
  {
    name: "non-system container breakpoint",
    pattern: /@(?:min|max)-\[(?!24rem\]|44rem\])[^\]]+\]/g,
  },
];

const EXEMPT_FILES = new Set(["src/app/theme/tokens.css"]);
const EXEMPT_PREFIX = "src/app/layout/";

/**
 * Legacy and intentionally separate layout tokens. Each entry must still match
 * so the list shrinks as surfaces adopt src/app/layout/.
 */
const ALLOWED: { file: string; tokens: readonly string[]; reason: string }[] = [
  {
    file: "src/app/composer/NewWorkDebug.tsx",
    tokens: ["grid-cols-[max-content_1fr]"],
    reason: "debug inspector key-value grid",
  },
  {
    file: "src/app/composer/RecapCard.tsx",
    tokens: [
      "@max-[20rem]",
      "@max-[32rem]",
      "grid-cols-[4.25rem_minmax(0,1fr)]",
      "pr-[5.25rem]",
      "rounded-[3px]",
    ],
    reason: "RecapCard preserves its existing visual datum",
  },
  {
    file: "src/app/composer/picker-options.tsx",
    tokens: ["py-[0.3125rem]"],
    reason: "matches BB native composer picker row padding",
  },
  {
    file: "src/app/debug/DebugThreadButton.tsx",
    tokens: ["rounded-[5px]"],
    reason: "legacy debug toolbar control radius",
  },
  {
    file: "src/app/debug/InspectButton.tsx",
    tokens: ["rounded-[5px]"],
    reason: "legacy debug toolbar control radius",
  },
  {
    file: "src/app/debug/ThreadActivity.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_auto]"],
    reason: "debug activity row layout",
  },
  {
    file: "src/app/debug/WindowClipOverlay.tsx",
    tokens: ["rounded-[2px]"],
    reason: "window clip screenshot selection outline",
  },
  {
    file: "src/app/page/Activity.tsx",
    tokens: [
      "grid-cols-[3.5rem_minmax(0,1fr)_auto]",
      "grid-cols-[auto_minmax(0,1fr)]",
    ],
    reason: "legacy Activity log grids awaiting layout migration",
  },
  {
    file: "src/app/page/CallRow.tsx",
    tokens: [
      "grid-cols-[3.5rem_minmax(0,1fr)]",
      "grid-cols-[4.5rem_minmax(0,1fr)]",
      "grid-cols-[auto_minmax(0,1fr)]",
    ],
    reason: "legacy model call row grids awaiting layout migration",
  },
  {
    file: "src/app/page/organize/OrganizeTab.tsx",
    tokens: [
      "gap-y-[3px]",
      "grid-cols-[auto_minmax(0,1fr)]",
      "grid-cols-[minmax(0,1fr)_9.5rem_13.5rem]",
      "pl-[11px]",
      "pl-[19px]",
    ],
    reason: "legacy Organize table awaiting layout migration",
  },
  {
    file: "src/app/page/overview/Overview.tsx",
    tokens: ["grid-cols-[14px_1fr]"],
    reason: "legacy Overview mark column awaiting MarkRow migration",
  },
  {
    file: "src/app/page/queue/QueueItem.tsx",
    tokens: [
      "gap-[7px]",
      "pb-[9px]",
      "px-[17px]",
      "px-[21px]",
      "py-[13px]",
      "rounded-[10px]",
    ],
    reason: "Queue drum card optical geometry",
  },
  {
    file: "src/app/prApproval/PrApprovalForm.tsx",
    tokens: ["px-[3px]", "py-[18px]", "rounded-[4px]"],
    reason: "legacy PR approval card spacing awaiting migration",
  },
  {
    file: "src/app/prReview/FindingCode.tsx",
    tokens: ["ml-[1.125rem]"],
    reason: "diff gutter alignment inside PR review code viewer",
  },
  {
    file: "src/app/prReview/FindingRail.tsx",
    tokens: ["mt-[5px]", "px-[3px]", "py-[16px]"],
    reason: "PR review finding rail step alignment",
  },
  {
    file: "src/app/prReview/FindingStep.tsx",
    tokens: [
      "grid-cols-[auto_minmax(0,1fr)]",
      "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]",
    ],
    reason: "legacy PR review split awaiting Split migration",
  },
  {
    file: "src/app/prReview/SubmitStep.tsx",
    tokens: [
      "grid-cols-[minmax(0,15rem)_minmax(0,1fr)]",
      "mt-[2.5px]",
      "py-[11px]",
    ],
    reason: "legacy PR review submit step awaiting migration",
  },
  {
    file: "src/app/prReview/ui.tsx",
    tokens: ["rounded-[4px]"],
    reason: "PR review inline kbd badge radius",
  },
  {
    file: "src/app/primitives/KeyChip.tsx",
    tokens: ["rounded-[3px]", "rounded-[4px]"],
    reason: "keyboard shortcut keycap radii",
  },
  {
    file: "src/app/pullRequests/PullRequestDetail.tsx",
    tokens: [
      "grid-cols-[14px_minmax(0,1fr)_auto]",
      "grid-cols-[16px_minmax(0,1fr)]",
      "grid-cols-[7.5rem_minmax(0,1fr)]",
      "grid-cols-[minmax(0,1fr)_auto]",
      "grid-cols-[minmax(0,1fr)_auto_2.5rem]",
    ],
    reason: "legacy PR detail view awaiting MarkRow and KeyValueList migration",
  },
  {
    file: "src/app/question/question-form.tsx",
    tokens: ["px-[3px]", "py-[18px]"],
    reason: "legacy Question card spacing awaiting migration",
  },
  {
    file: "src/app/question/question-presentation.tsx",
    tokens: ["mt-[2.5px]", "mt-[2px]", "px-[3px]", "py-[11px]"],
    reason: "Question card radio alignment and coarse-pointer row padding",
  },
  {
    file: "src/app/recap/RecapSettings.tsx",
    tokens: ["gap-[3px]", "mb-[2px]"],
    reason: "RecapCard miniature preview geometry",
  },
  {
    file: "src/app/recap/marks.tsx",
    tokens: [
      "grid-cols-[1.125rem_minmax(0,1fr)]",
      "grid-cols-[14px_minmax(0,1fr)]",
      "grid-cols-[3.25rem_minmax(0,1fr)]",
    ],
    reason: "RecapCard preserves its existing visual datum",
  },
  {
    file: "src/app/reply/ActionsBody.tsx",
    tokens: ["grid-cols-[minmax(3.25rem,max-content)_minmax(0,1fr)]"],
    reason: "structured reply uses RecapCard label gutter",
  },
  {
    file: "src/app/reply/AdviceBody.tsx",
    tokens: [
      "@min-[27rem]",
      "@min-[42rem]",
      "@min-[56rem]",
      "grid-cols-[minmax(3.25rem,max-content)_minmax(0,1fr)]",
    ],
    reason: "structured reply comparison column thresholds",
  },
  {
    file: "src/app/reply/ChangeBody.tsx",
    tokens: ["grid-cols-[minmax(3.25rem,max-content)_minmax(0,1fr)]"],
    reason: "structured reply uses RecapCard label gutter",
  },
  {
    file: "src/app/reply/DeliveryBody.tsx",
    tokens: [
      "grid-cols-[1.125rem_minmax(0,1fr)_auto]",
      "grid-cols-[14px_minmax(0,1fr)_auto]",
    ],
    reason: "structured reply status rail geometry",
  },
  {
    file: "src/app/reply/LegacyCard.tsx",
    tokens: [
      "@max-[26rem]",
      "grid-cols-[minmax(3.25rem,max-content)_minmax(0,1fr)]",
    ],
    reason: "legacy structured reply card",
  },
  {
    file: "src/app/reply/Panel.tsx",
    tokens: [
      "grid-cols-[1.125rem_minmax(0,1fr)_auto]",
      "grid-cols-[14px_minmax(0,1fr)_auto]",
    ],
    reason: "structured reply status rail geometry",
  },
  {
    file: "src/app/reply/SequenceBody.tsx",
    tokens: ["grid-cols-[minmax(3.25rem,max-content)_minmax(0,1fr)]"],
    reason: "structured reply uses RecapCard label gutter",
  },
  {
    file: "src/app/settings/FeatureSettings.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_5rem_5rem]"],
    reason: "settings matrix columns",
  },
  {
    file: "src/app/settings/UsageSettings.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_6rem_6rem]"],
    reason: "settings matrix columns",
  },
  {
    file: "src/app/settings/ui.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_auto_1.75rem]"],
    reason: "settings control row grid",
  },
  {
    file: "src/app/sidebar/Row.tsx",
    tokens: ["gap-y-[1px]"],
    reason: "sidebar row uses SIDEBAR_GEOMETRY spring heights",
  },
  {
    file: "src/app/sidebar/RowPullRequestBadge.tsx",
    tokens: ["mt-[3px]"],
    reason: "sidebar row optical badge alignment",
  },
  {
    file: "src/app/sidebar/SuggestionMiniatures.tsx",
    tokens: ["mt-[34px]"],
    reason: "sidebar suggestion miniature alignment",
  },
  {
    file: "src/app/sidebar/SuggestionsReview.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_4.5rem]", "py-[7px]"],
    reason: "sidebar suggestion review table",
  },
  {
    file: "src/app/sidebar/ThreadList.tsx",
    tokens: ["gap-[10px]"],
    reason: "sidebar sticky stack gap matched to SpringCollapse math",
  },
  {
    file: "src/app/usage/Flags.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_auto]"],
    reason: "legacy usage flag row awaiting migration",
  },
  {
    file: "src/app/usage/SpendChart.tsx",
    tokens: ["rounded-t-[1px]"],
    reason: "bar chart segment top corner",
  },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : [];
  });
}

function stripComments(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(
      /(^|[^:"'`\\])\/\/[^\n]*/g,
      (match, lead: string) => lead + blank(match.slice(lead.length)),
    );
}

type Finding = { file: string; line: number; rule: string; text: string };

function findings(): {
  found: Finding[];
  unused: { file: string; token: string }[];
} {
  const allowMap = new Map<string, Set<string>>();
  for (const entry of ALLOWED) {
    allowMap.set(entry.file, new Set(entry.tokens));
  }
  const used = new Set<string>();
  const found: Finding[] = [];

  for (const path of sourceFiles(APP)) {
    const file = relative(ROOT, path);
    if (EXEMPT_FILES.has(file) || file.startsWith(EXEMPT_PREFIX)) continue;
    const allowedTokens = allowMap.get(file);
    const lines = stripComments(readFileSync(path, "utf8")).split("\n");
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        for (const match of line.matchAll(rule.pattern)) {
          const text = match[0];
          if (allowedTokens?.has(text)) {
            used.add(`${file}\0${text}`);
            continue;
          }
          found.push({ file, line: index + 1, rule: rule.name, text });
        }
      }
    });
  }

  const unused: { file: string; token: string }[] = [];
  for (const entry of ALLOWED) {
    for (const token of entry.tokens) {
      if (!used.has(`${entry.file}\0${token}`)) {
        unused.push({ file: entry.file, token });
      }
    }
  }
  return { found, unused };
}

describe("app layout system", () => {
  const { found, unused } = findings();

  it("uses layout tokens and primitives instead of arbitrary spacing, radii, grids, and breakpoints", () => {
    expect(found.map((f) => `${f.file}:${f.line} ${f.rule} ${f.text}`)).toEqual(
      [],
    );
  });

  it("keeps no stale allowlist entries", () => {
    expect(unused.map((entry) => `${entry.file}: ${entry.token}`)).toEqual([]);
  });

  it("catches each kind of layout drift", () => {
    const sample = [
      'className="mt-[22px] pl-[26px] gap-[7px]"',
      'className="rounded-[5px] first:rounded-l-[5px]"',
      'className="grid-cols-[16px_minmax(0,1fr)]"',
      'className="@max-[28rem]/doc:grid-cols-1 @min-[40rem]/plan:grid-cols-4"',
    ].join("\n");
    const hits = RULES.flatMap((rule) => [...sample.matchAll(rule.pattern)]);
    expect(hits.map((hit) => hit[0])).toEqual(
      expect.arrayContaining([
        "mt-[22px]",
        "pl-[26px]",
        "gap-[7px]",
        "rounded-[5px]",
        "rounded-l-[5px]",
        "grid-cols-[16px_minmax(0,1fr)]",
        "@max-[28rem]",
        "@min-[40rem]",
      ]),
    );
  });

  it("allows standard 4px Tailwind utilities, canonical breakpoints, and CSS variable calc spacing", () => {
    const sample = [
      'className="mt-5 px-4 py-2 gap-2.5 rounded-md rounded-lg"',
      'className="@max-[24rem]/doc:grid-cols-1 @min-[44rem]/finding:grid-cols-2"',
      'className="pl-[calc(var(--ws-track-mark)+var(--ws-track-mark-gap))] max-w-[58ch]"',
    ].join("\n");
    expect(RULES.flatMap((rule) => [...sample.matchAll(rule.pattern)])).toEqual(
      [],
    );
  });
});
