/**
 * Reads lightweight GitHub pull request and issue metadata with the machine's
 * own `gh` login, to give new-thread classification context about URLs pasted
 * into a prompt. Runs in the `bb.host` entry: starts `gh` with fixed arguments
 * (no shell, GraphQL query on stdin), stores no credentials, and never writes
 * to GitHub.
 */
import {
  GITHUB_CONTEXT_BODY_MAX,
  GITHUB_CONTEXT_FILES_MAX,
  GITHUB_CONTEXT_LABELS_MAX,
  GITHUB_CONTEXT_MAX_URLS,
  GITHUB_CONTEXT_TITLE_MAX,
  githubItemContextSchema,
  type GitHubContextFailure,
  type GitHubContextLookup,
} from "../../domain/githubContext.ts";
import {
  GhMissingError,
  type GhResult,
  type GhRunner,
} from "../pullRequests/github.ts";
import { plainText } from "../pullRequests/plainText.ts";

const MESSAGE_MAX = 300;
const RATE_LIMIT = /rate limit|secondary rate|abuse detection/i;
const AUTH =
  /gh auth login|not logged in|authentication|HTTP 401|Bad credentials|requires authentication|GH_TOKEN/i;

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

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const PR_FIELDS = oneLine(`
  number title body state isDraft headRefName baseRefName
  additions deletions changedFiles createdAt
  author { login }
  repository { nameWithOwner }
  labels(first: ${GITHUB_CONTEXT_LABELS_MAX}) { nodes { name } }
  files(first: ${GITHUB_CONTEXT_FILES_MAX}) { nodes { path } }
`);

const ISSUE_FIELDS = oneLine(`
  number title body state
  repository { nameWithOwner }
  labels(first: ${GITHUB_CONTEXT_LABELS_MAX}) { nodes { name } }
`);

/** One read-only GraphQL document for up to `GITHUB_CONTEXT_MAX_URLS` URLs. */
export function buildGitHubContextQuery(
  targets: readonly { alias: string; url: string }[],
): string {
  const selections = targets.map(
    ({ alias, url }) =>
      `${alias}: resource(url: ${JSON.stringify(url)}) { __typename ... on PullRequest { ${PR_FIELDS} } ... on Issue { ${ISSUE_FIELDS} } }`,
  );
  return `query { ${selections.join("\n")} }`;
}

const failure = (
  url: string,
  kind: GitHubContextFailure,
  message: string,
  retryAfterMs: number | null = null,
): GitHubContextLookup => ({
  outcome: "failed",
  url,
  failure: kind,
  message: plainText(message).slice(0, MESSAGE_MAX),
  retryAfterMs,
});

function classifyCliError(text: string): {
  kind: GitHubContextFailure;
  retryAfterMs: number | null;
} {
  if (RATE_LIMIT.test(text))
    return { kind: "rate_limit", retryAfterMs: 60_000 };
  if (AUTH.test(text)) return { kind: "auth", retryAfterMs: null };
  return { kind: "unavailable", retryAfterMs: null };
}

function describeFailure(
  kind: GitHubContextFailure,
  hostname: string,
  text: string,
): string {
  switch (kind) {
    case "auth":
      return `gh is not signed in to ${hostname} on this machine.`;
    case "rate_limit":
      return "GitHub's rate limit was reached.";
    default:
      return text || "GitHub could not be reached.";
  }
}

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

function errorFailure(
  url: string,
  hostname: string,
  errors: readonly Json[],
): GitHubContextLookup {
  const text = errors.map((e) => str(e, "message") ?? "").join("; ");
  const type = errors.map((e) => str(e, "type")).find(Boolean) ?? "";
  if (type === "NOT_FOUND")
    return failure(
      url,
      "not_found",
      "GitHub reports no pull request or issue at this URL, or this login cannot see it.",
    );
  if (
    type === "FORBIDDEN" ||
    type === "INSUFFICIENT_SCOPES" ||
    /SAML|SSO/i.test(text)
  )
    return failure(
      url,
      "auth",
      `This gh login cannot read this URL (${text.slice(0, 120) || type}).`,
    );
  if (type === "RATE_LIMITED" || RATE_LIMIT.test(text))
    return failure(
      url,
      "rate_limit",
      describeFailure("rate_limit", hostname, text),
      60_000,
    );
  return failure(url, "unavailable", text || "GitHub returned an error.");
}

