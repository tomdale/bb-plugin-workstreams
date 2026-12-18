/**
 * Shared typography and Markdown inheritance classes for interactive workflow
 * cards (`QuestionForm`, `PrApprovalForm`, `PrReviewForm`, `ReviewTriageForm`,
 * and `EnhancedResponseInlineForm`).
 */

/** Bordered interactive card surface shared across inline and docked workflow cards. */
export const CARD_SURFACE_CLASS =
  "@container/question relative w-full min-w-0 overflow-x-clip rounded-lg border border-[color-mix(in_oklab,var(--ws-needs-input)_28%,var(--border))] bg-[color-mix(in_oklab,var(--foreground)_2.5%,var(--background))] px-4 py-3 text-foreground";

/** Centered docked workflow card surface (question, PR approval, PR review). */
export const QUESTION_CARD_CLASS =
  "@container/question relative mx-auto mb-3 w-full min-w-0 max-w-4xl rounded-lg border border-[color-mix(in_oklab,var(--ws-needs-input)_28%,var(--border))] bg-[color-mix(in_oklab,var(--foreground)_2.5%,var(--background))] px-4 py-3 text-foreground";

/** Card prompt headline scale (15px desktop, 17px coarse phone). */
export const CARD_PROMPT_CLASS =
  "text-[15px] leading-[1.4] font-semibold tracking-[-0.008em] text-foreground max-md:pointer-coarse:text-[17px] [text-wrap:pretty]";

/** Inherited single-paragraph Markdown styling for card prompts and headings. */
export const CARD_MARKDOWN_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_*]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!m-0 [&_code]:!inline [&_code]:!rounded-[var(--ws-radius-inline)] [&_code]:!bg-[color-mix(in_oklab,var(--foreground)_6%,transparent)] [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[length:var(--ws-t-code-size)] [&_code]:!text-foreground [&_pre_code]:!block [&_pre_code]:!bg-transparent [&_pre_code]:!p-0";

/** Inherited multi-block Markdown styling for card details, summaries, and comments. */
export const CARD_DETAILS_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_li]:!text-inherit [&_ul]:!text-inherit [&_ol]:!text-inherit [&_strong]:!text-inherit [&_:is(h1,h2,h3,h4,h5,h6)]:!text-foreground [&_:is(h1,h2,h3,h4,h5,h6)]:!font-semibold [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_:is(h1,h2)]:!text-[length:var(--ws-t-h2-size)] [&_:is(h1,h2)]:!leading-[var(--ws-t-h2-lh)] [&_:is(h1,h2)]:!tracking-[var(--ws-t-h2-track)] [&_p]:!mb-2 [&_ul]:!mb-2 [&_ul]:!list-disc [&_ol]:!mb-2 [&_ol]:!list-decimal [&_li]:!mb-0.5 [&_ul]:!pl-5 [&_ol]:!pl-5 [&_li_ul]:!pl-4 [&_li_ol]:!pl-4 [&_strong]:!font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:!mt-3 [&_:is(h1,h2,h3,h4,h5,h6)]:!mb-1 [&_:first-child]:!mt-0 [&_:last-child]:!mb-0 [&_code]:!inline [&_code]:!rounded-[var(--ws-radius-inline)] [&_code]:!bg-[color-mix(in_oklab,var(--foreground)_6%,transparent)] [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[length:var(--ws-t-code-size)] [&_code]:!text-foreground [&_code]:![font-variant-ligatures:none] [&_pre_code]:!block [&_pre_code]:!bg-transparent [&_pre_code]:!p-0";

/** Inline Markdown inside split details blocks preserving link/bold/code styling with zero paragraph margin. */
export const CARD_DETAILS_INLINE_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_p]:!m-0 [&_strong]:!text-inherit [&_strong]:!font-semibold [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_code]:!inline [&_code]:!rounded-[var(--ws-radius-inline)] [&_code]:!bg-[color-mix(in_oklab,var(--foreground)_6%,transparent)] [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[length:var(--ws-t-code-size)] [&_code]:!text-foreground [&_code]:![font-variant-ligatures:none] [&_pre_code]:!block [&_pre_code]:!bg-transparent [&_pre_code]:!p-0";

/** Primary option label scale inside workflow cards. */
export const CARD_LABEL_CLASS =
  "text-[13.5px] leading-[1.38] max-md:pointer-coarse:text-base [overflow-wrap:anywhere]";

/** Secondary option description scale inside workflow cards. */
export const CARD_DESCRIPTION_CLASS =
  "text-[12px] leading-[1.4] max-md:pointer-coarse:text-sm [text-wrap:pretty] [overflow-wrap:anywhere]";

/** Horizontal indent matching a 14px/18px radio + 10px gap. */
export const OPTION_TEXT_INDENT = "ml-6 max-md:pointer-coarse:ml-7";
