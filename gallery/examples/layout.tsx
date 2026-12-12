import { Button } from "../../components/ui/button";
import {
  AutoGrid,
  Cluster,
  KeyValueList,
  MarkRow,
  Section as LayoutSection,
  Split,
  Stack,
  Surface,
  SurfaceBody,
  SurfaceFooter,
  SurfaceHeader,
} from "../../src/app/layout/index.ts";
import { Section, Stage } from "../ExampleFrame";
import type { GalleryExample } from "../examples";

const SPACE_TOKENS = [
  { token: "--ws-space-0-5", size: "2px", role: "--ws-gap-micro" },
  { token: "--ws-space-1", size: "4px", role: "inline micro" },
  { token: "--ws-space-1-5", size: "6px", role: "--ws-gap-tight" },
  {
    token: "--ws-space-2",
    size: "8px",
    role: "--ws-gap-element, --ws-pad-compact-y",
  },
  { token: "--ws-space-2-5", size: "10px", role: "--ws-track-mark-gap" },
  {
    token: "--ws-space-3",
    size: "12px",
    role: "--ws-gap-block, --ws-pad-card-y",
  },
  {
    token: "--ws-space-4",
    size: "16px",
    role: "--ws-gap-group, --ws-pad-card-x",
  },
  {
    token: "--ws-space-5",
    size: "20px",
    role: "--ws-gap-module, --ws-pad-page-x",
  },
  {
    token: "--ws-space-6",
    size: "24px",
    role: "--ws-gap-section, --ws-pad-page-top",
  },
  { token: "--ws-space-8", size: "32px", role: "--ws-pad-page-x-wide" },
  { token: "--ws-space-12", size: "48px", role: "--ws-pad-page-bottom" },
] as const;

const layoutSource = `import { AutoGrid, Cluster, Split, Stack, Surface, SurfaceBody, SurfaceFooter, SurfaceHeader } from "../src/app/layout/index.ts";

<Surface>
  <SurfaceHeader>Review finding</SurfaceHeader>
  <SurfaceBody>
    <Split ratio="60-40" stackAt="medium">
      <Code />
      <Stack gap="tight">
        <p>Include the workstream scope in the cache key.</p>
        <AutoGrid minWidth="compact" gap="element">…</AutoGrid>
      </Stack>
    </Split>
  </SurfaceBody>
  <SurfaceFooter>
    <Cluster gap="tight">
      <Button size="sm" variant="outline">Skip</Button>
      <Button size="sm">Approve</Button>
    </Cluster>
  </SurfaceFooter>
</Surface>`;

function SurfaceSpecimen() {
  return (
    <Surface>
      <SurfaceHeader>
        <span className="ws-t-body font-medium">Review finding</span>
        <span className="ws-t-label text-muted-foreground">
          Pull request #412
        </span>
      </SurfaceHeader>
      <SurfaceBody>
        <Split ratio="60-40" stackAt="medium">
          <div className="rounded-md bg-surface-recessed p-3 font-mono text-xs">
            return this.cache.get(`${"{scope}"}:${"{id}"}`);
          </div>
          <Stack gap="tight">
            <p className="ws-t-detail m-0">
              Include the workstream scope in the cache key so reloaded threads
              do not collide.
            </p>
            <AutoGrid minWidth="compact" gap="element">
              <span className="ws-t-label text-muted-foreground">
                Scope key
              </span>
              <span className="ws-t-label text-muted-foreground">
                Unit test added
              </span>
            </AutoGrid>
          </Stack>
        </Split>
      </SurfaceBody>
      <SurfaceFooter>
        <span className="ws-t-label text-muted-foreground">
          Ready to submit
        </span>
        <Cluster gap="tight">
          <Button size="sm" variant="outline">
            Skip
          </Button>
          <Button size="sm">Approve</Button>
        </Cluster>
      </SurfaceFooter>
    </Surface>
  );
}

function RowsSpecimen() {
  return (
    <Stack gap="group">
      <LayoutSection title="Findings" spacing="module">
        <Stack gap="micro">
          <MarkRow
            mark={
              <span className="font-semibold text-(--ws-complete-text)">✓</span>
            }
            trailing={
              <span className="ws-t-label text-muted-foreground">Task</span>
            }
            interactive
          >
            <Stack gap="micro">
              <span className="ws-t-body font-medium">
                Shared 16px leading track across enhanced responses and checks
              </span>
              <span className="ws-t-detail text-muted-foreground">
                Steps to 18px automatically on coarse-pointer phone views
              </span>
            </Stack>
          </MarkRow>
        </Stack>
      </LayoutSection>
      <LayoutSection title="Metadata" spacing="module" divided>
        <KeyValueList
          className="ws-t-detail"
          items={[
            { label: "Branch", value: "tomdale/layout-system" },
            {
              label: "Breakpoints",
              value: "Compact (< 24rem), Medium (24–44rem), Wide (44rem+)",
            },
          ]}
        />
      </LayoutSection>
    </Stack>
  );
}

function LayoutShowcase() {
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Surface, Split, and AutoGrid"
          sources={["src/app/layout/index.ts", "src/app/styles.css"]}
          source={layoutSource}
        >
          <div className="w-full max-w-[640px]">
            <SurfaceSpecimen />
          </div>
        </Stage>
      </div>

      <Section
        title="Space scale"
        description="Every gap and padding steps along a 4px scale; semantic names map onto it."
      >
        <Stage sources={["src/app/theme/tokens.css"]}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-0 border-collapse text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="pb-2 pr-4 font-medium">
                    Token
                  </th>
                  <th scope="col" className="pb-2 pr-4 font-medium">
                    Size
                  </th>
                  <th scope="col" className="pb-2 pr-4 font-medium">
                    Visual
                  </th>
                  <th scope="col" className="pb-2 font-medium">
                    Semantic role
                  </th>
                </tr>
              </thead>
              <tbody>
                {SPACE_TOKENS.map((item) => (
                  <tr key={item.token} className="border-t border-border">
                    <td className="break-all py-2 pr-4 font-mono">
                      {item.token}
                    </td>
                    <td className="py-2 pr-4 font-mono tabular-nums text-muted-foreground">
                      {item.size}
                    </td>
                    <td className="py-2 pr-4">
                      <span className="sr-only">{item.size}</span>
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 rounded-xs bg-(--ws-info)"
                        style={{ width: `var(${item.token})` }}
                      />
                    </td>
                    <td className="break-all py-2 font-mono text-muted-foreground">
                      {item.role}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Stage>
      </Section>

      <Section
        title="Rows and metadata"
        description="MarkRow aligns a mark and trailing label with the first line of its text; KeyValueList pairs labels and values."
      >
        <Stage align="center">
          {/* An interactive MarkRow's hover fill bleeds 8px past its text. */}
          <div className="w-full max-w-[560px] px-2">
            <RowsSpecimen />
          </div>
        </Stage>
      </Section>
    </>
  );
}

export const layoutExample: GalleryExample = {
  id: "layout-system",
  title: "Layout and spacing",
  group: "Foundations",
  description:
    "The 4px spacing scale, three container breakpoints, concentric radii, and shared layout primitives.",
  render: () => <LayoutShowcase />,
};
