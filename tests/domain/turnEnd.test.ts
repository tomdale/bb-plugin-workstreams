import { describe, expect, it } from "vitest";
import {
  parseTurnEnd,
  turnEndPrompt,
  turnEndSchema,
  type TurnEndInput,
} from "../../src/domain/turnEnd.ts";
import { pullRequestCandidatesFromText } from "../../src/domain/promptPullRequests.ts";
import type { WorkstreamChoiceInput } from "../../src/domain/workstreamChoice.ts";

const workstream = (id: string, name: string, parentId: string | null) => ({
  id,
  name,
  description: "",
  parentId,
  aliases: [] as string[],
});

const choice: WorkstreamChoiceInput = {
  title: null,
  requests: ["Add themes to the viewer"],
  project: "atlas",
  checkout: null,
  workstreams: [
    workstream("atlas", "Atlas", null),
    workstream("billing", "Billing", "atlas"),
    workstream("viewer", "Viewer", "atlas"),
  ],
  hints: [],
  current: { label: "Atlas › Billing", inherited: false },
  digest: "A digest placement must not repeat.",
};

const input: TurnEndInput = {
  title: "New thread",
  titledBy: "none",
  goal: null,
  digest: "Atlas viewer work; themes requested.",
  requests: [{ text: "Add themes to the viewer", initial: true }],
  lastAssistantText: "Added a theme picker.",
  report: null,
  mode: "full",
  listing: { workstream: "Atlas › Billing", parent: null },
  choice,
};

const answer = (fields: Record<string, unknown>) =>
  JSON.stringify({
    recap: "Added a theme picker.",
    state: "review",
    ask: null,
    goal: "Let readers pick a viewer theme.",
    digest: "Atlas viewer themes.",
    title: { verb: "Adding", subject: "Atlas viewer themes" },
    workstream: "atlas/viewer",
    propose: null,
    scopeShift: false,
    ...fields,
  });

