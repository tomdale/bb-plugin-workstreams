import {
  useId,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { usePortalScopeProps } from "../../lib/portal-scope";
import {
  Disclosure,
  DisclosureChevron,
  DisclosureContent,
  DisclosureTrigger,
} from "../../src/app/Disclosure";
import {
  AnimatedClamp,
  AnimatedCollapse,
  AnimatedDetails,
  AnimatedHeight,
} from "../../src/app/primitives/disclosureMotion";
import { Chip } from "../../src/app/primitives/Chip";
import {
  Drawer,
  DrawerHeader,
  type DrawerWidth,
} from "../../src/app/primitives/Drawer";
import { ExpandableListRow } from "../../src/app/primitives/ExpandableListRow";
import {
  HoverPopover,
  HoverPopoverBody,
  type HoverPopoverTrigger,
} from "../../src/app/primitives/HoverPopover";
import { JsonDisclosure } from "../../src/app/primitives/JsonDisclosure";
import { MenuTrigger } from "../../src/app/primitives/MenuTrigger";
import { SelectField } from "../../src/app/SelectField";
import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { CodeFrame } from "../../src/app/kits/code/CodeFrame";
import { Diffstat } from "../../src/app/kits/code/Diffstat";
import { FileDiffRow } from "../../src/app/kits/code/FileDiffRow";
import { PatchFallbackView } from "../../src/app/kits/code/UnifiedPatchView";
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
import { MeterBar } from "../../src/app/primitives/MeterBar";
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
import {
  ActionButton,
  IconButton,
  TextButton,
} from "../../src/app/primitives/ActionButton";
import { ComboboxPicker } from "../../src/app/primitives/ComboboxPicker";
import {
  FieldDisclosure,
  FieldGroup,
  FieldList,
  FieldRow,
  FormField,
} from "../../src/app/primitives/FieldLayout";
import { NeutralRadioGroupItem } from "../../src/app/primitives/NeutralRadioGroupItem";
import { PaginationControls } from "../../src/app/primitives/PaginationControls";
import {
  RadioCardGroup,
  RadioCardOption,
} from "../../src/app/primitives/RadioCardGroup";
import {
  SearchInput,
  type SearchInputProps,
} from "../../src/app/primitives/SearchInput";
import { SegmentedControl } from "../../src/app/primitives/SegmentedControl";
import { Stepper } from "../../src/app/primitives/Stepper";
import { Switch, type SwitchProps } from "../../src/app/primitives/Switch";
import { UnderlineTabs } from "../../src/app/primitives/UnderlineTabs";
import { RadioGroup } from "../../components/ui/radio-group";
import { cn } from "@/lib/utils";
import {
  allocateFamilyColor,
  workstreamColorHex,
  workstreamColorStyle,
} from "../../src/domain/workstreamColor";
import {
  Section,
  Stage,
  Variant,
  VariantTable,
  Variants,
} from "../ExampleFrame";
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
  lead: { label: string; flush?: boolean; content: ReactNode };
  sections: readonly {
    label: string;
    description?: string;
    flush?: boolean;
    content: ReactNode;
  }[];
}) {
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align={lead.flush ? "start" : "center"}
          flush={lead.flush}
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
          <Stage
            align={section.flush ? "start" : "center"}
            flush={section.flush}
          >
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
        flush: true,
        content: (
          <VariantTable
            rows={dotTones.map(({ label, tone }) => ({
              label,
              specimen: <StatusDot tone={tone} />,
            }))}
          />
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "xs, sm, and md: 6, 7, and 8 pixels.",
          flush: true,
          content: (
            <VariantTable
              rows={(
                [
                  { size: "xs", px: "6px" },
                  { size: "sm", px: "7px" },
                  { size: "md", px: "8px" },
                ] as const
              ).map(({ size, px }) => ({
                label: size,
                specimen: <StatusDot size={size} tone="bg-(--ws-complete)" />,
                note: px,
              }))}
            />
          ),
        },
        {
          label: "Workstream and hollow",
          description:
            "Home's group heads: the workstream's hue, or a ring that holds its place.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Workstream",
                  specimen: (
                    <span className="flex items-center gap-2 text-sm">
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
                  ),
                  note: "Filled with the workstream family hue",
                },
                {
                  label: "Hollow",
                  specimen: (
                    <span className="flex items-center gap-2 text-sm">
                      <StatusDot size="md" hollow />
                      Unfiled
                    </span>
                  ),
                  note: "Placeholder ring when a thread has no workstream",
                },
              ]}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                { label: "Compact", specimen: <CountPill>12</CountPill> },
                {
                  label: "Roomy",
                  specimen: <CountPill size="roomy">12</CountPill>,
                },
              ]}
            />
          ),
        },
        {
          label: "Mono",
          description: "The squared monospace counter on Home's Up Next head.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Single digit",
                  specimen: (
                    <span className="flex items-center gap-2 text-sm">
                      Up Next <CountPill variant="mono">2</CountPill>
                    </span>
                  ),
                },
                {
                  label: "Two digits",
                  specimen: <CountPill variant="mono">12</CountPill>,
                },
              ]}
            />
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
        flush: true,
        content: (
          <VariantTable
            rows={[
              {
                label: "Single letter",
                specimen: (
                  <span className="flex items-center gap-2 text-sm">
                    Undo <KeyChip>U</KeyChip>
                  </span>
                ),
              },
              {
                label: "Glyph",
                specimen: (
                  <span className="flex items-center gap-2 text-sm">
                    Send <KeyChip>↵</KeyChip>
                  </span>
                ),
              },
              {
                label: "Named key",
                specimen: (
                  <span className="flex items-center gap-2 text-sm">
                    Cancel <KeyChip>Esc</KeyChip>
                  </span>
                ),
              },
            ]}
          />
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Ghost button",
                  specimen: (
                    <>
                      <Button type="button" size="sm" variant="ghost">
                        Prev
                        <KeyChip variant="quiet">K</KeyChip>
                      </Button>
                      <Button type="button" size="sm" variant="ghost">
                        Next
                        <KeyChip variant="quiet">J</KeyChip>
                      </Button>
                    </>
                  ),
                },
                {
                  label: "Outline button",
                  specimen: (
                    <Button type="button" size="sm" variant="outline">
                      Save note
                      <KeyChip variant="quiet">⌘↩</KeyChip>
                    </Button>
                  ),
                },
              ]}
            />
          ),
        },
        {
          label: "Inverse",
          description:
            "A translucent key that takes the color of a filled button's text.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Primary button",
                  specimen: (
                    <Button type="button" size="sm">
                      Accept
                      <KeyChip variant="inverse">A</KeyChip>
                    </Button>
                  ),
                },
                {
                  label: "Destructive button",
                  specimen: (
                    <Button type="button" size="sm" variant="destructive">
                      Discard
                      <KeyChip variant="inverse">D</KeyChip>
                    </Button>
                  ),
                },
              ]}
            />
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

