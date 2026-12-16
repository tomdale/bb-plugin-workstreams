import { useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { Diffstat } from "../../src/app/kits/code/Diffstat";
import {
  FILE_CHANGE_META,
  FileChangeBadge,
  type FileChangeKind,
} from "../../src/app/kits/code/FileChangeBadge";
import { Badge, type BadgeTone } from "../../src/app/primitives/Badge";
import { Callout, type CalloutTone } from "../../src/app/primitives/Callout";
import { CopyButton } from "../../src/app/primitives/CopyButton";
import { CountPill } from "../../src/app/primitives/CountPill";
import { EmptyState } from "../../src/app/primitives/EmptyState";
import { FloatingRestorePill } from "../../src/app/primitives/FloatingRestorePill";
import { HeaderActionButton } from "../../src/app/primitives/HeaderActionButton";
import { InlineError } from "../../src/app/primitives/InlineError";
import { KeyChip } from "../../src/app/primitives/KeyChip";
import { LoadingState } from "../../src/app/primitives/LoadingState";
import { SectionHeading } from "../../src/app/primitives/SectionHeading";
import { StatusDot } from "../../src/app/primitives/StatusDot";
import { TimeHint } from "../../src/app/primitives/TimeHint";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DISABLED_CLASS,
  MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
  MENU_LABEL_CLASS,
  MENU_SEPARATOR_CLASS,
  menuSurfaceClass,
  type MenuWidth,
} from "../../src/app/primitives/menu";
import { cn } from "@/lib/utils";
import {
  allocateFamilyColor,
  workstreamColorStyle,
} from "../../src/domain/workstreamColor";
import { Section, Stage, Variant } from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const PRIMITIVES = "src/app/primitives/";
const CODE_KIT = "src/app/kits/code/";

/** `spaced` separates labeled specimens, such as a dot and its word. */
function Row({
  spaced = false,
  children,
}: {
  spaced?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center text-sm",
        spaced ? "gap-x-6 gap-y-2" : "gap-3",
      )}
    >
      {children}
    </div>
  );
}

/**
 * A fixed measure for a specimen that fills its container, such as a banner:
 * a centered stage would otherwise shrink it to its text.
 */
function Block({ children }: { children: ReactNode }) {
  return <div className="w-md max-w-full">{children}</div>;
}

/**
 * A primitive's page: a lead stage holding its default form, then one section
 * per variant. Each specimen is a labeled group, so a variant can be found by
 * its name.
 */
function PrimitivePage({
  file,
  dir = PRIMITIVES,
  source,
  lead,
  sections,
}: {
  file: string;
  /** The folder `file` is in, for a component outside the primitives. */
  dir?: string;
  source: string;
  lead: { label: string; content: ReactNode };
  sections: readonly {
    label: string;
    description?: string;
    content: ReactNode;
  }[];
}) {
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label={lead.label}
          sources={[`${dir}${file}`]}
          source={source}
        >
          <Variant label={lead.label} hideLabel>
            {lead.content}
          </Variant>
        </Stage>
      </div>
      {sections.map((section) => (
        <Section
          key={section.label}
          title={section.label}
          description={section.description}
        >
          <Stage align="center">
            <Variant label={section.label} hideLabel>
              {section.content}
            </Variant>
          </Stage>
        </Section>
      ))}
    </>
  );
}

const dotTones = [
  { label: "Complete", tone: "bg-(--ws-complete)" },
  { label: "Waiting", tone: "animate-pulse bg-(--ws-waiting)" },
  { label: "Needs you", tone: "bg-(--ws-needs-input)" },
  { label: "Failure", tone: "bg-(--ws-failed)" },
  { label: "Quiet", tone: "bg-muted-foreground/50" },
];

function StatusDotExample() {
  return (
    <PrimitivePage
      file="StatusDot.tsx"
      source={`import { StatusDot } from "../src/app/primitives/StatusDot";

<StatusDot tone="bg-(--ws-complete)" />
<StatusDot size="sm" tone="bg-(--ws-needs-input)" />
<StatusDot size="md" workstream style={workstreamColorStyle(color)} />
<StatusDot size="md" hollow />`}
      lead={{
        label: "State tones",
        content: (
          <Row spaced>
            {dotTones.map(({ label, tone }) => (
              <span key={label} className="flex items-center gap-2">
                <StatusDot tone={tone} />
                {label}
              </span>
            ))}
          </Row>
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "xs, sm, and md: 6, 7, and 8 pixels.",
          content: (
            <Row spaced>
              {(["xs", "sm", "md"] as const).map((size) => (
                <span key={size} className="flex items-center gap-2">
                  <StatusDot size={size} tone="bg-(--ws-complete)" />
                  {size}
                </span>
              ))}
            </Row>
          ),
        },
        {
          label: "Workstream and hollow",
          description:
            "Home's group heads: the workstream's hue, or a ring that holds its place.",
          content: (
            <Row spaced>
              <span className="flex items-center gap-2">
                <StatusDot
                  size="md"
                  workstream
                  style={
                    workstreamColorStyle(
                      allocateFamilyColor([]),
                    ) as CSSProperties
                  }
                />
                Release tools
              </span>
              <span className="flex items-center gap-2">
                <StatusDot size="md" hollow />
                Unfiled
              </span>
            </Row>
          ),
        },
      ]}
    />
  );
}

