/**
 * Reads pull requests from GitHub with the machine's own `gh` login. This
 * runs in the `bb.host` entry: it starts `gh` with fixed arguments (no shell,
 * the query on stdin), keeps no token, and never writes to GitHub.
 *
 * One document reads up to `PULL_REQUEST_BATCH_SIZE` pull requests, each as an
 * aliased `resource(url:)` selection so one failure stays that pull request's
 * own, and the login it reads them as (`viewer`) once. A pull request's
 * checks are every context of its latest commit: pages of 100 are followed
 * until GitHub says there are no more, and a read that cannot finish that is a
 * failure rather than a short list. Reviews, review requests, review threads,
 * and comments are the latest few of each, their bodies clipped.
 */
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { experimental_sanitizeInheritedChildProcessEnv as sanitizeEnv } from "@get-bb/plugin-sdk/host";
import {
  PULL_REQUEST_BATCH_SIZE,
  PULL_REQUEST_DETAILS,
  PULL_REQUEST_MAX_CHECKS,
  pullRequestReadSchema,
  type PullRequestCheck,
  type PullRequestDetail,
  type PullRequestComment,
  type PullRequestFailure,
  type PullRequestLookup,
  type PullRequestRead,
  type PullRequestReview,
  type PullRequestReviewThread,
} from "../../domain/pullRequests.ts";
import { plainText } from "./plainText.ts";

const CONTEXTS_PAGE = 100;
/** Pages of checks read per pull request; the schema's check ceiling binds first. */
const MAX_CONTEXT_PAGES = Math.ceil(PULL_REQUEST_MAX_CHECKS / CONTEXTS_PAGE);
const BODY_MAX = 20_000;
const COMMENT_MAX = 600;
const TITLE_MAX = 500;
const GH_TIMEOUT_MS = 60_000;
const GH_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const MESSAGE_MAX = 300;

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;
const str = (object: Json | null, key: string): string | null => {
  const value = object?.[key];
  return typeof value === "string" ? value : null;
};
const num = (object: Json | null, key: string): number | null => {
  const value = object?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const dateTime = (object: Json | null, key: string): string | null => {
  const value = str(object, key);
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
};

/** How a `gh` run ended; it throws only when `gh` could not run at all. */
export type GhResult = { code: number; stdout: string; stderr: string };
export type GhRunner = (
  args: readonly string[],
  stdin: string,
  signal?: AbortSignal,
) => Promise<GhResult>;

/** `gh` is not installed or not on the machine's PATH. */
export class GhMissingError extends Error {
  constructor() {
    super("gh is not installed on this machine, or is not on its PATH.");
  }
}

/**
 * Runs `gh` without a shell. Its output is read in full, up to a ceiling. The
 * child inherits this process's environment (that is how it finds the user's
 * login) minus BB's own variables. A signal that is already aborted never
 * starts it.
 */
export const runGh = (
  args: readonly string[],
  stdin: string,
  signal?: AbortSignal,
  timeoutMs = GH_TIMEOUT_MS,
): Promise<GhResult> =>
  new Promise((resolve, reject) => {
    const stop = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(timeoutMs),
    ]);
    const stopped = () =>
      new Error(signal?.aborted ? "The read was canceled." : "gh timed out.");
    if (stop.aborted) {
      reject(stopped());
      return;
    }
    const path = process.env.PATH ?? "";
    const extra = ["/opt/homebrew/bin", "/usr/local/bin"].filter(
      (dir) => !path.split(":").includes(dir),
    );
    const child = spawn("gh", [...args], {
      cwd: tmpdir(),
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...sanitizeEnv({
          env: process.env,
          shellPath: [path, ...extra].filter(Boolean).join(":"),
        }),
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
        GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
        NO_COLOR: "1",
      },
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let size = 0;
    let overflow = false;
    const kill = () => child.kill("SIGKILL");
    stop.addEventListener("abort", kill, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > GH_MAX_OUTPUT_BYTES) {
        overflow = true;
        kill();
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errors.reduce((n, c) => n + c.length, 0) < 64_000) errors.push(chunk);
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      stop.removeEventListener("abort", kill);
      reject(
        error.code === "ENOENT"
          ? new GhMissingError()
          : new Error(error.message),
      );
    });
    child.once("close", (code) => {
      stop.removeEventListener("abort", kill);
      if (overflow) {
        reject(new Error("GitHub's answer was too large."));
        return;
      }
      if (stop.aborted) {
        reject(stopped());
        return;
      }
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(chunks).toString("utf8"),
        stderr: Buffer.concat(errors).toString("utf8"),
      });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });

