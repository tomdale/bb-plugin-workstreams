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
 * React's controlled `<textarea value={...}>` writes `node.defaultValue` on
 * every render, which replaces the textarea's `#text` child (`childList`
 * mutation) on every keystroke and triggers Blink style invalidation and
 * ancestor MutationObservers across BB's thread DOM. Mounting with
 * `defaultValue` and syncing `node.value` imperatively only when `value`
 * diverges from the DOM avoids `childList` mutations during typing while
 * preserving programmatic updates (prefills, resets, suggestion inserts, and
 * newline stripping).
 */
export function DraftTextarea({ value, ref, ...props }: DraftTextareaProps) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const initialValue = useRef(value);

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

  return (
    <textarea {...props} ref={setRef} defaultValue={initialValue.current} />
  );
}
