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
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_*]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!m-0 [&_code]:!rounded [&_code]:!px-1 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground";

/** Inherited multi-block Markdown styling for card details, summaries, and comments. */
export const CARD_DETAILS_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_li]:!text-inherit [&_ul]:!text-inherit [&_ol]:!text-inherit [&_strong]:!text-inherit [&_:is(h1,h2,h3,h4,h5,h6)]:!text-inherit [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_p]:!mb-1.5 [&_ul]:!mb-1.5 [&_ol]:!mb-1.5 [&_li]:!mb-0.5 [&_ul]:!pl-6 [&_ol]:!pl-6 [&_li_ul]:!pl-5 [&_li_ol]:!pl-5 [&_strong]:!font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:!mt-2 [&_:is(h1,h2,h3,h4,h5,h6)]:!mb-1 [&_:last-child]:!mb-0 [&_code]:!rounded [&_code]:!px-0.5 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground [&_code]:![font-variant-ligatures:none]";

/** Inline Markdown inside split details blocks preserving link/bold/code styling with zero paragraph margin. */
export const CARD_DETAILS_INLINE_CLASS =
  "!text-inherit !text-[length:inherit] !leading-[inherit] [&_p]:!text-inherit [&_p]:!m-0 [&_strong]:!text-inherit [&_strong]:!font-semibold [&_*]:!text-[length:inherit] [&_*]:!leading-[inherit] [&_code]:!rounded [&_code]:!px-0.5 [&_code]:!py-px [&_code]:!text-[0.923em] [&_code]:!text-foreground [&_code]:![font-variant-ligatures:none]";

/** Primary option label scale inside workflow cards. */
export const CARD_LABEL_CLASS =
  "text-[13.5px] leading-[1.38] max-md:pointer-coarse:text-base [overflow-wrap:anywhere]";

/** Secondary option description scale inside workflow cards. */
export const CARD_DESCRIPTION_CLASS =
  "text-[12px] leading-[1.4] max-md:pointer-coarse:text-sm [text-wrap:pretty] [overflow-wrap:anywhere]";

/** Horizontal indent matching a 14px/18px radio + 10px gap. */
export const OPTION_TEXT_INDENT = "ml-6 max-md:pointer-coarse:ml-7";
