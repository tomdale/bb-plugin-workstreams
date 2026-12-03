import { randomUUID } from "node:crypto";
import { choiceRequests, requestKey } from "./requests.ts";
import { z } from "zod";
import {
  applyCategoryFit,
  mostlySingletons,
  type CategoryFit,
  type CategoryFitInput,
  categoryAction,
  categoryGenerationSchema,
  categoryCollectionKey,
  pruneCategories,
  type CategoryCollection,
  type CategoryDecision,
  type CategoryGeneration,
  type CategoryInput,
} from "../domain/categories.ts";
import { getMeta, setMeta, type Database } from "./db.ts";
import { SpendCapError } from "./spendGuard.ts";

const KEY = "workstream_categories";
const recordSchema = z.object({
  generation: categoryGenerationSchema.nullable(),
  attempted: z.string(),
  attemptId: z.string(),
  status: z.enum(["pending", "settled"]),
  work: z.record(z.string(), z.object({ basis: z.string(), key: z.string() })),
  /**
   * Each thread's work key when the current arrangement was last settled, so a
   * later change can tell which threads arrived or changed. Absent before an
   * arrangement settles with it, which asks for a whole new one.
   */
  arranged: z.record(z.string(), z.string()).optional(),
  error: z.string().nullable(),
});
type Record = z.infer<typeof recordSchema>;

/*
 * Category state belongs to the current collection, not its thread records.
 * Reconciliation serializes calls, checks their evidence again before applying,
 * and persists attempts so unrelated events and restarts do not repeat them.
 *
 * Collections are derived once per reconcile and again only after a
 * classification call, the one await during which they can change. Every
 * decision is a function of the collections and the stored records, which
 * only this class writes, so a reconcile whose collections equal those the
 * last drain settled has nothing to do.
 *
 * A call a spend cap refused (`SpendCapError`) is no failed attempt: the
 * record stays `pending`, which the next reconcile takes up again, nothing is
 * logged or rearranged, and the collections are not counted as settled.
 */
export class Categories {
  private pending = false;
  /** The collections, serialized, that the last drain left nothing due for. */
  private settled: string | null = null;
  private running: Promise<void> | null = null;
  /** A spend cap refused a call in the current round of `drain`. */
  private refused = false;
  private controller = new AbortController();
  private requests = new Map<
    string,
    { basis: string; key: string; text: string }
  >();

  constructor(
    private readonly deps: {
      db: Database;
      /** Only leaf workstreams, with their visible unsnoozed threads. */
      collections: () => CategoryCollection[];
      classify: (
        input: CategoryInput,
        signal: AbortSignal,
      ) => Promise<CategoryDecision>;
      /** Whether changed threads fit the current categories (see `update`). */
      fit: (
        input: CategoryFitInput,
        signal: AbortSignal,
      ) => Promise<CategoryFit>;
      changed: (workstreamId: string, reason: string) => void;
      log: (message: string) => void;
    },
  ) {}

  private read(): Map<string, Record> {
    const raw = getMeta(this.deps.db, KEY);
    if (!raw) return new Map();
    try {
      const object = JSON.parse(raw) as { [key: string]: unknown };
      const records = new Map<string, Record>();
      for (const [id, value] of Object.entries(object)) {
        const parsed = recordSchema.safeParse(value);
        if (parsed.success) records.set(id, parsed.data);
      }
      return records;
    } catch {
      return new Map();
    }
  }

  private save(records: Map<string, Record>) {
    setMeta(this.deps.db, KEY, JSON.stringify(Object.fromEntries(records)));
  }

  private commit(
    records: Map<string, Record>,
    workstreamId: string,
    reason: string,
  ) {
    this.deps.db.transaction(() => {
      this.save(records);
      this.deps.changed(workstreamId, reason);
    })();
  }

  generations(): { [workstreamId: string]: CategoryGeneration } {
    return Object.fromEntries(
      [...this.read()].flatMap(([workstreamId, record]) =>
        record.generation ? [[workstreamId, record.generation]] : [],
      ),
    );
  }

  dispose() {
    this.controller.abort();
    this.requests.clear();
  }