describe("turn-end call", () => {
  it("asks for the workstream beside the description only when the workstream choice is supplied", () => {
    const prompt = turnEndPrompt(input);
    expect(prompt).toContain("decide which workstream it belongs in now");
    expect(prompt).toContain("[atlas/viewer] Viewer");
    expect(prompt).toContain("<current_workstream>");
    // The digest appears once, as the call's own memory.
    expect(prompt).not.toContain("A digest placement must not repeat.");
    expect(prompt.match(/<thread_digest>/g)).toHaveLength(1);
    const schemaKeys = Object.keys(turnEndSchema(input).properties as object);
    expect(schemaKeys).toEqual(
      expect.arrayContaining([
        "recap",
        "digest",
        "title",
        "rationale",
        "workstream",
        "propose",
      ]),
    );
    expect(schemaKeys.indexOf("rationale")).toBeLessThan(
      schemaKeys.indexOf("workstream"),
    );

    const alone = { ...input, choice: null };
    expect(turnEndPrompt(alone)).not.toContain("workstream_tree");
    expect(turnEndSchema(alone).properties).not.toHaveProperty("workstream");
  });

  it("titles the thread beside the workstream it chose", () => {
    const output = parseTurnEnd(answer({}), input);
    expect(output.workstream).toEqual({
      workstreamId: "viewer",
      proposed: null,
      scopeShift: false,
    });
    expect(output.title).toBe("Adding viewer themes");
    expect(output.status?.state).toBe("complete");
  });

  it("refuses an invalid workstream without losing the description", () => {
    const output = parseTurnEnd(answer({ workstream: "atlas" }), input);
    expect(output.workstream).toBeNull();
    expect(output.workstreamError).toMatch(/Invalid workstream/);
    expect(output.status?.recap).toBe("Added a theme picker.");
    expect(output.goal).toBe("Let readers pick a viewer theme.");
  });

  it("requests and normalizes fallback next actions only when suggestNext is true and no report exists", () => {
    expect(turnEndPrompt(input)).not.toContain("- next:");
    expect(turnEndSchema(input).properties).not.toHaveProperty("next");

    const fallbackInput: TurnEndInput = { ...input, suggestNext: true };
    const prompt = turnEndPrompt(fallbackInput);
    expect(prompt).toContain("- next:");
    expect(turnEndSchema(fallbackInput).properties).toHaveProperty("next");

    const parsed = parseTurnEnd(
      answer({
        state: "needs-input",
        ask: "Archive Batch 1?",
        next: [
          {
            title: "  Archive 28 clear threads. ",
            message:
              "Archive the 28 clear Batch 1 threads and keep PR #42 open.",
            description: "Skips the unfinished CLI review thread.",
          },
          {
            title: "Archive all 29 threads",
            message:
              "Archive the 28 clear Batch 1 threads and keep PR #42 open",
            description: null,
          },
          { title: "", message: "Invalid empty title" },
          {
            title:
              "A very long fallback button title exceeding twenty eight chars",
            message: "Skip cleanup and move on to Batch 2.",
            description: "Skip cleanup and move on to Batch 2.",
          },
          {
            title: "Review Batch 2",
            message: "Show me Batch 2 open PR threads.",
            description: null,
          },
          {
            title: "Fourth gets dropped",
            message: "Should never appear.",
            description: null,
          },
        ],
      }),
      fallbackInput,
    );
    expect(parsed.next).toEqual([
      {
        title: "Archive 28 clear threads",
        message: "Archive the 28 clear Batch 1 threads and keep PR #42 open",
        description: "Skips the unfinished CLI review thread",
      },
      {
        title: "A very long fallback…",
        message: "Skip cleanup and move on to Batch 2",
      },
      {
        title: "Review Batch 2",
        message: "Show me Batch 2 open PR threads",
      },
    ]);

    // When the agent reported its own recap, suggestNext is ignored.
    const reportedInput: TurnEndInput = {
      ...fallbackInput,
      report: { state: "complete", headline: "Done", latest: ["Shipped"] },
    };
    expect(turnEndPrompt(reportedInput)).not.toContain("- next:");
    expect(turnEndSchema(reportedInput).properties).not.toHaveProperty("next");
    expect(
      parseTurnEnd(
        answer({ next: [{ title: "X", message: "Y", description: null }] }),
        reportedInput,
      ).next,
    ).toBeUndefined();
  });

  it("widens the assistant excerpt budget when suggestNext is true", () => {
    const longReply = `HEAD_${"a".repeat(2200)}MIDDLE_${"b".repeat(1000)}_TAIL`;
    const basePrompt = turnEndPrompt({
      ...input,
      lastAssistantText: longReply,
    });
    const nextPrompt = turnEndPrompt({
      ...input,
      lastAssistantText: longReply,
      suggestNext: true,
    });
    expect(nextPrompt.length).toBeGreaterThan(basePrompt.length + 1000);
  });

  it("asks for relevant pull requests only when candidates are supplied", () => {
    expect(turnEndPrompt(input)).not.toContain("<pull_request_candidates>");
    expect(turnEndSchema(input).properties).not.toHaveProperty(
      "trackPullRequests",
    );
    const withCandidates: TurnEndInput = {
      ...input,
      pullRequests: [
        {
          url: "https://github.com/acme/monorepo/pull/77",
          repository: "acme/monorepo",
          number: 77,
        },
        {
          url: "https://github.com/acme/monorepo/pull/12",
          repository: "acme/monorepo",
          number: 12,
        },
      ],
    };
    const prompt = turnEndPrompt(withCandidates);
    expect(prompt).toContain("<pull_request_candidates>");
    expect(prompt).toContain(
      "- [pr1] acme/monorepo#77 (https://github.com/acme/monorepo/pull/77)",
    );
    expect(prompt).toContain("- trackPullRequests:");
    const schema = turnEndSchema(withCandidates) as {
      properties: {
        trackPullRequests: { items: { enum: string[] } };
      };
    };
    expect(schema.properties.trackPullRequests.items.enum).toEqual([
      "pr1",
      "pr2",
    ]);
    expect(
      parseTurnEnd(
        answer({ trackPullRequests: ["pr1", "unknown"] }),
        withCandidates,
      ).trackPullRequests,
    ).toEqual(["https://github.com/acme/monorepo/pull/77"]);
    // Malformed trackPullRequests falls back to [] without breaking analysis.
    const malformed = parseTurnEnd(
      answer({ trackPullRequests: "not-an-array" }),
      withCandidates,
    );
    expect(malformed.trackPullRequests).toEqual([]);
    expect(malformed.goal).toBe("Let readers pick a viewer theme.");
  });

  it("includes linked pull request titles in full mode and omits them in status mode", () => {
    const withLinked: TurnEndInput = {
      ...input,
      linkedPullRequests: [
        {
          repository: "acme/cli",
          number: 482,
          state: "OPEN",
          title: "Add batch shelf export commands",
        },
      ],
    };
    const fullPrompt = turnEndPrompt(withLinked);
    expect(fullPrompt).toContain("<linked_pull_requests>");
    expect(fullPrompt).toContain(
      "- acme/cli#482 (open) — Add batch shelf export commands",
    );
    const statusPrompt = turnEndPrompt({
      ...withLinked,
      mode: "status",
      choice: null,
    });
    expect(statusPrompt).not.toContain("<linked_pull_requests>");
  });
});

