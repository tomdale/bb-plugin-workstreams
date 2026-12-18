// Workstreams frontend entry: the sidebar thread list, the Workstreams page,
// thread header actions (pin, snooze, archive), the recap and question
// cards, enhanced responses, and the settings sections.
import { definePluginApp, experimental_lazy } from "@get-bb/plugin-sdk/app";
import { ServerStateRealtime } from "./serverState.ts";
import { StickyGoalHeader } from "./StickyGoalHeader.tsx";
import { ArchiveHeaderAction } from "./header/ArchiveHeaderAction.tsx";
import { PinHeaderAction } from "./header/PinHeaderAction.tsx";
import { RecapCard } from "./composer/RecapCard.tsx";
import { ArrivalCrown } from "./arrival/ArrivalCrown.tsx";
import { ArrivalTracker } from "./arrival/ArrivalTracker.tsx";
import { PostTurnDocuments } from "./postTurn/PostTurnDocuments.tsx";
import { InlineComponentFence } from "./postTurn/InlineComponentFence.tsx";
import { INLINE_COMPONENT_LANGUAGES } from "../domain/postTurn/inlineComponent.ts";
import {
  QuestionAnchor,
  QuestionInteraction,
} from "./question/QuestionCard.tsx";
import { ASK_USER_QUESTION_RENDERER_ID } from "../server/questions/contracts.ts";
import { PR_APPROVAL_RENDERER_ID } from "../server/prApproval/contracts.ts";
import { PrApprovalInteraction } from "./prApproval/PrApprovalCard.tsx";
import { PrApprovalHistoryInline } from "./prApproval/PrApprovalHistory.tsx";
import { PR_REVIEW_RENDERER_ID } from "../server/prReview/contracts.ts";
import { PrReviewInteraction } from "./prReview/PrReviewCard.tsx";
import { PrReviewHistoryInline } from "./prReview/PrReviewHistory.tsx";
import { REVIEW_TRIAGE_RENDERER_ID } from "../server/reviewTriage/contracts.ts";
import { ReviewTriageInteraction } from "./reviewTriage/ReviewTriageCard.tsx";
import { ReviewTriageHistoryInline } from "./reviewTriage/ReviewTriageHistory.tsx";
import { QuestionHistoryInline } from "./question/QuestionHistory.tsx";
import { DeliveredQuestionCards } from "./question/DeliveredQuestion.tsx";
import { NewThreadRouting } from "./composer/NewThreadRouting.tsx";
import { HomeSection } from "./home/HomeSection.tsx";
import { WorkstreamsPage } from "./page/Page.tsx";
import { WorkstreamsSettings } from "./settings/WorkstreamsSettings.tsx";
import { WorkstreamsThreadList } from "./sidebar/ThreadList.tsx";
import { ColorTokenStyle } from "./theme/ColorTokenStyle.tsx";
import {
  SnoozeHeaderAction,
  headerSnoozers,
} from "./snooze/SnoozeHeaderAction.tsx";
import { registerSnoozeThreadAction } from "./snooze/threadAction.ts";
import { registerWorkstreamsThreadActions } from "./thread/threadActions.ts";
import { TraceInspectorOverlay } from "./debug/TraceInspectorOverlay.tsx";
import { ThreadSearchOverlay } from "./search/ThreadSearchDialog.tsx";
import { toggleThreadSearch } from "./search/searchStore.ts";
import { AdvanceAfterLeaving } from "./upNext/AdvanceAfterLeaving.tsx";
import { AdvanceOnSend } from "./upNext/AdvanceOnSend.tsx";
import {
  isAdvanceOnSendToggleAvailable,
  isComposerSendShortcutBlocked,
  runWithInvertedAdvance,
  submitNewThreadDraft,
  toggleAdvanceOnSend,
} from "./upNext/advanceOnSend.ts";
import {
  NextUpCommandBridge,
  openNextUpThread,
} from "./upNext/NextUpCommand.tsx";
import { PullRequestsRealtime } from "./pullRequests/store.ts";
import { StreamDeckBridge } from "./upNext/StreamDeckBridge.tsx";
import { DebugCommandBridge, toggleDebugUi } from "./debug/DebugCommand.tsx";
import { DebugFeedbackOverlay } from "./debug/FeedbackDialog.tsx";
import {
  isDebugFeedbackAvailable,
  openDebugFeedback,
} from "./debug/feedbackStore.ts";
import {
  ThreadContextDebugSection,
  ThreadInfoDebugSection,
} from "./debug/ThreadContextDebug.tsx";
import {
  ThreadGoalRow,
  ThreadPullRequestsRow,
  ThreadWorkstreamRow,
} from "./thread/ThreadInfoRows.tsx";
import {
  ThreadSimilarThreadsCardSection,
  ThreadWorkstreamCardRow,
} from "./thread/ThreadContextCard.tsx";
import {
  ThreadPullRequests,
  ThreadPullRequestsCardSection,
} from "./pullRequests/ThreadPullRequests.tsx";
import { GIT_COMMIT_ICON, WORKSTREAM_ICON } from "./workstream-icon.ts";
import "./theme/tokens.css";
import "./styles.css";
import "./composer/composer-crown.css";
import "./debug/debug.css";
import "./page/overview/overview.css";
import "./page/queue/queue.css";
import "./postTurn/post-turn.css";
import "./question/question.css";
import "./settings/settings.css";
import "./sidebar/suggestion-miniatures.css";
import "./sticky-goal.css";