function CountPillExample() {
  return (
    <PrimitivePage
      file="CountPill.tsx"
      source={`import { CountPill } from "../src/app/primitives/CountPill";

<CountPill>2</CountPill>
<CountPill size="roomy">2</CountPill>
<CountPill variant="mono">2</CountPill>`}
      lead={{
        label: "Compact",
        content: (
          <Row>
            Release tools <CountPill>2</CountPill>
          </Row>
        ),
      }}
      sections={[
        {
          label: "Roomy",
          description: "Home group heads.",
          content: (
            <Row>
              Release tools <CountPill size="roomy">2</CountPill>
            </Row>
          ),
        },
        {
          label: "Wide count",
          description: "Two digits in the compact and roomy sizes.",
          content: (
            <Row>
              <CountPill>12</CountPill>
              <CountPill size="roomy">12</CountPill>
            </Row>
          ),
        },
        {
          label: "Mono",
          description: "The squared monospace counter on Home's Up Next head.",
          content: (
            <Row>
              Up Next <CountPill variant="mono">2</CountPill>
              <CountPill variant="mono">12</CountPill>
            </Row>
          ),
        },
      ]}
    />
  );
}

function KeyChipExample() {
  return (
    <PrimitivePage
      file="KeyChip.tsx"
      source={`import { KeyChip } from "../src/app/primitives/KeyChip";

<KeyChip>U</KeyChip>
<KeyChip bright>1</KeyChip>
<KeyChip inline>j</KeyChip>
<Button variant="ghost">Next <KeyChip variant="quiet">J</KeyChip></Button>
<Button>Accept <KeyChip variant="inverse">A</KeyChip></Button>`}
      lead={{
        label: "Default",
        content: (
          <Row>
            Undo <KeyChip>U</KeyChip>
            Send <KeyChip>↵</KeyChip>
            Cancel <KeyChip>Esc</KeyChip>
          </Row>
        ),
      }}
      sections={[
        {
          label: "Bright",
          description: "The key that would act now.",
          content: (
            <Row>
              Answer <KeyChip bright>1</KeyChip>
            </Row>
          ),
        },
        {
          label: "Inline",
          description: "Shortcuts inside a sentence.",
          content: (
            <p className="m-0 text-xs text-muted-foreground">
              <KeyChip inline>j</KeyChip> <KeyChip inline>k</KeyChip> move ·{" "}
              <KeyChip inline>a</KeyChip> accept
            </p>
          ),
        },
        {
          label: "Quiet",
          description:
            "A borderless shortcut inside a button's label. The button names the action, so the key is hidden from assistive technology.",
          content: (
            <Row>
              <Button type="button" size="sm" variant="ghost">
                Prev
                <KeyChip variant="quiet">K</KeyChip>
              </Button>
              <Button type="button" size="sm" variant="ghost">
                Next
                <KeyChip variant="quiet">J</KeyChip>
              </Button>
              <Button type="button" size="sm" variant="outline">
                Save note
                <KeyChip variant="quiet">⌘↩</KeyChip>
              </Button>
            </Row>
          ),
        },
        {
          label: "Inverse",
          description:
            "A translucent key that takes the color of a filled button's text.",
          content: (
            <Row>
              <Button type="button" size="sm">
                Accept
                <KeyChip variant="inverse">A</KeyChip>
              </Button>
              <Button type="button" size="sm" variant="destructive">
                Discard
                <KeyChip variant="inverse">D</KeyChip>
              </Button>
            </Row>
          ),
        },
      ]}
    />
  );
}

function SectionHeadingExample() {
  return (
    <PrimitivePage
      file="SectionHeading.tsx"
      source={`import { SectionHeading } from "../src/app/primitives/SectionHeading";

<SectionHeading>Project associations</SectionHeading>
<SectionHeading className="flex items-baseline gap-2">
  Needs review <span>3</span>
</SectionHeading>
<SectionHeading variant="title">Agent's assessment</SectionHeading>
<SectionHeading variant="title" as="h3">Note to the agent</SectionHeading>`}
      lead={{
        label: "Title only",
        content: (
          <div className="w-80 max-w-full">
            <SectionHeading>Project associations</SectionHeading>
          </div>
        ),
      }}
      sections={[
        {
          label: "With a count",
          description: "Trailing content sets its own type.",
          content: (
            <div className="w-80 max-w-full">
              <SectionHeading className="flex items-baseline gap-2">
                Needs review
                <span className="font-normal normal-case tracking-normal text-muted-foreground/70">
                  3
                </span>
              </SectionHeading>
            </div>
          ),
        },
        {
          label: "With an action",
          content: (
            <div className="w-80 max-w-full">
              <SectionHeading className="flex items-center gap-2">
                Workstreams
                <span className="flex-1" />
                <span className="font-normal normal-case tracking-normal">
                  New workstream…
                </span>
              </SectionHeading>
            </div>
          ),
        },
        {
          label: "Card title",
          description:
            "The title variant: a sentence-case heading inside a card, dialog, or subsection.",
          content: (
            <div className="w-80 max-w-full">
              <SectionHeading variant="title">
                Agent&apos;s assessment
              </SectionHeading>
              <p className="m-0 mt-2 text-[13px] leading-normal text-muted-foreground">
                The comment is right: the retry loop never resets its counter.
              </p>
            </div>
          ),
        },
        {
          label: "Eyebrow and card title",
          description:
            "An eyebrow is an h2 and a card title an h4 unless `as` names another level.",
          content: (
            <div className="w-80 max-w-full space-y-3">
              <SectionHeading>Review comments</SectionHeading>
              <SectionHeading variant="title" as="h3">
                Note to the agent
              </SectionHeading>
            </div>
          ),
        },
      ]}
    />
  );
}

