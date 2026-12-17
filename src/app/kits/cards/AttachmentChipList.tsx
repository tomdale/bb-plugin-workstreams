import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export interface AttachmentChipItem {
  readonly type: "localImage" | "file" | string;
  readonly projectId: string;
  readonly path: string;
  readonly name?: string;
}

/**
 * Removable file/image attachment chip list rendered inside interactive
 * workflow card composers (`QuestionForm`, `PrApprovalForm`).
 */
export function AttachmentChipList<T extends AttachmentChipItem>({
  attachments,
  onRemove,
  disabled = false,
  className,
}: {
  attachments: readonly T[];
  onRemove: (attachment: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  if (attachments.length === 0) return null;

  return (
    <ul
      aria-label="Attached files"
      className={cn("flex flex-wrap gap-1.5 px-2.5 pb-2", className)}
    >
      {attachments.map((attachment) => {
        const displayName =
          attachment.name ?? attachment.path.split("/").at(-1) ?? "attachment";
        return (
          <li
            key={`${attachment.projectId}:${attachment.path}`}
            className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs"
          >
            <Icon
              name={attachment.type === "localImage" ? "Image" : "Paperclip"}
              className="size-3.5 shrink-0"
              aria-hidden
            />
            <span className="max-w-40 truncate">{displayName}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${attachment.name ?? "attachment"}`}
              onClick={() => onRemove(attachment)}
              className="inline-flex size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
            >
              <Icon name="X" className="size-3" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