function LiveMenuSpecimen() {
  const portalScope = usePortalScopeProps();
  const [sort, setSort] = useState("Recent activity");
  const [lastAction, setLastAction] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button type="button" size="sm" variant="outline" className="gap-1.5">
            <span>Sort: {sort}</span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            {...portalScope}
            align="start"
            sideOffset={6}
            className={menuSurfaceClass("48")}
          >
            <DropdownMenu.Label className={MENU_LABEL_CLASS}>
              Sort workstreams
            </DropdownMenu.Label>
            {["Alphabetical", "Recent activity"].map((option) => (
              <DropdownMenu.Item
                key={option}
                className={cn(MENU_ITEM_CLASS, MENU_ITEM_HIGHLIGHT_TEXT_CLASS)}
                onSelect={() => {
                  setSort(option);
                  setLastAction(`Sorted by ${option}`);
                }}
              >
                <span className="flex-1">{option}</span>
                {sort === option ? (
                  <Icon
                    name="Check"
                    className="size-3.5 text-muted-foreground"
                  />
                ) : null}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Item
              disabled
              className={cn(
                MENU_ITEM_CLASS,
                MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
                MENU_ITEM_DISABLED_CLASS,
              )}
            >
              Manual
            </DropdownMenu.Item>
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            <DropdownMenu.Item
              className={cn(MENU_ITEM_CLASS, MENU_ITEM_HIGHLIGHT_TEXT_CLASS)}
              onSelect={() => setLastAction("Rename requested")}
            >
              Rename…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {lastAction ? (
        <span className="text-xs text-muted-foreground">{lastAction}</span>
      ) : null}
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
          label: "Live dropdown menu",
          description:
            "A real Radix DropdownMenu portaled with the same surface, item, label, and separator classes.",
          content: <LiveMenuSpecimen />,
        },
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
        flush: true,
        content: (
          <VariantTable
            rows={badgeTones.map(({ tone, label }) => ({
              label,
              specimen: <Badge tone={tone}>{label}</Badge>,
              note: `tone="${tone}"`,
            }))}
          />
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "xs then sm: 16 and 20 pixels tall.",
          flush: true,
          content: (
            <VariantTable
              rows={(
                [
                  { size: "xs", px: "16px tall" },
                  { size: "sm", px: "20px tall" },
                ] as const
              ).map(({ size, px }) => ({
                label: size,
                specimen: (
                  <>
                    {badgeTones.map(({ tone, label }) => (
                      <Badge key={tone} tone={tone} size={size}>
                        {label}
                      </Badge>
                    ))}
                  </>
                ),
                note: px,
              }))}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={calloutTones.map(({ tone, title, description }) => ({
                label: tone[0]!.toUpperCase() + tone.slice(1),
                specimen: (
                  <Block>
                    <Callout
                      tone={tone}
                      title={title}
                      description={description}
                    />
                  </Block>
                ),
              }))}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Destructive + action",
                  specimen: (
                    <Block>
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
                    </Block>
                  ),
                },
                {
                  label: "Info, body only",
                  specimen: (
                    <Block>
                      <Callout compact tone="info">
                        Each thread is checked against the current categories.
                      </Callout>
                    </Block>
                  ),
                },
              ]}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "xs",
                  specimen: <CopyButton variant="outline" text={COMMIT_SHA} />,
                  note: "24px tall",
                },
                {
                  label: "sm",
                  specimen: (
                    <CopyButton variant="outline" size="sm" text={COMMIT_SHA} />
                  ),
                  note: "28px tall",
                },
              ]}
            />
          ),
        },
        {
          label: "Custom labels",
          description:
            "`getText` builds the copied text when the button is pressed.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Ghost, custom label",
                  specimen: (
                    <CopyButton
                      label="Copy hash"
                      copiedLabel="Hash copied"
                      text={COMMIT_SHA}
                    />
                  ),
                },
                {
                  label: "Outline, lazy getText",
                  specimen: (
                    <CopyButton
                      variant="outline"
                      size="sm"
                      label="Copy JSON"
                      copiedLabel="JSON copied"
                      getText={() =>
                        JSON.stringify({ commit: COMMIT_SHA }, null, 2)
                      }
                    />
                  ),
                },
              ]}
            />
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
<LoadingState spinner label="Loading triage items…" />
<LoadingState label="Loading settings…" />
<LoadingState variant="centered" />`}
      lead={{
        label: "Inline",
        content: <LoadingState />,
      }}
      sections={[
        {
          label: "With spinner",
          description: "Shows an inline spinner beside the loading message.",
          content: <LoadingState spinner label="Loading triage items…" />,
        },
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
          flush: true,
          content: (
            <Variants minWidth="14rem">
              {pillTones.map(({ label, toneClassName }) => (
                <Variant key={label} label={label}>
                  <PaneFrame>
                    <FloatingRestorePill
                      label="Show recap"
                      toneClassName={toneClassName}
                      onClick={() => {}}
                    />
                  </PaneFrame>
                </Variant>
              ))}
            </Variants>
          ),
        },
        {
          label: "Labels",
          flush: true,
          content: (
            <Variants minWidth="14rem">
              {["Show question", "Show PR review", "Jump to PR review"].map(
                (label) => (
                  <Variant key={label} label={label}>
                    <PaneFrame>
                      <FloatingRestorePill label={label} onClick={() => {}} />
                    </PaneFrame>
                  </Variant>
                ),
              )}
            </Variants>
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Inline · xs",
                  specimen: <InlineError size="xs">{ERROR_TEXT}</InlineError>,
                },
                {
                  label: "Inline · sm",
                  specimen: <InlineError size="sm">{ERROR_TEXT}</InlineError>,
                },
                {
                  label: "Boxed · xs",
                  specimen: (
                    <Block>
                      <InlineError variant="boxed" size="xs">
                        {ERROR_TEXT}
                      </InlineError>
                    </Block>
                  ),
                },
                {
                  label: "Boxed · sm",
                  specimen: (
                    <Block>
                      <InlineError variant="boxed" size="sm">
                        {ERROR_TEXT}
                      </InlineError>
                    </Block>
                  ),
                },
              ]}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={(["top", "bottom", "left", "right"] as const).map(
                (side) => ({
                  label: side,
                  specimen: (
                    <TimeHint
                      at={timeRows[1]!.at}
                      text={timeRows[1]!.text}
                      side={side}
                      className="text-muted-foreground"
                    />
                  ),
                  note: `side="${side}"`,
                }),
              )}
            />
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
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Additions only",
                  specimen: <Diffstat additions={12} deletions={0} />,
                },
                {
                  label: "Deletions only",
                  specimen: <Diffstat additions={0} deletions={7} />,
                },
              ]}
            />
          ),
        },
        {
          label: "Zero counts",
          description:
            "`showZero` keeps both counts. Without it, a file with no changed lines draws nothing.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Both zero",
                  specimen: <Diffstat additions={0} deletions={0} showZero />,
                },
                {
                  label: "Zero deletions",
                  specimen: <Diffstat additions={5} deletions={0} showZero />,
                },
                {
                  label: "Zero additions",
                  specimen: <Diffstat additions={0} deletions={9} showZero />,
                },
              ]}
            />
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
        flush: true,
        content: (
          <VariantTable
            rows={changeKinds.map((kind) => ({
              label: FILE_CHANGE_META[kind].label,
              specimen: <FileChangeBadge kind={kind} />,
              note: `kind="${kind}"`,
            }))}
          />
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

/** A switch that keeps its own state, so each specimen toggles on its own. */
function LiveSwitch({
  initial = false,
  ...props
}: Omit<SwitchProps, "checked" | "onChange"> & { initial?: boolean }) {
  const [checked, setChecked] = useState(initial);
  return <Switch {...props} checked={checked} onChange={setChecked} />;
}

function SwitchExample() {
  return (
    <PrimitivePage
      file="Switch.tsx"
      source={`import { Switch } from "../src/app/primitives/Switch";

const [on, setOn] = useState(true);

<Switch label="Auto-archive finished threads" checked={on} onChange={setOn} />
<Switch label="Compact" size="xs" checked={on} onChange={setOn} />
<Switch label="Needs you" tone="needs-input" checked={on} onChange={setOn} />
<Switch
  label="Auto"
  visibleLabel="Auto"
  checked={on}
  onChange={setOn}
/>
<Switch label="Locked" disabled checked={on} onChange={setOn} />`}
      lead={{
        label: "Default",
        content: <LiveSwitch label="Auto-archive finished threads" initial />,
      }}
      sections={[
        {
          label: "Sizes",
          description: "Track heights of 14, 16, and 18 pixels.",
          flush: true,
          content: (
            <VariantTable
              rows={(
                [
                  { size: "xs", px: "14px track" },
                  { size: "sm", px: "16px track" },
                  { size: "md", px: "18px track" },
                ] as const
              ).map(({ size, px }) => ({
                label: size,
                specimen: (
                  <LiveSwitch label={`Size ${size}`} size={size} initial />
                ),
                note: px,
              }))}
            />
          ),
        },
        {
          label: "Tones",
          description:
            "`needs-input` marks a switch that controls something waiting on you.",
          flush: true,
          content: (
            <VariantTable
              rows={(["primary", "needs-input"] as const).map((tone) => ({
                label: tone,
                specimen: (
                  <LiveSwitch label={`Tone ${tone}`} tone={tone} initial />
                ),
              }))}
            />
          ),
        },
        {
          label: "Inline labeled",
          description:
            "A `visibleLabel` puts the text inside the button, so the whole label toggles it.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Primary",
                  specimen: (
                    <LiveSwitch
                      label="Auto"
                      visibleLabel="Auto"
                      size="xs"
                      initial
                    />
                  ),
                },
                {
                  label: "Needs input",
                  specimen: (
                    <LiveSwitch
                      label="Needs you only"
                      visibleLabel="Needs you only"
                      size="xs"
                      tone="needs-input"
                    />
                  ),
                },
              ]}
            />
          ),
        },
        {
          label: "Disabled",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Locked on",
                  specimen: <LiveSwitch label="Locked on" disabled initial />,
                },
                {
                  label: "Locked off",
                  specimen: <LiveSwitch label="Locked off" disabled />,
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

/** A segmented control that keeps its own selection. */
function LiveSegmented<T extends string>({
  initial,
  ...props
}: Omit<ComponentProps<typeof SegmentedControl<T>>, "value" | "onChange"> & {
  initial: T;
}) {
  const [value, setValue] = useState<T>(initial);
  return <SegmentedControl {...props} value={value} onChange={setValue} />;
}

const sortOptions = [
  { value: "recent", label: "Recent" },
  { value: "name", label: "Name" },
  { value: "status", label: "Status" },
] as const;

const filterOptions = [
  { value: "all", label: "All", count: 24 },
  { value: "needs-you", label: "Needs you", count: 3 },
  { value: "waiting", label: "Waiting", count: 5 },
  { value: "done", label: "Done", count: null },
] as const;

function SegmentedControlExample() {
  return (
    <PrimitivePage
      file="SegmentedControl.tsx"
      source={`import { SegmentedControl } from "../src/app/primitives/SegmentedControl";

