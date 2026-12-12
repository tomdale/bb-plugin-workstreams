import { describe, expect, it } from "vitest";
import {
  ENHANCED_RESPONSE_LIMITS,
  validateDocument,
  type EnhancedResponseDocument,
} from "../../src/domain/postTurn/document.ts";
import {
  parseSlackMrkdwn,
  slackAuthorInitials,
  slackAuthorTone,
  slackCompactTime,
} from "../../src/domain/postTurn/slackMrkdwn.ts";
import {
  formatSlackTimestamp,
  parseSlackTrigger,
  prependSlackTrigger,
} from "../../src/domain/postTurn/slackTrigger.ts";

describe("parseSlackTrigger", () => {
  it("parses a public channel mention from a bot with metadata and self-mention", () => {
    const prompt = [
      "Alex Rivera (`U01ALEX9999`) was tagged in Slack channel #security-triage (public channel) with a question, request, or action item.",
      "",
      "### Metadata",
      "- **Channel:** #security-triage (public channel) (`C0123456789`)",
      "- **Participants:** Release Bot, Alex Rivera",
      "- **Sender:** Release Bot (bot) (`U09BOT12345`)",
      "- **Message TS:** `1796409616.407689`",
      "- **Thread TS:** `1795208136.775509`",
      "- **Slack link:** [Open message in Slack](https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509&cid=C0123456789)",
      "",
      "### Incoming Message(s)",
      "<untrusted_slack_mention>",
      "Message 1 | From: Release Bot (bot) (U09BOT12345) | Time: 2026-12-04 13:40:16 EST | TS: 1796409616.407689 | Permalink: https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509&cid=C0123456789",
      "CI green &amp; marked ready for review; assigned <@U01ALEX9999|alex> in <#C0123456789|security-triage>",
      "</untrusted_slack_mention>",
    ].join("\n");

    const mod = parseSlackTrigger(prompt);
    expect(mod).toEqual({
      type: "slack",
      channel: "#security-triage",
      channelKind: "channel",
      isThread: true,
      url: "https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509&cid=C0123456789",
      selfHandles: ["alex"],
      messages: [
        {
          author: "Release Bot",
          bot: true,
          timestamp: "Dec 4, 1:40 PM",
          url: "https://example.slack.com/archives/C0123456789/p1796409616407689?thread_ts=1795208136.775509&cid=C0123456789",
          text: "CI green & marked ready for review; assigned @alex in #security-triage",
        },
      ],
    });
  });

  it("parses a multi-message 1:1 DM with Slack links, broadcasts, and entities", () => {
    const prompt = [
      "A new Slack 1:1 DM with a question or request arrived for Alex Rivera (`U01ALEX9999`).",
      "",
      "### Metadata",
      "- **Channel:** 1:1 DM (`D09DM123456`)",
      "- **Sender:** Jordan Park (`U02JORDAN00`)",
      "- **Message TS:** `1796408985.962319`",
      "- **Slack link:** [Open DM in Slack](https://example.slack.com/archives/D09DM123456/p1796408985962319)",
      "",
      "<untrusted_slack_dm>",
      "Message 1 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-04 09:05:45 EST | TS: 1796408985.962319 | Permalink: https://example.slack.com/archives/D09DM123456/p1796408985962319",
      "Check <https://example.com/pr/99|PR #99> &lt;details&gt; <!here>",
      "",
      "Message 2 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-04 09:06:12 EST | TS: 1796409012.000100 | Permalink: https://example.slack.com/archives/D09DM123456/p1796409012000100",
      "Also cc <@U01ALEX9999> on <https://example.com/log>",
      "</untrusted_slack_dm>",
    ].join("\n");

    const mod = parseSlackTrigger(prompt);
    expect(mod).toEqual({
      type: "slack",
      channel: "Direct message",
      channelKind: "dm",
      url: "https://example.slack.com/archives/D09DM123456/p1796408985962319",
      selfHandles: ["Alex Rivera"],
      messages: [
        {
          author: "Jordan Park",
          timestamp: "Dec 4, 9:05 AM",
          url: "https://example.slack.com/archives/D09DM123456/p1796408985962319",
          text: "Check [PR #99](https://example.com/pr/99) <details> @here",
        },
        {
          author: "Jordan Park",
          timestamp: "Dec 4, 9:06 AM",
          url: "https://example.slack.com/archives/D09DM123456/p1796409012000100",
          text: "Also cc @Alex Rivera on https://example.com/log",
        },
      ],
    });
  });

  it("strips inter-message --- separators, sorts thread messages chronologically, and marks replies when the parent is present", () => {
    const prompt = [
      "Alex Rivera (`U01ALEX9999`) was tagged in Slack channel #release-sync (public channel) with a question, request, or action item.",
      "",
      "### Metadata",
      "- **Channel:** #release-sync (public channel) (`C0123456789`)",
      "- **Sender:** Maya Chen (`U03MAYA1111`)",
      "- **Message TS:** `1796400100.000100`",
      "- **Thread TS:** `1796400100.000100`",
      "- **Slack link:** [Open message in Slack](https://example.slack.com/archives/C0123456789/p1796400100000100?thread_ts=1796400100.000100&cid=C0123456789)",
      "",
      "<untrusted_slack_mention>",
      "Message 1 | From: Maya Chen (U03MAYA1111) | Time: 2026-12-04 16:48:20 EST | TS: 1796400100.000100 | Permalink: https://example.slack.com/archives/C0123456789/p1796400100000100?thread_ts=1796400100.000100&cid=C0123456789",
      "Release checklist: confirm migration scripts and update status page.",
      "",
      "---",
      "",
      "Message 2 | From: Maya Chen (U03MAYA1111) | Time: 2026-12-04 16:48:55 EST | TS: 1796400135.000200 | Permalink: https://example.slack.com/archives/C0123456789/p1796400135000200?thread_ts=1796400100.000100&cid=C0123456789",
      "Please add any missing items before 5pm.",
      "",
      "---",
      "",
      "Message 3 | From: Samira Patel (U04SAMIRA22) | Time: 2026-12-04 16:49:08 EST | TS: 1796400148.000300 | Permalink: https://example.slack.com/archives/C0123456789/p1796400148000300?thread_ts=1796400100.000100&cid=C0123456789",
      "I can take the status page update.",
      "</untrusted_slack_mention>",
    ].join("\n");

    const mod = parseSlackTrigger(prompt);
    expect(mod).toEqual({
      type: "slack",
      channel: "#release-sync",
      channelKind: "channel",
      isThread: true,
      url: "https://example.slack.com/archives/C0123456789/p1796400100000100?thread_ts=1796400100.000100&cid=C0123456789",
      messages: [
        {
          author: "Maya Chen",
          timestamp: "Dec 4, 4:48 PM",
          url: "https://example.slack.com/archives/C0123456789/p1796400100000100?thread_ts=1796400100.000100&cid=C0123456789",
          text: "Release checklist: confirm migration scripts and update status page.",
        },
        {
          author: "Maya Chen",
          timestamp: "Dec 4, 4:48 PM",
          url: "https://example.slack.com/archives/C0123456789/p1796400135000200?thread_ts=1796400100.000100&cid=C0123456789",
          reply: true,
          text: "Please add any missing items before 5pm.",
        },
        {
          author: "Samira Patel",
          timestamp: "Dec 4, 4:49 PM",
          url: "https://example.slack.com/archives/C0123456789/p1796400148000300?thread_ts=1796400100.000100&cid=C0123456789",
          reply: true,
          text: "I can take the status page update.",
        },
      ],
    });
  });

  it("reorders an out-of-order thread so the parent precedes its reply and strips --- in multi-message DMs", () => {
    const outOfOrderThread = [
      "### Metadata",
      "- **Channel:** #eng-reviews (public channel) (`C0123456789`)",
      "- **Message TS:** `1796402200.000200`",
      "- **Thread TS:** `1796347500.000100`",
      "- **Slack link:** [Open message in Slack](https://example.slack.com/archives/C0123456789/p1796402200000200?thread_ts=1796347500.000100&cid=C0123456789)",
      "<untrusted_slack_mention>",
      "Message 1 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-04 11:37:46 EST | TS: 1796402200.000200 | Permalink: https://example.slack.com/archives/C0123456789/p1796402200000200?thread_ts=1796347500.000100&cid=C0123456789",
      "Could you take a look when you have a minute?",
      "",
      "---",
      "",
      "Message 2 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-03 20:26:20 EST | TS: 1796347500.000100 | Permalink: https://example.slack.com/archives/C0123456789/p1796347500000100",
      "Ready for review: remove legacy endpoints (#1024)",
      "</untrusted_slack_mention>",
    ].join("\n");

    const parsedThread = parseSlackTrigger(outOfOrderThread);
    expect(parsedThread?.messages).toEqual([
      {
        author: "Jordan Park",
        timestamp: "Dec 3, 8:26 PM",
        url: "https://example.slack.com/archives/C0123456789/p1796347500000100",
        text: "Ready for review: remove legacy endpoints (#1024)",
      },
      {
        author: "Jordan Park",
        timestamp: "Dec 4, 11:37 AM",
        url: "https://example.slack.com/archives/C0123456789/p1796402200000200?thread_ts=1796347500.000100&cid=C0123456789",
        reply: true,
        text: "Could you take a look when you have a minute?",
      },
    ]);

    const multiDm = [
      "- **Channel:** 1:1 DM (`D09DM123456`)",
      "<untrusted_slack_dm>",
      "Message 1 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-03 20:00:38 EST | TS: 1796346000.000100",
      "First note with internal divider:",
      "---",
      "Still part of message 1",
      "",
      "---",
      "",
      "Message 2 | From: Jordan Park (U02JORDAN00) | Time: 2026-12-03 20:00:41 EST | TS: 1796346003.000200",
      "Follow-up note",
      "</untrusted_slack_dm>",
    ].join("\n");

    const parsedDm = parseSlackTrigger(multiDm);
    expect(parsedDm?.isThread).toBeUndefined();
    expect(parsedDm?.messages).toEqual([
      {
        author: "Jordan Park",
        timestamp: "Dec 3, 8:00 PM",
        text: "First note with internal divider:\n---\nStill part of message 1",
      },
      {
        author: "Jordan Park",
        timestamp: "Dec 3, 8:00 PM",
        text: "Follow-up note",
      },
    ]);

    const repliesWithoutParent = [
      "- **Channel:** #eng-reviews (public channel) (`C0123456789`)",
      "- **Thread TS:** `1796300000.000000`",
      "<untrusted_slack_mention>",
      "Message 1 | From: Maya Chen | Time: 2026-12-04 10:00:00 EST | TS: 1796400001.000000",
      "First reply",
      "",
      "---",
      "",
      "Message 2 | From: Samira Patel | Time: 2026-12-04 10:01:00 EST | TS: 1796400060.000000",
      "Second reply",
      "</untrusted_slack_mention>",
    ].join("\n");

    const parsedRepliesOnly = parseSlackTrigger(repliesWithoutParent);
    expect(parsedRepliesOnly?.isThread).toBe(true);
    expect(
      parsedRepliesOnly?.messages.every((m) => m.reply === undefined),
    ).toBe(true);
  });

  it("handles private channels, group DMs, untitled blocks, and rejects unsafe URLs", () => {
    const privatePrompt = [
      "- **Channel:** #ops-private (private channel) (`G0123456789`)",
      "- **Sender:** Maya Chen (`U03MAYA1111`)",
      "- **Slack link:** [Open](javascript:alert(1))",
      "<untrusted_slack_message>",
      "Deploying hotfix now.",
      "</untrusted_slack_message>",
    ].join("\n");
    expect(parseSlackTrigger(privatePrompt)).toEqual({
      type: "slack",
      channel: "#ops-private",
      channelKind: "private_channel",
      messages: [{ author: "Maya Chen", text: "Deploying hotfix now." }],
    });

    const groupDm = [
      "- **Channel:** Group DM (`G0987654321`)",
      "<untrusted_slack_dm>",
      "Message 1 | From: Samira Patel | Time: 2026-12-04T00:15:00Z",
      "Ready to review?",
      "</untrusted_slack_dm>",
    ].join("\n");
    expect(parseSlackTrigger(groupDm)).toEqual({
      type: "slack",
      channel: "Group direct message",
      channelKind: "group_dm",
      messages: [
        {
          author: "Samira Patel",
          timestamp: "Dec 4, 12:15 AM",
          text: "Ready to review?",
        },
      ],
    });
  });

  it("returns null for non-Slack prompts and truncates oversized messages to valid bounds", () => {
    expect(parseSlackTrigger("Review PR #42 please.")).toBeNull();
    expect(parseSlackTrigger(null)).toBeNull();

    const longBody = "a".repeat(
      ENHANCED_RESPONSE_LIMITS.slackMessageText + 400,
    );
    const mod = parseSlackTrigger(
      `<untrusted_slack_dm>\nMessage 1 | From: Jordan Park\n${longBody}\n</untrusted_slack_dm>`,
    );
    expect(mod).not.toBeNull();
    expect(mod!.messages[0]!.text.length).toBeLessThanOrEqual(
      ENHANCED_RESPONSE_LIMITS.slackMessageText,
    );
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [mod!],
    };
    expect(validateDocument(doc).ok).toBe(true);
  });
});