/**
 * Whether `gh` may contact `hostname` from this machine. github.com always
 * may. Any other host needs a stored gh login first: gh attaches an exported
 * GH_ENTERPRISE_TOKEN to every host other than github.com, and `gh auth status`
 * does not count that token, so asking first keeps a host the user never
 * signed in to from receiving it, or any request at all. Throws
 * {@link GhMissingError} when gh is not installed.
 */
export async function ghMayContact(
  run: GhRunner,
  hostname: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (hostname === "github.com") return true;
  const status = await run(
    ["auth", "status", "--hostname", hostname],
    "",
    signal,
  );
  return status.code === 0;
}

// --- Query ------------------------------------------------------------------

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const CONTEXT_NODES = oneLine(`nodes {
  __typename
  ... on CheckRun { id name status conclusion detailsUrl startedAt completedAt
    checkSuite { workflowRun { runNumber event workflow { databaseId } } } }
  ... on StatusContext { id context state targetUrl createdAt }
}
pageInfo { hasNextPage endCursor }`);

const contexts = (cursor: string | null) =>
  `commits(last: 1) { totalCount nodes { commit { oid committedDate statusCheckRollup { contexts(first: ${CONTEXTS_PAGE}${cursor === null ? "" : `, after: ${JSON.stringify(cursor)}`}) { ${CONTEXT_NODES} } } } } }`;

const COMMENT = "id author { __typename login } createdAt updatedAt body";
const REVIEW = "id author { login } state submittedAt commit { oid }";

const FIELDS =
  oneLine(`number title body state isDraft baseRefName headRefName headRefOid
  additions deletions changedFiles mergedAt closedAt mergeStateStatus mergeable
  reviewDecision author { login } updatedAt
  autoMergeRequest { enabledAt mergeMethod }
  latestOpinionatedReviews(last: 20) { nodes { ${REVIEW} } }
  reviews(last: 20, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) { totalCount nodes { ${REVIEW} } }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } } }
  reviewThreads(last: 30) { totalCount nodes { id isResolved isOutdated path line
    comments(last: 2) { totalCount nodes { ${COMMENT} } } } }
  comments(last: 10) { totalCount nodes { ${COMMENT} } }`);

type Target = { alias: string; url: string; cursor: string | null };

/**
 * One document; a target with a cursor asks only for the next page of checks.
 * The first page also asks who the login is.
 */
export function buildQuery(targets: readonly Target[]): string {
  const selections = targets.map(
    ({ alias, url, cursor }) =>
      `${alias}: resource(url: ${JSON.stringify(url)}) { ... on PullRequest { ${cursor === null ? `${FIELDS} ` : "headRefOid "}${contexts(cursor)} } }`,
  );
  const viewer = targets.some((t) => t.cursor === null)
    ? "viewer { login }\n"
    : "";
  return `query { ${viewer}${selections.join("\n")} }`;
}

// --- Checks -----------------------------------------------------------------

type WorkflowRun = { workflow: string; runNumber: number };
type Context = { check: PullRequestCheck; run: WorkflowRun | null };

function checkState(node: Json): PullRequestCheck["state"] {
  if (node.__typename === "StatusContext") {
    switch (str(node, "state")) {
      case "SUCCESS":
        return "passed";
      case "FAILURE":
      case "ERROR":
        return "failed";
      case "PENDING":
      case "EXPECTED":
        return "running";
      default:
        return "unknown";
    }
  }
  if (str(node, "status") !== "COMPLETED") {
    return [
      "QUEUED",
      "IN_PROGRESS",
      "WAITING",
      "PENDING",
      "REQUESTED",
    ].includes(str(node, "status") ?? "")
      ? "running"
      : "unknown";
  }
  switch (str(node, "conclusion")) {
    case "SUCCESS":
    case "NEUTRAL":
    case "SKIPPED":
      return "passed";
    case "FAILURE":
    case "TIMED_OUT":
    case "CANCELLED":
    case "ACTION_REQUIRED":
    case "STARTUP_FAILURE":
      return "failed";
    default:
      return "unknown";
  }
}