function MenuSpecimen({
  width,
  highlighted,
}: {
  width: MenuWidth;
  highlighted?: string;
}) {
  const item = (label: string, extra?: string) => (
    <div
      role="menuitem"
      aria-disabled={extra === "disabled" || undefined}
      data-highlighted={label === highlighted ? "" : undefined}
      data-disabled={extra === "disabled" ? "" : undefined}
      className={cn(
        MENU_ITEM_CLASS,
        MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
        MENU_ITEM_DISABLED_CLASS,
      )}
    >
      {label}
    </div>
  );
  return (
    <div
      role="menu"
      aria-label={`Menu, width ${width}`}
      className={cn(menuSurfaceClass(width), "max-w-full")}
    >
      <div className={MENU_LABEL_CLASS}>Sort workstreams</div>
      {item("Alphabetical")}
      {item("Recent activity", "highlighted")}
      {item("Manual", "disabled")}
      <div className={MENU_SEPARATOR_CLASS} />
      {item("Rename…")}
    </div>
  );
}

function MenuExample() {
  return (
    <PrimitivePage
      file="menu.ts"
      source={`import { MENU_ITEM_CLASS, MENU_LABEL_CLASS, MENU_SEPARATOR_CLASS, menuSurfaceClass } from "../src/app/primitives/menu";

<DropdownMenu.Content className={menuSurfaceClass("48")}>
  <DropdownMenu.Label className={MENU_LABEL_CLASS}>Sort</DropdownMenu.Label>
  <DropdownMenu.Item className={MENU_ITEM_CLASS}>Alphabetical</DropdownMenu.Item>
  <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
</DropdownMenu.Content>`}
      lead={{
        label: "Items",
        content: <MenuSpecimen width="48" highlighted="Recent activity" />,
      }}
      sections={[
        {
          label: "Wider surface",
          description: "Surface widths are 48, 52, 56, and 60.",
          content: <MenuSpecimen width="60" />,
        },
      ]}
    />
  );
}

const badgeTones: readonly { tone: BadgeTone; label: string }[] = [
  { tone: "neutral", label: "Neutral" },
  { tone: "muted", label: "Muted" },
  { tone: "info", label: "Info" },
  { tone: "complete", label: "Complete" },
  { tone: "waiting", label: "Waiting" },
  { tone: "needsInput", label: "Needs input" },
  { tone: "blocked", label: "Blocked" },
  { tone: "failed", label: "Failed" },
];

function BadgeExample() {
  return (
    <PrimitivePage
      file="Badge.tsx"
      source={`import { Badge } from "../src/app/primitives/Badge";

<Badge>Low</Badge>
<Badge tone="blocked">Critical</Badge>
<Badge tone="complete" size="xs">new</Badge>`}
      lead={{
        label: "Tones",
        content: (
          <Row>
            {badgeTones.map(({ tone, label }) => (
              <Badge key={tone} tone={tone}>
                {label}
              </Badge>
            ))}
          </Row>
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "xs then sm: 16 and 20 pixels tall.",
          content: (
            <div className="flex flex-col gap-3">
              {(["xs", "sm"] as const).map((size) => (
                <Row key={size}>
                  {badgeTones.map(({ tone, label }) => (
                    <Badge key={tone} tone={tone} size={size}>
                      {label}
                    </Badge>
                  ))}
                </Row>
              ))}
            </div>
          ),
        },
        {
          label: "Beside a title",
          content: (
            <div className="flex flex-col gap-2 text-sm">
              <span className="flex items-center gap-2">
                Check the release notes
                <Badge tone="blocked">Critical</Badge>
              </span>
              <span className="flex items-center gap-2">
                Tidy the changelog
                <Badge>Low</Badge>
              </span>
              <span className="flex items-center">
                Release tools
                <Badge tone="complete" size="xs" className="ml-1.5">
                  new
                </Badge>
              </span>
            </div>
          ),
        },
      ]}
    />
  );
}

const calloutTones: readonly {
  tone: CalloutTone;
  title: string;
  description: string;
}[] = [
  {
    tone: "neutral",
    title: "Categories are up to date",
    description: "Every thread in Release tools fits a current category.",
  },
  {
    tone: "info",
    title: "Checking 12 threads",
    description: "Each thread is checked against the current categories.",
  },
  {
    tone: "warning",
    title: "Today's spend reached the $20.00 warning",
    description: "Calls pause at $30.00.",
  },
  {
    tone: "destructive",
    title: "Model calls are paused",
    description:
      "Today's spend reached the $30.00 limit. Calls resume at midnight.",
  },
  {
    tone: "complete",
    title: "Split applied",
    description: "Release tools is now a group of two workstreams.",
  },
];

