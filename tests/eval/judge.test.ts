import { describe, expect, it, vi } from "vitest";
import { createJudge, parseJudgeVerdict } from "../../eval/judge.ts";
import type { gatewayComplete } from "../../src/server/inference/gateway.ts";

describe("eval judge", () => {
  it("parses plain and fenced JSON verdicts", () => {
    expect(
      parseJudgeVerdict('{"pass": true, "reason": "Captures Phase 1 review."}'),
    ).toEqual({ pass: true, reason: "Captures Phase 1 review." });
    expect(
      parseJudgeVerdict(
        '```json\n{"pass": false, "reason": "Names only the PR number."}\n```',
      ),
    ).toEqual({ pass: false, reason: "Names only the PR number." });
  });

  it("rejects empty reasons and malformed payloads", () => {
    expect(() => parseJudgeVerdict('{"pass": true, "reason": "  "}')).toThrow();
    expect(() =>
      parseJudgeVerdict('{"pass": "yes", "reason": "ok"}'),
    ).toThrow();
  });

  it("caches identical (cacheKey, output) evaluations and retries after errors", async () => {
    const complete = vi
      .fn<typeof gatewayComplete>()
      .mockRejectedValueOnce(new Error("transient gateway error"))
      .mockResolvedValue({
        text: '{"pass": true, "reason": "Matches the rubric."}',
        usage: { input: 120, output: 14, cost: 0.0004 },
        reasoning: null,
        stopReason: "stop",
      });
    const judge = createJudge({ apiKey: "test-key", complete });

    await expect(judge.check("k1", "prompt 1")).rejects.toThrow(
      "transient gateway error",
    );

    const first = await judge.check("k1", "prompt 1");
    expect(first).toMatchObject({
      pass: true,
      reason: "Matches the rubric.",
      cached: false,
      usage: { input: 120, output: 14, cost: 0.0004 },
    });

    const second = await judge.check("k1", "prompt 1");
    expect(second).toMatchObject({
      pass: true,
      reason: "Matches the rubric.",
      cached: true,
      usage: null,
      latencyMs: 0,
    });
    expect(complete).toHaveBeenCalledTimes(2);
  });
});
