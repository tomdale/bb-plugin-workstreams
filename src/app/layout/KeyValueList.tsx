import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type KeyValueLabelWidth = "compact" | "default" | "wide";
export type KeyValueLabelAlign = "start" | "end";

export interface KeyValueItem {
  key?: string | number;
  label: ReactNode;
  value: ReactNode;
  labelClassName?: string;
  valueClassName?: string;
  rowProps?: HTMLAttributes<HTMLDivElement>;
}

export interface KeyValueListProps extends HTMLAttributes<HTMLDListElement> {
  items?: readonly KeyValueItem[];
  /** Draws hairline rules between rows. Defaults to true. */
  divided?: boolean;
  /** Minimum label column width before growing to fit: compact (3.5rem), default (4.5rem), wide (6rem). */
  labelWidth?: KeyValueLabelWidth;
  /** Horizontal alignment of labels in the two-column track. Resets to "start" when stacked below `24rem`. Defaults to "start". */
  labelAlign?: KeyValueLabelAlign;
  children?: ReactNode;
}

/**
 * Subgrid `<dl>` aligning every label and value start edge across rows,
 * automatically collapsing to a single stacked column below `24rem` (384px).
 */
export function KeyValueList({
  items,
  divided = true,
  labelWidth = "default",
  labelAlign = "start",
  className,
  children,
  ...rest
}: KeyValueListProps) {
  return (
    <div className="ws-layout-container w-full">
      <dl
        {...rest}
        data-ws-kv=""
        data-divided={divided ? "true" : undefined}
        data-label-width={labelWidth === "default" ? undefined : labelWidth}
        data-label-align={labelAlign === "start" ? undefined : labelAlign}
        className={cn("ws-kv", className)}
      >
        {items
          ? items.map((item, index) => (
              <KeyValueRow
                key={item.key ?? index}
                label={item.label}
                labelClassName={item.labelClassName}
                valueClassName={item.valueClassName}
                {...item.rowProps}
              >
                {item.value}
              </KeyValueRow>
            ))
          : children}
      </dl>
    </div>
  );
}

export interface KeyValueRowProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  labelClassName?: string;
  valueClassName?: string;
  children: ReactNode;
}

export function KeyValueRow({
  label,
  labelClassName,
  valueClassName,
  className,
  children,
  ...rest
}: KeyValueRowProps) {
  return (
    <div {...rest} data-ws-kv-row="" className={cn("ws-kv-row", className)}>
      <dt className={cn("ws-kv-label ws-t-label", labelClassName)}>{label}</dt>
      <dd className={cn("ws-kv-value", valueClassName)}>{children}</dd>
    </div>
  );
}