function CalloutExample() {
  return (
    <PrimitivePage
      file="Callout.tsx"
      source={`import { Callout } from "../src/app/primitives/Callout";

<Callout title="Categories are up to date" description="Every thread fits a current category." />
<Callout
  tone="destructive"
  title="Model calls are paused"
  description="Today's spend reached the $30.00 limit. Calls resume at midnight."
  actions={<Button variant="outline" size="sm">Resume</Button>}
/>
<Callout tone="info" compact>Each thread is checked against the current categories.</Callout>`}
      lead={{
        label: "Title and description",
        content: (
          <Block>
            <Callout
              title={calloutTones[0]!.title}
              description={calloutTones[0]!.description}
            />
          </Block>
        ),
      }}
      sections={[
        {
          label: "Tones",
          description: "Neutral, info, warning, destructive, and complete.",
          content: (
            <Block>
              <div className="flex flex-col gap-3">
                {calloutTones.map(({ tone, title, description }) => (
                  <Callout
                    key={tone}
                    tone={tone}
                    title={title}
                    description={description}
                  />
                ))}
              </div>
            </Block>
          ),
        },
        {
          label: "With actions",
          description:
            "Actions sit at the trailing edge and wrap under the text when the banner is narrow.",
          content: (
            <Block>
              <Callout
                tone="destructive"
                title="Model calls are paused"
                description="Today's spend reached the $30.00 limit. Calls resume at midnight."
                actions={
                  <>
                    <Button type="button" variant="ghost" size="sm">
                      Adjust limits
                    </Button>
                    <Button type="button" variant="outline" size="sm">
                      Resume
                    </Button>
                  </>
                }
              />
            </Block>
          ),
        },
        {
          label: "With an icon",
          content: (
            <Block>
              <Callout
                tone="complete"
                icon={
                  <Icon
                    name="Check"
                    aria-hidden
                    className="size-4 text-(--ws-complete-text)"
                  />
                }
                title="Split applied"
                description="Release tools is now a group of two workstreams."
                actions={
                  <Button type="button" variant="ghost" size="sm">
                    Undo
                  </Button>
                }
              />
            </Block>
          ),
        },
        {
          label: "Compact",
          description:
            "Tighter padding and smaller type, for a sidebar or a row.",
          content: (
            <Block>
              <div className="flex flex-col gap-3">
                <Callout
                  compact
                  tone="destructive"
                  title="Model calls are paused"
                  description="Calls resume at midnight."
                  actions={
                    <Button type="button" variant="outline" size="sm">
                      Resume
                    </Button>
                  }
                />
                <Callout compact tone="info">
                  Each thread is checked against the current categories.
                </Callout>
              </div>
            </Block>
          ),
        },
        {
          label: "Body content",
          description: "Children follow the title and description.",
          content: (
            <Block>
              <Callout
                tone="warning"
                title="2 limits have reached their warning"
              >
                <ul className="m-0 mt-1 list-disc pl-4 text-xs text-muted-foreground">
                  <li>Today&apos;s spend reached the $20.00 warning.</li>
                  <li>Requests in the last hour reached the warning of 400.</li>
                </ul>
              </Callout>
            </Block>
          ),
        },
      ]}
    />
  );
}

const COMMIT_SHA = "cef48186269c";

function CopyButtonExample() {
  return (
    <PrimitivePage
      file="CopyButton.tsx"
      source={`import { CopyButton } from "../src/app/primitives/CopyButton";

<CopyButton text="${COMMIT_SHA}" />
<CopyButton variant="outline" size="sm" text="${COMMIT_SHA}" />
<CopyButton
  variant="outline"
  label="Copy JSON"
  copiedLabel="JSON copied"
  getText={() => JSON.stringify(snapshot, null, 2)}
/>
<CopyButton iconOnly aria-label="Copy commit hash" text="${COMMIT_SHA}" />`}
      lead={{
        label: "Ghost",
        content: (
          <Row>
            <code className="font-mono text-xs">{COMMIT_SHA}</code>
            <CopyButton text={COMMIT_SHA} />
          </Row>
        ),
      }}
      sections={[
        {
          label: "Outline",
          description: "Sizes xs and sm: 24 and 28 pixels tall.",
          content: (
            <Row>
              <CopyButton variant="outline" text={COMMIT_SHA} />
              <CopyButton variant="outline" size="sm" text={COMMIT_SHA} />
            </Row>
          ),
        },
        {
          label: "Custom labels",
          description:
            "`getText` builds the copied text when the button is pressed.",
          content: (
            <Row>
              <CopyButton
                label="Copy hash"
                copiedLabel="Hash copied"
                text={COMMIT_SHA}
              />
              <CopyButton
                variant="outline"
                size="sm"
                label="Copy JSON"
                copiedLabel="JSON copied"
                getText={() => JSON.stringify({ commit: COMMIT_SHA }, null, 2)}
              />
            </Row>
          ),
        },
        {
          label: "Icon only",
          description: "The label names the button for assistive technology.",
          content: (
            <Row>
              <CopyButton
                iconOnly
                aria-label="Copy commit hash"
                text={COMMIT_SHA}
              />
              <CopyButton
                iconOnly
                variant="outline"
                label="Copy commit hash"
                text={COMMIT_SHA}
              />
            </Row>
          ),
        },
        {
          label: "Disabled",
          content: (
            <Row>
              <CopyButton disabled text={COMMIT_SHA} />
              <CopyButton
                disabled
                variant="outline"
                size="sm"
                label="Copy JSON"
                text=""
              />
            </Row>
          ),
        },
      ]}
    />
  );
}

