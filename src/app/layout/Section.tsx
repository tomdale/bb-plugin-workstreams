import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SectionSpacing = "module" | "section";

export interface SectionProps extends Omit<
  HTMLAttributes<HTMLElement>,
  "title"
> {
  /** Heading rendered above the section content with an 8px gap below. */
  title?: ReactNode;
  /** Optional secondary description beneath the heading. */
  description?: ReactNode;
  /** Optional trailing control aligned on the heading baseline. */
  action?: ReactNode;
  /** Top separation from a preceding Section: "section" (24px) or "module" (20px). */
  spacing?: SectionSpacing;
  /** Draws a 1px top hairline border above the section. */
  divided?: boolean;
  children: ReactNode;
}

/**
 * Encodes Workstreams' asymmetric heading rhythm (24px or 20px above a section,
 * 8px below its heading) so headings visually attach to the content they own
 * without needing boxes around every group.
 */
export function Section({
  title,
  description,
  action,
  spacing = "section",
  divided = false,
  className,
  children,
  ...rest
}: SectionProps) {
  return (
    <section
      {...rest}
      data-ws-section=""
      data-spacing={spacing}
      data-divided={divided ? "true" : undefined}
      className={cn("ws-section", className)}
    >
      {title || action || description ? (
        <div className="ws-section-head">
          <div className="min-w-0 flex-1">
            {title ? (
              <div className="ws-t-label font-semibold text-muted-foreground">
                {title}
              </div>
            ) : null}
            {description ? (
              <p className="ws-t-detail m-0 mt-1 max-w-[var(--ws-measure-prose)] text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