const ThreadCommitTab = experimental_lazy(() =>
  import("./commit/CommitTab.tsx").then((m) => ({
    default: m.ThreadCommitTab,
  })),
);

const HomeCommitTab = experimental_lazy(() =>
  import("./commit/CommitTab.tsx").then((m) => ({
    default: m.HomeCommitTab,
  })),
);

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "color-tokens",
    component: ColorTokenStyle,
  });
  app.slots.experimental_appOverlay({
    id: "delivered-questions",
    component: DeliveredQuestionCards,
  });
  app.slots.experimental_appOverlay({
    id: "post-turn-documents",
    component: PostTurnDocuments,
  });
  app.slots.experimental_codeFenceRenderer?.({
    id: "enhanced-components",
    languages: [...INLINE_COMPONENT_LANGUAGES],
    component: InlineComponentFence,
  });
  app.slots.experimental_threadInfoRow?.({
    id: "workstream",
    group: "1_thread",
    order: 35,
    component: ThreadWorkstreamRow,
  });
  app.slots.experimental_threadInfoRow?.({
    id: "goal",
    group: "1_thread",
    order: 40,
    component: ThreadGoalRow,
  });
  app.slots.experimental_threadInfoRow?.({
    id: "pull-requests",
    group: "1_thread",
    order: 45,
    component: ThreadPullRequestsRow,
  });
  app.slots.experimental_threadInfoSection?.({
    id: "workstreams-debug",
    group: "4_debug",
    order: 10,
    component: ThreadInfoDebugSection,
  });
  app.slots.experimental_threadContextItem?.({
    id: "workstream",
    title: "Workstream",
    group: "1_thread",
    order: 35,
    card: { row: ThreadWorkstreamCardRow },
  });
  app.slots.experimental_threadContextItem?.({
    id: "pull-requests",
    title: "Pull requests",
    group: "1_related",
    order: 5,
    card: { section: ThreadPullRequestsCardSection },
  });
  app.slots.experimental_threadContextItem?.({
    id: "similar-threads",
    title: "Similar threads",
    group: "1_related",
    order: 10,
    card: { section: ThreadSimilarThreadsCardSection },
  });
  app.slots.experimental_threadContextItem?.({
    id: "workstreams-debug",
    title: "Workstreams debug",
    group: "4_debug",
    order: 10,
    card: { section: ThreadContextDebugSection },
  });
  app.slots.experimental_timelineRenderer({
    kind: "workstreams/ask-user-question",
    component: QuestionHistoryInline,
  });
  app.slots.experimental_timelineRenderer({
    kind: "workstreams/pull-request-approval",
    component: PrApprovalHistoryInline,
  });
  app.slots.experimental_timelineRenderer({
    kind: "workstreams/pull-request-review",
    component: PrReviewHistoryInline,
  });
  app.slots.experimental_timelineRenderer({
    kind: "workstreams/review-triage",
    component: ReviewTriageHistoryInline,
  });
  app.slots.experimental_appOverlay({
    id: "server-state",
    component: ServerStateRealtime,
  });
  app.slots.experimental_appOverlay({
    id: "pull-requests",
    component: PullRequestsRealtime,
  });
  app.slots.experimental_appOverlay({
    id: "sticky-thread-goal",
    component: StickyGoalHeader,
  });
  app.slots.experimental_appOverlay({
    id: "next-up-command",
    component: NextUpCommandBridge,
  });
  app.slots.experimental_appOverlay({
    id: "stream-deck",
    component: StreamDeckBridge,
  });
  app.slots.experimental_appOverlay({
    id: "advance-after-leaving",
    component: AdvanceAfterLeaving,
  });
  app.slots.experimental_appOverlay({
    id: "advance-on-send",
    component: AdvanceOnSend,
  });
  app.slots.experimental_appOverlay({
    id: "arrival-tracker",
    component: ArrivalTracker,
  });
  app.slots.experimental_appOverlay({
    id: "debug-command",
    component: DebugCommandBridge,
  });
  app.slots.experimental_appOverlay({
    id: "debug-feedback",
    component: DebugFeedbackOverlay,
  });
  app.slots.experimental_appOverlay({
    id: "trace-inspector",
    component: TraceInspectorOverlay,
  });
  app.slots.experimental_appOverlay({
    id: "thread-search",
    component: ThreadSearchOverlay,
  });
  app.composer.customize({
    id: "recap",
    scopes: ["thread"],
    banners: [
      { id: "arrival", chrome: "bare", component: ArrivalCrown },
      { id: "recap", chrome: "bare", component: RecapCard },
      { id: "question", chrome: "bare", component: QuestionAnchor },
      { id: "pull-requests", chrome: "bare", component: ThreadPullRequests },
    ],
  });
  app.slots.pendingInteraction({
    id: ASK_USER_QUESTION_RENDERER_ID,
    component: QuestionInteraction,
  });
  app.slots.pendingInteraction({
    id: PR_APPROVAL_RENDERER_ID,
    component: PrApprovalInteraction,
  });
  app.slots.pendingInteraction({
    id: PR_REVIEW_RENDERER_ID,
    component: PrReviewInteraction,
  });
  app.slots.pendingInteraction({
    id: REVIEW_TRIAGE_RENDERER_ID,
    component: ReviewTriageInteraction,
  });
  app.composer.customize({
    id: "new-work",
    scopes: ["new-thread"],
    banners: [{ id: "routing", chrome: "bare", component: NewThreadRouting }],
  });
  // On phones BB's new-thread view lists recent threads under its composer;
  // this section takes that list's place (src/app/home).
  app.slots.homepageSection({
    id: "home",
    title: "Workstreams",
    component: HomeSection,
  });
  app.slots.experimental_threadHeaderAction?.({
    id: "pin",
    title: "Pin",
    component: PinHeaderAction,
  });
  app.slots.experimental_threadHeaderAction?.({
    id: "snooze",
    title: "Snooze",
    component: SnoozeHeaderAction,
  });
  app.slots.experimental_threadHeaderAction?.({
    id: "archive",
    title: "Archive",
    component: ArchiveHeaderAction,
  });
  registerSnoozeThreadAction(app);
  registerWorkstreamsThreadActions(app);
  app.commands.register({
    id: "snooze-thread",
    title: "Workstreams: snooze this thread",
    isAvailable: ({ threadId }) =>
      threadId !== null && headerSnoozers.get(threadId)?.snoozed === false,
    run: ({ threadId }) => {
      if (threadId !== null) headerSnoozers.get(threadId)?.snooze();
    },
  });
  app.commands.register({
    id: "search-threads",
    title: "Workstreams: search threads",
    defaultShortcut: { key: "k", mod: true, alt: true },
    run: () => {
      toggleThreadSearch();
    },
  });
  app.commands.register({
    id: "next-up-thread",
    title: "Workstreams: next Up Next thread",
    defaultShortcut: { key: "j", mod: true, alt: true },
    run: ({ threadId }) => openNextUpThread(threadId),
  });
  app.commands.register({
    id: "toggle-advance-on-send",
    title: "Workstreams: toggle Advance after sending",
    isAvailable: () => isAdvanceOnSendToggleAvailable(),
    run: () => toggleAdvanceOnSend(),
  });
  app.composer.experimental_registerCommand?.({
    id: "send-invert-advance-on-send",
    title: "Workstreams: send and invert Advance after sending",
    scopes: ["thread", "new-thread"],
    defaultShortcut: { key: "Enter", alt: true },
    isAvailable: ({ composer }) =>
      isAdvanceOnSendToggleAvailable() &&
      !composer.isEmpty &&
      !composer.isSubmitting &&
      !composer.isSubmittingBlocked &&
      !isComposerSendShortcutBlocked(),
    run: ({ composer }) => {
      const threadId =
        composer.scope.kind === "thread" ? composer.scope.threadId : null;
      return runWithInvertedAdvance(threadId, () => {
        if (composer.scope.kind === "new-thread") {
          const routed = submitNewThreadDraft(composer.key);
          if (routed) return routed;
        }
        return composer.submit();
      });
    },
  });
  // The id stays `toggle-debug-mode` so existing keyboard bindings keep
  // working; the command now shows and hides the debug UI only.
  app.commands.register({
    id: "toggle-debug-mode",
    title: "Workstreams: toggle debug UI",
    run: () => toggleDebugUi(),
  });
  app.commands.register({
    id: "debug-feedback",
    title: "Workstreams: report feedback",
    defaultShortcut: { key: "b", mod: true, alt: true },
    isAvailable: () => isDebugFeedbackAvailable(),
    run: ({ threadId }) => {
      openDebugFeedback(threadId);
    },
  });
  app.commands.register({
    id: "wake-thread",
    title: "Workstreams: wake this snoozed thread",
    isAvailable: ({ threadId }) =>
      threadId !== null && headerSnoozers.get(threadId)?.snoozed === true,
    run: ({ threadId }) => {
      if (threadId !== null) headerSnoozers.get(threadId)?.wake();
    },
  });
  // Slot and panel ids match v1 so the sidebar selection and page URL
  // (/plugins/workstreams/home) carry over.
  app.slots.experimental_threadList({
    id: "sidebar",
    title: "Workstreams",
    description:
      "Threads grouped by workstream (BB section), with Up Next, focused workstreams, and Recents at the top.",
    component: WorkstreamsThreadList,
  });
  app.slots.settingsSection({
    id: "workstreams",
    component: WorkstreamsSettings,
  });
  app.slots.navPanel({
    id: "home",
    title: "Workstreams",
    icon: WORKSTREAM_ICON,
    path: "home",
    component: WorkstreamsPage,
  });
  app.slots.experimental_tab?.({
    id: "commit",
    title: "Commit",
    icon: GIT_COMMIT_ICON,
    context: { kind: "thread" },
    availability: "action",
    layout: "flush",
    component: ThreadCommitTab,
  });
  app.slots.experimental_tab?.({
    id: "commit",
    title: "Commit",
    icon: GIT_COMMIT_ICON,
    context: { kind: "nav-panel", panelId: "home" },
    availability: "action",
    layout: "flush",
    component: HomeCommitTab,
  });
});