function EmptyStateExample() {
  return (
    <PrimitivePage
      file="EmptyState.tsx"
      source={`import { EmptyState } from "../src/app/primitives/EmptyState";

<EmptyState>No activity yet.</EmptyState>
<EmptyState variant="inline">No snoozed todos.</EmptyState>
<EmptyState
  variant="dashed"
  description="Critical and due todos surface automatically in Up Next."
  action={<Button variant="outline" size="sm">Clear filters</Button>}
>
  No open todos match your filters.
</EmptyState>`}
      lead={{
        label: "Centered",
        content: (
          <Block>
            <EmptyState>No activity yet.</EmptyState>
          </Block>
        ),
      }}
      sections={[
        {
          label: "Inline",
          description:
            "Left-aligned and compact, under a subsection's heading.",
          content: (
            <Block>
              <SectionHeading>Snoozed</SectionHeading>
              <EmptyState variant="inline">No snoozed todos.</EmptyState>
            </Block>
          ),
        },
        {
          label: "Dashed",
          description: "A dashed panel that fills a top-level view.",
          content: (
            <Block>
              <EmptyState variant="dashed">No completed todos yet.</EmptyState>
            </Block>
          ),
        },
        {
          label: "With a description and action",
          content: (
            <Block>
              <EmptyState
                variant="dashed"
                description="Critical and due todos surface automatically in Up Next."
                action={
                  <Button type="button" variant="outline" size="sm">
                    Clear filters
                  </Button>
                }
              >
                No open todos match your filters.
              </EmptyState>
            </Block>
          ),
        },
        {
          label: "Centered with an action",
          content: (
            <Block>
              <EmptyState
                description="Track a pull request from its thread to see it here."
                action={
                  <Button type="button" variant="outline" size="sm">
                    Refresh
                  </Button>
                }
              >
                No pull requests are currently tracked.
              </EmptyState>
            </Block>
          ),
        },
      ]}
    />
  );
}

function LoadingStateExample() {
  return (
    <PrimitivePage
      file="LoadingState.tsx"
      source={`import { LoadingState } from "../src/app/primitives/LoadingState";

<LoadingState />
<LoadingState label="Loading settings…" />
<LoadingState variant="centered" />`}
      lead={{
        label: "Inline",
        content: <LoadingState />,
      }}
      sections={[
        {
          label: "Centered",
          description: "Holds the place of a list or table while it loads.",
          content: (
            <Block>
              <LoadingState variant="centered" />
            </Block>
          ),
        },
        {
          label: "Custom label",
          content: <LoadingState label="Loading settings…" />,
        },
      ]}
    />
  );
}

/**
 * A stand-in for a thread pane. The pill's anchor is the pane's last child
 * and has no height, so the pill floats over the pane's bottom-right corner.
 */
function PaneFrame({
  caption,
  wide = false,
  children,
}: {
  /** Names a small frame's specimen in place of the stand-in lines. */
  caption?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex max-w-full flex-col rounded-lg border border-border bg-background",
        wide ? "h-44 w-md" : "h-28 w-56",
      )}
    >
      <div className="flex-1 space-y-2 p-3">
        {caption ? (
          <p className="m-0 text-xs text-muted-foreground">{caption}</p>
        ) : (
          <>
            <div className="h-2 w-3/4 rounded-full bg-muted" />
            <div className="h-2 w-1/2 rounded-full bg-muted" />
            <div className="h-2 w-2/3 rounded-full bg-muted" />
          </>
        )}
      </div>
      {children}
    </div>
  );
}

const pillTones = [
  { label: "Needs input", toneClassName: "text-(--ws-needs-input-text)" },
  { label: "Complete", toneClassName: "text-(--ws-complete-text)" },
  { label: "Waiting", toneClassName: "text-(--ws-waiting-text)" },
  { label: "Blocked", toneClassName: "text-(--ws-blocked-text)" },
  { label: "Failed", toneClassName: "text-(--ws-failed-text)" },
];

/** The lead specimen: the pill restores a stand-in card, which hides again. */
function RestoreSpecimen() {
  const [hidden, setHidden] = useState(true);
  return (
    <PaneFrame wide>
      {hidden ? (
        <FloatingRestorePill
          label="Show recap"
          onClick={() => setHidden(false)}
        />
      ) : (
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs">
          Recap
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setHidden(true)}
          >
            Hide
          </Button>
        </div>
      )}
    </PaneFrame>
  );
}

