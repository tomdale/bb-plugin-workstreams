/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AutoGrid,
  Cluster,
  KeyValueList,
  KeyValueRow,
  MarkRow,
  PageFrame,
  Section,
  Split,
  Stack,
  Surface,
  SurfaceBody,
  SurfaceFooter,
  SurfaceHeader,
} from "../../src/app/layout/index.ts";

afterEach(cleanup);

describe("Workstreams layout primitives", () => {
  it("renders Stack and Cluster with semantic spacing data attributes", () => {
    const { container } = render(
      <Stack gap="module" as="article">
        <Cluster gap="tight" align="baseline" justify="between" wrap={false}>
          <span>Left</span>
          <span>Right</span>
        </Cluster>
      </Stack>,
    );

    const stack = container.querySelector("article[data-ws-stack]");
    expect(stack).not.toBeNull();
    expect(stack?.getAttribute("data-gap")).toBe("module");
    expect(stack?.className).toContain("ws-stack");

    const cluster = container.querySelector("[data-ws-cluster]");
    expect(cluster?.getAttribute("data-gap")).toBe("tight");
    expect(cluster?.getAttribute("data-align")).toBe("baseline");
    expect(cluster?.getAttribute("data-justify")).toBe("between");
    expect(cluster?.getAttribute("data-wrap")).toBe("nowrap");
  });

  it("renders Section with asymmetric spacing, optional divider, title, description, and action", () => {
    const { container } = render(
      <Section
        title="Checks"
        description="Automated verification commands"
        action={<button type="button">Run</button>}
        spacing="module"
        divided
      >
        <p>All clear</p>
      </Section>,
    );

    const section = container.querySelector("section[data-ws-section]");
    expect(section?.getAttribute("data-spacing")).toBe("module");
    expect(section?.getAttribute("data-divided")).toBe("true");
    expect(screen.getByText("Checks")).not.toBeNull();
    expect(screen.getByText("Automated verification commands")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Run" })).not.toBeNull();
  });

  it("renders Surface with tones, padding, and structured header/body/footer bands", () => {
    const { container } = render(
      <Surface tone="recessed">
        <SurfaceHeader padding="compact">
          <span>Header</span>
        </SurfaceHeader>
        <SurfaceBody padding="compact">
          <span>Body</span>
        </SurfaceBody>
        <SurfaceFooter>
          <span>Footer</span>
        </SurfaceFooter>
      </Surface>,
    );

    const surface = container.querySelector("[data-ws-surface]");
    expect(surface?.getAttribute("data-tone")).toBe("recessed");
    expect(surface?.getAttribute("data-padding")).toBeNull();
    expect(
      surface
        ?.querySelector("[data-ws-surface-header]")
        ?.getAttribute("data-padding"),
    ).toBe("compact");
    expect(
      surface
        ?.querySelector("[data-ws-surface-body]")
        ?.getAttribute("data-padding"),
    ).toBe("compact");
    expect(surface?.querySelector("[data-ws-surface-footer]")).not.toBeNull();
  });

  it("renders MarkRow with leading mark, optional trailing column, interactive flag, and button type", () => {
    const { container } = render(
      <MarkRow
        as="button"
        mark={<span>✓</span>}
        trailing={<span>4.2s</span>}
        interactive
      >
        <span>Typecheck passed</span>
      </MarkRow>,
    );

    const row = container.querySelector("button[data-ws-mark-row]");
    expect(row).not.toBeNull();
    expect(row?.getAttribute("type")).toBe("button");
    expect(row?.getAttribute("data-trailing")).toBe("true");
    expect(row?.getAttribute("data-interactive")).toBe("true");
    expect(row?.querySelector(".ws-mark-row-mark")?.textContent).toBe("✓");
    expect(row?.querySelector(".ws-mark-row-body")?.textContent).toBe(
      "Typecheck passed",
    );
    expect(row?.querySelector(".ws-mark-row-trailing")?.textContent).toBe(
      "4.2s",
    );
  });

  it("renders KeyValueList from items or KeyValueRow children inside a container wrapper", () => {
    const { container } = render(
      <>
        <KeyValueList
          labelWidth="compact"
          labelAlign="end"
          items={[
            { label: "Branch", value: "tomdale/layout-system" },
            { label: "Status", value: "Ready" },
          ]}
        />
        <KeyValueList divided={false}>
          <KeyValueRow label="Owner">Workstreams</KeyValueRow>
        </KeyValueList>
      </>,
    );

    const lists = container.querySelectorAll("dl[data-ws-kv]");
    expect(lists).toHaveLength(2);
    expect(lists[0]?.getAttribute("data-divided")).toBe("true");
    expect(lists[0]?.getAttribute("data-label-width")).toBe("compact");
    expect(lists[0]?.getAttribute("data-label-align")).toBe("end");
    expect(lists[0]?.closest(".ws-layout-container")).not.toBeNull();
    expect(lists[0]?.querySelectorAll("[data-ws-kv-row]")).toHaveLength(2);
    expect(lists[1]?.getAttribute("data-divided")).toBeNull();
    expect(lists[1]?.getAttribute("data-label-align")).toBeNull();
  });

  it("renders Split, AutoGrid, and PageFrame with expected container and width contracts", () => {
    const { container } = render(
      <PageFrame width="wide" innerClassName="@container/test">
        <Split ratio="60-40" stackAt="wide" gap="module">
          <div>Left</div>
          <div>Right</div>
        </Split>
        <AutoGrid minWidth="compact" gap="element">
          <div>One</div>
          <div>Two</div>
        </AutoGrid>
      </PageFrame>,
    );

    const frame = container.querySelector("[data-ws-page-frame]");
    const inner = container.querySelector("[data-ws-page-inner]");
    expect(frame?.className).toContain("ws-page-scroll");
    expect(inner?.getAttribute("data-width")).toBe("wide");
    expect(inner?.className).toContain("@container/test");

    const split = container.querySelector("[data-ws-split]");
    expect(split?.getAttribute("data-ratio")).toBe("60-40");
    expect(split?.getAttribute("data-stack")).toBe("wide");
    expect(split?.getAttribute("data-gap")).toBe("module");
    expect(split?.closest(".ws-layout-container")).not.toBeNull();

    const grid = container.querySelector<HTMLElement>("[data-ws-autogrid]");
    expect(grid?.getAttribute("data-gap")).toBe("element");
    expect(grid?.style.getPropertyValue("--ws-grid-min")).toBe("10rem");
  });
});
