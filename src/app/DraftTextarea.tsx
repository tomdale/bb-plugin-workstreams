import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
} from "react";

export type DraftTextareaProps = Omit<
  ComponentProps<"textarea">,
  "value" | "defaultValue"
> & {
  value: string;
};

/**
 * Uncontrolled-by-keystroke textarea for BB views.
 *
 * React rewrites `node.defaultValue` on `<textarea>` elements that receive
 * `value` or non-empty `defaultValue` (including in React 19's
 * `restoreControlledState` after input events), replacing the textarea's
 * `#text` child (`childList` mutation) on every keystroke and triggering
 * Blink style invalidation and ancestor MutationObservers across BB's thread
 * DOM. Omitting both `value` and `defaultValue` on the underlying element
 * and syncing `node.value` imperatively only when `value` diverges from the
 * DOM avoids `childList` mutations completely while preserving initial values
 * and programmatic updates (prefills, resets, suggestion inserts, and newline
 * stripping).
 */
export function DraftTextarea({ value, ref, ...props }: DraftTextareaProps) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const node = innerRef.current;
    if (node && node.value !== value) node.value = value;
  }, [value]);

  const setRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  return <textarea {...props} ref={setRef} />;
}