function stringList(
  connection: Json | null,
  field: string,
  maxItems: number,
  maxLength: number,
): string[] {
  const nodes = connection?.nodes;
  if (!Array.isArray(nodes)) return [];
  const out: string[] = [];
  for (const node of nodes) {
    const value = str(asObject(node), field);
    if (!value) continue;
    const clean = plainText(value).slice(0, maxLength);
    if (clean) out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function decodeResource(url: string, node: Json): GitHubContextLookup {
  const typename = str(node, "__typename");
  if (typename !== "PullRequest" && typename !== "Issue")
    return failure(
      url,
      "not_found",
      "GitHub has no pull request or issue at this URL.",
    );
  const kind = typename === "PullRequest" ? "pull-request" : "issue";
  const number = num(node, "number");
  const repository = str(asObject(node.repository), "nameWithOwner");
  const state = str(node, "state");
  const validStates =
    kind === "pull-request" ? ["OPEN", "CLOSED", "MERGED"] : ["OPEN", "CLOSED"];
  if (number === null || !repository || !state || !validStates.includes(state))
    return failure(
      url,
      "unavailable",
      "GitHub returned incomplete metadata for this URL.",
    );

  const candidate = {
    kind,
    url,
    repository: plainText(repository).slice(0, 205),
    number,
    title: plainText(str(node, "title") ?? "").slice(
      0,
      GITHUB_CONTEXT_TITLE_MAX,
    ),
    body: (str(node, "body") ?? "").slice(0, GITHUB_CONTEXT_BODY_MAX),
    state,
    ...(kind === "pull-request"
      ? (() => {
          const authorLogin = str(asObject(node.author), "login");
          const additions = num(node, "additions");
          const deletions = num(node, "deletions");
          const changedFiles = num(node, "changedFiles");
          const createdAt = str(node, "createdAt");
          return {
            isDraft: node.isDraft === true,
            headRefName: str(node, "headRefName")
              ? plainText(str(node, "headRefName")!).slice(0, 255)
              : null,
            baseRefName: str(node, "baseRefName")
              ? plainText(str(node, "baseRefName")!).slice(0, 255)
              : null,
            ...(authorLogin
              ? { author: plainText(authorLogin).slice(0, 100) }
              : {}),
            ...(additions !== null && additions >= 0
              ? { additions: Math.trunc(additions) }
              : {}),
            ...(deletions !== null && deletions >= 0
              ? { deletions: Math.trunc(deletions) }
              : {}),
            ...(changedFiles !== null && changedFiles >= 0
              ? { changedFiles: Math.trunc(changedFiles) }
              : {}),
            ...(createdAt
              ? { createdAt: plainText(createdAt).slice(0, 64) }
              : {}),
            files: stringList(
              asObject(node.files),
              "path",
              GITHUB_CONTEXT_FILES_MAX,
              500,
            ),
          };
        })()
      : {}),
    labels: stringList(
      asObject(node.labels),
      "name",
      GITHUB_CONTEXT_LABELS_MAX,
      120,
    ),
  };

  const parsed = githubItemContextSchema.safeParse(candidate);
  if (!parsed.success)
    return failure(
      url,
      "unavailable",
      "GitHub returned invalid metadata for this URL.",
    );
  return { outcome: "found", url, item: parsed.data };
}

/**
 * Reads lightweight metadata for up to `GITHUB_CONTEXT_MAX_URLS` GitHub pull
 * request or issue URLs on one hostname, returning one lookup per URL in the
 * order given.
 */
export async function readGitHubContext(
  run: GhRunner,
  request: { hostname: string; urls: readonly string[] },
  signal?: AbortSignal,
): Promise<GitHubContextLookup[]> {
  const { hostname } = request;
  const urls = [...new Set(request.urls)].slice(0, GITHUB_CONTEXT_MAX_URLS);
  const results = new Map<string, GitHubContextLookup>();
  const failAll = (
    kind: GitHubContextFailure,
    message: string,
    retryAfterMs: number | null,
  ) => {
    for (const url of urls)
      if (!results.has(url))
        results.set(url, failure(url, kind, message, retryAfterMs));
  };

  if (hostname !== "github.com") {
    // Check local gh auth before contacting any non-github.com hostname so
    // non-GitHub URLs fail locally without sending credentials or traffic.
    try {
      const status = await run(
        ["auth", "status", "--hostname", hostname],
        "",
        signal,
      );
      if (status.code !== 0) {
        failAll("auth", describeFailure("auth", hostname, ""), null);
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
  }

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
      JSON.stringify({
        query: buildGitHubContextQuery(
          urls.map((url, index) => ({ alias: `r${index}`, url })),
        ),
      }),
      signal,
    );
  } catch (error) {
    if (error instanceof GhMissingError)
      failAll("gh_missing", error.message, null);
    else
      failAll(
        "unavailable",
        error instanceof Error ? error.message : String(error),
        null,
      );
    return urls.map((url) => results.get(url)!);
  }

  let parsed: Json | null = null;
  if (result.stdout.trim().startsWith("{")) {
    try {
      parsed = asObject(JSON.parse(result.stdout));
    } catch {
      parsed = null;
    }
  }
  if (
    !parsed ||
    (result.code !== 0 && !("data" in parsed) && !("errors" in parsed))
  ) {
    const text = `${result.stderr}\n${result.stdout}`;
    const { kind, retryAfterMs } = classifyCliError(text);
    failAll(
      kind,
      describeFailure(kind, hostname, result.stderr.trim() || text.trim()),
      retryAfterMs,
    );
    return urls.map((url) => results.get(url)!);
  }

  const data = asObject(parsed.data);
  const errors = Array.isArray(parsed.errors)
    ? parsed.errors.flatMap((e): Json[] => {
        const obj = asObject(e);
        return obj ? [obj] : [];
      })
    : [];

  urls.forEach((url, index) => {
    const alias = `r${index}`;
    const node = asObject(data?.[alias]);
    const own = errorsOf(errors, alias, node !== null);
    if (own.length > 0)
      return void results.set(url, errorFailure(url, hostname, own));
    if (!node)
      return void results.set(
        url,
        failure(
          url,
          "not_found",
          "GitHub has no pull request or issue at this URL.",
        ),
      );
    results.set(url, decodeResource(url, node));
  });

  return urls.map((url) => results.get(url)!);
}