const [sort, setSort] = useState("recent");

<SegmentedControl
  label="Sort threads"
  value={sort}
  onChange={setSort}
  options={[
    { value: "recent", label: "Recent" },
    { value: "name", label: "Name" },
    { value: "status", label: "Status" },
  ]}
/>
<SegmentedControl variant="subtle" … />
<SegmentedControl variant="bordered" … />
<SegmentedControl
  fullWidth
  options={[{ value: "needs-you", label: "Needs you", count: 3 }, …]}
  …
/>`}
      lead={{
        label: "Pill radiogroup",
        content: (
          <LiveSegmented
            label="Sort threads"
            initial="recent"
            options={sortOptions}
          />
        ),
      }}
      sections={[
        {
          label: "Variants",
          description:
            "`pill` is the default. `subtle` suits a card toolbar and `bordered` a diagnostic filter.",
          content: (
            <div className="flex flex-col items-start gap-3">
              {(["pill", "subtle", "bordered"] as const).map((variant) => (
                <LiveSegmented
                  key={variant}
                  label={`Sort threads, ${variant}`}
                  variant={variant}
                  initial="recent"
                  options={sortOptions}
                />
              ))}
            </div>
          ),
        },
        {
          label: "With counts",
          description: "A null count shows no number.",
          content: (
            <LiveSegmented
              label="Filter threads"
              variant="subtle"
              initial="all"
              options={filterOptions}
            />
          ),
        },
        {
          label: "Full width",
          description: "Options share the width equally.",
          content: (
            <Block>
              <LiveSegmented
                label="Sort threads, full width"
                fullWidth
                initial="name"
                options={sortOptions}
              />
            </Block>
          ),
        },
      ]}
    />
  );
}

const densityCards = [
  { value: "compact", label: "Compact", lines: 4 },
  { value: "comfortable", label: "Comfortable", lines: 3 },
  { value: "roomy", label: "Roomy", lines: 2 },
] as const;

const swatchColors = [
  { value: "blue", label: "Blue", hue: 250 },
  { value: "green", label: "Green", hue: 150 },
  { value: "amber", label: "Amber", hue: 80 },
  { value: "rose", label: "Rose", hue: 10 },
] as const;

const autonomyRows = [
  {
    value: "suggest",
    label: "Suggest",
    description: "Offer a move and wait for your answer.",
  },
  {
    value: "apply",
    label: "Apply automatically",
    description: "Move the thread and record it in Activity.",
  },
  {
    value: "off",
    label: "Off",
    description: "Never move threads on your behalf.",
  },
] as const;

function RadioCardGroupExample() {
  const [density, setDensity] = useState<string>("comfortable");
  const [color, setColor] = useState<string>("green");
  const [mode, setMode] = useState<string>("suggest");
  const [reading, setReading] = useState<string>("summary");
  return (
    <PrimitivePage
      file="RadioCardGroup.tsx"
      source={`import {
  RadioCardGroup,
  RadioCardOption,
} from "../src/app/primitives/RadioCardGroup";
import { NeutralRadioGroupItem } from "../src/app/primitives/NeutralRadioGroupItem";

<RadioCardGroup label="Density" value={density} onChange={setDensity}
  className="flex gap-2">
  <RadioCardOption value="compact" label="Compact" className="w-28 gap-2 p-3">
    …preview and name
  </RadioCardOption>
</RadioCardGroup>

<RadioCardGroup variant="swatch" label="Color" … className="flex">
  <RadioCardOption value="green" label="Green">
    <span className="size-5 rounded-full" style={{ background }} />
  </RadioCardOption>
</RadioCardGroup>

<RadioCardGroup variant="row" label="Moves" … className="space-y-1">
  <RadioCardOption value="apply" label="Apply automatically"
    description="Move the thread and record it in Activity." />
</RadioCardGroup>

<RadioGroup value={reading} onValueChange={setReading}>
  <NeutralRadioGroupItem value="summary" id="reading-summary" />
</RadioGroup>`}
      lead={{
        label: "Visual cards",
        content: (
          <RadioCardGroup
            label="Thread density"
            value={density}
            onChange={setDensity}
            className="flex gap-2"
          >
            {densityCards.map(({ value, label, lines }) => (
              <RadioCardOption
                key={value}
                value={value}
                label={label}
                className="w-28 gap-2 px-3 py-3 text-xs"
              >
                <span aria-hidden="true" className="flex w-full flex-col gap-1">
                  {Array.from({ length: lines }, (_, line) => (
                    <span
                      key={line}
                      className="h-1.5 rounded-full bg-current opacity-30"
                    />
                  ))}
                </span>
                <span className={cn(density === value && "font-medium")}>
                  {label}
                </span>
              </RadioCardOption>
            ))}
          </RadioCardGroup>
        ),
      }}
      sections={[
        {
          label: "Color swatches",
          description:
            "Round choices named for assistive technology; the chosen one gets a ring.",
          content: (
            <RadioCardGroup
              variant="swatch"
              label="Workstream color"
              value={color}
              onChange={setColor}
              className="flex items-center"
            >
              {swatchColors.map(({ value, label, hue }) => (
                <RadioCardOption key={value} value={value} label={label}>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "block size-5 rounded-full border border-border",
                      color === value &&
                        "ring-2 ring-foreground/70 ring-offset-1 ring-offset-background",
                    )}
                    style={{
                      background: workstreamColorHex({ hue, level: 0 }),
                    }}
                  />
                </RadioCardOption>
              ))}
            </RadioCardGroup>
          ),
        },
        {
          label: "Titled rows",
          description:
            "Full-width rows with a description. Arrow keys move the choice.",
          content: (
            <Block>
              <RadioCardGroup
                variant="row"
                label="Suggested moves"
                value={mode}
                onChange={setMode}
                className="flex flex-col gap-0.5 px-2"
              >
                {autonomyRows.map((row) => (
                  <RadioCardOption key={row.value} {...row} />
                ))}
              </RadioCardGroup>
            </Block>
          ),
        },
        {
          label: "Neutral radio group",
          description:
            "A Radix radio drawn in the foreground color rather than the accent.",
          content: (
            <RadioGroup
              aria-label="Recap length"
              value={reading}
              onValueChange={setReading}
            >
              {[
                { value: "summary", label: "Summary" },
                { value: "detailed", label: "Detailed" },
              ].map(({ value, label }) => (
                <div key={value} className="flex items-center gap-2 text-sm">
                  <NeutralRadioGroupItem
                    value={value}
                    id={`reading-${value}`}
                  />
                  <label htmlFor={`reading-${value}`}>{label}</label>
                </div>
              ))}
            </RadioGroup>
          ),
        },
      ]}
    />
  );
}

const actionVariants = [
  "primary",
  "default",
  "secondary",
  "outline",
  "ghost",
  "subtle",
  "destructive",
  "link",
] as const;

function ActionButtonExample() {
  const [pressed, setPressed] = useState("Nothing yet");
  return (
    <PrimitivePage
      file="ActionButton.tsx"
      source={`import {
  ActionButton,
  IconButton,
  TextButton,
} from "../src/app/primitives/ActionButton";

<ActionButton variant="primary" onClick={save}>Save</ActionButton>
<ActionButton variant="outline" size="md">Review</ActionButton>
<IconButton label="Archive thread" variant="outline" size="sm">
  <Icon name="Archive" className="size-4" />
