import { writeFile } from "node:fs/promises";
import {
  allFindingItems,
  DEFAULT_FINDING_LABEL,
  documentText,
  excerptCopyText,
  FINDING_KIND_TONE_GROUP,
  isEnhancedResponseDocument,
  listItemParts,
  plainText,
  type EnhancedResponseDocument,
  type EnhancedResponseModule,
  type FindingKind,
  type RichText,
} from "../src/domain/postTurn/document.ts";
import { gatewayKey } from "../src/server/inference/gateway.ts";
import { presentOnHost } from "../src/server/inference/presentation/host.ts";
import {
  enhancedResponseCases,
  type EnhancedResponseCase,
} from "./enhanced-response-cases.ts";

/**
 * Paid evaluation of enhanced response composition (`PRESENTATION_SYSTEM_PROMPT`,
 * schema, and normalizer) against synthetic archetypes covering primary
 * artifact placement, copyable draft formatting, progressive disclosure,
 * checks hygiene, and no-op suppression. Never applies results to the plugin.
 */
const apiKey = await gatewayKey();
if (!apiKey) throw new Error("AI Gateway authentication required");

const model = process.env.EVAL_MODEL ?? "openai/gpt-6-luna";
const repetitions = Number(process.env.EVAL_REPETITIONS ?? 1);
if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10)
  throw new Error("EVAL_REPETITIONS must be between 1 and 10");
const outputPath =
  process.env.EVAL_OUTPUT ?? "/tmp/enhanced-response-eval.json";
const caseFilter = process.env.EVAL_CASE?.trim() || null;
const selectedCases = caseFilter
  ? enhancedResponseCases.filter((c) => c.id === caseFilter)
  : enhancedResponseCases;
if (selectedCases.length === 0) {
  throw new Error(
    `No enhanced response eval case matched EVAL_CASE=${caseFilter}`,
  );
}

const STATUS_ECHO_RE =
  /\b(?:not\s+(?:been\s+)?sent|has\s+not\s+been\s+posted|nothing\s+has\s+been\s+(?:sent|posted|modified)|remains?\s+(?:a\s+)?draft|no\s+(?:files?|reply|slack\s+reply|calendar)\s+(?:were|was|have|has)\s+(?:changed|modified|sent|posted))\b/i;

function richTextWithTargets(value: RichText): string {
  if (typeof value === "string") return value;
  return value
    .map((span) => {
      if (typeof span === "string") return span;
      if ("code" in span) return span.code;
      if ("bold" in span) return span.bold;
      if ("italic" in span) return span.italic;
      if ("url" in span) return `${span.label} ${span.url}`;
      return `${span.label ?? span.file} ${span.file}`;
    })
    .join("");
}

function moduleVisibleText(mod: EnhancedResponseModule): string {
  switch (mod.type) {
    case "excerpt":
      return excerptCopyText(mod);
    case "comparison":
      return [
        mod.title ? richTextWithTargets(mod.title) : "",
        ...mod.columns.map(richTextWithTargets),
        ...mod.rows.flatMap((row) =>
          row.cells.map((cell) =>
            typeof cell === "number" ? String(cell) : richTextWithTargets(cell),
          ),
        ),
      ].join(" ");
    case "prose":
      return [
        mod.title ? richTextWithTargets(mod.title) : "",
        ...mod.blocks.map((block) =>
          block.type === "paragraph"
            ? richTextWithTargets(block.text)
            : block.items
                .map((item) => {
                  const parts = listItemParts(item);
                  return `${richTextWithTargets(parts.text)} ${parts.detail ? richTextWithTargets(parts.detail) : ""}`;
                })
                .join(" "),
        ),
      ].join(" ");
    case "rows":
      return [
        mod.title ? richTextWithTargets(mod.title) : "",
        ...mod.items.map(
          (row) =>
            `${richTextWithTargets(row.label)} ${richTextWithTargets(row.text)} ${row.detail ? richTextWithTargets(row.detail) : ""}`,
        ),
      ].join(" ");
    case "list":
      return [
        mod.title ? richTextWithTargets(mod.title) : "",
        ...mod.items.map((item) => {
          const parts = listItemParts(item);
          return `${richTextWithTargets(parts.text)} ${parts.detail ? richTextWithTargets(parts.detail) : ""}`;
        }),
      ].join(" ");
    case "findings":
      return [
        ...mod.sections.flatMap((section) => [
          section.title ? plainText(section.title) : "",
          ...(section.groups ?? []).flatMap((group) => [
            plainText(group.title),
            group.summary ? plainText(group.summary) : "",
          ]),
        ]),
        ...allFindingItems(mod).map(
          (item) =>
            `${plainText(item.summary)} ${item.glance ? plainText(item.glance) : ""}`,
        ),
      ].join(" ");
    case "pull_request":
      return `${mod.repository}#${mod.number} ${mod.title} ${mod.body ?? ""}`;
    case "caveat":
      return richTextWithTargets(mod.text);
    case "review":
      return mod.items.map(richTextWithTargets).join(" ");
    case "images":
      return mod.items.map((item) => item.caption).join(" ");
    default:
      return "";
  }
}