describe("pullRequestCandidatesFromText with known pull requests", () => {
  const known = [
    {
      url: "https://github.com/acme/cli/pull/482",
      repository: "acme/cli",
      number: 482,
      title: "Add batch shelf export commands",
      state: "OPEN" as const,
    },
    {
      url: "https://github.com/acme/web/pull/10",
      repository: "acme/web",
      number: 10,
      title: "Add theme picker",
      state: "OPEN" as const,
    },
    {
      url: "https://github.com/acme/api/pull/10",
      repository: "acme/api",
      number: 10,
      title: "Fix retry backoff",
      state: "MERGED" as const,
    },
  ];

  it("enriches full URLs from known pull requests and resolves explicit repo and unambiguous shorthand mentions", () => {
    expect(
      pullRequestCandidatesFromText(
        [
          "Check status of https://github.com/acme/cli/pull/482",
          "Compare against acme/api#10",
        ],
        { knownPullRequests: known },
      ),
    ).toEqual([
      {
        url: "https://github.com/acme/cli/pull/482",
        repository: "acme/cli",
        number: 482,
        title: "Add batch shelf export commands",
        state: "OPEN",
      },
      {
        url: "https://github.com/acme/api/pull/10",
        repository: "acme/api",
        number: 10,
        title: "Fix retry backoff",
        state: "MERGED",
      },
    ]);

    expect(
      pullRequestCandidatesFromText(["Fix lint errors on PR #482"], {
        knownPullRequests: known,
      }),
    ).toEqual([
      {
        url: "https://github.com/acme/cli/pull/482",
        repository: "acme/cli",
        number: 482,
        title: "Add batch shelf export commands",
        state: "OPEN",
      },
    ]);
  });

  it("skips ambiguous shorthand numbers, bare #N mentions, and already-linked PRs", () => {
    // Two known PRs share number 10, so bare "PR #10" is ambiguous.
    expect(
      pullRequestCandidatesFromText(["Check PR #10 and #482"], {
        knownPullRequests: known,
      }),
    ).toEqual([]);
    // Already-linked URLs are skipped regardless of mention style.
    expect(
      pullRequestCandidatesFromText(["Check PR #482"], {
        linked: new Set(["https://github.com/acme/cli/pull/482"]),
        knownPullRequests: known,
      }),
    ).toEqual([]);
  });
});
