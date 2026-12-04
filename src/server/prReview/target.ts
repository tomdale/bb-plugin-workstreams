import { parsePullRequestUrl } from "../../domain/pullRequests.ts";
import type { PrReviewTarget } from "./contracts.ts";
export function reviewTarget(
  pr: Pick<PrReviewTarget, "url" | "repository" | "number">,
) {
  const parsed = parsePullRequestUrl(
    pr.url ?? `https://github.com/${pr.repository}/pull/${pr.number}`,
  );
  if (
    !parsed.ok ||
    parsed.target.number !== pr.number ||
    parsed.target.repository.toLowerCase() !== pr.repository.toLowerCase()
  )
    throw new Error(
      "Provide a matching GitHub pull request URL, owner/repository and PR number",
    );
  return parsed.target;
}