function decodeContext(node: Json): Context | null {
  const typename = str(node, "__typename");
  if (typename !== "CheckRun" && typename !== "StatusContext") return null;
  const name = plainText(str(node, "name") ?? str(node, "context") ?? "");
  const id = str(node, "id");
  const run = asObject(asObject(node.checkSuite)?.workflowRun);
  const workflowId = num(asObject(run?.workflow) ?? null, "databaseId");
  const event = str(run, "event");
  const runNumber = num(run, "runNumber");
  return {
    check: {
      id: id ?? name,
      name: name || "Unnamed check",
      state: checkState(node),
      url: str(node, "detailsUrl") ?? str(node, "targetUrl"),
      startedAt: dateTime(node, "startedAt") ?? dateTime(node, "createdAt"),
      completedAt: dateTime(node, "completedAt"),
    },
    run:
      workflowId !== null && event !== null && runNumber !== null
        ? { workflow: `${workflowId}:${event}`, runNumber }
        : null,
  };
}

/**
 * Checks of runs a newer run of the same workflow replaced are not the pull
 * request's checks any more. Otherwise a name seen twice keeps its newest.
 */
export function currentChecks(all: readonly Context[]): PullRequestCheck[] {
  const latest = new Map<string, number>();
  for (const { run } of all)
    if (run)
      latest.set(
        run.workflow,
        Math.max(latest.get(run.workflow) ?? 0, run.runNumber),
      );
  const kept = all.filter(
    ({ run }) => run === null || run.runNumber === latest.get(run.workflow),
  );
  const byName = new Map<string, Context>();
  const out: Context[] = [];
  for (const context of kept) {
    if (context.run) {
      out.push(context);
      continue;
    }
    const seen = byName.get(context.check.name);
    if (!seen) {
      byName.set(context.check.name, context);
      out.push(context);
    } else if (
      Date.parse(context.check.startedAt ?? "") >
      Date.parse(seen.check.startedAt ?? "")
    ) {
      out[out.indexOf(seen)] = context;
      byName.set(context.check.name, context);
    }
  }
  return out.map((context) => context.check);
}

// --- Failures ---------------------------------------------------------------

const failure = (
  url: string,
  kind: PullRequestFailure,
  message: string,
  retryAfterMs: number | null = null,
): PullRequestLookup => ({
  outcome: "failed",
  url,
  failure: kind,
  message: plainText(message).slice(0, MESSAGE_MAX),
  retryAfterMs,
});

const RATE_LIMIT = /rate limit|secondary rate|abuse detection/i;
const AUTH =
  /gh auth login|not logged in|authentication|HTTP 401|Bad credentials|requires authentication|GH_TOKEN/i;

/** Sorts a failure's text into the cause a person can act on. */
function classify(text: string): {
  kind: PullRequestFailure;
  retryAfterMs: number | null;
} {
  if (RATE_LIMIT.test(text))
    return { kind: "rate_limit", retryAfterMs: 60_000 };
  if (AUTH.test(text)) return { kind: "auth", retryAfterMs: null };
  return { kind: "unavailable", retryAfterMs: null };
}

function describe(kind: PullRequestFailure, hostname: string, text: string) {
  switch (kind) {
    case "auth":
      return `gh is not signed in to ${hostname} on this machine. Run gh auth login --hostname ${hostname}.`;
    case "rate_limit":
      return "GitHub's rate limit was reached; reading resumes after the wait.";
    default:
      return text || "GitHub could not be reached.";
  }
}

type Graph = { data: Json | null; errors: Json[] };

async function query(
  run: GhRunner,
  hostname: string,
  targets: readonly Target[],
  signal?: AbortSignal,
): Promise<
  | Graph
  | {
      failed: {
        kind: PullRequestFailure;
        message: string;
        retryAfterMs: number | null;
      };
    }
