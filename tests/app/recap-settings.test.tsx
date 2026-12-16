// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PREFS = { required: true, layout: "full" };

async function mount({
  prefs = PREFS,
}: { prefs?: Record<string, unknown> } = {}) {
  const { RecapSettings } =
    await import("../../src/app/recap/RecapSettings.tsx");
  const section = { component: RecapSettings };
  return renderSlot(
    section,
    {},
    {
      rpc: {
        recapPrefs: () => ({ prefs }),
        setRecapPrefs: (input: unknown) => ({
          prefs: { ...prefs, ...(input as { patch: object }).patch },
        }),
      },
    },
  );
}

it("saves a layout pick immediately", async () => {
  const slot = await mount();
  fireEvent.click(await slot.findByRole("radio", { name: /Compact/ }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.find((c) => c.method === "setRecapPrefs")?.input,
    ).toEqual({ patch: { layout: "minimal" } }),
  );
});

it("keeps each hidden layout radio inside its positioned label", async () => {
  // An unpositioned label leaves the radio's containing block outside the
  // settings scroller, and focusing it scrolls BB's page frame out of view.
  const slot = await mount();
  const radios = await slot.findAllByRole("radio");
  expect(radios.length).toBeGreaterThan(0);
  for (const radio of radios)
    expect(radio.closest("label")?.className).toMatch(/(^|\s)relative(\s|$)/);
});

it("toggles the recap tool off, shows the off description, and hides the layout preview", async () => {
  const slot = await mount();
  expect(
    await slot.findByRole("region", { name: "Recap preview" }),
  ).toBeTruthy();
  fireEvent.click(
    await slot.findByRole("switch", { name: "End turns with a recap" }),
  );
  expect(await slot.findByText(/don't get the recap tool/)).toBeTruthy();
  expect(slot.queryByRole("region", { name: "Recap preview" })).toBeNull();
  expect(slot.queryByRole("radiogroup", { name: "Layout" })).toBeNull();
});

it("does not tick the waiting example while its slide is hidden", async () => {
  const interval = vi.spyOn(globalThis, "setInterval");
  const slot = await mount();
  await slot.findByRole("region", { name: "Recap preview" });
  const countdowns = () =>
    interval.mock.calls.filter(([, delay]) => delay === 1_000);
  expect(countdowns()).toEqual([]);
  fireEvent.click(slot.getByRole("button", { name: "Next example" }));
  expect(countdowns()).toEqual([]);
  fireEvent.click(slot.getByRole("button", { name: "Next example" }));
  await slot.findByLabelText("Status check countdown");
  expect(countdowns()).toHaveLength(1);
});

it("previews the recap card in each state and the chosen layout", async () => {
  const slot = await mount();
  const carousel = await slot.findByRole("region", { name: "Recap preview" });
  const visible = () =>
    Array.from(carousel.querySelectorAll('[aria-roledescription="slide"]'))
      .filter((s) => !s.hasAttribute("aria-hidden"))
      .map((s) => s.textContent);
  expect(visible()).toHaveLength(1);
  expect(visible()[0]).toMatch(/Complete.*Added dark mode/);
  fireEvent.click(slot.getByRole("button", { name: "Next example" }));
  expect(visible()[0]).toMatch(/Ready for review.*Added dark mode/);
  expect(visible()[0]).toContain("Open Settings → Appearance and choose Dark");
  expect(carousel.querySelectorAll('ul[aria-label="Links"]')).toHaveLength(0);
  fireEvent.click(slot.getByRole("button", { name: "Next example" }));
  expect(visible()[0]).toMatch(/Waiting/);
  expect(visible()[0]).not.toContain("Nothing needed");
  fireEvent.click(slot.getByRole("button", { name: "Next example" }));
  expect(visible()[0]).toMatch(/Complete/);

  fireEvent.click(slot.getByRole("radio", { name: /Compact/ }));
  // Compact keeps the task title alongside its countdown.
  fireEvent.click(slot.getByRole("button", { name: "Previous example" }));
  await waitFor(() =>
    expect(visible()[0]).not.toMatch(/Theme behavior agreed/),
  );
  expect(visible()[0]).toMatch(/Waiting.*theme toggle.*2:00/);
  expect(visible()[0]).not.toContain("Adding dark mode");
});

it("turns Enhanced responses on once its stored setting has loaded", async () => {
  const { RecapSettings } =
    await import("../../src/app/recap/RecapSettings.tsx");
  let presentation = {
    mode: "presenter",
    enabled: false,
    model: {
      kind: "gateway",
      model: "anthropic/claude-sonnet-5.5",
      reasoningLevel: "medium",
    },
  };
  const slot = renderSlot(
    { component: RecapSettings },
    {},
    {
      rpc: {
        recapPrefs: () => ({ prefs: PREFS }),
        presentationPrefs: () => ({ prefs: presentation }),
        setPresentationPrefs: (input: unknown) => ({
          prefs: (presentation = {
            ...presentation,
            ...(input as { patch: object }).patch,
          }),
        }),
      } as never,
    },
  );
  expect(
    await slot.findByText(
      "Experimental. Off: responses appear as the agent wrote them.",
    ),
  ).toBeTruthy();
  fireEvent.click(slot.getByRole("switch", { name: "Enhanced responses" }));
  await waitFor(() =>
    expect(
      slot.inspection.rpcCalls.find((c) => c.method === "setPresentationPrefs")
        ?.input,
    ).toEqual({ patch: { enabled: true } }),
  );
  expect(
    await slot.findByText(/rebuilds the final response as a document below it/),
  ).toBeTruthy();
  fireEvent.click(slot.getByRole("radio", { name: "Thread agent" }));
  expect(await slot.findByText(/without a second model/)).toBeTruthy();
  expect(slot.queryByText("Presenter model")).toBeNull();
  fireEvent.click(slot.getByRole("switch", { name: "Enhanced responses" }));
  await waitFor(() =>
    expect(
      slot.queryByRole("radiogroup", { name: "Response author" }),
    ).toBeNull(),
  );
  fireEvent.click(slot.getByRole("switch", { name: "Enhanced responses" }));
  expect(
    await slot.findByRole("radio", { name: "Thread agent", checked: true }),
  ).toBeTruthy();
  fireEvent.click(slot.getByRole("radio", { name: "Presenter" }));
  expect(await slot.findByText("Presenter model")).toBeTruthy();
  expect(presentation.model.model).toBe("anthropic/claude-sonnet-5.5");
});
