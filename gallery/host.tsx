import * as React from "react";
import type { ComponentProps } from "react";
import type {
  Markdown,
  PluginSdkApp,
  PluginBrowserBbSdk,
  PluginComposerApi,
  BbNavigate,
  PluginSidebarThreadsState,
  ExperimentalQuestionFormHost,
  UrlLink,
  experimental_FileLink,
  experimental_Icon,
} from "@get-bb/plugin-sdk/app";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Archive03Icon from "@hugeicons/core-free-icons/Archive03Icon";
import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import ArrowUp01Icon from "@hugeicons/core-free-icons/ArrowUp01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import CircleIcon from "@hugeicons/core-free-icons/CircleIcon";
import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Edit02Icon from "@hugeicons/core-free-icons/Edit02Icon";
import Loading03Icon from "@hugeicons/core-free-icons/Loading03Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import UserIcon from "@hugeicons/core-free-icons/UserIcon";

/*
 * Standalone fixtures for the SDK's host seam, not an emulation of BB services.
 * The SDK testing runtime requires its private renderSlot context and renders
 * placeholder Markdown/icons; this browser entry instead renders local Markdown
 * and BB's actual icon assets, and refuses every unimplemented service call.
 */
const icons: Readonly<Record<string, IconSvgElement>> = {
  Archive: Archive03Icon,
  Check: Tick02Icon,
  ChevronDown: ArrowDown01Icon,
  ChevronUp: ArrowUp01Icon,
  ChevronRight: ArrowRight01Icon,
  ChevronLeft: ArrowLeft01Icon,
  X: Cancel01Icon,
  Circle: CircleIcon,
  Copy: Copy01Icon,
  Edit: Edit02Icon,
  ExternalLink: ArrowUpRight01Icon,
  Loading: Loading03Icon,
  Spinner: Loading03Icon,
  Plus: PlusSignIcon,
  Search: Search01Icon,
  UserRound: UserIcon,
};

const assets: Readonly<Record<string, string>> = {
  "workstreams/workstream": new URL("../assets/workstream.svg", import.meta.url)
    .href,
  "workstreams/tag": new URL("../assets/tag.svg", import.meta.url).href,
  "workstreams/sparkles": new URL("../assets/sparkles.svg", import.meta.url)
    .href,
  "workstreams/pr-open": new URL("../assets/pr-open.svg", import.meta.url).href,
  "workstreams/pr-draft": new URL("../assets/pr-draft.svg", import.meta.url)
    .href,
  "workstreams/pr-merged": new URL("../assets/pr-merged.svg", import.meta.url)
    .href,
  "workstreams/pr-closed": new URL("../assets/pr-closed.svg", import.meta.url)
    .href,
  "workstreams/git-commit": new URL("../assets/git-commit.svg", import.meta.url)
    .href,
  "workstreams/trace": new URL("../assets/trace.svg", import.meta.url).href,
  "workstreams/watch": new URL("../assets/watch.svg", import.meta.url).href,
  "workstreams/mention": new URL("../assets/mention.svg", import.meta.url).href,
};

function GalleryIcon({
  name,
  fallback,
  ...props
}: ComponentProps<typeof experimental_Icon>) {
  const asset = assets[name];
  if (asset) {
    const hasSize = /\b(?:size-|w-|h-)/.test(props.className ?? "");
    return (
      <span
        {...props}
        className={`inline-flex shrink-0 ${hasSize ? "" : "size-6"} ${props.className ?? ""}`}
        style={{
          ...props.style,
          backgroundColor: "currentColor",
          mask: `url("${asset}") center / contain no-repeat`,
        }}
        data-icon={name}
      />
    );
  }
  const icon = icons[name] ?? (fallback ? icons[fallback] : undefined);
  if (!icon) {
    return (
      <span
        {...props}
        data-gallery-missing-icon={name}
        aria-label={`Unavailable host icon: ${name}`}
      />
    );
  }
  return (
    <HugeiconsIcon
      icon={icon}
      size={24}
      strokeWidth={1.5}
      {...props}
      data-icon={name}
    />
  );
}

export type GalleryHostAction = { method: string; args: unknown[] };

function localAction(method: string, ...args: unknown[]) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<GalleryHostAction>("gallery-host-action", {
        detail: { method, args },
      }),
    );
  }
}

function GalleryUrlLink({
  href,
  children,
  ...props
}: ComponentProps<typeof UrlLink>) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        event.preventDefault();
        localAction("openUrl", href);
      }}
    >
      {children}
    </a>
  );
}