> {
  let result: GhResult;
  try {
    result = await run(
      [
        "api",
        "graphql",
        "--hostname",
        hostname,
        "--method",
        "POST",
        "--input",
        "-",
      ],
      JSON.stringify({ query: buildQuery(targets) }),
      signal,
    );
  } catch (error) {
    if (error instanceof GhMissingError)
      return {
        failed: {
          kind: "gh_missing",
          message: error.message,
          retryAfterMs: null,
        },
      };
    const message = error instanceof Error ? error.message : String(error);
    return {
      failed: {
        kind: "unavailable",
        message: message.slice(0, MESSAGE_MAX),
        retryAfterMs: null,
      },
    };
  }
  let parsed: Json | null = null;
  if (result.stdout.trim().startsWith("{")) {
    try {
      parsed = asObject(JSON.parse(result.stdout));
    } catch {
      parsed = null;
    }
  }
  // `gh` exits non-zero on GraphQL errors but still prints the partial data.
  if (parsed && (result.code === 0 || "data" in parsed || "errors" in parsed)) {
    return {
      data: asObject(parsed.data),
      errors: Array.isArray(parsed.errors)
        ? parsed.errors.flatMap((e): Json[] => {
            const error = asObject(e);
            return error ? [error] : [];
          })
        : [],
    };
  }
  const text = `${result.stderr}\n${result.stdout}`;
  const { kind, retryAfterMs } = classify(text);
  return {
    failed: {
      kind,
      message: describe(kind, hostname, result.stderr.trim() || text.trim()),
      retryAfterMs,
    },
  };
}

/**
 * What went wrong for one aliased selection: errors on its own path, or, when
 * it came back empty, errors that name no path (a rate limit, say, which
 * GitHub reports for the whole document).
 */
function errorsOf(
  errors: readonly Json[],
  alias: string,
  answered: boolean,
): Json[] {
  const own = errors.filter(
    (e) => Array.isArray(e.path) && e.path[0] === alias,
  );
  if (own.length > 0 || answered) return own;
  return errors.filter((e) => !Array.isArray(e.path));
}

/**
 * Fields a read can go without, by the detail each fills: an error inside one
 * (a token without `read:org` asking for a team reviewer, say) marks that
 * detail unavailable rather than failing the pull request.
 */
const DETAIL_PATHS = new Map<string, PullRequestDetail>([
  ["author", "author"],
  ["autoMergeRequest", "autoMerge"],
  ["latestOpinionatedReviews", "reviews"],
  ["reviews", "recentReviews"],
  ["reviewRequests", "reviewRequests"],
  ["reviewThreads", "reviewThreads"],
  ["comments", "comments"],
]);
/** Connections that are never null when GitHub could read them. */
const DETAIL_CONNECTIONS = [
  "latestOpinionatedReviews",
  "reviews",
  "reviewRequests",
  "reviewThreads",
  "comments",
] as const;
const detailOf = (error: Json) =>
  Array.isArray(error.path) && typeof error.path[1] === "string"
    ? DETAIL_PATHS.get(error.path[1])
    : undefined;
const inDetail = (error: Json) => detailOf(error) !== undefined;

/**
 * Whether a connection came back whole: present, with a node list and no null
 * nodes (GitHub nulls a node it could not resolve, sometimes without an error).
 */
function completeConnection(value: unknown, nested?: string): boolean {
  if (value === null || typeof value !== "object") return false;
  const nodes = (value as Json).nodes;
  if (!Array.isArray(nodes)) return false;
  return nodes.every(
    (node) =>
      node !== null &&
      (nested === undefined || completeConnection((node as Json)[nested])),
  );
}

/** The details a pull request's answer lacks: errored, or an incomplete connection. */
function unavailableDetails(pr: Json, errors: readonly Json[]) {
  const missing = new Set(errors.flatMap((e) => detailOf(e) ?? []));
  for (const field of DETAIL_CONNECTIONS)
    if (
      field in pr &&
      !completeConnection(
        pr[field],
        field === "reviewThreads" ? "comments" : undefined,
      )
    )
      missing.add(DETAIL_PATHS.get(field)!);
  return PULL_REQUEST_DETAILS.filter((detail) => missing.has(detail));
}

function errorFailure(
  url: string,
  hostname: string,
  errors: readonly Json[],
): PullRequestLookup {
  const text = errors.map((e) => str(e, "message") ?? "").join("; ");
  const type = errors.map((e) => str(e, "type")).find(Boolean) ?? "";
  if (type === "NOT_FOUND")
    return failure(
      url,
      "not_found",
      "GitHub reports no such pull request, or this login cannot see it.",
    );
  if (
    type === "FORBIDDEN" ||
    type === "INSUFFICIENT_SCOPES" ||
    /SAML|SSO/i.test(text)
  )
    return failure(
      url,
      "auth",
      `This gh login cannot read the pull request (${text.slice(0, 120) || type}).`,
    );
  if (type === "RATE_LIMITED" || RATE_LIMIT.test(text))
    return failure(
      url,
      "rate_limit",
      describe("rate_limit", hostname, text),
      60_000,
    );
  return failure(url, "unavailable", text || "GitHub returned an error.");
}