function FloatingRestorePillExample() {
  return (
    <PrimitivePage
      file="FloatingRestorePill.tsx"
      source={`import { FloatingRestorePill } from "../src/app/primitives/FloatingRestorePill";

<FloatingRestorePill label="Show recap" onClick={restore} />
<FloatingRestorePill
  label="Show PR review"
  toneClassName="text-(--ws-complete-text)"
  error={error}
  onClick={restore}
/>`}
      lead={{
        label: "Bottom right",
        content: <RestoreSpecimen />,
      }}
      sections={[
        {
          label: "Tones",
          description:
            "The dot takes the state color of the card the pill restores.",
          content: (
            <div className="flex flex-wrap justify-center gap-3">
              {pillTones.map(({ label, toneClassName }) => (
                <PaneFrame key={label} caption={label}>
                  <FloatingRestorePill
                    label="Show recap"
                    toneClassName={toneClassName}
                    onClick={() => {}}
                  />
                </PaneFrame>
              ))}
            </div>
          ),
        },
        {
          label: "Labels",
          content: (
            <div className="flex flex-wrap justify-center gap-3">
              {["Show question", "Show PR review", "Jump to PR review"].map(
                (label) => (
                  <PaneFrame key={label}>
                    <FloatingRestorePill label={label} onClick={() => {}} />
                  </PaneFrame>
                ),
              )}
            </div>
          ),
        },
        {
          label: "Announced error",
          description:
            "A failed restore is announced to assistive technology and draws nothing.",
          content: (
            <PaneFrame>
              <FloatingRestorePill
                label="Show PR review"
                error="Could not restore the PR review."
                onClick={() => {}}
              />
            </PaneFrame>
          ),
        },
      ]}
    />
  );
}

/** The Active specimen: pressing the button toggles its pressed state. */
function PressedSpecimen() {
  const [pressed, setPressed] = useState(true);
  return (
    <Row spaced>
      <span className="flex items-center gap-2">
        <HeaderActionButton label="Search">
          <Icon name="Search" className="size-4" />
        </HeaderActionButton>
        Rest
      </span>
      <span className="flex items-center gap-2">
        <HeaderActionButton
          label={pressed ? "Close search" : "Search"}
          active={pressed}
          aria-pressed={pressed}
          onClick={() => setPressed(!pressed)}
        >
          <Icon name="Search" className="size-4" />
        </HeaderActionButton>
        {pressed ? "Active" : "Rest"}
      </span>
    </Row>
  );
}

function HeaderActionButtonExample() {
  return (
    <PrimitivePage
      file="HeaderActionButton.tsx"
      source={`import { HeaderActionButton } from "../src/app/primitives/HeaderActionButton";

<HeaderActionButton label="Archive" onClick={archive}>
  <Icon name="Archive" className="size-4" />
</HeaderActionButton>
<HeaderActionButton label="Unpin" active aria-pressed onClick={unpin}>
  <Icon name="Pin" className="size-4" />
</HeaderActionButton>
<HeaderActionButton label="Archive" hint={null} square={false} className="gap-1.5 px-2 text-xs">
  <Icon name="Archive" className="size-4" /> Archive
</HeaderActionButton>`}
      lead={{
        label: "Default",
        content: (
          <HeaderActionButton label="Archive">
            <Icon name="Archive" className="size-4" />
          </HeaderActionButton>
        ),
      }}
      sections={[
        {
          label: "Active",
          description: "A toggle that is on, such as a pinned thread's Unpin.",
          content: <PressedSpecimen />,
        },
        {
          label: "Header actions",
          description:
            "Buttons side by side at a thread header's trailing edge.",
          content: (
            <div className="flex w-md max-w-full items-center gap-2 border-b border-border px-1 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                Check the release notes
              </span>
              <div className="flex shrink-0 items-center gap-0.5">
                <HeaderActionButton label="Close search" active aria-pressed>
                  <Icon name="Search" className="size-4" />
                </HeaderActionButton>
                <HeaderActionButton label="Rename">
                  <Icon name="Edit" className="size-4" />
                </HeaderActionButton>
                <HeaderActionButton label="Archive">
                  <Icon name="Archive" className="size-4" />
                </HeaderActionButton>
              </div>
            </div>
          ),
        },
        {
          label: "Split button",
          description:
            "`square={false}` lets the menu half set a narrower width.",
          content: (
            <div className="flex items-center">
              <HeaderActionButton label="Archive" className="rounded-r-none">
                <Icon name="Archive" className="size-4" />
              </HeaderActionButton>
              <HeaderActionButton
                label="More archive options"
                className="w-4 rounded-l-none"
                square={false}
              >
                <Icon name="ChevronDown" className="size-3" />
              </HeaderActionButton>
            </div>
          ),
        },
        {
          label: "With a label",
          description: "A visible label needs no hint.",
          content: (
            <HeaderActionButton
              label="Archive"
              hint={null}
              square={false}
              className="gap-1.5 px-2 text-xs"
            >
              <Icon name="Archive" className="size-4" />
              Archive
            </HeaderActionButton>
          ),
        },
      ]}
    />
  );
}

const ERROR_TEXT = "Could not save the setting. Try again.";

