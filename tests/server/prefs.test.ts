import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODELS,
  parsePrefs,
  prefsPatchSchema,
} from "../../src/domain/prefs.ts";
import { DEFAULT_PRESENTATION_MODEL } from "../../src/domain/postTurn/prefs.ts";
import { openDatabase, setMeta } from "../../src/server/db.ts";
import { loadPresentationPrefs } from "../../src/server/postTurn/prefs.ts";
import { loadPrefs, savePrefs, seedPrefs } from "../../src/server/prefs.ts";
import { fakeWorld } from "./fake-bb.ts";
import { createTestPluginHost } from "./test-host.ts";

describe("Workstreams prefs", () => {
  it("persists vivid choices after migrating schemes without resetting overrides", async () => {
    const world = await fakeWorld();
    try {
      const db = openDatabase(world.bb);
      for (const [scheme, vivid] of [
        ["theme", false],
        ["workstreams", true],
      ] as const) {
        setMeta(
          db,
          "prefs",
          JSON.stringify({
            colors: {
              scheme,
              blocked: { kind: "custom", color: "#123456" },
              waiting: { kind: "theme", color: "warning" },
            },
            sidebar: { showRecent: false },
          }),
        );
        expect(loadPrefs(db).colors.vivid).toBe(vivid);
        savePrefs(db, { colors: { vivid: !vivid } });
        expect(loadPrefs(db)).toMatchObject({
          colors: {
            vivid: !vivid,
            blocked: { kind: "custom", color: "#123456" },
            waiting: { kind: "theme", color: "warning" },
          },
          sidebar: { showRecent: false },
        });
        savePrefs(db, { colors: { vivid } });
        expect(loadPrefs(db).colors.vivid).toBe(vivid);
      }
    } finally {
      await world.harness.lifecycle.dispose();
    }
  });
  it("defaults the new sidebar visibility preferences on", () => {
    expect(parsePrefs({}).sidebar).toMatchObject({
      showUpNext: true,
      showRecent: true,
      showSnoozed: true,
      showArchived: true,
      showPullRequests: true,
      recentLimit: 5,
      snoozedLimit: 5,
      archivedLimit: 5,
      groupSort: "alphabetical",
      timestamps: "show",
      rows: "compact",
      threadCount: "collapsed",
      needsYouCount: "collapsed",
    });
  });

  it("persists the sidebar pull requests setting and falls back cleanly on bad values", async () => {
    expect(
      parsePrefs({ sidebar: { showPullRequests: "no", showRecent: false } })
        .sidebar,
    ).toMatchObject({ showPullRequests: true, showRecent: false });
    expect(
      prefsPatchSchema.safeParse({ sidebar: { showPullRequests: "no" } })
        .success,
    ).toBe(false);
    const world = await fakeWorld();
    try {
      const db = openDatabase(world.bb);
      savePrefs(db, { sidebar: { showPullRequests: false } });
      expect(loadPrefs(db).sidebar).toMatchObject({
        showPullRequests: false,
        showArchived: true,
      });
      savePrefs(db, { sidebar: { showPullRequests: true } });
      expect(loadPrefs(db).sidebar.showPullRequests).toBe(true);
      expect(parsePrefs({}).pullRequests).toEqual({ watchByDefault: true });
      expect(
        parsePrefs({ pullRequests: { watchByDefault: "no" } }).pullRequests,
      ).toEqual({ watchByDefault: true });
      expect(
        prefsPatchSchema.safeParse({
          pullRequests: { watchByDefault: "no" },
        }).success,
      ).toBe(false);
      savePrefs(db, { pullRequests: { watchByDefault: false } });
      expect(loadPrefs(db).pullRequests.watchByDefault).toBe(false);
      savePrefs(db, { pullRequests: { watchByDefault: true } });
      expect(loadPrefs(db).pullRequests.watchByDefault).toBe(true);
      expect(parsePrefs({}).todos).toEqual({ enabled: false });
      expect(parsePrefs({ todos: { enabled: "yes" } }).todos).toEqual({
        enabled: false,
      });
      expect(
        prefsPatchSchema.safeParse({ todos: { enabled: "yes" } }).success,
      ).toBe(false);
      savePrefs(db, { todos: { enabled: true } });
      expect(loadPrefs(db).todos.enabled).toBe(true);
      savePrefs(db, { todos: { enabled: false } });
      expect(loadPrefs(db).todos.enabled).toBe(false);
    } finally {
      await world.harness.lifecycle.dispose();
    }
  });

  it("validates timestamp choices and preserves neighboring preferences", async () => {
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    for (const timestamps of ["show", "hover", "hide"] as const) {
      savePrefs(db, { sidebar: { timestamps } });
      expect(loadPrefs(db).sidebar.timestamps).toBe(timestamps);
    }
    expect(
      prefsPatchSchema.safeParse({ sidebar: { timestamps: "invalid" } })
        .success,
    ).toBe(false);
    expect(
      parsePrefs({ sidebar: { timestamps: "invalid", showRecent: false } })
        .sidebar,
    ).toMatchObject({ timestamps: "show", showRecent: false });
    await world.harness.lifecycle.dispose();
  });

  it("defaults title transitions to fade and persists each validated choice", async () => {
    expect(parsePrefs({}).threads.headingTransition).toBe("fade");
    expect(
      parsePrefs({
        threads: { headingTransition: "bad", showArchiveButton: false },
      }).threads,
    ).toMatchObject({
      headingTransition: "fade",
      showArchiveButton: false,
    });
    expect(
      prefsPatchSchema.safeParse({ threads: { headingTransition: "bad" } })
        .success,
    ).toBe(false);
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    // A stored retired choice falls back without resetting neighboring fields.
    setMeta(
      db,
      "prefs",
      JSON.stringify({
        threads: { headingTransition: "hybrid", showArchiveButton: false },
      }),
    );
    expect(loadPrefs(db).threads).toMatchObject({
      headingTransition: "fade",
      showArchiveButton: false,
    });
    expect(
      prefsPatchSchema.safeParse({ threads: { headingTransition: "hybrid" } })
        .success,
    ).toBe(false);
    for (const headingTransition of [
      "scroll",
      "morph",
      "stagger",
      "flip",
      "rack",
      "cascade",
      "fade",
    ] as const) {
      savePrefs(db, { threads: { headingTransition } });
      expect(loadPrefs(db).threads).toMatchObject({
        headingTransition,
        showArchiveButton: false,
      });
    }
    await world.harness.lifecycle.dispose();
  });

  it("defaults the thread context card on and persists validated choices", async () => {
    expect(parsePrefs({}).threads.showContextCard).toBe(true);
    expect(
      parsePrefs({
        threads: { showContextCard: "no", showArchiveButton: false },
      }).threads,
    ).toMatchObject({ showContextCard: true, showArchiveButton: false });
    expect(
      prefsPatchSchema.safeParse({ threads: { showContextCard: "no" } })
        .success,
    ).toBe(false);
    const world = await fakeWorld();
    try {
      const db = openDatabase(world.bb);
      savePrefs(db, { threads: { showContextCard: false } });
      expect(loadPrefs(db).threads.showContextCard).toBe(false);
      savePrefs(db, { threads: { showContextCard: true } });
      expect(loadPrefs(db).threads.showContextCard).toBe(true);
    } finally {
      await world.harness.lifecycle.dispose();
    }
  });

  it("defaults the scroll style to latch and persists a validated choice", async () => {
    expect(parsePrefs({}).threads.headingHandoff).toBe("latch");
    expect(
      parsePrefs({
        threads: { headingHandoff: "hybrid", showArchiveButton: false },
      }).threads,
    ).toMatchObject({ headingHandoff: "latch", showArchiveButton: false });
    expect(
      prefsPatchSchema.safeParse({ threads: { headingHandoff: "hybrid" } })
        .success,
    ).toBe(false);
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    savePrefs(db, { threads: { headingHandoff: "direct" } });
    expect(loadPrefs(db).threads.headingHandoff).toBe("direct");
    await world.harness.lifecycle.dispose();
  });

  it("keeps the heading's alignment and scroll behavior to their own validated choices", async () => {
    expect(parsePrefs({}).threads).toMatchObject({
      headingScroll: "minimize",
      headingAlign: "left",
    });
    expect(
      parsePrefs({
        threads: {
          headingScroll: "pin",
          headingAlign: "justify",
          showArchiveButton: false,
        },
      }).threads,
    ).toMatchObject({
      headingScroll: "minimize",
      headingAlign: "left",
      showArchiveButton: false,
    });
    for (const threads of [
      { headingScroll: "pin" },
      { headingAlign: "justify" },
    ]) {
      expect(prefsPatchSchema.safeParse({ threads }).success).toBe(false);
    }
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    for (const threads of [
      { headingScroll: "float" as const, headingAlign: "center" as const },
      { headingScroll: "minimize" as const, headingAlign: "left" as const },
    ]) {
      savePrefs(db, { threads });
      expect(loadPrefs(db).threads).toMatchObject(threads);
    }
    await world.harness.lifecycle.dispose();
  });

  it("ignores the retired parent link setting in stored preferences", async () => {
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    setMeta(
      db,
      "prefs",
      JSON.stringify({ threads: { showParentLink: true, autoTitle: false } }),
    );
    expect(loadPrefs(db).threads).toEqual({
      ...parsePrefs({}).threads,
      autoTitle: false,
    });
    await world.harness.lifecycle.dispose();
  });

  it("shows every title bar and row hover button unless it is turned off", async () => {
    expect(parsePrefs({}).threads).toMatchObject({
      showPinButton: true,
      showSnoozeButton: true,
      showArchiveButton: true,
      showRowPinButton: true,
      showRowSnoozeButton: true,
      showRowArchiveButton: true,
    });
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    savePrefs(db, {
      threads: {
        showPinButton: false,
        showSnoozeButton: false,
        showArchiveButton: false,
        showRowPinButton: false,
        showRowSnoozeButton: false,
        showRowArchiveButton: false,
      },
    });
    expect(loadPrefs(db).threads).toMatchObject({
      showPinButton: false,
      showSnoozeButton: false,
      showArchiveButton: false,
      showRowPinButton: false,
      showRowSnoozeButton: false,
      showRowArchiveButton: false,
      autoTitle: true,
    });
    for (const key of [
      "showPinButton",
      "showSnoozeButton",
      "showArchiveButton",
      "showRowPinButton",
      "showRowSnoozeButton",
      "showRowArchiveButton",
    ] as const) {
      expect(
        prefsPatchSchema.safeParse({ threads: { [key]: "no" } }).success,
      ).toBe(false);
    }
    await world.harness.lifecycle.dispose();
  });

  it("merges patches, clamps Recent limits, and seeds only once", async () => {
    const world = await fakeWorld();
    const db = openDatabase(world.bb);
    db.prepare("DELETE FROM ws_meta WHERE key = 'prefs'").run();
    const seeded = seedPrefs(db);
    expect(seeded.analysis.model).toEqual(DEFAULT_MODELS.thread);
    expect(
      savePrefs(db, {
        sidebar: {
          recentLimit: 100,
          snoozedLimit: 0,
          archivedLimit: 99,
          showSnoozed: false,
          showArchived: false,
        },
      }).sidebar,
    ).toMatchObject({
      recentLimit: 20,
      snoozedLimit: 1,
      archivedLimit: 20,
      showSnoozed: false,
      showArchived: false,
    });
    expect(seedPrefs(db).analysis.model).toEqual(seeded.analysis.model);
    expect(loadPrefs(db).sidebar).toMatchObject({
      recentLimit: 20,
      snoozedLimit: 1,
      archivedLimit: 20,
      showSnoozed: false,
      showArchived: false,
    });
    await world.harness.lifecycle.dispose();
  });

  it("defaults Up Next's row count, fill, unread order, recent window, advance after sending, Auto toggle visibility, and waiting handoff protection", () => {
    expect(parsePrefs({}).upNext).toEqual({
      shown: 5,
      unreadFirst: true,
      fill: true,
      freshWindow: "off",
      advanceOnSend: false,
      showAdvanceToggle: true,
      protectWaiting: true,
    });
    // Each field falls back on its own and clamps to Up Next's range.
    expect(
      parsePrefs({
        upNext: {
          shown: 99,
          unreadFirst: false,
          freshWindow: "2h",
          advanceOnSend: "yes",
          showAdvanceToggle: "no",
          protectWaiting: "maybe",
        },
      }).upNext,
    ).toEqual({
      shown: 10,
      unreadFirst: false,
      fill: true,
      freshWindow: "off",
      advanceOnSend: false,
      showAdvanceToggle: true,
      protectWaiting: true,
    });
    expect(parsePrefs({ upNext: { shown: 0 } }).upNext.shown).toBe(1);
    expect(
      prefsPatchSchema.safeParse({ upNext: { freshWindow: "2h" } }).success,
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ upNext: { advanceOnSend: "yes" } }).success,
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ upNext: { showAdvanceToggle: "no" } })
        .success,
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({
        upNext: {
          shown: 4,
          unreadFirst: false,
          freshWindow: "6h",
          advanceOnSend: true,
          showAdvanceToggle: false,
        },
      }).success,
    ).toBe(true);
  });

  it("records by default, shows the debug UI only when asked, and carries the old switch over", () => {
    expect(parsePrefs({}).advanced).toMatchObject({
      debugRecord: true,
      debugUi: false,
    });
    // Debug mode used to record and show the UI together; its value now shows
    // the UI, leaving recording on.
    expect(parsePrefs({ advanced: { debug: true } }).advanced).toMatchObject({
      debugRecord: true,
      debugUi: true,
    });
    expect(parsePrefs({ advanced: { debug: false } }).advanced).toMatchObject({
      debugRecord: true,
      debugUi: false,
    });
    // A saved pair wins over the retired switch.
    expect(
      parsePrefs({ advanced: { debug: true, debugUi: false } }).advanced,
    ).toMatchObject({ debugUi: false });
    expect(
      prefsPatchSchema.safeParse({ advanced: { debug: true } }).success,
    ).toBe(false);
  });

  it("carries over legacy per-call model settings to the unified thread and organize models", () => {
    const customThread = {
      kind: "gateway" as const,
      model: "openai/custom-fast",
    };
    const customOrganize = {
      kind: "gateway" as const,
      model: "openai/custom-org",
    };
    const customCategory = {
      kind: "gateway" as const,
      model: "anthropic/custom-cat",
    };

    expect(
      parsePrefs({ analysis: { newThreadModel: customThread } }).analysis.model,
    ).toEqual(customThread);
    expect(
      parsePrefs({
        analysis: {
          newThreadModel: { kind: "gateway", model: "openai/older" },
          turnEndModel: customThread,
        },
      }).analysis.model,
    ).toEqual(customThread);
    expect(
      parsePrefs({ organize: { suggestionModel: customOrganize } }).organize
        .model,
    ).toEqual(customOrganize);
    expect(
      parsePrefs({ organize: { categoryModel: customCategory } }).organize
        .model,
    ).toEqual(customCategory);
    expect(
      parsePrefs({
        organize: {
          model: customOrganize,
          suggestionModel: { kind: "gateway", model: "openai/old" },
        },
      }).organize.model,
    ).toEqual(customOrganize);
    expect(parsePrefs({}).organize.model).toEqual(DEFAULT_MODELS.organize);
  });

  it("starts the analysis model at its default when only retired keys exist", () => {
    expect(
      parsePrefs({
        analysis: {
          quickModel: { kind: "gateway", model: "openai/old" },
          fullModel: { kind: "gateway", model: "openai/old" },
        },
      }).analysis,
    ).toEqual({
      model: DEFAULT_MODELS.thread,
    });
  });

  it("migrates the legacy suggestion model default without overwriting custom picks", async () => {
    const runUpgrade = async (saved: object) => {
      const host = createTestPluginHost({ pluginId: "prefs-suggestion-mig" });
      try {
        const migrate = host.bb.storage.migrate.bind(host.bb.storage);
        const spy = vi
          .spyOn(host.bb.storage, "migrate")
          .mockImplementation((db, migrations) => {
            const boundary = migrations.findIndex((sql) =>
              sql.includes('"openai/gpt-6.1-sol"'),
            );
            expect(boundary).toBeGreaterThan(0);
            return migrate(db, migrations.slice(0, boundary));
          });
        const db = openDatabase(host.bb);
        setMeta(db, "prefs", JSON.stringify(saved));
        spy.mockRestore();
        openDatabase(host.bb);
        return loadPrefs(db).organize.model;
      } finally {
        await host.harness.lifecycle.dispose();
      }
    };

    expect(
      await runUpgrade({
        organize: {
          suggestionModel: {
            kind: "gateway",
            model: "anthropic/claude-sonnet-5.5",
            reasoningLevel: "medium",
          },
        },
      }),
    ).toEqual({
      kind: "gateway",
      model: "openai/gpt-6.2-sol",
      reasoningLevel: "medium",
    });

    const customHigh = {
      kind: "gateway",
      model: "anthropic/claude-sonnet-5.5",
      reasoningLevel: "high",
    };
    expect(
      await runUpgrade({ organize: { suggestionModel: customHigh } }),
    ).toEqual(customHigh);

    const customTier = {
      kind: "gateway",
      model: "anthropic/claude-sonnet-5.5",
      reasoningLevel: "medium",
      serviceTier: "priority",
    };
    expect(
      await runUpgrade({ organize: { suggestionModel: customTier } }),
    ).toEqual(customTier);
  });

  it("migrates exact gpt-6.1-sol gateway defaults to gpt-6.2-sol without overwriting custom picks", async () => {
    const runUpgrade = async (saved: object) => {
      const host = createTestPluginHost({ pluginId: "prefs-sol-62-mig" });
      try {
        const migrate = host.bb.storage.migrate.bind(host.bb.storage);
        const spy = vi
          .spyOn(host.bb.storage, "migrate")
          .mockImplementation((db, migrations) => {
            const boundary = migrations.findIndex((sql) =>
              sql.includes('"openai/gpt-6.2-sol"'),
            );
            expect(boundary).toBeGreaterThan(0);
            return migrate(db, migrations.slice(0, boundary));
          });
        const db = openDatabase(host.bb);
        setMeta(db, "prefs", JSON.stringify(saved));
        spy.mockRestore();
        openDatabase(host.bb);
        return loadPrefs(db);
      } finally {
        await host.harness.lifecycle.dispose();
      }
    };

    const upgraded = await runUpgrade({
      analysis: {
        newThreadModel: {
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "none",
        },
        turnEndModel: {
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "none",
        },
      },
      organize: {
        suggestionModel: {
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "medium",
        },
      },
    });
    expect(upgraded.analysis.model).toEqual(DEFAULT_MODELS.thread);
    expect(upgraded.organize.model).toEqual(DEFAULT_MODELS.organize);

    const custom = {
      analysis: {
        turnEndModel: {
          kind: "gateway",
          model: "openai/gpt-6.1-sol",
          reasoningLevel: "none",
          serviceTier: "fast",
        },
      },
      organize: {
        suggestionModel: {
          kind: "provider",
          providerId: "pi",
          model: "vercel-ai-gateway/openai/gpt-6.1-sol",
          reasoningLevel: "medium",
        },
      },
    };
    const preserved = await runUpgrade(custom);
    expect(preserved.analysis.model).toEqual(custom.analysis.turnEndModel);
    expect(preserved.organize.model).toEqual(custom.organize.suggestionModel);
  });

  it("migrates the previous Enhanced responses default to gpt-6-luna without overwriting custom picks", async () => {
    const runUpgrade = async (saved: object) => {
      const host = createTestPluginHost({ pluginId: "prefs-presentation-mig" });
      try {
        const migrate = host.bb.storage.migrate.bind(host.bb.storage);
        const spy = vi
          .spyOn(host.bb.storage, "migrate")
          .mockImplementation((db, migrations) => {
            const boundary = migrations.findIndex((sql) =>
              sql.includes('"openai/gpt-6-luna"'),
            );
            expect(boundary).toBeGreaterThan(0);
            return migrate(db, migrations.slice(0, boundary));
          });
        const db = openDatabase(host.bb);
        setMeta(db, "presentationPrefs", JSON.stringify(saved));
        spy.mockRestore();
        openDatabase(host.bb);
        return loadPresentationPrefs(db);
      } finally {
        await host.harness.lifecycle.dispose();
      }
    };

    const upgraded = await runUpgrade({
      enabled: true,
      model: { kind: "gateway", model: "anthropic/claude-sonnet-5.5" },
    });
    expect(upgraded).toEqual({
      enabled: true,
      mode: "presenter",
      model: DEFAULT_PRESENTATION_MODEL,
    });

    const customModel = {
      enabled: true,
      model: { kind: "gateway", model: "openai/gpt-6.1-terra" },
    };
    expect(await runUpgrade(customModel)).toEqual({
      ...customModel,
      mode: "presenter",
    });

    const customTier = {
      enabled: true,
      model: {
        kind: "gateway",
        model: "anthropic/claude-sonnet-5.5",
        serviceTier: "fast",
      },
    };
    expect(await runUpgrade(customTier)).toEqual({
      ...customTier,
      mode: "presenter",
    });
  });
});