</IconButton>
<TextButton onClick={toggle}>Show details</TextButton>`}
      lead={{
        label: "Action button variants",
        flush: true,
        content: (
          <>
            <VariantTable
              rows={actionVariants.map((variant) => ({
                label: variant,
                specimen: (
                  <ActionButton
                    variant={variant}
                    onClick={() => setPressed(variant)}
                  >
                    {variant}
                  </ActionButton>
                ),
              }))}
            />
            <p className="m-0 border-t border-border/50 bg-background px-0 py-2 text-xs text-muted-foreground">
              Pressed: {pressed}
            </p>
          </>
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "Heights of 24, 28, 32, and 36 pixels.",
          flush: true,
          content: (
            <VariantTable
              rows={(
                [
                  { size: "xs", px: "24px" },
                  { size: "sm", px: "28px" },
                  { size: "md", px: "32px" },
                  { size: "lg", px: "36px" },
                ] as const
              ).map(({ size, px }) => ({
                label: size,
                specimen: (
                  <ActionButton
                    size={size}
                    onClick={() => setPressed(`size ${size}`)}
                  >
                    {size}
                  </ActionButton>
                ),
                note: px,
              }))}
            />
          ),
        },
        {
          label: "Icon buttons",
          description:
            "The label names the button and is the hint; `corner` suits a card's corner.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                ...(["ghost", "outline", "subtle", "corner"] as const).map(
                  (variant) => ({
                    label: `Variant · ${variant}`,
                    specimen: (
                      <IconButton
                        label={`Archive, ${variant}`}
                        variant={variant}
                        size="sm"
                        onClick={() => setPressed(`icon ${variant}`)}
                      >
                        <Icon name="Archive" className="size-4" />
                      </IconButton>
                    ),
                  }),
                ),
                ...(["xs", "sm", "md"] as const).map((size) => ({
                  label: `Size · ${size}`,
                  specimen: (
                    <IconButton
                      label={`Pin, size ${size}`}
                      variant="outline"
                      size={size}
                      onClick={() => setPressed(`icon size ${size}`)}
                    >
                      <Icon name="Pin" className="size-4" />
                    </IconButton>
                  ),
                })),
              ]}
            />
          ),
        },
        {
          label: "Text button",
          description: "A quiet underlined action inside a line of text.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Enabled",
                  specimen: (
                    <TextButton onClick={() => setPressed("text button")}>
                      Show details
                    </TextButton>
                  ),
                },
                {
                  label: "Disabled",
                  specimen: <TextButton disabled>Unavailable</TextButton>,
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

const workstreamOptions = [
  { value: "release-tools", label: "Release tools" },
  { value: "design-system", label: "Design system" },
  { value: "billing", label: "Billing" },
  { value: "onboarding", label: "Onboarding" },
  { value: "search", label: "Search" },
];

const approvalOptions = [
  {
    value: "ask",
    label: "Ask first",
    description: "Wait for your answer before moving a thread.",
  },
  {
    value: "auto",
    label: "Automatic",
    description: "Move it and record the change in Activity.",
  },
  {
    value: "off",
    label: "Off",
    description: "Never move threads.",
  },
];

function ComboboxPickerExample() {
  const [workstream, setWorkstream] = useState("design-system");
  const [approval, setApproval] = useState("ask");
  return (
    <PrimitivePage
      file="ComboboxPicker.tsx"
      source={`import { ComboboxPicker } from "../src/app/primitives/ComboboxPicker";

<ComboboxPicker
  label="Workstream"
  value={workstream}
  onChange={setWorkstream}
  options={[
    { value: "release-tools", label: "Release tools" },
    { value: "design-system", label: "Design system" },
  ]}
/>
<ComboboxPicker
  label="Moves"
  searchable={false}
  value={approval}
  onChange={setApproval}
  options={[
    { value: "ask", label: "Ask first", description: "Wait for your answer." },
  ]}
/>`}
      lead={{
        label: "Searchable picker",
        content: (
          <ComboboxPicker
            label="Workstream"
            value={workstream}
            onChange={setWorkstream}
            options={workstreamOptions}
            className="w-56"
          />
        ),
      }}
      sections={[
        {
          label: "Choice dropdown without search",
          description:
            "For a short list whose options carry a description. Without a search field the trigger is a fixed width.",
          content: (
            <ComboboxPicker
              label="Suggested moves"
              searchable={false}
              value={approval}
              onChange={setApproval}
              options={approvalOptions}
            />
          ),
        },
        {
          label: "Disabled",
          content: (
            <ComboboxPicker
              label="Locked workstream"
              value="billing"
              onChange={() => {}}
              options={workstreamOptions}
              disabled
              className="w-56"
            />
          ),
        },
      ]}
    />
  );
}

/** A search input with its own query, for a specimen that needs no results. */
function LiveSearch({
  initial = "",
  ...props
}: Omit<SearchInputProps, "value" | "onChange"> & { initial?: string }) {
  const [query, setQuery] = useState(initial);
  return <SearchInput {...props} value={query} onChange={setQuery} />;
}

function SearchInputExample() {
  const [loadingQuery, setLoadingQuery] = useState("release");
  return (
    <PrimitivePage
      file="SearchInput.tsx"
      source={`import { SearchInput } from "../src/app/primitives/SearchInput";

const [query, setQuery] = useState("");

<SearchInput
  label="Search threads"
  placeholder="Search threads"
  shortcutHint="/"
  value={query}
  onChange={setQuery}
/>
<SearchInput label="Search" size="sm" loading … />
<SearchInput label="Search" variant="bare" … />`}
      lead={{
        label: "Default with shortcut hint",
        content: (
          <Block>
            <LiveSearch
              label="Search threads"
              placeholder="Search threads"
              shortcutHint="/"
            />
          </Block>
        ),
      }}
      sections={[
        {
          label: "With query and clear",
          description: "The × button clears the field and returns focus to it.",
          content: (
            <Block>
              <LiveSearch
                label="Search with a query"
                placeholder="Search threads"
                initial="release"
              />
            </Block>
          ),
        },
        {
          label: "Loading",
          description:
            "A spinner replaces the clear button and shortcut hint while results load.",
          content: (
            <Block>
              <SearchInput
                label="Search while loading"
                placeholder="Search threads"
                value={loadingQuery}
                onChange={setLoadingQuery}
                loading
              />
            </Block>
          ),
        },
        {
          label: "Small size",
          content: (
            <Block>
              <LiveSearch
                label="Search, small"
                placeholder="Search threads"
                size="sm"
                shortcutHint="/"
              />
            </Block>
          ),
        },
        {
          label: "Bare variant",
          description: "No frame, for a field inside a menu or popover.",
          content: (
            <Block>
              <LiveSearch
                label="Search, bare"
                placeholder="Search threads"
                variant="bare"
                shortcutHint="/"
              />
            </Block>
          ),
        },
      ]}
    />
  );
}

const pageTabs = [
  { id: "overview", label: "Overview" },
  { id: "threads", label: "Threads" },
  {
    id: "activity",
    label: "Activity",
    badge: <CountPill>4</CountPill>,
  },
  { id: "debug", label: "Debug", dividerBefore: true },
];

const cardTabs = [
  { id: "question", label: "Question 1" },
  { id: "plan", label: "Plan" },
  { id: "confirm", label: "Confirm" },
];

function UnderlineTabsExample() {
  const [page, setPage] = useState("threads");
  const [step, setStep] = useState("question");
  return (
    <PrimitivePage
      file="UnderlineTabs.tsx"
      source={`import { UnderlineTabs } from "../src/app/primitives/UnderlineTabs";

const [tab, setTab] = useState("threads");

<UnderlineTabs
  label="Workstream pages"
  value={tab}
  onChange={setTab}
  items={[
    { id: "overview", label: "Overview" },
    { id: "threads", label: "Threads" },
    { id: "activity", label: "Activity", badge: <CountPill>4</CountPill> },
    { id: "debug", label: "Debug", dividerBefore: true },
  ]}
/>
<UnderlineTabs surface="recessed" indicatorTone="needs-input" … />`}
      lead={{
        label: "Default page tabs with divider and badge",
        content: (
          <Block>
            <UnderlineTabs
              label="Workstream pages"
              value={page}
              onChange={setPage}
              items={pageTabs}
            />
          </Block>
        ),
      }}
      sections={[
        {
          label: "Recessed card tabs",
          description:
            "Steps in a card header, with the indicator in the Needs you color.",
          content: (
            <Block>
              <UnderlineTabs
                label="Question steps"
                surface="recessed"
                indicatorTone="needs-input"
                value={step}
                onChange={setStep}
                items={cardTabs}
              />
            </Block>
          ),
        },
      ]}
    />
  );
}

const THREAD_TITLES = [
  "Fix sidebar flicker",
  "Draft release notes",
  "Review the billing PR",
  "Trim the recap card",
  "Check the stale watch",
  "Rename the settings page",
  "Audit usage ledger",
  "Update the guide",
  "Retry the failed eval",
  "Tidy the gallery",
  "Move the stepper",
  "Plan the migration",
];
const PAGE_SIZE = 4;

/** A pagination control that reports which button was pressed. */
function PaginationSpecimen({
  nextCount,
  expanded,
}: {
  nextCount: number;
  expanded: boolean;
}) {
  const [last, setLast] = useState("Nothing yet");
  return (
    <div className="flex w-56 flex-col gap-2">
      <PaginationControls
        nextCount={nextCount}
        expanded={expanded}
        onMore={() => setLast("Show more")}
        onLess={() => setLast("Show less")}
      />
      <p className="m-0 text-xs text-muted-foreground">Pressed: {last}</p>
    </div>
  );
}

function PaginationControlsExample() {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [homeExpanded, setHomeExpanded] = useState(false);
  const remaining = THREAD_TITLES.length - visible;
  return (
    <PrimitivePage
      file="PaginationControls.tsx"
      source={`import { PaginationControls } from "../src/app/primitives/PaginationControls";