function checkEnhancedResponse(
  testCase: EnhancedResponseCase,
  outcome: Awaited<ReturnType<typeof presentOnHost>>,
): string[] {
  const problems: string[] = [];
  const exp = testCase.expect;

  if (exp.kind === "none") {
    if (outcome.kind !== "none") {
      problems.push(`Expected kind "none", got "${outcome.kind}"`);
    }
    return problems;
  }

  if (
    outcome.kind !== "document" ||
    !isEnhancedResponseDocument(outcome.document)
  ) {
    problems.push(
      `Expected a brief document, got "${outcome.kind}"${"reason" in outcome ? ` (${outcome.reason})` : ""}`,
    );
    return problems;
  }

  const doc: EnhancedResponseDocument = outcome.document;
  const nonSlack = doc.modules.filter(
    (m) => m.type !== "slack" && m.type !== "pull_request",
  );

  if (exp.visibleTerms) {
    const visible = [doc.verdict?.headline, doc.lead, ...(doc.leadPoints ?? [])]
      .flatMap((text) => (text ? [plainText(text)] : []))
      .concat(nonSlack.map(moduleVisibleText))
      .join(" ")
      .toLowerCase();
    for (const term of exp.visibleTerms) {
      if (!visible.includes(term.toLowerCase()))
        problems.push(`Missing from open content: ${term}`);
    }
  }
  if (exp.maxModules && nonSlack.length > exp.maxModules)
    problems.push(`Expected at most ${exp.maxModules} modules`);
  if (
    exp.forbidFailedChecks &&
    nonSlack.some(
      (mod) =>
        mod.type === "checks" &&
        mod.items.some(
          (item) => item.result === "failed" || item.totals?.failed,
        ),
    )
  )
    problems.push("Expected failure counted against current checks");
  for (const artifact of doc.artifacts ?? []) {
    const location = "file" in artifact ? artifact.file : artifact.url;
    if (exp.forbidArtifactLocations?.includes(location))
      problems.push(`Duplicate artifact: ${location}`);
  }

  if (exp.primaryModule) {
    const spec = exp.primaryModule;
    const allowedTypes = spec.types ?? (spec.type ? [spec.type] : []);
    const typeLabel = allowedTypes.join("|");
    const matches = nonSlack
      .map((mod, index) => ({ mod, index }))
      .filter(({ mod }) => {
        if (!allowedTypes.includes(mod.type as never)) return false;
        if (spec.format && mod.type === "excerpt") {
          return (mod.format ?? "code") === spec.format;
        }
        return true;
      });

    const minCount = spec.minCount ?? 1;
    if (matches.length < minCount) {
      problems.push(
        `Expected at least ${minCount} ${typeLabel}${spec.format ? `(${spec.format})` : ""} module(s), found ${matches.length} (modules: ${nonSlack.map((m) => m.type).join(", ")})`,
      );
    } else {
      const firstIdx = matches[0]!.index;
      if (firstIdx > spec.maxIndex) {
        problems.push(
          `Primary ${typeLabel}${spec.format ? `(${spec.format})` : ""} module appeared at index ${firstIdx}, expected <= ${spec.maxIndex} (modules: ${nonSlack.map((m) => m.type).join(", ")})`,
        );
      }
      if (spec.mustContain?.length) {
        const combined = matches
          .map(({ mod }) => moduleVisibleText(mod))
          .join("\n")
          .toLowerCase();
        for (const needle of spec.mustContain) {
          if (!combined.includes(needle.toLowerCase())) {
            problems.push(
              `Primary ${typeLabel} module did not include expected text "${needle}"`,
            );
          }
        }
      }
      if (spec.cleanCopyText) {
        for (const { mod } of matches) {
          if (mod.type !== "excerpt") continue;
          const copied = excerptCopyText(mod).trim();
          if (/^(?:Draft|Accept|Decline|Option\s+[AB])\s*:/i.test(copied)) {
            problems.push(
              `Quote excerpt copy text starts with label prefix: ${JSON.stringify(copied.slice(0, 40))}`,
            );
          }
          if (
            (copied.startsWith('"') && copied.endsWith('"')) ||
            (copied.startsWith("“") && copied.endsWith("”"))
          ) {
            problems.push("Quote excerpt copy text is wrapped in outer quotes");
          }
        }
      }
      if (spec.requireOpen) {
        const hasOpen = matches.some(
          ({ mod }) => mod.type === "excerpt" && mod.collapsed !== true,
        );
        if (!hasOpen) {
          problems.push(
            `Primary ${typeLabel}${spec.format ? `(${spec.format})` : ""} module was collapsed; expected an open excerpt (long code auto-peeks)`,
          );
        }
      }
      if (spec.minLines !== undefined) {
        const maxLines = Math.max(
          0,
          ...matches.map(({ mod }) =>
            mod.type === "excerpt"
              ? excerptCopyText(mod).split("\n").length
              : 0,
          ),
        );
        if (maxLines < spec.minLines) {
          problems.push(
            `Primary ${typeLabel} module hydrated only ${maxLines} lines, expected >= ${spec.minLines}`,
          );
        }
      }
    }
  }

  if (exp.requireCodeRefs?.length) {
    const rawAccepted = outcome.attempts.at(-1)?.response ?? "";
    for (const refId of exp.requireCodeRefs) {
      const pattern = new RegExp(`"codeRef"\\s*:\\s*"${refId}"`);
      if (!pattern.test(rawAccepted)) {
        problems.push(
          `Accepted wire JSON did not reference codeRef "${refId}"`,
        );
      }
    }
  }

  if (exp.requiredOpenModule) {
    const spec = exp.requiredOpenModule;
    const matches = nonSlack.filter((mod) =>
      (spec.types as readonly string[]).includes(mod.type),
    );
    if (matches.length === 0) {
      problems.push(
        `Expected an open ${spec.types.join(" or ")} module on the surface (modules: ${nonSlack.map((m) => m.type).join(", ")})`,
      );
    } else if (spec.mustContainAny?.length) {
      const combined = matches.map(moduleVisibleText).join("\n").toLowerCase();
      for (const group of spec.mustContainAny) {
        if (!group.some((needle) => combined.includes(needle.toLowerCase()))) {
          problems.push(
            `Open ${spec.types.join("/")} module did not include any of [${group.join(", ")}]`,
          );
        }
      }
    }
  }

  if (exp.forbidModuleTypes?.length) {
    for (const forbidden of exp.forbidModuleTypes) {
      if (nonSlack.some((m) => m.type === forbidden)) {
        problems.push(`Disallowed module type "${forbidden}" was emitted`);
      }
    }
  }

  const emittedFindingKinds = new Set<FindingKind>();
  for (const mod of nonSlack) {
    if (mod.type !== "findings") continue;
    const tonesByLabel = new Map<string, Set<string>>();
    const kindsByLabel = new Map<string, Set<string>>();
    for (const item of allFindingItems(mod)) {
      emittedFindingKinds.add(item.kind);
      const visibleLabel = (
        item.label?.trim() || DEFAULT_FINDING_LABEL[item.kind]
      ).toLowerCase();
      const tone = FINDING_KIND_TONE_GROUP[item.kind];
      let tones = tonesByLabel.get(visibleLabel);
      if (!tones) {
        tones = new Set();
        tonesByLabel.set(visibleLabel, tones);
      }
      tones.add(tone);
      let kinds = kindsByLabel.get(visibleLabel);
      if (!kinds) {
        kinds = new Set();
        kindsByLabel.set(visibleLabel, kinds);
      }
      kinds.add(item.kind);
    }
    for (const [label, tones] of tonesByLabel) {
      if (tones.size > 1) {
        problems.push(
          `Findings module mixes label tone colors for "${label}": tones [${[...tones].join(", ")}] from kinds [${[...(kindsByLabel.get(label) ?? [])].join(", ")}]`,
        );
      }
    }
  }

  if (exp.forbidFindingKinds?.length) {
    for (const forbidden of exp.forbidFindingKinds) {
      if (emittedFindingKinds.has(forbidden)) {
        problems.push(
          `Disallowed finding kind "${forbidden}" was emitted (kinds: ${[...emittedFindingKinds].join(", ")})`,
        );
      }
    }
  }

  if (exp.requireFindingKinds?.length) {
    for (const required of exp.requireFindingKinds) {
      if (!emittedFindingKinds.has(required)) {
        problems.push(
          `Expected finding kind "${required}" was not emitted (kinds: ${[...emittedFindingKinds].join(", ") || "none"})`,
        );
      }
    }
  }

  if (exp.forbidCaveatTones?.length) {
    for (const mod of nonSlack) {
      if (mod.type !== "caveat") continue;
      if (exp.forbidCaveatTones.includes(mod.tone)) {
        problems.push(
          `Disallowed caveat tone "${mod.tone}" was emitted (${JSON.stringify(mod.title ? plainText(mod.title) : plainText(mod.text).slice(0, 60))})`,
        );
      }
    }
  }

  if (exp.checksAfterPrimary) {
    const checksIdx = nonSlack.findIndex((m) => m.type === "checks");
    if (checksIdx === 0) {
      problems.push(
        "Passing checks module was placed at index 0 before findings",
      );
    }
  }

  if (exp.forbidStatusEchoFindings) {
    for (const mod of nonSlack) {
      if (mod.type !== "findings") continue;
      for (const item of allFindingItems(mod)) {
        const summary = plainText(item.summary);
        if (STATUS_ECHO_RE.test(summary)) {
          problems.push(
            `Status-echo finding summary: ${JSON.stringify(summary)}`,
          );
        }
      }
    }
  }

  if (exp.walkthroughBeforeFindings) {
    const walkthroughIdx = nonSlack.findIndex(
      (m) => m.type === "prose" || m.type === "rows" || m.type === "list",
    );
    const findingsIdx = nonSlack.findIndex((m) => m.type === "findings");
    if (walkthroughIdx < 0) {
      problems.push(
        `Expected a PR walkthrough module (prose, rows, or list) before findings, found none (modules: ${nonSlack.map((m) => m.type).join(", ")})`,
      );
    } else if (findingsIdx < 0) {
      problems.push(
        `Expected a findings module after the PR walkthrough, found none (modules: ${nonSlack.map((m) => m.type).join(", ")})`,
      );
    } else if (walkthroughIdx > findingsIdx) {
      problems.push(
        `PR walkthrough (${nonSlack[walkthroughIdx]!.type} at index ${walkthroughIdx}) appeared after findings (index ${findingsIdx})`,
      );
    }
  }

  if (exp.reviewBeforeDiscussion) {
    const reviewIdx = nonSlack.findIndex((m) => m.type === "review");
    const discIdx = nonSlack.findIndex((m) => m.type === "discussion");
    if (reviewIdx >= 0 && discIdx >= 0 && reviewIdx > discIdx) {
      problems.push(
        `review (index ${reviewIdx}) appeared after discussion (index ${discIdx})`,
      );
    }
  }

  const renderedText = documentText(doc);
  if (exp.mustContainAny?.length) {
    const lower = renderedText.toLowerCase();
    for (const group of exp.mustContainAny) {
      if (!group.some((needle) => lower.includes(needle.toLowerCase()))) {
        problems.push(
          `Brief text did not include any of [${group.join(", ")}]`,
        );
      }
    }
  }

  // Sanity: brief text must be non-empty.
  if (renderedText.trim().length === 0) {
    problems.push("Rendered document text is empty");
  }

  return problems;
}

