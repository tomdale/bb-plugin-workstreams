import type { CSSProperties, ReactNode } from "react";
import { CountPill } from "../../src/app/primitives/CountPill";
import { KeyChip } from "../../src/app/primitives/KeyChip";
import { SectionHeading } from "../../src/app/primitives/SectionHeading";
import { StatusDot } from "../../src/app/primitives/StatusDot";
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
 * A primitive's page: a lead stage holding its default form, then one section
 * per variant. Each specimen is a labeled group, so a variant can be found by
 * its name.
 */
function PrimitivePage({
  file,
  source,
  lead,
  sections,
}: {
  file: string;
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
          sources={[`${PRIMITIVES}${file}`]}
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
<CountPill size="roomy">2</CountPill>`}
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
<KeyChip inline>j</KeyChip>`}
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
</SectionHeading>`}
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
    description: "The Needs you count on group headers.",
    render: () => <CountPillExample />,
  },
  {
    id: "key-chip",
    title: "Key chip",
    group: "Primitives",
    description: "An outlined key for a shortcut.",
    render: () => <KeyChipExample />,
  },
  {
    id: "section-heading",
    title: "Section heading",
    group: "Primitives",
    description: "The small heading over a page section.",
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
];