const [visible, setVisible] = useState(4);

<PaginationControls
  nextCount={Math.min(4, threads.length - visible)}
  expanded={visible > 4}
  onMore={() => setVisible(visible + 4)}
  onLess={() => setVisible(4)}
/>
<PaginationControls variant="home" nextCount={4} expanded={open}
  onMore={() => setOpen(true)} onLess={() => setOpen(false)} />`}
      lead={{
        label: "Paired show more and show less",
        content: (
          <div className="flex w-64 flex-col gap-2">
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
              {THREAD_TITLES.slice(0, visible).map((title) => (
                <li key={title} className="truncate">
                  {title}
                </li>
              ))}
            </ul>
            <PaginationControls
              nextCount={Math.min(PAGE_SIZE, remaining)}
              expanded={visible > PAGE_SIZE}
              onMore={() => setVisible(visible + PAGE_SIZE)}
              onLess={() => setVisible(PAGE_SIZE)}
            />
          </div>
        ),
      }}
      sections={[
        {
          label: "Collapsed",
          description: "Only the count of what is hidden.",
          content: <PaginationSpecimen nextCount={8} expanded={false} />,
        },
        {
          label: "Expanded only",
          description: "Once everything shows, only Show less remains.",
          content: <PaginationSpecimen nextCount={0} expanded />,
        },
        {
          label: "Home toggle",
          description: "On phone Home one button swaps its own label.",
          content: (
            <PaginationControls
              variant="home"
              nextCount={4}
              expanded={homeExpanded}
              onMore={() => setHomeExpanded(true)}
              onLess={() => setHomeExpanded(false)}
            />
          ),
        },
      ]}
    />
  );
}

/** A stepper that keeps its own value. */
function LiveStepper({
  initial,
  ...props
}: Omit<ComponentProps<typeof Stepper>, "value" | "onChange"> & {
  initial: number;
}) {
  const [value, setValue] = useState(initial);
  return <Stepper {...props} value={value} onChange={setValue} />;
}

function StepperExample() {
  return (
    <PrimitivePage
      file="Stepper.tsx"
      source={`import { Stepper } from "../src/app/primitives/Stepper";

const [count, setCount] = useState(5);

<Stepper label="Visible threads" value={count} min={1} max={20}
  onChange={setCount} />
<Stepper label="Visible threads" size="md" … />
<Stepper label="Visible threads" prefix="Show" unit={["thread", "threads"]} … />
<Stepper label="Visible threads" variant="ghost" … />`}
      lead={{
        label: "Boxed stepper",
        content: (
          <LiveStepper label="Visible threads" initial={5} min={1} max={20} />
        ),
      }}
      sections={[
        {
          label: "Sizes",
          description: "Heights of 20, 28, and 32 pixels.",
          content: (
            <Row spaced>
              {(["xs", "sm", "md"] as const).map((size) => (
                <span key={size} className="flex items-center gap-2">
                  <LiveStepper
                    label={`Count size ${size}`}
                    size={size}
                    initial={5}
                    min={1}
                    max={20}
                  />
                  {size}
                </span>
              ))}
            </Row>
          ),
        },
        {
          label: "With prefix and unit",
          description:
            "The unit follows the count, singular at 1. Click the count to type a number.",
          content: (
            <LiveStepper
              label="Threads shown"
              prefix="Show"
              unit={["thread", "threads"]}
              initial={3}
              min={1}
              max={20}
            />
          ),
        },
        {
          label: "Ghost variant",
          description: "The frame and buttons appear on hover or focus.",
          content: (
            <LiveStepper
              label="Threads shown, ghost"
              variant="ghost"
              unit={["thread", "threads"]}
              initial={5}
              min={1}
              max={20}
            />
          ),
        },
        {
          label: "Disabled",
          content: (
            <LiveStepper
              label="Threads shown, disabled"
              disabled
              initial={5}
              min={1}
              max={20}
            />
          ),
        },
      ]}
    />
  );
}

function FieldLayoutExample() {
  const [archive, setArchive] = useState(true);
  const [sort, setSort] = useState("recent");
  const [recap, setRecap] = useState(true);
  const [count, setCount] = useState(5);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const nameId = useId();
  const missing = touched && name.trim() === "";
  return (
    <PrimitivePage
      file="FieldLayout.tsx"
      source={`import {
  FieldDisclosure,
  FieldGroup,
  FieldList,
  FieldRow,
  FormField,
} from "../src/app/primitives/FieldLayout";

<FieldGroup title="Threads">
  <FieldList>
    <FieldRow
      label="Auto-archive"
      description="Archive a thread a day after it finishes."
      control={<Switch label="Auto-archive" checked={on} onChange={setOn} />}
    />
    <FieldRow label="Show" density="compact" accessory={…} control={…} />
    <FieldDisclosure title="Advanced" summary="3 options">…</FieldDisclosure>
  </FieldList>
</FieldGroup>

<FormField label="Workstream name" htmlFor={id} required
  description="Shown in the sidebar." error={error}>
  <input id={id} … />
</FormField>`}
      lead={{
        label: "Field group and rows",
        content: (
          <Block>
            <FieldGroup title="Threads">
              <FieldList>
                <FieldRow
                  label="Auto-archive"
                  description="Archive a thread a day after it finishes."
                  control={
                    <Switch
                      label="Auto-archive"
                      checked={archive}
                      onChange={setArchive}
                    />
                  }
                />
                <FieldRow
                  label="Sort"
                  description="How the sidebar orders threads in a workstream."
                  control={
                    <SegmentedControl
                      label="Sort threads in a workstream"
                      value={sort}
                      onChange={setSort}
                      options={sortOptions}
                    />
                  }
                  stacked
                />
              </FieldList>
            </FieldGroup>
          </Block>
        ),
      }}
      sections={[
        {
          label: "Compact rows with accessory",
          description:
            "A switch beside a count: the accessory sits just before the control.",
          content: (
            <Block>
              <FieldList compact>
                <FieldRow
                  density="compact"
                  label="Recap"
                  accessory={
                    <Switch
                      label="Show recap"
                      checked={recap}
                      onChange={setRecap}
                    />
                  }
                  control={
                    <Stepper
                      label="Recap threads"
                      value={count}
                      min={1}
                      max={20}
                      onChange={setCount}
                      disabled={!recap}
                    />
                  }
                />
                <FieldRow
                  density="compact"
                  label="Needs you"
                  accessory={
                    <LiveSwitch
                      label="Show Needs you"
                      tone="needs-input"
                      initial
                    />
                  }
                />
              </FieldList>
            </Block>
          ),
        },
        {
          label: "Field disclosure",
          description: "Hides rare options under a hairline.",
          content: (
            <Block>
              <FieldList>
                <FieldDisclosure
                  title="Advanced"
                  summary={open ? "Showing options" : "2 options"}
                  open={open}
                  onOpenChange={setOpen}
                >
                  <FieldRow
                    density="compact"
                    label="Keep history"
                    control={<LiveSwitch label="Keep history" initial />}
                  />
                  <FieldRow
                    density="compact"
                    label="Debug panel"
                    control={<LiveSwitch label="Debug panel" />}
                  />
                </FieldDisclosure>
              </FieldList>
            </Block>
          ),
        },
        {
          label: "Form field",
          description:
            "Leave the name empty and move on to see the validation message.",
          content: (
            <Block>
              <FormField
                label="Workstream name"
                htmlFor={nameId}
                required
                description="Shown in the sidebar."
                error={missing ? "Enter a name." : null}
              >
                <input
                  id={nameId}
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  onBlur={() => setTouched(true)}
                  aria-invalid={missing || undefined}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </FormField>
            </Block>
          ),
        },
      ]}
    />
  );
}

function HoverButton({
  trigger,
  children,
}: {
  trigger: HoverPopoverTrigger;
  children: ReactNode;
}) {
  const { open: _open, close: _close, ...handlers } = trigger;
  return (
    <button
      type="button"
      {...handlers}
      className="cursor-pointer rounded-md border border-border bg-background px-2.5 py-1 text-sm outline-none hover:bg-state-hover focus-visible:ring-1 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

function HoverPopoverExample() {
  return (
    <PrimitivePage
      file="HoverPopover.tsx"
      source={`import { HoverPopover, HoverPopoverBody } from "../src/app/primitives/HoverPopover";