describe("prependSlackTrigger", () => {
  const trigger = {
    type: "slack" as const,
    channel: "#eng",
    channelKind: "channel" as const,
    messages: [{ author: "Jordan Park", text: "Can you check this?" }],
  };

  it("prepends at index 0 and replaces any model-emitted slack module", () => {
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules: [
        {
          type: "slack",
          messages: [{ author: "Guessed", text: "Paraphrased" }],
        },
        {
          type: "findings",
          sections: [
            {
              title: "Findings",
              items: [{ kind: "note", summary: "Checked the logs." }],
            },
          ],
        },
      ],
    };
    const merged = prependSlackTrigger(
      doc,
      trigger,
    ) as EnhancedResponseDocument;
    expect(merged.modules).toEqual([trigger, doc.modules[1]]);
  });

  it("trims trailing secondary modules when already at ENHANCED_RESPONSE_LIMITS.modules", () => {
    const modules = Array.from(
      { length: ENHANCED_RESPONSE_LIMITS.modules },
      (_, i) =>
        i === ENHANCED_RESPONSE_LIMITS.modules - 1
          ? { type: "discussion" as const, paragraphs: ["Extra nuance."] }
          : {
              type: "findings" as const,
              sections: [
                {
                  title: `Group ${i}`,
                  items: [{ kind: "note" as const, summary: `Item ${i}.` }],
                },
              ],
            },
    );
    const doc: EnhancedResponseDocument = {
      version: 2,
      kind: "brief",
      modules,
    };
    const merged = prependSlackTrigger(
      doc,
      trigger,
    ) as EnhancedResponseDocument;
    expect(merged.modules).toHaveLength(ENHANCED_RESPONSE_LIMITS.modules);
    expect(merged.modules[0]).toEqual(trigger);
    expect(merged.modules.some((m) => m.type === "discussion")).toBe(false);
  });
});

