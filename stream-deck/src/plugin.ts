/**
 * The BB Workstreams Stream Deck plugin: keys and coordinated Stream Deck +
 * dials that show Workstreams' Up Next, queue pulse, triage (snooze/archive),
 * and snoozed threads, and act on them directly in BB.
 */
import streamDeck from "@elgato/streamdeck";
import { execFile } from "node:child_process";
import { NextKey } from "./actions/next-key.ts";
import { QueuePulseDial } from "./actions/pulse-dial.ts";
import { SnoozedDial } from "./actions/snoozed-dial.ts";
import { ThreadKey } from "./actions/thread-key.ts";
import { ThreadTriageDial } from "./actions/triage-dial.ts";
import { UpNextDial } from "./actions/up-next-dial.ts";
import { UpNextConnection } from "./connection.ts";
import { DeckCoordinator } from "./coordinator.ts";
import { discover, type GlobalSettings } from "./discovery.ts";

const logger = streamDeck.logger.createScope("Workstreams");

const connection = new UpNextConnection({
  discover: (settings) => discover(settings),
  bringForward: (app) =>
    execFile("open", ["-a", app], (error) => {
      if (error) logger.warn(`Bringing BB forward failed: ${error.message}`);
    }),
  log: (message) => logger.warn(message),
});

const coordinator = new DeckCoordinator();

streamDeck.actions.registerAction(new ThreadKey(connection));
streamDeck.actions.registerAction(new NextKey(connection));
streamDeck.actions.registerAction(new QueuePulseDial(connection, coordinator));
streamDeck.actions.registerAction(new UpNextDial(connection, coordinator));
streamDeck.actions.registerAction(
  new ThreadTriageDial(connection, coordinator),
);
streamDeck.actions.registerAction(new SnoozedDial(connection, coordinator));
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>(({ settings }) =>
  connection.configure(settings),
);
streamDeck.system.onSystemDidWakeUp(() => connection.reconnect());

await streamDeck.connect();
connection.configure(
  await streamDeck.settings.getGlobalSettings<GlobalSettings>(),
);