<HoverPopover content={<p>Updated 2 minutes ago.</p>}>
  {({ open, close, ...trigger }) => (
    <button type="button" {...trigger}>Release notes</button>
  )}
</HoverPopover>
<HoverPopover
  side="bottom"
  content={
    <HoverPopoverBody footer={<span>Opened by Sam</span>}>
      <p>Retry the failed check.</p>
    </HoverPopoverBody>
  }
>
  {…}
</HoverPopover>`}
      lead={{
        label: "Hover or focus trigger",
        content: (
          <HoverPopover
            content={
              <p className="m-0 text-xs">
                Opens after a short delay on hover, or at once on focus.
              </p>
            }
          >
            {(trigger) => (
              <HoverButton trigger={trigger}>Release notes</HoverButton>
            )}
          </HoverPopover>
        ),
      }}
      sections={[
        {
          label: "With footer rail",
          description:
            "A body with a hairline-separated footer for quiet metadata.",
          content: (
            <HoverPopover
              side="bottom"
              content={
                <HoverPopoverBody
                  footer={
                    <>
                      <span>Opened by Sam</span>
                      <span>2 hours ago</span>
                    </>
                  }
                >
                  <p className="m-0 text-xs">Retry the failed check.</p>
                </HoverPopoverBody>
              }
            >
              {(trigger) => (
                <HoverButton trigger={trigger}>Check details</HoverButton>
              )}
            </HoverPopover>
          ),
        },
        {
          label: "Placement sides",
          description: "The popover flips when the side has no room.",
          content: (
            <Row>
              {(["top", "right", "bottom", "left"] as const).map((side) => (
                <HoverPopover
                  key={side}
                  side={side}
                  content={<p className="m-0 text-xs">Opens {side}.</p>}
                >
                  {(trigger) => (
                    <HoverButton trigger={trigger}>{side}</HoverButton>
                  )}
                </HoverPopover>
              ))}
            </Row>
          ),
        },
      ]}
    />
  );
}

const chipTones = [
  { label: "Complete", color: "var(--ws-complete)" },
  { label: "Waiting", color: "var(--ws-waiting)" },
  { label: "Needs you", color: "var(--ws-needs-input)" },
  { label: "Failed", color: "var(--ws-failed)" },
];

function ChipExample() {
  return (
    <PrimitivePage
      file="Chip.tsx"
      source={`import { Chip } from "../src/app/primitives/Chip";

<Chip>Untoned</Chip>
<Chip toneColor="var(--ws-complete)" icon={<Icon name="Check" />}>Complete</Chip>
<Chip variant="bar" toneColor="var(--ws-failed)">Failed</Chip>
<Chip inline className="overflow-hidden text-ellipsis">A long label</Chip>`}
      lead={{
        label: "Inline chips with semantic tones",
        flush: true,
        content: (
          <VariantTable
            rows={[
              { label: "Untoned", specimen: <Chip>Untoned</Chip> },
              ...chipTones.map(({ label, color }) => ({
                label,
                specimen: (
                  <Chip
                    toneColor={color}
                    icon={<Icon name="Check" aria-hidden />}
                  >
                    {label}
                  </Chip>
                ),
              })),
            ]}
          />
        ),
      }}
      sections={[
        {
          label: "Bar variant",
          description: "A 26 pixel chip for a header or toolbar.",
          flush: true,
          content: (
            <VariantTable
              rows={[
                {
                  label: "Untoned",
                  specimen: <Chip variant="bar">Untoned</Chip>,
                },
                ...chipTones.map(({ label, color }) => ({
                  label,
                  specimen: (
                    <Chip
                      variant="bar"
                      toneColor={color}
                      icon={<Icon name="Check" aria-hidden />}
                    >
                      {label}
                    </Chip>
                  ),
                })),
              ]}
            />
          ),
        },
        {
          label: "Truncated inline",
          description: "An inline chip stops at 18rem and ends in an ellipsis.",
          content: (
            <Block>
              <p className="m-0 text-sm">
                Waiting on{" "}
                <Chip
                  inline
                  toneColor="var(--ws-waiting)"
                  className="overflow-hidden text-ellipsis"
                >
                  Review the migration plan for the archived thread backfill
                </Chip>{" "}
                before shipping.
              </p>
            </Block>
          ),
        },
      ]}
    />
  );
}

function DiagnosticRows({ actions = false }: { actions?: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = [
    { id: "titles", label: "Title pass", detail: "Kept 12 titles unchanged." },
    { id: "status", label: "Status pass", detail: "Marked 2 threads Waiting." },
    { id: "move", label: "Workstream check", detail: "No thread moved." },
  ];
  return (
    <ul
      aria-label={
        actions ? "Diagnostic passes with actions" : "Diagnostic passes"
      }
      className="m-0 w-md max-w-full list-none divide-y divide-border/50 rounded-md border border-border/60 p-0"
    >
      {rows.map((row) => (
        <ExpandableListRow
          key={row.id}
          expanded={openId === row.id}
          onToggle={() => setOpenId(openId === row.id ? null : row.id)}
          header={<span className="truncate">{row.label}</span>}
          actions={
            actions ? (
              <>
                <IconButton label={`Pin ${row.label}`} size="xs">
                  <Icon name="Pin" aria-hidden className="size-3.5" />
                </IconButton>
                <IconButton label={`Open ${row.label}`} size="xs">
                  <Icon name="ExternalLink" aria-hidden className="size-3.5" />
                </IconButton>
              </>
            ) : undefined
          }
        >
          {row.detail}
        </ExpandableListRow>
      ))}
    </ul>
  );
}

function ExpandableListRowExample() {
  return (
    <PrimitivePage
      file="ExpandableListRow.tsx"
      source={`import { ExpandableListRow } from "../src/app/primitives/ExpandableListRow";

<ul>
  <ExpandableListRow
    expanded={open}
    onToggle={() => setOpen(!open)}
    header={<span>Title pass</span>}
    actions={<IconButton label="Open" …>…</IconButton>}
  >
    Kept 12 titles unchanged.
  </ExpandableListRow>
</ul>`}
      lead={{
        label: "Expandable diagnostic list",
        content: <DiagnosticRows />,
      }}
      sections={[
        {
          label: "With trailing actions",
          description:
            "Actions sit beside the toggle, so pressing them never expands the row.",
          content: <DiagnosticRows actions />,
        },
      ]}
    />
  );
}

const SAMPLE_PAYLOAD = {
  thread: "thr_abc123",
  state: "failed",
  checks: [
    { name: "lint", passed: true },
    { name: "test", passed: false },
  ],
};

function DisclosureExample() {
  const [panelOpen, setPanelOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const [clampedOpen, setClampedOpen] = useState(false);
  return (
    <PrimitivePage
      file="Disclosure.tsx"
      dir="src/app/"
      source={`import {
  Disclosure,
  DisclosureTrigger,
  DisclosureContent,
  AnimatedCollapse,
  AnimatedHeight,
  AnimatedClamp,
  AnimatedDetails,
} from "../src/app/primitives";

<Disclosure>
  <DisclosureTrigger>Technical details</DisclosureTrigger>
  <DisclosureContent>...</DisclosureContent>
