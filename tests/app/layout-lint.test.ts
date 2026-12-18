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
 * Review modals and shared card/code kits stay on Workstreams' whole-pixel
 * `.ws-t-*` type scale (11 / 12 / 13 / 15 / 18px) without half-pixel drift
 * (`text-[11.5px]`, `text-[12.5px]`, `text-[13.5px]`) or fractional `em`
 * inline-code overrides (`text-[0.923em]`).
 */
const REVIEW_MODAL_AND_KIT_PREFIXES = [
  "src/app/prReview/",
  "src/app/reviewTriage/",
  "src/app/prApproval/",
  "src/app/kits/",
] as const;

const FRACTIONAL_FONT_SIZE_PATTERN =
  /(?<![\w-])text-\[(?:\d+\.\d+px|0\.\d+em)\]/g;

function fractionalFontSizeFindings(): Finding[] {
  const found: Finding[] = [];
  for (const path of sourceFiles(APP)) {
    const file = relative(ROOT, path);
    if (
      !REVIEW_MODAL_AND_KIT_PREFIXES.some((prefix) => file.startsWith(prefix))
    ) {
      continue;
    }
    const lines = stripComments(readFileSync(path, "utf8")).split("\n");
    lines.forEach((line, index) => {
      for (const match of line.matchAll(FRACTIONAL_FONT_SIZE_PATTERN)) {
        found.push({
          file,
          line: index + 1,
          rule: "fractional font size",
          text: match[0],
        });
      }
    });
  }
  return found;
}

/**
 * Permanent layout exemptions grouped by invariant. Active Workstreams UI has
 * zero remaining legacy drift entries; every exemption below must still match
 * in source so the list never accumulates dead entries.
 */
type Exemption = { file: string; tokens: readonly string[]; reason: string };

/** Locked visual baseline preserved from the typography system. */
const RECAP_DATUM_EXEMPT: readonly Exemption[] = [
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
];

/** Sidebar spring collapse height math and ledger geometry (SIDEBAR_GEOMETRY). */
const SIDEBAR_GEOMETRY_EXEMPT: readonly Exemption[] = [
  {
    file: "src/app/sidebar/Row.tsx",
    tokens: ["gap-y-[1px]"],
    reason: "sidebar row uses SIDEBAR_GEOMETRY spring heights",
  },
  {
    file: "src/app/sidebar/SuggestionMiniatures.tsx",
    tokens: ["mt-[34px]"],
    reason: "sidebar suggestion miniature alignment",
  },
  {
    file: "src/app/sidebar/SuggestionsReview.tsx",
    tokens: ["grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_4.5rem]"],
    reason: "sidebar suggestion review ledger columns",
  },
  {
    file: "src/app/sidebar/ThreadList.tsx",
    tokens: ["gap-[10px]"],
    reason: "sidebar sticky stack gap matched to SpringCollapse math",
  },
];

/** Fixed-column tabular data matrices. */
const DATA_MATRIX_EXEMPT: readonly Exemption[] = [
  {
    file: "src/app/page/organize/OrganizeTab.tsx",
    tokens: [
      "grid-cols-[auto_minmax(0,1fr)]",
      "grid-cols-[minmax(0,1fr)_9.5rem_13.5rem]",
    ],
    reason: "Organize suggestion ledger column tracks",
  },
  {
    file: "src/app/pullRequests/PullRequestPopover.tsx",
    tokens: ["grid-cols-[auto_minmax(0,1fr)]"],
    reason: "pull request popover readiness key-value matrix",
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
];

/** Specialized optical chrome and host-parity controls. */
const OPTICAL_CHROME_EXEMPT: readonly Exemption[] = [
  {
    file: "src/app/composer/picker-options.tsx",
    tokens: ["py-[0.3125rem]"],
    reason: "matches BB native composer picker row padding",
  },
  {
    file: "src/app/debug/WindowClipOverlay.tsx",
    tokens: ["rounded-[2px]"],
    reason: "window clip screenshot selection outline",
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
    file: "src/app/usage/SpendChart.tsx",
    tokens: ["rounded-t-[1px]"],
    reason: "bar chart segment top corner",
  },
];

const ALLOWED: readonly Exemption[] = [
  ...RECAP_DATUM_EXEMPT,
  ...SIDEBAR_GEOMETRY_EXEMPT,
  ...DATA_MATRIX_EXEMPT,
  ...OPTICAL_CHROME_EXEMPT,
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

  it("forbids arbitrary fractional font sizes in review modals and shared kits", () => {
    const foundSizes = fractionalFontSizeFindings();
    expect(
      foundSizes.map((f) => `${f.file}:${f.line} ${f.rule} ${f.text}`),
    ).toEqual([]);

    const bad =
      'className="text-[11.5px] text-[12.5px] text-[13.5px] [&_code]:!text-[0.923em]"';
    expect(
      [...bad.matchAll(FRACTIONAL_FONT_SIZE_PATTERN)].map((m) => m[0]),
    ).toEqual([
      "text-[11.5px]",
      "text-[12.5px]",
      "text-[13.5px]",
      "text-[0.923em]",
    ]);

    const good =
      'className="ws-t-h1 ws-t-h2 ws-t-body ws-t-code text-xs text-[length:var(--ws-t-code-size)]"';
    expect([...good.matchAll(FRACTIONAL_FONT_SIZE_PATTERN)]).toEqual([]);
  });
});