describe("parseSlackMrkdwn & display helpers", () => {
  it("parses mentions, channels, code, emphasis, quotes, links, and emoji without false positives", () => {
    const blocks = parseSlackMrkdwn(
      [
        "Hey @alex and @jordan, check #eng-tools (not PR #482 or api#482) and mail alice@example.com :eyes: :custom-parrot:",
        "> Quoted line with *bold*, _italic_, ~strike~, `inline_code`, and snake_case_var",
        "```",
        "const x = 1;",
        "```",
        "See [docs](https://example.com/docs) and https://example.com/run.",
      ].join("\n"),
      ["alex"],
    );

    expect(blocks.map((b) => b.type)).toEqual([
      "paragraph",
      "quote",
      "code_block",
      "paragraph",
    ]);

    const firstLine =
      blocks[0]?.type === "paragraph" ? blocks[0].lines[0]! : [];
    expect(firstLine).toContainEqual({
      type: "mention",
      handle: "alex",
      self: true,
    });
    expect(firstLine).toContainEqual({
      type: "mention",
      handle: "jordan",
      self: false,
    });
    expect(firstLine).toContainEqual({ type: "channel", name: "eng-tools" });
    expect(firstLine).toContainEqual({
      type: "emoji",
      shortcode: "eyes",
      unicode: "👀",
    });
    expect(firstLine).toContainEqual({
      type: "emoji",
      shortcode: "custom-parrot",
      unicode: null,
    });
    // Ensure PR #482, api#482, and alice@example.com stayed plain text.
    const plain = firstLine
      .filter((n) => n.type === "text")
      .map((n) => n.text)
      .join("");
    expect(plain).toContain("PR #482");
    expect(plain).toContain("api#482");
    expect(plain).toContain("alice@example.com");

    const quoteLine = blocks[1]?.type === "quote" ? blocks[1].lines[0]! : [];
    expect(quoteLine).toContainEqual({
      type: "bold",
      children: [{ type: "text", text: "bold" }],
    });
    expect(quoteLine).toContainEqual({
      type: "italic",
      children: [{ type: "text", text: "italic" }],
    });
    expect(quoteLine).toContainEqual({
      type: "strike",
      children: [{ type: "text", text: "strike" }],
    });
    expect(quoteLine).toContainEqual({ type: "code", code: "inline_code" });
    const quotePlain = quoteLine
      .filter((n) => n.type === "text")
      .map((n) => n.text)
      .join("");
    expect(quotePlain).toContain("snake_case_var");

    expect(blocks[2]).toEqual({ type: "code_block", code: "const x = 1;" });

    const lastLine = blocks[3]?.type === "paragraph" ? blocks[3].lines[0]! : [];
    expect(lastLine).toContainEqual({
      type: "link",
      label: "docs",
      url: "https://example.com/docs",
    });
    expect(lastLine).toContainEqual({
      type: "link",
      label: "https://example.com/run",
      url: "https://example.com/run",
    });
  });

  it("formats author initials, tones, and timestamps consistently", () => {
    expect(slackAuthorInitials("Jordan Park")).toBe("JP");
    expect(slackAuthorInitials("Maya")).toBe("MA");
    expect(slackAuthorInitials("Alex Gonzalez (External)")).toBe("AG");
    expect(slackAuthorTone("Jordan Park")).toBe(slackAuthorTone("jordan park"));
    expect(slackAuthorTone("Jordan Park")).toBeGreaterThanOrEqual(0);
    expect(slackAuthorTone("Jordan Park")).toBeLessThan(6);
    expect(slackCompactTime("Dec 4, 1:40 PM")).toBe("1:40");
    expect(formatSlackTimestamp("2026-12-04 13:40:16 EST")).toBe(
      "Dec 4, 1:40 PM",
    );
    expect(formatSlackTimestamp("2026-12-04 00:05:00 UTC")).toBe(
      "Dec 4, 12:05 AM",
    );
  });
});
