import { useState } from "react";
import { QuestionHistoryCard } from "../../src/app/question/QuestionHistory";
import { QuestionForm } from "../../src/app/question/question-form";
import type {
  Question,
  QuestionAnswer,
} from "../../src/app/question/question-form-state";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";
import type { QuestionHistory } from "../../src/server/questions/history";
import {
  GalleryActivity,
  Section,
  Segmented,
  Stage,
  ToolbarButton,
  ToolbarRow,
  Variant,
  Variants,
  useGalleryMode,
} from "../ExampleFrame";
import type { GalleryExample } from "../examples";
import { uploadGalleryAttachment } from "./fixtures";

const questionOptions = [
  {
    value: "compact",
    label: "Compact summary",
    description: "Keep the goal and essential review steps.",
    preview: "Release summary\n  Goal\n  Review steps",
  },
  {
    value: "full",
    label: "Full summary",
    description: "Include results beside the review steps.",
    preview: "Release summary\n  Goal\n  Done\n  Review steps",
  },
] as const;

const layoutQuestion: Question = {
  id: "gallery-layout",
  shortLabel: "Layout",
  prompt: "Which summary should we preview?",
  multiSelect: false,
  allowFreeText: false,
  options: questionOptions,
};

const focusedQuestion: Question = {
  id: "gallery-focused",
  shortLabel: "Card UI",
  prompt: "How should we update the question card UI?",
  multiSelect: false,
  allowFreeText: true,
  options: [
    { value: "calm", label: "Calmer docked card (Recommended)" },
    { value: "inline", label: "Move inline into the timeline" },
    { value: "prompt-only", label: "Prompt and schema only" },
  ],
};

const freeformQuestion: Question = {
  id: "gallery-context",
  shortLabel: "Context",
  prompt: "What should the release summary explain?",
  details: "Describe the reader and the decision they need to make.",
  multiSelect: false,
  allowFreeText: true,
  options: [],
};

const longQuestion: Question = {
  ...layoutQuestion,
  prompt: "Which summary should lead a release review across several packages?",
  details: `The reviewer needs to compare the result, the checks that ran, and the work still awaiting a decision. Keep each qualification beside the claim it limits.\n\n- The summary must fit a narrow message pane.\n- Long paths such as \`packages/release-tools/src/reports/quarterly-release-summary.tsx\` should remain readable.\n- Package owners need the receipt and discount changes reviewed together.`,
  options: [
    {
      ...questionOptions[0],
      description:
        "Lead with the goal, then keep the essential review steps together. The reviewer can read the proposed change before deciding whether to inspect the longer report.",
      preview: `Release summary\n  Goal: prepared a release report\n  Review\n    Read the narrow-pane report\n    Check long package paths\n    Confirm the release scope\n\n  Qualification\n    Payment integration awaits review\n    Deployment still needs approval`,
    },
    {
      ...questionOptions[1],
      description:
        "Show results and their qualifications beside the review steps. This uses more vertical space but keeps the context available while the reader compares the report.",
      preview: `Release summary\n  Goal: prepared a release report\n  Done\n    Report composition\n      packages/release-tools/src/reports/quarterly-release-summary.tsx\n    Review instructions\n      Keep qualifications beside each result\n  Review\n    Open the report in a narrow pane\n    Read all package paths\n    Compare the supporting details\n\n  Limits\n    Payment integration awaits review\n    Deployment needs approval`,
    },
    {
      value: "by-package",
      label: "Group by package",
      description:
        "Keep each package's result and review instructions together. Useful when separate reviewers own the release tools, shared components, and documentation.",
      preview:
        "Release tools\n  Result\n  Review steps\n\nShared components\n  Result\n  Review steps\n\nDocumentation\n  Result\n  Review steps",
    },
    {
      value: "by-stage",
      label: "Group by stage",
      description:
        "Read preparation, verification, and deployment in sequence. Keep pending approval visible so preparation cannot be mistaken for a completed release.",
      preview:
        "Preparation\n  Report drafted\nVerification\n  Awaiting review\nDeployment\n  Awaiting approval",
    },
  ],
};