function InlineErrorExample() {
  return (
    <PrimitivePage
      file="InlineError.tsx"
      source={`import { InlineError } from "../src/app/primitives/InlineError";

<InlineError>${ERROR_TEXT}</InlineError>
<InlineError size="sm">${ERROR_TEXT}</InlineError>
<InlineError variant="boxed">${ERROR_TEXT}</InlineError>`}
      lead={{
        label: "Inline",
        content: <InlineError>{ERROR_TEXT}</InlineError>,
      }}
      sections={[
        {
          label: "Boxed",
          description:
            "A tinted box for an error that covers a dialog or form.",
          content: (
            <Block>
              <InlineError variant="boxed">{ERROR_TEXT}</InlineError>
            </Block>
          ),
        },
        {
          label: "Sizes",
          description: "xs then sm, inline and boxed.",
          content: (
            <Block>
              <div className="flex flex-col gap-3">
                <InlineError size="xs">{ERROR_TEXT}</InlineError>
                <InlineError size="sm">{ERROR_TEXT}</InlineError>
                <InlineError variant="boxed" size="xs">
                  {ERROR_TEXT}
                </InlineError>
                <InlineError variant="boxed" size="sm">
                  {ERROR_TEXT}
                </InlineError>
              </div>
            </Block>
          ),
        },
      ]}
    />
  );
}

const MINUTE_MS = 60_000;
/** Read once, so each specimen's relative text and exact time agree. */
const SPECIMEN_NOW = Date.now();
const timeRows = [
  {
    at: SPECIMEN_NOW - 3 * MINUTE_MS,
    text: "3m ago",
    entry: "Moved Check the release notes to Release tools",
  },
  {
    at: SPECIMEN_NOW - 47 * MINUTE_MS,
    text: "47m ago",
    entry: "Renamed Tidy the changelog",
  },
  {
    at: SPECIMEN_NOW - 26 * 60 * MINUTE_MS,
    text: "1d ago",
    entry: "Created the category Ready to review",
  },
];

function TimeHintExample() {
  return (
    <PrimitivePage
      file="TimeHint.tsx"
      source={`import { TimeHint } from "../src/app/primitives/TimeHint";

<TimeHint at={entry.at} text="3m ago" />
<TimeHint at={entry.at} text="3m ago" side="bottom" className="text-muted-foreground" />`}
      lead={{
        label: "Relative time",
        content: (
          <Row>
            Last checked
            <TimeHint
              at={timeRows[0]!.at}
              text={timeRows[0]!.text}
              className="text-muted-foreground"
            />
          </Row>
        ),
      }}
      sections={[
        {
          label: "Hint side",
          description:
            "Hover or focus a time for its exact date; the hint opens above unless `side` moves it.",
          content: (
            <Row spaced>
              {(["top", "bottom", "left", "right"] as const).map((side) => (
                <span key={side} className="flex items-center gap-2">
                  {side}
                  <TimeHint
                    at={timeRows[1]!.at}
                    text={timeRows[1]!.text}
                    side={side}
                    className="text-muted-foreground"
                  />
                </span>
              ))}
            </Row>
          ),
        },
        {
          label: "In a list",
          description: "Tabular figures keep a column of times aligned.",
          content: (
            <Block>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
                {timeRows.map(({ at, text, entry }) => (
                  <li key={at} className="flex gap-2">
                    <TimeHint
                      at={at}
                      text={text}
                      className="w-14 shrink-0 whitespace-nowrap text-[11px] text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1">{entry}</span>
                  </li>
                ))}
              </ul>
            </Block>
          ),
        },
      ]}
    />
  );
}

function DiffstatExample() {
  return (
    <PrimitivePage
      file="Diffstat.tsx"
      dir={CODE_KIT}
      source={`import { Diffstat } from "../src/app/kits/code/Diffstat";

<Diffstat additions={128} deletions={42} />
<Diffstat additions={12} deletions={0} />
<Diffstat additions={0} deletions={0} showZero />`}
      lead={{
        label: "Additions and deletions",
        content: <Diffstat additions={128} deletions={42} />,
      }}
      sections={[
        {
          label: "One side",
          description: "A count of zero is left out.",
          content: (
            <Row spaced>
              <span className="flex items-center gap-2">
                Additions only
                <Diffstat additions={12} deletions={0} />
              </span>
              <span className="flex items-center gap-2">
                Deletions only
                <Diffstat additions={0} deletions={7} />
              </span>
            </Row>
          ),
        },
        {
          label: "Zero counts",
          description:
            "`showZero` keeps both counts. Without it, a file with no changed lines draws nothing.",
          content: (
            <Row spaced>
              <Diffstat additions={0} deletions={0} showZero />
              <Diffstat additions={5} deletions={0} showZero />
              <Diffstat additions={0} deletions={9} showZero />
            </Row>
          ),
        },
        {
          label: "Wide counts",
          content: <Diffstat additions={12480} deletions={3096} />,
        },
      ]}
    />
  );
}

const changeKinds = Object.keys(FILE_CHANGE_META) as FileChangeKind[];

const changedFiles: readonly {
  kind: FileChangeKind;
  path: string;
  additions: number;
  deletions: number;
}[] = [
  {
    kind: "added",
    path: "src/app/primitives/Badge.tsx",
    additions: 66,
    deletions: 0,
  },
  {
    kind: "modified",
    path: "src/app/primitives/KeyChip.tsx",
    additions: 41,
    deletions: 12,
  },
  {
    kind: "deleted",
    path: "src/app/page/CopyJson.tsx",
    additions: 0,
    deletions: 88,
  },
  {
    kind: "renamed",
    path: "src/app/kits/code/Diffstat.tsx",
    additions: 3,
    deletions: 3,
  },
  {
    kind: "copied",
    path: "src/app/primitives/LoadingState.tsx",
    additions: 0,
    deletions: 0,
  },
  { kind: "type_changed", path: "scripts/release", additions: 0, deletions: 0 },
];