function GalleryMarkdown({
  content,
  className,
}: ComponentProps<typeof Markdown>) {
  return (
    <div className={`gallery-markdown ${className ?? ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <GalleryUrlLink href={href ?? "#"}>{children}</GalleryUrlLink>
          ),
          img: ({ alt }) => (
            <span>[Image preview unavailable: {alt ?? "image"}]</span>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function GalleryFileLink({
  target,
  location,
  children,
  ...props
}: ComponentProps<typeof experimental_FileLink>) {
  return (
    <a
      {...props}
      href="#local-file-preview"
      onClick={(event) => {
        event.preventDefault();
        localAction("openFilePreview", { target, location });
      }}
    >
      {children}
    </a>
  );
}

function unavailable(path: string): object {
  return new Proxy(
    () => {
      throw new Error(`Gallery has no BB service: ${path}`);
    },
    {
      get: (_target, property) =>
        property === "then"
          ? undefined
          : unavailable(`${path}.${String(property)}`),
    },
  );
}

// The service proxies have no successful result type: every invocation throws.
const sdk = unavailable("sdk") as PluginBrowserBbSdk;
// Calls reject rather than throw, so a view that reads preferences on mount
// shows its defaults, as it does before the real plugin answers.
const rpc = {
  call: async () => {
    throw new Error("Gallery has no BB service: rpc.call");
  },
};
const useRpc = (() => rpc) as unknown as PluginSdkApp["useRpc"];
const navigate: BbNavigate = {
  toThread: (...args) => localAction("toThread", ...args),
  toProject: (...args) => localAction("toProject", ...args),
  toPluginPanel: (...args) => localAction("toPluginPanel", ...args),
  toCompose: (...args) => localAction("toCompose", ...args),
  experimental_openTerminal: async (...args) => {
    localAction("openTerminal", ...args);
    return false;
  },
  experimental_toSettings: (...args) => localAction("toSettings", ...args),
  experimental_threadHref: (threadId) =>
    `/threads/${encodeURIComponent(threadId)}`,
  experimental_settingsHref: (target) =>
    `/settings/${target?.section ?? "plugins"}`,
  openUrl: (...args) => {
    localAction("openUrl", ...args);
    return false;
  },
  experimental_openFilePreview: (...args) => {
    localAction("openFilePreview", ...args);
    return false;
  },
  experimental_openFileExternally: (...args) => {
    localAction("openFileExternally", ...args);
    return false;
  },
};
const composer: PluginComposerApi = {
  key: "gallery",
  scope: { kind: "new-thread", projectId: null },
  layout: "expanded",
  isRunning: false,
  isSubmitting: false,
  isSubmittingBlocked: true,
  submittingBlockedReason: "The gallery has no BB composer",
  isEmpty: true,
  attachmentCount: 0,
  text: "",
  draft: { text: "", mentions: [], attachments: [] },
  selection: null,
  insert: (...args) => localAction("composer.insert", ...args),
  replace: (...args) => localAction("composer.replace", ...args),
  setTextEffect: (...args) => localAction("composer.setTextEffect", ...args),
  setInputLock: (...args) => localAction("composer.setInputLock", ...args),
  onSubmitted: () => () => {},
  focus: () => localAction("composer.focus"),
  experimental_openPopup: () => false,
  experimental_closePopup: () => false,
  submit: async () => {
    throw new Error("The gallery has no BB composer");
  },
  setSelection: async () => {
    throw new Error("The gallery has no BB composer");
  },
};
const context = {
  projectId: null,
  threadId: null,
  experimental_pluginPanel: null,
};
const questionFormHost: ExperimentalQuestionFormHost = {
  density: "default",
  promptShownAbove: null,
  shortcuts: new Map(),
  actionShortcuts: new Map(),
  registerChoiceHandler: () => () => {},
  registerActionHandler: () => () => {},
};
const threadRequests = {
  requestArchive: async (threadIds: readonly string[]) =>
    localAction("archive", ...threadIds),
  requestDelete: async (threadIds: readonly string[]) =>
    localAction("delete", ...threadIds),
};
const sidebarThreads: PluginSidebarThreadsState = {
  status: "ready",
  threads: [],
  projects: [],
  sections: [],
  experimental_archived: null,
};

/** Install only for the standalone app; the returned cleanup restores a prior host for tests. */
export function installGalleryHost(): () => void {
  const host = globalThis as typeof globalThis & {
    __bbPluginRuntime?: unknown;
  };
  const previous = host.__bbPluginRuntime;
  host.__bbPluginRuntime = {
    react: React,
    pluginSdkApp: {
      experimental_Icon: GalleryIcon,
      Markdown: GalleryMarkdown,
      UrlLink: GalleryUrlLink,
      experimental_FileLink: GalleryFileLink,
      ThreadTitle: ({ threadId }: { threadId: string }) => (
        <span>{threadId}</span>
      ),
      useBbContext: () => context,
      useBbNavigate: () => navigate,
      useComposer: () => composer,
      useSdk: () => sdk,
      useRpc,
      useRealtime: () => {},
      useRealtimeConnectionState: () => "connecting",
      experimental_useQuestionFormHost: () => questionFormHost,
      experimental_useSidebarThreads: () => sidebarThreads,
      experimental_useThreadRequests: () => threadRequests,
      experimental_useSidebarThreadSplit: () => ({
        isAvailable: false,
        layout: { panes: [] },
        splitProps: {},
      }),
      useSidebarThreadDraft: () => ({ hasUnsubmittedDraft: false }),
      useSidebarThreadRowStatus: () => null,
      useSidebarThreadShortcut: () => null,
      experimental_ThreadRowMetadata: () => null,
      experimental_ThreadActionsContextMenu: ({
        children,
      }: {
        children: React.ReactNode;
      }) => React.createElement(React.Fragment, null, children),
      experimental_InfoSection: ({
        label,
        count,
        children,
      }: {
        label: string;
        count?: number;
        children: React.ReactNode;
      }) =>
        React.createElement(
          "section",
          { className: "flex flex-col gap-1" },
          React.createElement(
            "div",
            {
              className:
                "flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium text-muted-foreground",
            },
            React.createElement("span", null, label),
            typeof count === "number"
              ? React.createElement(
                  "span",
                  {
                    className:
                      "inline-flex min-w-4 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-4 tabular-nums text-muted-foreground",
                  },
                  count,
                )
              : null,
          ),
          children,
        ),
      experimental_InfoList: function GalleryInfoList<Item>({
        items,
        getKey,
        renderItem,
        limit = 5,
      }: {
        items: readonly Item[];
        getKey(item: Item): string;
        renderItem(item: Item): React.ReactNode;
        limit?: number;
      }) {
        const [expanded, setExpanded] = React.useState(false);
        const visible = expanded ? items : items.slice(0, limit);
        const hiddenCount = items.length - visible.length;
        return React.createElement(
          React.Fragment,
          null,
          React.createElement(
            "ul",
            { className: "m-0 flex list-none flex-col p-0" },
            visible.map((item) =>
              React.createElement(
                React.Fragment,
                { key: getKey(item) },
                renderItem(item),
              ),
            ),
          ),
          hiddenCount > 0
            ? React.createElement(
                "button",
                {
                  type: "button",
                  onClick: () => setExpanded(true),
                  className:
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground",
                },
                React.createElement(
                  "span",
                  {
                    className:
                      "inline-flex size-3.5 shrink-0 items-center justify-center",
                  },
                  React.createElement(GalleryIcon, {
                    name: "ChevronDown",
                    className: "size-3",
                  }),
                ),
                React.createElement("span", null, `${hiddenCount} more`),
              )
            : null,
        );
      },
      experimental_ThreadContextCardRow: ({
        leading,
        label,
        trailing,
        action,
        onClick,
      }: {
        leading?: React.ReactNode;
        label: React.ReactNode;
        trailing?: React.ReactNode;
        action?: React.ReactNode;
        onClick?: () => void;
      }) =>
        React.createElement(
          "div",
          {
            className:
              "group flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-state-hover",
          },
          React.createElement(
            "button",
            {
              type: "button",
              onClick,
              className:
                "flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left",
            },
            leading,
            React.createElement(
              "span",
              {
                className:
                  "min-w-0 flex-1 truncate font-medium text-foreground",
              },
              label,
            ),
          ),
          trailing
            ? React.createElement(
                "span",
                {
                  className: `shrink-0 text-muted-foreground ${action ? "group-hover:hidden group-focus-within:hidden" : ""}`,
                },
                trailing,
              )
            : null,
          action
            ? React.createElement(
                "span",
                {
                  className:
                    "hidden shrink-0 items-center group-hover:inline-flex group-focus-within:inline-flex",
                },
                action,
              )
            : null,
        ),
    } satisfies Partial<PluginSdkApp>,
  };
  return () => {
    host.__bbPluginRuntime = previous;
  };
}