  /** Dispatch precedes prompt-history persistence; retain only the in-flight text. */
  pendingRequest(threadId: string, basis: string): string | undefined {
    const request = this.requests.get(threadId);
    return request?.basis === basis ? request.text : undefined;
  }

  async requestChanged(threadId: string, text: string): Promise<void> {
    if (this.controller.signal.aborted) return;
    const request = choiceRequests([text])[0];
    if (!request) return;
    const collections = this.deps.collections();
    const collection = collections.find((item) =>
      item.threads.some((thread) => thread.id === threadId),
    );
    if (!collection) return;
    const records = this.read();
    const previous = records.get(collection.workstreamId);
    if (
      categoryAction(
        previous?.generation ?? null,
        collection.threads.length,
      ) !== "classify"
    )
      return;
    const basis = collection.threads.find(
      (thread) => thread.id === threadId,
    )!.workKey;
    const key = requestKey(request);
    if (
      previous?.work[threadId]?.basis === basis &&
      previous.work[threadId]?.key === key
    )
      return;
    this.requests.set(threadId, { basis, key, text: request });
    records.set(collection.workstreamId, {
      generation: previous?.generation ?? null,
      attempted: "",
      attemptId: randomUUID(),
      status: "settled",
      error: null,
      work: { ...previous?.work, [threadId]: { basis, key } },
      // The work the arrangement settled from still tells this request's
      // thread apart as changed.
      arranged: previous?.arranged,
    });
    this.save(records);
    this.settled = null;
    return this.reconcileWith(collections);
  }

  private key(collection: CategoryCollection, record?: Record): string {
    return categoryCollectionKey({
      ...collection,
      threads: collection.threads.map((thread) => ({
        ...thread,
        workKey:
          record?.work[thread.id]?.basis === thread.workKey
            ? record.work[thread.id]!.key
            : thread.workKey,
      })),
    });
  }

  async reconcile(retryFailed = false): Promise<void> {
    if (this.controller.signal.aborted) return;
    const collections = this.deps.collections();
    if (
      !retryFailed &&
      !this.running &&
      this.settled === JSON.stringify(collections)
    )
      return;
    return this.reconcileWith(collections, retryFailed);
  }