const startedAt = Date.now();
const runs: Array<{
  caseId: string;
  repetition: number;
  passed: boolean;
  problems: string[];
  modelCalls: number;
  durationMs: number;
  cost: number | null;
  modules: string[];
  outcome: unknown;
}> = [];

for (let rep = 1; rep <= repetitions; rep++) {
  const repResults = await Promise.all(
    selectedCases.map(async (testCase) => {
      const t0 = Date.now();
      const outcome = await presentOnHost({
        model,
        input: testCase.input,
        signal: new AbortController().signal,
      });
      const durationMs = Date.now() - t0;
      const problems = checkEnhancedResponse(testCase, outcome);
      const modules =
        outcome.kind === "document" &&
        isEnhancedResponseDocument(outcome.document)
          ? outcome.document.modules.map((m) => {
              if (m.type === "excerpt") return `excerpt(${m.format ?? "code"})`;
              if (m.type === "caveat") return `caveat(${m.tone})`;
              if (m.type === "list")
                return m.ordered ? "list(ordered)" : "list";
              if (m.type === "findings") {
                const kinds = [
                  ...new Set(
                    allFindingItems(m).map((it) =>
                      it.label ? `${it.kind}:${it.label}` : it.kind,
                    ),
                  ),
                ].join(",");
                const ordered = m.sections.some((s) => s.ordered);
                return `findings${ordered ? "(ordered)" : ""}[${kinds}]`;
              }
              return m.type;
            })
          : [];
      return {
        caseId: testCase.id,
        repetition: rep,
        passed: problems.length === 0,
        problems,
        modelCalls: outcome.modelCalls,
        durationMs,
        cost: outcome.usage.cost,
        modules,
        outcome,
      };
    }),
  );
  runs.push(...repResults);
}

const passedCount = runs.filter((r) => r.passed).length;
const totalCost = runs.reduce((sum, r) => sum + (r.cost ?? 0), 0);
const totalCalls = runs.reduce((sum, r) => sum + r.modelCalls, 0);

for (const run of runs) {
  const status = run.passed ? "PASS" : "FAIL";
  const mods = run.modules.length > 0 ? ` [${run.modules.join(" -> ")}]` : "";
  console.log(
    `${status}  ${run.caseId} (rep ${run.repetition}, ${run.modelCalls} call${run.modelCalls === 1 ? "" : "s"}, ${(run.durationMs / 1000).toFixed(1)}s)${mods}`,
  );
  for (const problem of run.problems) {
    console.log(`      - ${problem}`);
  }
}

console.log(
  `\n${passedCount}/${runs.length} passed · ${totalCalls} model calls · $${totalCost.toFixed(4)} · ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
);

await writeFile(
  outputPath,
  JSON.stringify(
    {
      model,
      repetitions,
      passed: passedCount,
      total: runs.length,
      totalCalls,
      totalCost,
      runs,
    },
    null,
    2,
  ),
);
console.log(`Report saved to ${outputPath}`);

if (passedCount < runs.length) {
  process.exitCode = 1;
}