</Disclosure>`}
      lead={{
        label: "Disclosure with animated collapse",
        content: (
          <Block>
            <Disclosure className="rounded-lg border border-border">
              <DisclosureTrigger className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-foreground">
                <span>Technical details</span>
              </DisclosureTrigger>
              <DisclosureContent className="border-t border-border/60 px-3 py-2.5 text-xs text-muted-foreground">
                Closed content unmounts lazily and animates smoothly on open and
                close using shared disclosure motion.
              </DisclosureContent>
            </Disclosure>
          </Block>
        ),
      }}
      sections={[
        {
          label: "DisclosureChevron & AnimatedCollapse",
          description:
            "Controlled panels reuse the same chevron rotation and WAAPI height transition.",
          content: (
            <Block>
              <div className="space-y-2">
                <button
                  type="button"
                  aria-expanded={panelOpen}
                  onClick={() => setPanelOpen((open) => !open)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <DisclosureChevron
                    open={panelOpen}
                    className="text-current"
                  />
                  <span>{panelOpen ? "Hide notes" : "Show notes"}</span>
                </button>
                <AnimatedCollapse open={panelOpen}>
                  <div className="rounded-md border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
                    AnimatedCollapse keeps closing content mounted and inert
                    until the shrink completes.
                  </div>
                </AnimatedCollapse>
              </div>
            </Block>
          ),
        },
        {
          label: "AnimatedHeight, AnimatedClamp, and AnimatedDetails",
          description:
            "Height transitions for state swaps, line-clamped text, and native details.",
          content: (
            <Block>
              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setTall((prev) => !prev)}
                    className="cursor-pointer font-medium text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                  >
                    {tall ? "Compact preview" : "Expanded preview"}
                  </button>
                  <AnimatedHeight
                    watchKey={tall}
                    className="rounded-md border border-border/60 bg-muted/20 p-2.5 text-muted-foreground"
                  >
                    {tall ? (
                      <div className="space-y-1">
                        <p className="m-0">Line one of expanded state.</p>
                        <p className="m-0">Line two of expanded state.</p>
                        <p className="m-0">Line three of expanded state.</p>
                      </div>
                    ) : (
                      <p className="m-0">Single-line compact state.</p>
                    )}
                  </AnimatedHeight>
                </div>

                <div className="space-y-1">
                  <AnimatedClamp
                    expanded={clampedOpen}
                    clampClassName="line-clamp-2"
                    contentClassName="text-muted-foreground"
                  >
                    Long multi-line text stays smoothly clamped while collapsed,
                    expands to its natural height when opened, and waits to
                    reapply line-clamp until the close height transition
                    finishes so lower lines clip smoothly instead of vanishing
                    abruptly.
                  </AnimatedClamp>
                  <button
                    type="button"
                    aria-expanded={clampedOpen}
                    onClick={() => setClampedOpen((prev) => !prev)}
                    className="cursor-pointer font-medium text-muted-foreground hover:text-foreground"
                  >
                    {clampedOpen ? "Show less" : "Show more"}
                  </button>
                </div>

                <AnimatedDetails className="group/spec rounded-md border border-border/60 px-3 py-2">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-medium text-foreground [&::-webkit-details-marker]:hidden">
                    <DisclosureChevron className="group-open/spec:rotate-90" />
                    <span>Animated native details</span>
                  </summary>
                  <p className="m-0 pt-2 text-muted-foreground">
                    Native details markup with interruptible WAAPI height and
                    opacity motion.
                  </p>
                </AnimatedDetails>
              </div>
            </Block>
          ),
        },
      ]}
    />
  );
}

function JsonDisclosureExample() {
  return (
    <PrimitivePage
      file="JsonDisclosure.tsx"
      source={`import { JsonDisclosure } from "../src/app/primitives/JsonDisclosure";

<JsonDisclosure label="Raw payload" value={payload} />
<JsonDisclosure label="Raw payload" value={payload} defaultOpen />`}
      lead={{
        label: "Collapsed by default",
        content: (
          <Block>
            <JsonDisclosure label="Raw payload" value={SAMPLE_PAYLOAD} />
          </Block>
        ),
      }}
      sections={[
        {
          label: "Initially open",
          description: "The Copy button appears while the block is open.",
          content: (
            <Block>
              <JsonDisclosure
                label="Open payload"
                value={SAMPLE_PAYLOAD}
                defaultOpen
              />
            </Block>
          ),
        },
      ]}
    />
  );
}

function DrawerSpecimen({ width }: { width: DrawerWidth }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        Open {width} drawer
      </Button>
      <Drawer open={open} onOpenChange={setOpen} width={width}>
        <DrawerHeader
          title={`Thread notes, ${width}`}
          subtitle="Slide-over panel with built-in close button"
          closeLabel={`Close ${width} drawer`}
        />
        <div className="p-4 text-sm">
          Escape, the close button, or a click outside closes the drawer.
        </div>
      </Drawer>
    </>
  );
}

function SelectFieldSpecimen() {
  const [value, setValue] = useState("7d");
  const [compact, setCompact] = useState("medium");
  return (
    <PrimitivePage
      file="SelectField.tsx"
      dir="src/app"
      source={`import { SelectField } from "../src/app/primitives";

<SelectField label="Range" value={range} options={OPTIONS} onChange={setRange} />
<SelectField label="Priority" size="sm" value={priority} options={PRIORITIES} onChange={setPriority} />`}
      lead={{
        label: "Default (md)",
        content: (
          <div className="w-56">
            <SelectField
              label="Range"
              value={value}
              options={[
                { value: "24h", label: "Last 24 hours" },
                { value: "7d", label: "Last 7 days" },
                { value: "30d", label: "Last 30 days" },
              ]}
              onChange={setValue}
            />
          </div>
        ),
      }}
      sections={[
        {
          label: "Compact (sm)",
          description: "Matches dense filter bars and dialog rows.",
          content: (
            <div className="w-44">
              <SelectField
                label="Priority"
                size="sm"
                value={compact}
                options={[
                  { value: "high", label: "High priority" },
                  { value: "medium", label: "Medium priority" },
                  { value: "low", label: "Low priority" },
                ]}
                onChange={setCompact}
              />
            </div>
          ),
        },
      ]}
    />
  );
}

function DrawerExample() {
  return (
    <PrimitivePage
      file="Drawer.tsx"
      source={`import { Drawer, DrawerHeader } from "../src/app/primitives/Drawer";

<Drawer open={open} onOpenChange={setOpen} width="lg">
  <DrawerHeader title="Thread notes" />
  …
</Drawer>`}
      lead={{
        label: "Slide-over drawer",
        content: <DrawerSpecimen width="xl" />,
      }}
      sections={[
        {
          label: "Widths md, lg, and xl",
          description: "Maximum widths of 480, 640, and 760 pixels.",
          flush: true,
          content: (
            <VariantTable
              rows={(
                [
                  { width: "md", px: "480px max" },
                  { width: "lg", px: "640px max" },
                  { width: "xl", px: "760px max" },
                ] as const
              ).map(({ width, px }) => ({
                label: width,
                specimen: <DrawerSpecimen width={width} />,
                note: px,
              }))}
            />
          ),
        },
      ]}
    />
  );
}

const samplePatch = [
  "diff --git a/src/app/Header.tsx b/src/app/Header.tsx",
  "--- a/src/app/Header.tsx",
  "+++ b/src/app/Header.tsx",
  "@@ -12,3 +12,6 @@ export function Header() {",
  "   const title = useTitle();",
  "-  return <h1>{title}</h1>;",
  "+  const subtitle = useSubtitle();",
  "+  return (",
  "+    <h1>{title}</h1>",
  "+  );",
  " }",
].join("\n");

function MeterBarExample() {
  return (
    <PrimitivePage
      file="MeterBar.tsx"
      source={`import { MeterBar } from "../src/app/primitives/MeterBar";

<MeterBar label="Daily spend" value={42} max={100} valueText="$42 of $100" />
<MeterBar label="Daily spend" value={92} max={100} tone="danger" />
<MeterBar label="Daily spend" value={60} max={100} threshold={80} />`}
      lead={{
        label: "Progress toward a cap",
        content: (
          <Block>
            <MeterBar
              label="Daily spend"
              value={42}
              max={100}
              valueText="$42 of $100"
            />
          </Block>
        ),
      }}
      sections={[
        {
          label: "Tones",
          description:
            "The fill is neutral by default, then warning and danger as the cap nears.",
          content: (
            <Block>
              <div className="flex flex-col gap-3">
                <MeterBar label="Default" value={30} max={100} />
                <MeterBar label="Warning" value={70} max={100} tone="warning" />
                <MeterBar label="Danger" value={100} max={100} tone="danger" />
              </div>
            </Block>
          ),
        },
        {
          label: "Threshold tick",
          description:
            "A tick marks an intermediate point, drawn only when it falls strictly between 0 and the maximum.",
          content: (
            <Block>
              <div className="flex flex-col gap-3">
                <MeterBar
                  label="Below the tick"
                  value={50}
                  max={100}
                  threshold={80}
                />
                <MeterBar
                  label="Past the tick"
                  value={90}
                  max={100}
                  threshold={80}
                  tone="warning"
                />
                <MeterBar
                  label="No tick at the maximum"
                  value={50}
                  max={100}
                  threshold={100}
                />
              </div>
            </Block>
          ),
        },
      ]}
    />
  );
}

function CodeFrameExample() {
  return (
    <PrimitivePage
      file="CodeFrame.tsx"
      dir={CODE_KIT}
      source={`import { CodeFrame } from "../src/app/kits/code/CodeFrame";