  private reconcileWith(
    collections: CategoryCollection[],
    retryFailed = false,
  ): Promise<void> {
    this.synchronizeDepartures(collections);
    if (retryFailed) {
      const records = this.read();
      for (const [id, record] of records)
        if (record.error)
          records.set(id, { ...record, attempted: "", error: null });
      this.save(records);
    }
    this.pending = true;
    if (this.running) return this.running;
    this.running = this.drain(collections).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private synchronizeDepartures(current: readonly CategoryCollection[]) {
    const records = this.read();
    const collections = new Map(
      current.map((collection) => [collection.workstreamId, collection]),
    );
    for (const [id, record] of records) {
      const collection = collections.get(id);
      if (!collection || collection.threads.length <= 3) {
        records.delete(id);
        if (record.generation)
          this.commit(
            records,
            id,
            "Discarded categories for a collection that ended.",
          );
        else this.save(records);
      } else {
        const threadsById = new Map(
          collection.threads.map((thread) => [thread.id, thread]),
        );
        let arranged = record.arranged;
        const work: Record["work"] = {};
        for (const [threadId, event] of Object.entries(record.work)) {
          const thread = threadsById.get(threadId);
          if (thread?.workKey === event.basis) {
            work[threadId] = event;
            continue;
          }
          // When analysis finishes with the exact request we already settled at
          // dispatch, advance `arranged` to the analyzed workKey so `update`
          // settles without repeating the same fit and classification calls.
          if (
            thread &&
            arranged?.[threadId] === event.key &&
            thread.latestRequestKey === event.key
          )
            arranged = { ...arranged, [threadId]: thread.workKey };
        }
        const pruned = record.generation
          ? pruneCategories(record.generation, collection.threads)
          : null;
        records.set(id, { ...record, work, arranged, generation: pruned });
        if (JSON.stringify(pruned) !== JSON.stringify(record.generation)) {
          records.set(id, {
            ...record,
            work,
            arranged,
            generation: pruned,
            attempted: "",
            attemptId: randomUUID(),
            status: "settled",
          });
          this.commit(records, id, "Removed threads that left the collection.");
        } else if (
          JSON.stringify(work) !== JSON.stringify(record.work) ||
          arranged !== record.arranged
        )
          this.save(records);
      }
    }
    const work = new Map(
      [...this.read().values()].flatMap((record) =>
        Object.entries(record.work),
      ),
    );
    for (const [id, request] of this.requests)
      if (
        work.get(id)?.key !== request.key ||
        work.get(id)?.basis !== request.basis
      )
        this.requests.delete(id);
  }

  private async drain(initial: CategoryCollection[]) {
    let next: CategoryCollection[] | null = initial;
    while (this.pending && !this.controller.signal.aborted) {
      this.pending = false;
      const collections = next ?? this.deps.collections();
      next = null;
      const present = new Set(
        collections.map((collection) => collection.workstreamId),
      );
      const records = this.read();
      for (const id of records.keys()) {
        if (!present.has(id)) {
          records.delete(id);
          this.commit(
            records,
            id,
            "The workstream no longer holds a collection.",
          );
        }
      }
      let latest = new Map(
        collections.map((item) => [item.workstreamId, item]),
      );
      let assessed = false;
      this.refused = false;
      for (const { workstreamId } of collections) {
        if (this.controller.signal.aborted) return;
        const collection = latest.get(workstreamId);
        if (!collection) continue;
        const after = await this.update(collection);
        if (after) {
          assessed = true;
          latest = new Map(after.map((item) => [item.workstreamId, item]));
        }
      }
      // A collection handled before a classification call may have changed
      // during it, so only a round without calls settles the collections.
      if (assessed) this.pending = true;
      else this.settled = this.refused ? null : JSON.stringify(collections);
    }
  }

  /**
   * Brings one collection's record up to date. Returns the collections read
   * again after a model call, or null when it made none.
   *
   * With a settled arrangement, a change is first checked against it: a
   * departure or a title change asks nothing, and threads that arrived or whose
   * work changed are moved into existing categories when they fit (`fit`). Only
   * a thread that fits none, an arrangement of mostly singletons, or a
   * collection with no arrangement yet asks for a whole new arrangement
   * (`classify`).
   */
  private async update(
    collection: CategoryCollection,
  ): Promise<CategoryCollection[] | null> {
    const records = this.read();
    const previous = records.get(collection.workstreamId);
    const generation = previous?.generation ?? null;
    const action = categoryAction(generation, collection.threads.length);
    if (action === "discard") {
      if (previous) {
        records.delete(collection.workstreamId);
        if (generation)
          this.commit(
            records,
            collection.workstreamId,
            "The collection has three threads or fewer.",
          );
        else this.save(records);
      }
      return null;
    }
    if (action === "none") {
      if (previous) {
        records.delete(collection.workstreamId);
        this.save(records);
      }
      return null;
    }
    const current = generation
      ? pruneCategories(generation, collection.threads)
      : null;
    const key = this.key(collection, previous);
    if (previous?.attempted === key && previous.status === "settled")
      return null;
    const keys = this.workKeys(collection, previous);
    const record: Record = {
      generation: current,
      attempted: key,
      attemptId: randomUUID(),
      status: "pending",
      work: previous?.work ?? {},
      arranged: previous?.arranged,
      error: null,
    };
    records.set(collection.workstreamId, record);
    if (generation && JSON.stringify(current) !== JSON.stringify(generation))
      this.commit(
        records,
        collection.workstreamId,
        "Removed threads that left the collection.",
      );
    else this.save(records);
    const filed = new Set(current?.categories.flatMap((c) => c.threadIds));
    const changed =
      current?.categories.length &&
      previous?.arranged &&
      !mostlySingletons(current)
        ? collection.threads
            .filter(
              (thread) =>
                !filed.has(thread.id) ||
                previous.arranged![thread.id] !== keys[thread.id],
            )
            .map((thread) => thread.id)
        : null;
    let collections: CategoryCollection[] | null = null;
    try {
      if (current && changed) {
        if (changed.length === 0) {
          this.settle(collection.workstreamId, record, current, keys, null);
          return null;
        }
        // A failed check costs only the check: the rearrangement decides.
        const fit = await this.deps
          .fit({ ...collection, current, changed }, this.controller.signal)
          .catch((error: unknown) => {
            // A refused check has not failed, so it rearranges nothing.
            if (
              this.controller.signal.aborted ||
              error instanceof SpendCapError
            )
              throw error;
            this.deps.log(
              `Checking ${collection.label}'s categories failed: ${error instanceof Error ? error.message : String(error)}`,
            );
            return null;
          });
        if (this.controller.signal.aborted) return null;
        collections = this.deps.collections();
        if (this.stale(collections, collection.workstreamId, key, record)) {
          this.pending = true;
          return collections;
        }
        const next =
          fit && applyCategoryFit({ ...collection, current, changed }, fit);
        if (next) {
          this.settle(
            collection.workstreamId,
            record,
            next,
            keys,
            fitReason(collection, next, changed),
          );
          return collections;
        }
      }
      const answer = await this.deps.classify(
        { ...collection, current },
        this.controller.signal,
      );
      if (this.controller.signal.aborted) return null;
      collections = this.deps.collections();
      if (this.stale(collections, collection.workstreamId, key, record)) {
        this.pending = true;
        return collections;
      }
      if (answer.keep) {
        this.settle(collection.workstreamId, record, current, keys, null);
        return collections;
      }
      const next: CategoryGeneration = {
        id: current?.id ?? randomUUID(),
        categories: answer.categories.map((category) => ({
          ...category,
          id: category.id ?? randomUUID(),
          threadIds: [...category.threadIds].sort(),
        })),
      };
      this.settle(collection.workstreamId, record, next, keys, answer.reason);
    } catch (error) {
      if (this.controller.signal.aborted) return null;
      if (error instanceof SpendCapError) {
        this.refused = true;
        return null;
      }
      const fresh = this.read();
      const message = error instanceof Error ? error.message : String(error);
      const latest = fresh.get(collection.workstreamId);
      if (latest?.attemptId === record.attemptId) {
        fresh.set(collection.workstreamId, {
          ...latest,
          status: "settled",
          error: message,
        });
        this.save(fresh);
      }
      this.deps.log(`Categorizing ${collection.label} failed: ${message}`);
    }
    return collections ?? this.deps.collections();
  }

  /** Whether the collection or its record changed while a call ran. */
  private stale(
    collections: CategoryCollection[],
    workstreamId: string,
    key: string,
    record: Record,
  ): boolean {
    const latest = collections.find(
      (item) => item.workstreamId === workstreamId,
    );
    return (
      !latest ||
      this.key(latest, this.read().get(workstreamId)) !== key ||
      this.read().get(workstreamId)?.attemptId !== record.attemptId
    );
  }

  /**
   * Stores a settled arrangement and the work it was settled from, recording
   * a change of membership or names in Activity with `reason`.
   */
  private settle(
    workstreamId: string,
    record: Record,
    next: CategoryGeneration | null,
    keys: { [threadId: string]: string },
    reason: string | null,
  ) {
    const fresh = this.read();
    fresh.set(workstreamId, {
      ...record,
      generation: next,
      status: "settled",
      arranged: next ? keys : undefined,
      error: null,
    });
    if (reason && JSON.stringify(next) !== JSON.stringify(record.generation))
      this.commit(fresh, workstreamId, reason);
    else this.save(fresh);
  }

  /** Each thread's work as the record last saw it (see `key`). */
  private workKeys(
    collection: CategoryCollection,
    record?: Record,
  ): { [threadId: string]: string } {
    return Object.fromEntries(
      collection.threads.map((thread) => [
        thread.id,
        record?.work[thread.id]?.basis === thread.workKey
          ? record.work[thread.id]!.key
          : thread.workKey,
      ]),
    );
  }
}

/** Activity's reason for moving changed threads into existing categories. */
function fitReason(
  collection: CategoryCollection,
  next: CategoryGeneration,
  changed: readonly string[],
): string {
  const title = (id: string) =>
    collection.threads.find((thread) => thread.id === id)?.title ?? id;
  return changed
    .map((id) => {
      const category = next.categories.find((c) => c.threadIds.includes(id));
      return `${title(id)} fits ${category?.name ?? "its category"}.`;
    })
    .join(" ");
}