const approvalQuestion: Question = {
  id: "gallery-approval",
  shortLabel: "Release PR",
  prompt: "Open this pull request with exactly this title, body and change?",
  details:
    "Repository `acme/release-tools`, head `release/summary` into `main`.",
  multiSelect: false,
  allowFreeText: true,
  artifacts: [
    {
      title: "Title",
      format: "text",
      content: "Add a compact release summary",
    },
    {
      title: "Body",
      format: "markdown",
      content:
        "Adds a compact release summary that leads with the goal and keeps the review steps together.\n\n## Checks\n\n- `npm test` passes\n- The summary fits a 390px pane\n\nThe payment integration still awaits review.",
    },
    {
      title: "Change",
      format: "diff",
      path: "src/reports/summary.ts",
      content:
        "diff --git a/src/reports/summary.ts b/src/reports/summary.ts\n--- a/src/reports/summary.ts\n+++ b/src/reports/summary.ts\n@@ -1,4 +1,5 @@\n export function summary(report: Report) {\n-  return [report.goal, report.done, report.review];\n+  const sections = [report.goal, report.review];\n+  return report.compact ? sections : [...sections, report.done];\n }\n",
    },
  ],
  options: [
    {
      value: "open",
      label: "Open it",
      description: "Push the branch and open a ready-for-review PR.",
    },
    {
      value: "draft",
      label: "Open as a draft",
      description: "Same text and branches, opened as a draft.",
    },
  ],
};

type Preset =
  | "focused"
  | "options"
  | "freeform"
  | "mixed"
  | "questions"
  | "long"
  | "artifacts";
type FormState =
  "ready" | "disabled" | "submitting" | "cancel-disabled" | "error";

function questionsFor(preset: Preset, multiple: boolean): Question[] {
  const layout = {
    ...layoutQuestion,
    multiSelect: multiple,
    prompt: multiple
      ? "Which summaries should we preview?"
      : layoutQuestion.prompt,
  };
  switch (preset) {
    case "focused":
      return [focusedQuestion];
    case "freeform":
      return [freeformQuestion];
    case "mixed":
      return [{ ...layout, allowFreeText: true }];
    case "questions":
      return [
        layout,
        freeformQuestion,
        {
          id: "gallery-checks",
          shortLabel: "Checks",
          prompt: "Which checks should the summary include?",
          multiSelect: true,
          allowFreeText: true,
          options: [
            { value: "keyboard", label: "Keyboard selection" },
            { value: "wrapping", label: "Long path wrapping" },
          ],
        },
      ];
    case "long":
      return [{ ...longQuestion, multiSelect: multiple }];
    case "artifacts":
      return [approvalQuestion];
    default:
      return [layout];
  }
}

function historyRecord(status: QuestionHistory["status"]): QuestionHistory {
  return {
    id: `gallery-history-${status}`,
    at: null,
    status,
    payload: {
      questions: [layoutQuestion, freeformQuestion].map((question) => ({
        ...question,
        options: [...question.options],
      })),
    },
    result:
      status === "answered"
        ? {
            questions: [layoutQuestion, freeformQuestion].map((question) => ({
              question: question.prompt,
              header: question.shortLabel,
              multiSelect: question.multiSelect,
              options: question.options.map((option) => ({
                label: option.label,
                ...(option.description
                  ? { description: option.description }
                  : {}),
                preview: option.preview,
              })),
            })),
            answers: {
              [layoutQuestion.prompt]: "Compact summary",
              [freeformQuestion.prompt]: "Explain the remaining review steps.",
            },
            submission: {
              answers: {
                [layoutQuestion.id]: {
                  selected: ["compact"],
                  freeText: "Keep the qualification beside the result.",
                },
                [freeformQuestion.id]: {
                  selected: [],
                  freeText: "Explain the remaining review steps.",
                },
              },
            },
          }
        : null,
  };
}

type FormVariant = {
  label: string;
  preset: Preset;
  multiple?: boolean;
  wide?: boolean;
  note?: string;
};

const formVariants: readonly FormVariant[] = [
  { label: "Single choice", preset: "options" },
  { label: "Multiple choices", preset: "options", multiple: true },
  { label: "Freeform only", preset: "freeform" },
  { label: "Options and freeform", preset: "mixed" },
  { label: "Multiple questions", preset: "questions", wide: true },
  { label: "Long details and previews", preset: "long", wide: true },
  {
    label: "Approval with artifacts",
    preset: "artifacts",
    wide: true,
    note: "Diffs and code use BB's viewers in the app; this gallery shows their text fallback.",
  },
];

const formStates = [
  { value: "ready", label: "Ready" },
  { value: "disabled", label: "Disabled" },
  { value: "submitting", label: "Submitting" },
  { value: "cancel-disabled", label: "Cancel disabled" },
  { value: "error", label: "Submit error" },
] as const satisfies readonly { value: FormState; label: string }[];

const historyVariants: readonly {
  label: string;
  status: QuestionHistory["status"];
}[] = [
  { label: "Answered", status: "answered" },
  { label: "Dismissed", status: "dismissed" },
  { label: "Pending", status: "pending" },
  { label: "Answer unavailable", status: "unknown" },
];

