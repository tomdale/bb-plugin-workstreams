/**
 * Displays read-only git code evidence (commits, diffstat, and changed files)
 * inside the pull request review card so a reviewer can verify the description
 * against the actual branch changes.
 */
import { memo } from "react";
import { cn } from "@/lib/utils";
import type {
  PrApprovalDraft,
  PrFileStatus,
} from "../../server/prApproval/contracts.ts";

const STATUS_BADGE: Record<
  PrFileStatus,
  { letter: string; label: string; className: string }
> = {
  added: {
    letter: "A",
    label: "Added",
    className: "text-(--ws-complete-text)",
  },
  modified: {
    letter: "M",
    label: "Modified",
    className: "text-(--ws-needs-input-text)",
  },
  deleted: {
    letter: "D",
    label: "Deleted",
    className: "text-(--ws-failed-text)",
  },
  renamed: {
    letter: "R",
    label: "Renamed",
    className: "text-muted-foreground",
  },
};

export const PrCodeEvidenceView = memo(function PrCodeEvidenceView({
  pr,
}: {
  pr: PrApprovalDraft;
}) {
  const commits = pr.commits ?? [];
  const files = pr.files ?? [];
  const stats = pr.stats;
  const totalCommits = stats?.totalCommits ?? commits.length;
  const totalFiles = stats?.filesChanged ?? files.length;

  return (
    <div data-ws-pr-evidence="" className="divide-y divide-border/70">
      {commits.length > 0 ? (
        <div className="px-3 py-2.5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium text-muted-foreground">Commits</span>
            {totalCommits > commits.length ? (
              <span className="tabular-nums text-muted-foreground">
                Showing {commits.length} of {totalCommits}
              </span>
            ) : null}
          </div>
          <ul className="m-0 list-none space-y-1.5 p-0">
            {commits.map((commit) => (
              <li
                key={`${commit.sha}:${commit.subject}`}
                className="flex items-baseline gap-2.5 text-[13px] leading-[1.4]"
              >
                <code className="shrink-0 font-mono text-[12px] text-muted-foreground">
                  {commit.sha.slice(0, 7)}
                </code>
                <span className="min-w-0 flex-1 text-foreground [overflow-wrap:anywhere]">
                  {commit.subject}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {files.length > 0 ? (
        <div className="px-3 py-2.5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium text-muted-foreground">
              Files changed
            </span>
            <span className="flex shrink-0 items-center gap-2 tabular-nums">
              {totalFiles > files.length ? (
                <span className="text-muted-foreground">
                  Showing {files.length} of {totalFiles}
                </span>
              ) : null}
              {stats ? (
                <span>
                  <span className="text-(--ws-complete-text)">
                    +{stats.additions}
                  </span>{" "}
                  <span className="text-(--ws-failed-text)">
                    −{stats.deletions}
                  </span>
                </span>
              ) : null}
            </span>
          </div>
          <ul className="m-0 list-none space-y-1 p-0">
            {files.map((file) => {
              const mark = file.status ? STATUS_BADGE[file.status] : null;
              return (
                <li
                  key={file.path}
                  className="flex items-baseline gap-2 text-[12.5px] leading-[1.4]"
                >
                  {mark ? (
                    <span
                      className={cn(
                        "w-3 shrink-0 text-center text-[11.5px] font-semibold",
                        mark.className,
                      )}
                    >
                      <span aria-hidden="true">{mark.letter}</span>
                      <span className="sr-only">{mark.label}</span>
                    </span>
                  ) : null}
                  <code className="min-w-0 flex-1 font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                    {file.path}
                  </code>
                  {file.additions !== undefined ||
                  file.deletions !== undefined ? (
                    <span className="shrink-0 text-xs tabular-nums">
                      {file.additions !== undefined ? (
                        <span className="text-(--ws-complete-text)">
                          +{file.additions}
                        </span>
                      ) : null}
                      {file.additions !== undefined &&
                      file.deletions !== undefined
                        ? " "
                        : null}
                      {file.deletions !== undefined ? (
                        <span className="text-(--ws-failed-text)">
                          −{file.deletions}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {commits.length === 0 && files.length === 0 && stats ? (
        <div className="flex items-baseline justify-between gap-3 px-3 py-2.5 text-[13px] text-muted-foreground">
          <span className="tabular-nums">
            {stats.filesChanged} {stats.filesChanged === 1 ? "file" : "files"}{" "}
            changed
          </span>
          <span className="tabular-nums">
            <span className="text-(--ws-complete-text)">
              +{stats.additions}
            </span>{" "}
            <span className="text-(--ws-failed-text)">−{stats.deletions}</span>
          </span>
        </div>
      ) : null}
    </div>
  );
});
