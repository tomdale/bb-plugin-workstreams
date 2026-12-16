import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SectionHeadingVariant = "eyebrow" | "title";
export type SectionHeadingElement = "h2" | "h3" | "h4";

/**
 * Standard section heading across Workstreams views.
 *
 * - `eyebrow` (default, `h2`): small uppercase heading over a page section.
 * - `title` (`h4`): sentence-case 13px semibold heading inside interactive
 *   cards, dialogs, and subsections.
 */
export function SectionHeading({
  variant = "eyebrow",
  as,
  className,
  children,
  ...rest
}: {
  variant?: SectionHeadingVariant;
  as?: SectionHeadingElement;
  className?: string;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLHeadingElement>, "className" | "children">) {
  const Tag = as ?? (variant === "title" ? "h4" : "h2");
  return (
    <Tag
      {...rest}
      className={cn(
        variant === "title"
          ? "m-0 text-[13px] font-semibold leading-[1.35] text-foreground"
          : "text-[11px] font-semibold uppercase tracking-wider text-muted-foreground",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