const questionSource = `import { QuestionForm } from "../../src/app/question/question-form";
import { QuestionHistoryCard } from "../../src/app/question/QuestionHistory";
import { QUESTION_CARD_CLASS } from "../../src/app/question/question-presentation";

const questions = ${JSON.stringify([layoutQuestion, freeformQuestion], null, 2)};

<div className={QUESTION_CARD_CLASS}>
  <QuestionForm questions={questions} disabled={false} cancelDisabled={false}
    onSubmit={submit} onCancel={reset} />
</div>
<QuestionHistoryCard record={historyRecord("answered")} />`;

function useLog() {
  const [log, setLog] = useState<string[]>([]);
  const record = (message: string) =>
    setLog((items) => [message, ...items].slice(0, 5));
  return [log, record] as const;
}

function answerSummary(
  questions: readonly Question[],
  answers: Record<string, QuestionAnswer>,
) {
  const labels = questions.flatMap((question) => {
    const answer = answers[question.id];
    if (!answer) return [];
    return [
      ...question.options
        .filter((item) => answer.selected.includes(item.value))
        .map((item) => item.label),
      ...(answer.freeText ? [answer.freeText] : []),
      ...(answer.artifactEdits?.length
        ? [
            `edited ${answer.artifactEdits.length} ${answer.artifactEdits.length === 1 ? "artifact" : "artifacts"}`,
          ]
        : []),
    ];
  });
  return `Answer: ${labels.join(", ")}`;
}

function Card({
  questions,
  state = "ready",
  onAnswer,
  onCancel,
}: {
  questions: readonly Question[];
  state?: FormState;
  onAnswer: (summary: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="gallery-trim w-full">
      <div className={QUESTION_CARD_CLASS}>
        <QuestionForm
          questions={questions}
          onUploadAttachment={uploadGalleryAttachment}
          disabled={state === "disabled" || state === "submitting"}
          cancelDisabled={state === "disabled" || state === "cancel-disabled"}
          error={
            state === "error" ? "Couldn’t submit the answer. Try again." : null
          }
          onSubmit={(answers) => onAnswer(answerSummary(questions, answers))}
          onCancel={onCancel}
        />
      </div>
    </div>
  );
}

function QuestionExample() {
  const mode = useGalleryMode();
  const [reset, setReset] = useState(0);
  const [state, setState] = useState<FormState>("ready");
  const [leadLog, recordLead] = useLog();
  const [typesLog, recordTypes] = useLog();
  const cancel = (record: (message: string) => void) => () => {
    setReset(reset + 1);
    record("Answer cancelled");
  };
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Question form"
          sources={[
            "src/app/question/question-form.tsx",
            "src/app/question/question-presentation.tsx",
          ]}
          source={questionSource}
          controls={
            <ToolbarRow
              end={
                <ToolbarButton
                  onClick={() => {
                    setReset(reset + 1);
                    recordLead("Form reset");
                  }}
                >
                  Reset form
                </ToolbarButton>
              }
            >
              <Segmented
                showLabel
                label="State"
                value={state}
                onChange={setState}
                options={formStates}
              />
            </ToolbarRow>
          }
        >
          <Card
            key={`lead-${state}-${reset}`}
            questions={questionsFor("focused", false)}
            state={state}
            onAnswer={recordLead}
            onCancel={cancel(recordLead)}
          />
        </Stage>
        <GalleryActivity entries={leadLog} />
      </div>

      <Section title="Question types">
        <Stage flush>
          <Variants minWidth="20rem">
            {formVariants.map((variant) => (
              <Variant
                key={variant.label}
                label={variant.label}
                wide={variant.wide}
                note={
                  variant.preset === "artifacts" && mode === "embedded"
                    ? undefined
                    : variant.note
                }
              >
                <Card
                  key={`${variant.label}-${reset}`}
                  questions={questionsFor(
                    variant.preset,
                    variant.multiple ?? false,
                  )}
                  onAnswer={recordTypes}
                  onCancel={cancel(recordTypes)}
                />
              </Variant>
            ))}
          </Variants>
        </Stage>
        <GalleryActivity entries={typesLog} />
      </Section>

      <Section
        title="History"
        description="The record left in the thread once the question is answered or dismissed."
      >
        <Stage flush sources={["src/app/question/QuestionHistory.tsx"]}>
          <Variants minWidth="20rem">
            {historyVariants.map((variant) => (
              <Variant key={variant.status} label={variant.label}>
                <QuestionHistoryCard
                  key={`${variant.status}-${reset}`}
                  record={historyRecord(variant.status)}
                />
              </Variant>
            ))}
          </Variants>
        </Stage>
      </Section>
    </>
  );
}

export const questionExample: GalleryExample = {
  id: "question-form",
  title: "Question form",
  group: "Components",
  description: "Choices, freeform answers, history, and form states.",
  render: () => <QuestionExample />,
};