// --- Reading ----------------------------------------------------------------

type Pending = {
  url: string;
  alias: string;
  read: Omit<PullRequestRead, "checks">;
  oid: string;
  contexts: Context[];
  cursor: string | null;
};

function commitOf(pr: Json): {
  oid: string | null;
  committedAt: string | null;
  total: number | null;
  rollup: Json | null;
} {
  const commits = asObject(pr.commits);
  const nodes = commits?.nodes;
  const commit = asObject(
    asObject(Array.isArray(nodes) ? nodes[0] : null)?.commit,
  );
  return {
    oid: str(commit, "oid"),
    committedAt: dateTime(commit, "committedDate"),
    total: num(commits, "totalCount"),
    rollup: asObject(asObject(commit?.statusCheckRollup)?.contexts),
  };
}

/** The objects in a connection's `nodes`, skipping anything else. */
const nodesOf = (connection: unknown): Json[] => {
  const nodes = asObject(connection)?.nodes;
  return Array.isArray(nodes)
    ? nodes.flatMap((node): Json[] => {
        const object = asObject(node);
        return object ? [object] : [];
      })
    : [];
};

const loginOf = (actor: unknown): string | null => {
  const login = str(asObject(actor), "login");
  return login ? plainText(login) : null;
};

/** Untrusted Markdown as one printable line, clipped. */
const clipped = (text: string) => {
  const clean = plainText(text);
  return clean.length <= COMMENT_MAX
    ? clean
    : `${clean.slice(0, COMMENT_MAX - 1)}…`;
};

function decodeComment(node: Json): PullRequestComment | null {
  const id = str(node, "id");
  if (!id) return null;
  return {
    id,
    author: loginOf(node.author),
    authorIsBot: asObject(node.author)?.__typename === "Bot",
    createdAt: dateTime(node, "createdAt"),
    updatedAt: dateTime(node, "updatedAt"),
    body: clipped(str(node, "body") ?? ""),
  };
}

const commentsOf = (connection: unknown): PullRequestComment[] =>
  nodesOf(connection).flatMap((node) => decodeComment(node) ?? []);

function decodeReview(node: Json): PullRequestReview | null {
  const id = str(node, "id");
  const state = str(node, "state");
  if (!id || !state) return null;
  return {
    id,
    author: loginOf(node.author),
    state,
    submittedAt: dateTime(node, "submittedAt"),
    commitOid: str(asObject(node.commit), "oid"),
  };
}

/** A requested reviewer: a user's login, or a team as `team:<slug>`. */
function decodeReviewRequest(node: Json): string | null {
  const reviewer = asObject(node.requestedReviewer);
  if (reviewer?.__typename === "Team") {
    const slug = str(reviewer, "slug");
    return slug ? `team:${plainText(slug)}` : null;
  }
  return loginOf(reviewer);
}

function decodeReviewThread(node: Json): PullRequestReviewThread | null {
  const id = str(node, "id");
  if (!id) return null;
  const path = str(node, "path");
  return {
    id,
    isResolved: node.isResolved === true,
    isOutdated: node.isOutdated === true,
    path: path ? plainText(path) : null,
    line: num(node, "line"),
    commentsCount: num(asObject(node.comments), "totalCount") ?? 0,
    comments: commentsOf(node.comments),
  };
}

function autoMergeOf(pr: Json): PullRequestRead["autoMerge"] {
  const request = asObject(pr.autoMergeRequest);
  const enabledAt = dateTime(request, "enabledAt");
  return enabledAt
    ? { enabledAt, mergeMethod: str(request, "mergeMethod") }
    : null;
}

/** Takes one page of contexts; the cursor of the next page, or null at the end. */
function takePage(
  into: Context[],
  rollup: Json | null,
): { cursor: string | null; bad: boolean } {
  const nodes = rollup?.nodes;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const object = asObject(node);
    const context = object ? decodeContext(object) : null;
    if (context) into.push(context);
  }
  const info = asObject(rollup?.pageInfo);
  if (info?.hasNextPage !== true) return { cursor: null, bad: false };
  const cursor = str(info, "endCursor");
  return { cursor, bad: cursor === null };
}

