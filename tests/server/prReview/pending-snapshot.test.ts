import { expect, it } from "vitest";
import {
  isPendingSnapshotComplete,
  pendingReviewBody,
  retryRefusal,
  reviewDrift,
} from "../../../src/server/prReview/pending-snapshot.ts";

const draft = {
  id: "PRRC_1",
  path: "f",
  body: "Keep a",
  subjectType: "LINE" as const,
  line: 4,
  startLine: null,
  side: "RIGHT" as const,
};
const whole = {
  id: 1,
  nodeId: "PRR_1",
  commentCount: 1,
  body: "",
  comments: [draft],
};

it("treats a pending review without its summary or every draft as partial", () => {
  expect(isPendingSnapshotComplete(whole)).toBe(true);
  // Stored before the reader fetched summaries and drafts.
  expect(isPendingSnapshotComplete({ id: 1, commentCount: 0 })).toBe(false);
  // More drafts than one read returns.
  expect(isPendingSnapshotComplete({ ...whole, commentCount: 101 })).toBe(
    false,
  );
});

it("adds the approved summary after the pending one once", () => {
  expect(pendingReviewBody({ ...whole, body: "Mine" }, "Approved")).toBe(
    "Mine\n\nApproved",
  );
  expect(
    pendingReviewBody({ ...whole, body: "Mine\n\nApproved" }, "Approved"),
  ).toBe("Mine\n\nApproved");
  expect(pendingReviewBody({ ...whole, body: "  " }, "Approved")).toBe(
    "Approved",
  );
});

it("refuses a retry it cannot plan against GitHub as it is now", () => {
  const prior = {
    id: "PRR_old",
    submittedAt: "2026-12-04T11:59:00Z",
    url: "https://r/0",
  };
  const session = {
    priorReviewId: "PRR_old",
    updatedAt: Date.parse("2026-12-04T12:00:00Z"),
  };
  expect(
    retryRefusal(
      { existingPendingReview: whole, latestSubmittedReview: prior },
      session,
    ),
  ).toBeNull();
  // GitHub could not be read, or could not say which review is the latest.
  expect(retryRefusal(undefined, session)).toContain("Could not read");
  expect(retryRefusal({ existingPendingReview: null }, session)).toContain(
    "Could not read",
  );
  // A pending review the read could not hold in full.
  expect(
    retryRefusal(
      {
        existingPendingReview: { ...whole, commentCount: 140 },
        latestSubmittedReview: prior,
      },
      session,
    ),
  ).toContain("it has 140");
  // The final submit landed but its response was lost.
  const published = {
    existingPendingReview: null,
    latestSubmittedReview: {
      id: "PRR_new",
      submittedAt: "2026-12-04T12:00:40Z",
      url: "https://r/1",
    },
  };
  expect(retryRefusal(published, session)).toContain("may have published");
  expect(
    retryRefusal(published, { ...session, priorReviewId: null }),
  ).toContain("may have published");
});

it("compares times for a session stored before it recorded the prior review", () => {
  const session = { updatedAt: Date.parse("2026-12-04T12:00:00Z") };
  const latest = (submittedAt: string) => ({
    existingPendingReview: null,
    latestSubmittedReview: { id: "PRR_x", submittedAt, url: "https://r/x" },
  });
  expect(retryRefusal(latest("2026-12-03T09:00:00Z"), session)).toBeNull();
  expect(retryRefusal(latest("2026-12-04T12:00:40Z"), session)).toContain(
    "may have published",
  );
});

it("reports how GitHub differs from what the user approved", () => {
  const pullRequest = {
    repository: "example/widgets",
    number: 7,
    headSha: "abc",
  };
  const reviewer = { id: "U_me", login: "me" };
  const approved = { pullRequest, existingPendingReview: whole, reviewer };
  const now = (existingPendingReview: unknown, currentHeadSha = "abc") =>
    reviewDrift(approved, {
      reviewer,
      currentHeadSha,
      existingPendingReview: existingPendingReview as typeof whole | null,
    });
  expect(now(whole)).toBeNull();
  expect(now(whole, "ABCDEF")).toBeNull();
  expect(
    reviewDrift(
      {
        reviewer,
        pullRequest: { ...pullRequest, headSha: "ABC" },
        existingPendingReview: whole,
      },
      { reviewer, currentHeadSha: "abcdef0", existingPendingReview: whole },
    ),
  ).toBeNull();
  // The head read when the card opened pins an abbreviation.
  expect(
    reviewDrift(
      {
        reviewer,
        pullRequest: { ...pullRequest, headSha: "abcdef1" },
        currentHeadSha: "abcdef1" + "0".repeat(33),
        existingPendingReview: whole,
      },
      {
        reviewer,
        currentHeadSha: "abcdef1" + "f".repeat(33),
        existingPendingReview: whole,
      },
    ),
  ).toContain("head moved");
  // A moved head needs a new review; a changed pending review needs the card again.
  expect(now(whole, "def")).toMatch(
    /head moved to def.*new review of the new head, requested without this session/,
  );
  expect(now({ ...whole, body: "Edited" })).toContain(
    "reopen this session with submissionError",
  );
  expect(now(undefined)).toContain("Could not read");
  expect(now(null)).toContain("submitted or discarded");
  expect(now({ ...whole, body: "Edited" })).toContain("changed");
  // Edited in place, or replaced, with the same number of drafts.
  expect(now({ ...whole, comments: [{ ...draft, body: "Edited" }] })).toContain(
    "changed",
  );
  expect(
    now({ ...whole, comments: [{ ...draft, id: "PRRC_2", body: "New" }] }),
  ).toContain("changed");
  expect(
    reviewDrift(
      { reviewer, pullRequest, existingPendingReview: null },
      { reviewer, currentHeadSha: "abc", existingPendingReview: whole },
    ),
  ).toContain("started a pending review");
  expect(
    reviewDrift(
      { reviewer, pullRequest, existingPendingReview: null },
      { reviewer, currentHeadSha: "abc", existingPendingReview: null },
    ),
  ).toBeNull();
  // A card whose opening read failed never learned the account.
  expect(
    reviewDrift(
      { pullRequest, existingPendingReview: null },
      { reviewer, currentHeadSha: "abc", existingPendingReview: null },
    ),
  ).toContain("could not read GitHub when it opened");
});

it("refuses to check or retry as a different GitHub account than the card read as", () => {
  const alice = { id: "U_alice", login: "alice" };
  const bob = { id: "U_bob", login: "bob" };
  const pullRequest = {
    repository: "example/widgets",
    number: 7,
    headSha: "abc",
  };
  // Neither account has a pending or submitted review: only identity differs.
  const asBob = {
    currentHeadSha: "abc",
    reviewer: bob,
    existingPendingReview: null,
    latestSubmittedReview: null,
  };
  const session = {
    pullRequest,
    existingPendingReview: null,
    reviewer: alice,
    priorReviewId: null,
    updatedAt: 0,
  };
  expect(reviewDrift(session, asBob)).toContain(
    "signed in to GitHub as bob, but the card read the reviews as alice. Post nothing; switch gh back to alice",
  );
  expect(retryRefusal(asBob, session)).toContain("switch gh back to alice");
  expect(reviewDrift(session, { ...asBob, reviewer: alice })).toBeNull();
  expect(retryRefusal({ ...asBob, reviewer: alice }, session)).toBeNull();
});