import { PatchFallbackView } from "../src/app/kits/code/UnifiedPatchView";

<CodeFrame title={path} additions={4} deletions={1} copyText={patch}>
  <PatchFallbackView patch={patch} />
</CodeFrame>
<CodeFrame>
  <pre>{code}</pre>
</CodeFrame>`}
      lead={{
        label: "Framed patch with copy and diffstat",
        content: (
          <Block>
            <CodeFrame
              title="src/app/Header.tsx"
              additions={4}
              deletions={1}
              copyText={samplePatch}
            >
              <PatchFallbackView patch={samplePatch} />
            </CodeFrame>
          </Block>
        ),
      }}
      sections={[
        {
          label: "Plain code without header",
          description:
            "With no title, diffstat, copy text, or actions, the frame draws only its border and body.",
          content: (
            <Block>
              <CodeFrame>
                <PatchFallbackView patch={samplePatch} showHunks />
              </CodeFrame>
            </Block>
          ),
        },
      ]}
    />
  );
}

function FileDiffRowExample() {
  return (
    <PrimitivePage
      file="FileDiffRow.tsx"
      dir={CODE_KIT}
      source={`import { FileDiffRow } from "../src/app/kits/code/FileDiffRow";

<FileDiffRow path={file.path} status={file.kind} additions={file.additions} deletions={file.deletions} />
<FileDiffRow
  path={file.path}
  status="modified"
  leading={<input type="checkbox" aria-label="Include" />}
  trailing={<button type="button">Review</button>}
/>`}
      lead={{
        label: "Changed file summary rows",
        content: (
          <Block>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {changedFiles.map(({ kind, path, additions, deletions }) => (
                <li key={path}>
                  <FileDiffRow
                    path={path}
                    status={kind}
                    additions={additions}
                    deletions={deletions}
                  />
                </li>
              ))}
            </ul>
          </Block>
        ),
      }}
      sections={[
        {
          label: "With leading and trailing slots",
          description:
            "A leading control sits before the badge and a trailing control after the diffstat.",
          content: (
            <Block>
              <FileDiffRow
                path="src/app/Header.tsx"
                status="modified"
                additions={4}
                deletions={1}
                leading={
                  <input
                    type="checkbox"
                    aria-label="Include Header.tsx"
                    defaultChecked
                  />
                }
                trailing={
                  <Button variant="ghost" size="sm">
                    Review
                  </Button>
                }
              />
            </Block>
          ),
        },
      ]}
    />
  );
}

function MenuTriggerExample() {
  return (
    <PrimitivePage
      file="MenuTrigger.tsx"
      source={`import { MenuTrigger } from "../src/app/primitives/MenuTrigger";

<MenuTrigger label="More actions" size="xs" />
<DropdownMenu.Root>
  <DropdownMenu.Trigger asChild>
    <MenuTrigger label="Thread actions" />
  </DropdownMenu.Trigger>
  …
</DropdownMenu.Root>`}
      lead={{
        label: "Sizes xs and sm",
        flush: true,
        content: (
          <VariantTable
            rows={[
              {
                label: "xs",
                specimen: <MenuTrigger label="More actions, xs" size="xs" />,
              },
              {
                label: "sm",
                specimen: <MenuTrigger label="More actions, sm" size="sm" />,
              },
            ]}
          />
        ),
      }}
      sections={[
        {
          label: "Inside a dropdown menu",
          description: "The trigger takes the open state while the menu shows.",
          content: (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <MenuTrigger label="Thread actions" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  className={menuSurfaceClass("48")}
                >
                  <DropdownMenu.Label className={MENU_LABEL_CLASS}>
                    Thread
                  </DropdownMenu.Label>
                  <DropdownMenu.Item
                    className={cn(
                      MENU_ITEM_CLASS,
                      MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
                    )}
                  >
                    Rename…
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={cn(
                      MENU_ITEM_CLASS,
                      MENU_ITEM_HIGHLIGHT_TEXT_CLASS,
                    )}
                  >
                    Archive
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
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
  {
    id: "switch",
    title: "Switch",
    group: "Primitives",
    description: "A toggle for a setting that is either on or off.",
    render: () => <SwitchExample />,
  },
  {
    id: "segmented-control",
    title: "Segmented control",
    group: "Primitives",
    description: "A single choice among a few options, shown side by side.",
    render: () => <SegmentedControlExample />,
  },
  {
    id: "radio-card-group",
    title: "Radio card group",
    group: "Primitives",
    description:
      "One choice shown as visual cards, color swatches, or titled rows, plus a neutral radio.",
    render: () => <RadioCardGroupExample />,
  },
  {
    id: "action-button",
    title: "Action button",
    group: "Primitives",
    description:
      "Text, icon, and inline buttons for actions in cards, headers, and toolbars.",
    render: () => <ActionButtonExample />,
  },
  {
    id: "combobox-picker",
    title: "Combobox picker",
    group: "Primitives",
    description:
      "A button that opens a list to choose from, with or without search.",
    render: () => <ComboboxPickerExample />,
  },
  {
    id: "search-input",
    title: "Search input",
    group: "Primitives",
    description:
      "A search field with a leading icon, a clear button, and an optional shortcut hint.",
    render: () => <SearchInputExample />,
  },
  {
    id: "underline-tabs",
    title: "Underline tabs",
    group: "Primitives",
    description:
      "A row of tabs with a line under the current one, for pages and card steps.",
    render: () => <UnderlineTabsExample />,
  },
  {
    id: "pagination-controls",
    title: "Pagination controls",
    group: "Primitives",
    description:
      "Show more and show less buttons for a truncated list of threads.",
    render: () => <PaginationControlsExample />,
  },
  {
    id: "stepper",
    title: "Stepper",
    group: "Primitives",
    description:
      "A number with buttons to raise and lower it, or to type a value.",
    render: () => <StepperExample />,
  },
  {
    id: "field-layout",
    title: "Field layout",
    group: "Primitives",
    description:
      "Rows, groups, disclosures, and stacked fields for forms and panels.",
    render: () => <FieldLayoutExample />,
  },
  {
    id: "hover-popover",
    title: "Hover popover",
    group: "Primitives",
    description:
      "A card that opens when a link or button is hovered or focused, without taking its click.",
    render: () => <HoverPopoverExample />,
  },
  {
    id: "chip",
    title: "Chip",
    group: "Primitives",
    description:
      "A tinted label for a thread, pull request, or commit, inline in prose or in a bar.",
    render: () => <ChipExample />,
  },
  {
    id: "disclosure",
    title: "Disclosure",
    group: "Primitives",
    description:
      "Standard animated chevron disclosures, collapse panels, height transitions, and line-clamp reveals.",
    render: () => <DisclosureExample />,
  },
  {
    id: "expandable-list-row",
    title: "Expandable list row",
    group: "Primitives",
    description:
      "A list row whose chevron toggle reveals detail, with optional trailing actions.",
    render: () => <ExpandableListRowExample />,
  },
  {
    id: "json-disclosure",
    title: "JSON disclosure",
    group: "Primitives",
    description:
      "A collapsible block of formatted JSON with a Copy button, for diagnostics.",
    render: () => <JsonDisclosureExample />,
  },
  {
    id: "drawer",
    title: "Drawer",
    group: "Primitives",
    description:
      "A panel that slides in from the right edge over a scrim, as a dialog.",
    render: () => <DrawerExample />,
  },
  {
    id: "menu-trigger",
    title: "Menu trigger",
    group: "Primitives",
    description:
      "The ellipsis button that opens a row's or card's action menu.",
    render: () => <MenuTriggerExample />,
  },
  {
    id: "meter-bar",
    title: "Meter bar",
    group: "Primitives",
    description:
      "A thin horizontal meter for progress toward a cap, with an optional threshold tick.",
    render: () => <MeterBarExample />,
  },
  {
    id: "code-frame",
    title: "Code frame",
    group: "Primitives",
    description:
      "A bordered frame for code or a patch, with an optional title, diffstat, and copy button.",
    render: () => <CodeFrameExample />,
  },
  {
    id: "file-diff-row",
    title: "File diff row",
    group: "Primitives",
    description:
      "A one-line summary of a changed file: its badge, path, and diffstat.",
    render: () => <FileDiffRowExample />,
  },
  {
    id: "select-field",
    title: "Select field",
    group: "Primitives",
    description:
      "BB's vendored select wrapped with default and compact trigger sizes.",
    render: () => <SelectFieldSpecimen />,
  },
];