function decodeFirstPage(
  url: string,
  pr: Json,
  viewerLogin: string | null,
  unavailable: PullRequestDetail[],
): Pending | PullRequestLookup {
  const { oid, committedAt, total, rollup } = commitOf(pr);
  const contexts: Context[] = [];
  const page = takePage(contexts, rollup);
  if (page.bad)
    return failure(
      url,
      "unavailable",
      "GitHub returned an invalid checks cursor.",
    );
  const reviewThreads = nodesOf(pr.reviewThreads).flatMap(
    (node) => decodeReviewThread(node) ?? [],
  );
  const read: Pending["read"] = {
    number: num(pr, "number") ?? 0,
    title: (str(pr, "title") ?? "").slice(0, TITLE_MAX),
    body: (str(pr, "body") ?? "").slice(0, BODY_MAX),
    state: str(pr, "state") as PullRequestRead["state"],
    isDraft: pr.isDraft === true,
    baseRefName: str(pr, "baseRefName") ?? "",
    headRefName: str(pr, "headRefName") ?? "",
    headRefOid: str(pr, "headRefOid") ?? "",
    additions: num(pr, "additions") ?? 0,
    deletions: num(pr, "deletions") ?? 0,
    changedFiles: num(pr, "changedFiles") ?? 0,
    mergedAt: dateTime(pr, "mergedAt"),
    closedAt: dateTime(pr, "closedAt"),
    mergeStateStatus: str(pr, "mergeStateStatus"),
    mergeable: str(pr, "mergeable"),
    reviewDecision: str(pr, "reviewDecision"),
    author: loginOf(pr.author),
    viewerLogin,
    updatedAt: dateTime(pr, "updatedAt"),
    autoMerge: autoMergeOf(pr),
    commitsCount: total ?? 0,
    latestCommitAt: committedAt,
    reviews: nodesOf(pr.latestOpinionatedReviews).flatMap(
      (node) => decodeReview(node) ?? [],
    ),
    recentReviews: nodesOf(pr.reviews).flatMap(
      (node) => decodeReview(node) ?? [],
    ),
    reviewsTotal: num(asObject(pr.reviews), "totalCount") ?? 0,
    reviewRequests: [
      ...new Set(
        nodesOf(pr.reviewRequests).flatMap(
          (node) => decodeReviewRequest(node) ?? [],
        ),
      ),
    ],
    reviewThreadsTotal: num(asObject(pr.reviewThreads), "totalCount") ?? 0,
    unresolvedReviewThreads: reviewThreads.filter((t) => !t.isResolved).length,
    reviewThreads,
    commentsTotal: num(asObject(pr.comments), "totalCount") ?? 0,
    comments: commentsOf(pr.comments),
    unavailable,
  };
  return {
    url,
    alias: "",
    read,
    oid: oid ?? read.headRefOid,
    contexts,
    cursor: page.cursor,
  };
}

/**
 * Reads up to a batch of pull requests on one hostname, one lookup per URL in
 * the order given. `run` is the only way out of the process.
 */
