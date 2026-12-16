/**
 * Displays read-only git code evidence (commits, diffstat, and changed files)
 * inside the pull request review card so a reviewer can verify the description
 * against the actual branch changes.
 */
import { memo } from "react";
import type { PrApprovalDraft } from "../../server/prApproval/contracts.ts";
import {
  Diffstat,
  FILE_CHANGE_META,
  FileChangeBadge,
} from "../kits/code/index.ts";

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
                <Diffstat
                  additions={stats.additions}
                  deletions={stats.deletions}
                  showZero
                />
              ) : null}
            </span>
          </div>
          <ul className="m-0 list-none space-y-1 p-0">
            {files.map((file) => {
              const kind =
                file.status && Object.hasOwn(FILE_CHANGE_META, file.status)
                  ? file.status
                  : null;
              return (
                <li
                  key={file.path}
                  className="flex items-baseline gap-2 text-[12.5px] leading-[1.4]"
                >
                  {kind ? (
                    <FileChangeBadge
                      kind={kind}
                      className={
                        kind === "modified"
                          ? "w-3 text-[11.5px] text-(--ws-needs-input-text)"
                          : "w-3 text-[11.5px]"
                      }
                    />
                  ) : null}
                  <code className="min-w-0 flex-1 font-mono text-[12px] text-foreground [overflow-wrap:anywhere]">
                    {file.path}
                  </code>
                  {file.additions !== undefined &&
                  file.deletions !== undefined ? (
                    <Diffstat
                      additions={file.additions}
                      deletions={file.deletions}
                      showZero
                      className="text-xs"
                    />
                  ) : file.additions !== undefined ? (
                    <span className="shrink-0 text-xs tabular-nums text-(--ws-complete-text)">
                      +{file.additions}
                    </span>
                  ) : file.deletions !== undefined ? (
                    <span className="shrink-0 text-xs tabular-nums text-(--ws-failed-text)">
                      −{file.deletions}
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
          <Diffstat
            additions={stats.additions}
            deletions={stats.deletions}
            showZero
          />
        </div>
      ) : null}
    </div>
  );
});