function FileChangeBadgeExample() {
  return (
    <PrimitivePage
      file="FileChangeBadge.tsx"
      dir={CODE_KIT}
      source={`import { Diffstat } from "../src/app/kits/code/Diffstat";
import { FileChangeBadge } from "../src/app/kits/code/FileChangeBadge";

<FileChangeBadge kind="added" />
<FileChangeBadge kind="type_changed" />
<li>
  <FileChangeBadge kind={file.kind} />
  {file.path}
  <Diffstat additions={file.additions} deletions={file.deletions} />
</li>`}
      lead={{
        label: "Change kinds",
        content: (
          <Row spaced>
            {changeKinds.map((kind) => (
              <span key={kind} className="flex items-center gap-2">
                <FileChangeBadge kind={kind} />
                {FILE_CHANGE_META[kind].label}
              </span>
            ))}
          </Row>
        ),
      }}
      sections={[
        {
          label: "In a file list",
          description:
            "Each file's change kind, path, and diffstat. A file with no changed lines has no diffstat.",
          content: (
            <Block>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {changedFiles.map(({ kind, path, additions, deletions }) => (
                  <li key={path} className="flex min-w-0 items-center gap-2">
                    <FileChangeBadge kind={kind} />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {path}
                    </span>
                    <Diffstat additions={additions} deletions={deletions} />
                  </li>
                ))}
              </ul>
            </Block>
          ),
        },
      ]}
    />
  );
}

export const primitiveExamples: GalleryExample[] = [
  {
    id: "status-dot",
    title: "Status dot",
    group: "Primitives",
    description: "A small colored circle beside the word that names its state.",
    render: () => <StatusDotExample />,
  },
  {
    id: "count-pill",
    title: "Count pill",
    group: "Primitives",
    description:
      "The Needs you count on group headers and Home's Up Next head.",
    render: () => <CountPillExample />,
  },
  {
    id: "key-chip",
    title: "Key chip",
    group: "Primitives",
    description:
      "A key for a shortcut: outlined beside a label, quiet or inverse inside a button.",
    render: () => <KeyChipExample />,
  },
  {
    id: "section-heading",
    title: "Section heading",
    group: "Primitives",
    description:
      "The small heading over a page section, and the title inside a card.",
    render: () => <SectionHeadingExample />,
  },
  {
    id: "menu-classes",
    title: "Menu classes",
    group: "Primitives",
    description:
      "Class names for Workstreams' own menus: a label, items, a highlighted and a disabled item, and a separator.",
    render: () => <MenuExample />,
  },
  {
    id: "badge",
    title: "Badge",
    group: "Primitives",
    description: "A short word of status or metadata in a state color.",
    render: () => <BadgeExample />,
  },
  {
    id: "callout",
    title: "Callout",
    group: "Primitives",
    description:
      "A tinted banner for a notice, with an optional icon, title, description, and actions.",
    render: () => <CalloutExample />,
  },
  {
    id: "copy-button",
    title: "Copy button",
    group: "Primitives",
    description:
      "Copies text to the clipboard and confirms with a check for a moment.",
    render: () => <CopyButtonExample />,
  },
  {
    id: "empty-state",
    title: "Empty state",
    group: "Primitives",
    description:
      "The message a list, page, or picker shows when it holds nothing.",
    render: () => <EmptyStateExample />,
  },
  {
    id: "loading-state",
    title: "Loading state",
    group: "Primitives",
    description: "The quiet message a panel shows while its content loads.",
    render: () => <LoadingStateExample />,
  },
  {
    id: "floating-restore-pill",
    title: "Floating restore pill",
    group: "Primitives",
    description:
      "Brings back a collapsed recap, question, or PR review from the bottom-right corner of a thread pane.",
    render: () => <FloatingRestorePillExample />,
  },
  {
    id: "header-action-button",
    title: "Header action button",
    group: "Primitives",
    description: "A 28 pixel icon button in a thread header, with a hint.",
    render: () => <HeaderActionButtonExample />,
  },
  {
    id: "inline-error",
    title: "Inline error",
    group: "Primitives",
    description: "An error message announced as an alert.",
    render: () => <InlineErrorExample />,
  },
  {
    id: "time-hint",
    title: "Time hint",
    group: "Primitives",
    description: "A relative time whose hint gives the exact date and time.",
    render: () => <TimeHintExample />,
  },
  {
    id: "diffstat",
    title: "Diffstat",
    group: "Primitives",
    description: "A change's added and deleted line counts.",
    render: () => <DiffstatExample />,
  },
  {
    id: "file-change-badge",
    title: "File change badge",
    group: "Primitives",
    description:
      "The letter for how a file changed: added, modified, deleted, renamed, copied, or type changed.",
    render: () => <FileChangeBadgeExample />,
  },
];