export async function readPullRequests(
  run: GhRunner,
  request: { hostname: string; urls: readonly string[] },
  signal?: AbortSignal,
): Promise<PullRequestLookup[]> {
  const { hostname } = request;
  const urls = [...new Set(request.urls)].slice(0, PULL_REQUEST_BATCH_SIZE);
  const results = new Map<string, PullRequestLookup>();
  const failAll = (
    kind: PullRequestFailure,
    message: string,
    retry: number | null,
  ) => {
    for (const url of urls)
      if (!results.has(url))
        results.set(url, failure(url, kind, message, retry));
  };

  try {
    if (!(await ghMayContact(run, hostname, signal))) {
      failAll("auth", describe("auth", hostname, ""), null);
      return urls.map((url) => results.get(url)!);
    }
  } catch (error) {
    if (error instanceof GhMissingError)
      failAll("gh_missing", error.message, null);
    else
      failAll(
        "unavailable",
        error instanceof Error ? error.message : "gh failed.",
        null,
      );
    return urls.map((url) => results.get(url)!);
  }

  const first = await query(
    run,
    hostname,
    urls.map((url, index) => ({ alias: `p${index}`, url, cursor: null })),
    signal,
  );
  if ("failed" in first) {
    failAll(first.failed.kind, first.failed.message, first.failed.retryAfterMs);
    return urls.map((url) => results.get(url)!);
  }

  // No data at all is a failure of the whole document (an error on the root
  // `viewer`, say), not a missing pull request.
  if (first.data === null) {
    for (const url of urls)
      results.set(
        url,
        first.errors.length > 0
          ? errorFailure(url, hostname, first.errors)
          : failure(url, "unavailable", "GitHub returned no data."),
      );
    return urls.map((url) => results.get(url)!);
  }
  const viewerLogin = loginOf(first.data.viewer);
  const pending: Pending[] = [];
  urls.forEach((url, index) => {
    const alias = `p${index}`;
    const pr = asObject(first.data?.[alias]);
    const answered = errorsOf(first.errors, alias, pr !== null);
    const own = answered.filter((error) => pr === null || !inDetail(error));
    if (own.length > 0)
      return void results.set(url, errorFailure(url, hostname, own));
    if (!pr || pr.number === undefined)
      return void results.set(
        url,
        failure(url, "not_found", "GitHub has no pull request at this URL."),
      );
    if (!["OPEN", "CLOSED", "MERGED"].includes(str(pr, "state") ?? ""))
      return void results.set(
        url,
        failure(
          url,
          "unavailable",
          "GitHub returned an unrecognized pull request.",
        ),
      );
    const decoded = decodeFirstPage(
      url,
      pr,
      viewerLogin,
      unavailableDetails(pr, answered),
    );
    if ("outcome" in decoded) return void results.set(url, decoded);
    pending.push({ ...decoded, alias });
  });

  // Follow every cursor: a short list would read as passing.
  for (let pageNo = 1; ; pageNo += 1) {
    const more = pending.filter(
      (p) => p.cursor !== null && !results.has(p.url),
    );
    if (more.length === 0) break;
    if (pageNo >= MAX_CONTEXT_PAGES) {
      for (const p of more)
        results.set(
          p.url,
          failure(
            p.url,
            "unavailable",
            `More than ${PULL_REQUEST_MAX_CHECKS} checks; not read.`,
          ),
        );
      break;
    }
    const page = await query(
      run,
      hostname,
      more.map((p, index) => ({
        alias: `n${index}`,
        url: p.url,
        cursor: p.cursor,
      })),
      signal,
    );
    if ("failed" in page) {
      for (const p of more)
        results.set(
          p.url,
          failure(
            p.url,
            page.failed.kind,
            page.failed.message,
            page.failed.retryAfterMs,
          ),
        );
      break;
    }
    more.forEach((p, index) => {
      const alias = `n${index}`;
      const pr = asObject(page.data?.[alias]);
      const own = errorsOf(page.errors, alias, pr !== null);
      if (own.length > 0 || pr === null)
        return void results.set(p.url, errorFailure(p.url, hostname, own));
      const { oid, rollup } = commitOf(pr);
      // A later page without its connection is not the end of the checks.
      if (
        !rollup ||
        !Array.isArray(rollup.nodes) ||
        asObject(rollup.pageInfo) === null
      )
        return void results.set(
          p.url,
          failure(
            p.url,
            "unavailable",
            "GitHub returned no page of checks where one was expected.",
          ),
        );
      if (oid !== p.oid)
        return void results.set(
          p.url,
          failure(
            p.url,
            "unavailable",
            "The pull request's head changed while its checks were read.",
          ),
        );
      const next = takePage(p.contexts, rollup);
      if (next.bad || (next.cursor !== null && next.cursor === p.cursor))
        return void results.set(
          p.url,
          failure(
            p.url,
            "unavailable",
            "GitHub returned an invalid checks cursor.",
          ),
        );
      p.cursor = next.cursor;
      if (p.contexts.length > PULL_REQUEST_MAX_CHECKS)
        results.set(
          p.url,
          failure(
            p.url,
            "unavailable",
            `More than ${PULL_REQUEST_MAX_CHECKS} checks; not read.`,
          ),
        );
    });
  }

  for (const p of pending) {
    if (results.has(p.url)) continue;
    const parsed = pullRequestReadSchema.safeParse({
      ...p.read,
      checks: currentChecks(p.contexts),
    });
    results.set(
      p.url,
      parsed.success
        ? { outcome: "found", url: p.url, pullRequest: parsed.data }
        : failure(
            p.url,
            "unavailable",
            "GitHub returned an invalid pull request.",
          ),
    );
  }
  return urls.map((url) => results.get(url)!);
}
