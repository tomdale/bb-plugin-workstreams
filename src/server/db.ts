import type { BbPluginApi } from "@get-bb/plugin-sdk";

export type Database = ReturnType<BbPluginApi["storage"]["database"]>;

// The ws_workstream, ws_thread_workstream, and ws_workstream_section tables
// hold workstream records, each thread's workstream, and section bindings.
/**
 * A JSON value read at `path` in `column`, as json_set should write it back:
 * json_extract alone returns booleans as 0 or 1 and objects as text.
 */
const jsonAt = (column: string, path: string) =>
  `CASE json_type(${column}, '${path}')
     WHEN 'true' THEN json('true') WHEN 'false' THEN json('false')
     WHEN 'object' THEN json(json_extract(${column}, '${path}'))
     WHEN 'array' THEN json(json_extract(${column}, '${path}'))
     ELSE json_extract(${column}, '${path}') END`;

/** Moves the JSON value at `from` to `to` in `column`, where `from` is set. */
const moveJson = (
  table: string,
  column: string,
  from: string,
  to: string,
  where = "1",
) =>
  `UPDATE ${table} SET ${column} = json_remove(json_set(${column}, '${to}', ${jsonAt(column, from)}), '${from}')
   WHERE ${where} AND json_valid(${column}) AND json_type(${column}, '${from}') IS NOT NULL`;

/**
 * Append-only migration list: statement index is the durable migration ID.
 * Applied entries must stay unchanged, even when later entries remove their
 * tables, so installed databases advance through the same history.
 */
export const MIGRATIONS = [
  "CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS banners (key TEXT PRIMARY KEY, name TEXT NOT NULL, motif TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, cost REAL NOT NULL, at INTEGER NOT NULL)",
  `CREATE TABLE ws_workstream (
    section_id TEXT PRIMARY KEY,
    description TEXT,
    description_source TEXT NOT NULL DEFAULT 'generated',
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE ws_placement (
    thread_id TEXT PRIMARY KEY,
    section_id TEXT,
    source TEXT NOT NULL,
    entry_id TEXT,
    at INTEGER NOT NULL
  )`,
  `CREATE TABLE ws_journal (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    rationale TEXT NOT NULL,
    subject TEXT NOT NULL,
    undo TEXT,
    undoes TEXT,
    undone_by TEXT,
    detail TEXT
  )`,
  "CREATE INDEX ws_journal_at ON ws_journal (at DESC)",
  `CREATE TABLE ws_seen_thread (
    thread_id TEXT PRIMARY KEY,
    section_id TEXT,
    parent_thread_id TEXT
  )`,
  "CREATE TABLE ws_seen_section (section_id TEXT PRIMARY KEY, name TEXT NOT NULL)",
  "CREATE TABLE ws_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  `CREATE TABLE ws_analysis (
    thread_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    at INTEGER NOT NULL,
    result TEXT NOT NULL
  )`,
  "ALTER TABLE ws_workstream ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE ws_workstream ADD COLUMN subjects TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE ws_workstream ADD COLUMN projects TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE ws_workstream ADD COLUMN evidence TEXT NOT NULL DEFAULT '{}'",
  `CREATE TABLE ws_proposal (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    subject TEXT NOT NULL,
    source_section_id TEXT NOT NULL,
    target_section_id TEXT,
    new_name TEXT,
    thread_ids TEXT NOT NULL,
    evidence_count INTEGER NOT NULL,
    entry_id TEXT,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_proposal_status ON ws_proposal (status, updated_at DESC)",
  "CREATE TABLE ws_snooze (key TEXT PRIMARY KEY, evidence_count INTEGER NOT NULL, at INTEGER NOT NULL)",
  "ALTER TABLE ws_seen_thread ADD COLUMN title TEXT",
  `CREATE TABLE ws_project_shape (
    project_id TEXT PRIMARY KEY,
    shape TEXT NOT NULL,
    checked_at INTEGER NOT NULL
  )`,
  "CREATE TABLE ws_drift_dismissed (thread_id TEXT PRIMARY KEY, target TEXT NOT NULL, at INTEGER NOT NULL)",
  `CREATE TABLE ws_title (
    thread_id TEXT PRIMARY KEY,
    observed TEXT,
    written TEXT,
    locked INTEGER NOT NULL DEFAULT 0,
    retitled_at INTEGER
  )`,
  `CREATE TABLE ws_trace (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    label TEXT NOT NULL,
    model TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    replay_of TEXT,
    data TEXT NOT NULL
  )`,
  "CREATE INDEX ws_trace_at ON ws_trace (at DESC)",
  `CREATE TABLE ws_trace_link (
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    trace_id TEXT NOT NULL,
    PRIMARY KEY (kind, ref, trace_id)
  )`,
  "CREATE INDEX ws_trace_link_trace ON ws_trace_link (trace_id)",
  "CREATE TABLE ws_archive_dismissed (thread_id TEXT PRIMARY KEY, revision INTEGER NOT NULL)",
  `CREATE TABLE ws_recap (
    thread_id TEXT PRIMARY KEY,
    summary TEXT NOT NULL,
    generated_at INTEGER NOT NULL,
    turns INTEGER NOT NULL,
    model TEXT NOT NULL
  )`,
  `CREATE TABLE ws_understanding_progress (
    thread_id TEXT PRIMARY KEY,
    cursor TEXT,
    status TEXT NOT NULL DEFAULT 'idle',
    error TEXT,
    updated_at INTEGER NOT NULL,
    dirty INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE ws_understanding_observation (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    speaker TEXT NOT NULL,
    quote TEXT NOT NULL,
    observation TEXT NOT NULL,
    epistemic TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(thread_id, entry_id, observation)
  )`,
  "CREATE INDEX ws_understanding_observation_thread ON ws_understanding_observation(thread_id)",
  `CREATE TABLE ws_understanding_account (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    narrative TEXT NOT NULL,
    questions TEXT NOT NULL,
    evidence_ids TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE ws_understanding_account_observation (
    account_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    PRIMARY KEY(account_id, observation_id)
  )`,
  "ALTER TABLE ws_understanding_observation ADD COLUMN source_at INTEGER",
  "ALTER TABLE ws_understanding_observation ADD COLUMN terms TEXT NOT NULL DEFAULT '[]'",
  "ALTER TABLE ws_understanding_progress ADD COLUMN completed_revision INTEGER",
  "ALTER TABLE ws_understanding_progress ADD COLUMN backlog INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE ws_understanding_observation ADD COLUMN trace_id TEXT",
  "ALTER TABLE ws_understanding_account ADD COLUMN trace_id TEXT",
  `CREATE TABLE ws_understanding_revision (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    before TEXT,
    after TEXT,
    trace_id TEXT,
    reason TEXT NOT NULL
  )`,
  "CREATE INDEX ws_understanding_revision_account ON ws_understanding_revision(account_id, at DESC, id DESC)",
  `CREATE TABLE ws_understanding_retrieval (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    consumer TEXT NOT NULL,
    thread_id TEXT,
    trace_id TEXT,
    report TEXT NOT NULL
  )`,
  "CREATE INDEX ws_understanding_retrieval_thread ON ws_understanding_retrieval(thread_id, at DESC, id DESC)",
  "CREATE INDEX ws_understanding_retrieval_trace ON ws_understanding_retrieval(trace_id, at DESC, id DESC)",
  `CREATE TABLE ws_notebook (
    thread_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    cursor TEXT,
    revision INTEGER,
    error TEXT
  )`,
  `CREATE TABLE ws_notebook_brief (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    text TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE ws_notebook_run (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    question TEXT,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    summary TEXT NOT NULL,
    error TEXT,
    steps TEXT NOT NULL,
    usage TEXT NOT NULL,
    model TEXT NOT NULL
  )`,
  "CREATE INDEX ws_notebook_run_started ON ws_notebook_run(started_at DESC)",
  `CREATE TABLE ws_notebook_version (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    run_id TEXT
  )`,
  "CREATE INDEX ws_notebook_version_doc ON ws_notebook_version(thread_id, at DESC)",
  `CREATE TABLE ws_notebook_dependency (
    doc_thread_id TEXT,
    source_thread_id TEXT NOT NULL,
    PRIMARY KEY(doc_thread_id, source_thread_id)
  )`,
  "CREATE INDEX ws_notebook_dependency_source ON ws_notebook_dependency(source_thread_id)",
  `CREATE TABLE ws_notebook_run_dependency (
    run_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    PRIMARY KEY(run_id, source_thread_id)
  )`,
  "CREATE INDEX ws_notebook_run_dependency_source ON ws_notebook_run_dependency(source_thread_id)",
  "DROP TABLE IF EXISTS ws_understanding_retrieval",
  "DROP TABLE IF EXISTS ws_understanding_revision",
  "DROP TABLE IF EXISTS ws_understanding_account_observation",
  "DROP TABLE IF EXISTS ws_understanding_account",
  "DROP TABLE IF EXISTS ws_understanding_observation",
  "DROP TABLE IF EXISTS ws_understanding_progress",
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace WHERE kind IN ('understanding-extract','understanding-synthesis'))",
  "DELETE FROM ws_trace WHERE kind IN ('understanding-extract','understanding-synthesis')",
  "ALTER TABLE ws_notebook ADD COLUMN policy_version INTEGER NOT NULL DEFAULT 0",
  `INSERT OR IGNORE INTO ws_placement(thread_id,section_id,source,entry_id,at)
    SELECT t.thread_id,t.section_id,'auto',NULL,0 FROM ws_seen_thread t
    JOIN ws_seen_section s ON s.section_id=t.section_id
    JOIN json_each(CASE WHEN json_valid((SELECT value FROM state WHERE key='organize-log')) THEN (SELECT value FROM state WHERE key='organize-log') ELSE '[]' END) e
      ON json_extract(e.value,'$.action.threadId')=t.thread_id
    WHERE json_extract(e.value,'$.action.kind')='section' AND json_extract(e.value,'$.result')='done'
      AND COALESCE(json_extract(e.value,'$.undone'),0)=0
      AND (json_extract(e.value,'$.undo.workstreamsSectionId')=t.section_id
        OR lower(json_extract(e.value,'$.action.section'))=lower(s.name))`,
  "DROP TABLE IF EXISTS banners",
  "DROP TABLE IF EXISTS state",
  "ALTER TABLE ws_proposal ADD COLUMN snapshot TEXT NOT NULL DEFAULT '{}'",
  "ALTER TABLE ws_proposal ADD COLUMN reason TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE ws_proposal ADD COLUMN confidence REAL NOT NULL DEFAULT 0",
  "ALTER TABLE ws_recap ADD COLUMN revision INTEGER",
  "ALTER TABLE ws_workstream ADD COLUMN metadata_revision INTEGER NOT NULL DEFAULT 0",
  "DROP TABLE IF EXISTS ws_notebook_run_dependency",
  "DROP TABLE IF EXISTS ws_notebook_dependency",
  "DROP TABLE IF EXISTS ws_notebook_version",
  "DROP TABLE IF EXISTS ws_notebook_run",
  "DROP TABLE IF EXISTS ws_notebook_brief",
  "DROP TABLE IF EXISTS ws_notebook",
  "DROP TABLE IF EXISTS ws_proposal",
  "DROP TABLE IF EXISTS ws_snooze",
  "DELETE FROM ws_meta WHERE key IN ('bootstrap', 'supervision_snapshot', 'supervision_failure')",
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace WHERE kind IN ('organize-map','organize-assign','file-unsorted','describe','supervision'))",
  "DELETE FROM ws_trace WHERE kind IN ('organize-map','organize-assign','file-unsorted','describe','supervision')",
  "UPDATE ws_journal SET status = 'dismissed' WHERE action = 'proposal' AND status = 'pending'",
  `CREATE TABLE ws_agent_recap (
    thread_id TEXT PRIMARY KEY,
    epoch INTEGER NOT NULL DEFAULT 0,
    intercepts INTEGER NOT NULL DEFAULT 0,
    checked_seq INTEGER NOT NULL DEFAULT 0,
    accepted_turn TEXT,
    recap TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0,
    enrolled INTEGER NOT NULL DEFAULT 0,
    capped INTEGER NOT NULL DEFAULT 0,
    correction_token TEXT,
    input_key TEXT
  )`,
  "DROP TABLE IF EXISTS ws_recap",
  "DROP TABLE IF EXISTS ws_archive_dismissed",
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace WHERE kind = 'recap')",
  "DELETE FROM ws_trace WHERE kind = 'recap'",
  "ALTER TABLE ws_agent_recap ADD COLUMN proven INTEGER NOT NULL DEFAULT 0",
  `CREATE TABLE ws_question (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL)`,
  "CREATE UNIQUE INDEX ws_question_pending ON ws_question(thread_id) WHERE status IN ('pending', 'sending')",
  "ALTER TABLE ws_question ADD COLUMN result TEXT",
  "ALTER TABLE ws_question ADD COLUMN created_at INTEGER",
  "ALTER TABLE ws_question ADD COLUMN outcome TEXT",
  "ALTER TABLE ws_question ADD COLUMN interaction_id TEXT",
  "CREATE INDEX ws_question_interaction ON ws_question(interaction_id)",
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_nudged INTEGER NOT NULL DEFAULT 0",
  // A waiting recap needs an agent-selected timeout before it can schedule a check.
  `UPDATE ws_agent_recap SET recap = NULL WHERE json_extract(recap, '$.state') = 'continuing'`,
  `UPDATE ws_agent_recap SET recap = json_remove(recap, '$.active', '$.next') WHERE recap IS NOT NULL`,
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_cancelled INTEGER NOT NULL DEFAULT 0",
  `CREATE TABLE ws_corpus_entity (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    parent_id TEXT REFERENCES ws_corpus_entity(id),
    aliases TEXT NOT NULL DEFAULT '[]',
    UNIQUE(name, parent_id)
  )`,
  `CREATE TABLE ws_corpus_group (
    section_id TEXT PRIMARY KEY,
    entity_id TEXT NOT NULL REFERENCES ws_corpus_entity(id)
  )`,
  `CREATE TABLE ws_corpus_subject (
    thread_id TEXT PRIMARY KEY,
    entity_id TEXT NOT NULL REFERENCES ws_corpus_entity(id)
  )`,
  "ALTER TABLE ws_corpus_subject ADD COLUMN evidence TEXT",
  "ALTER TABLE ws_corpus_subject ADD COLUMN source TEXT NOT NULL DEFAULT 'legacy'",
  "ALTER TABLE ws_title ADD COLUMN provisional INTEGER NOT NULL DEFAULT 0",
  `CREATE TABLE IF NOT EXISTS ws_corpus_subject_v2 (
    thread_id TEXT PRIMARY KEY,
    entity_id TEXT REFERENCES ws_corpus_entity(id),
    evidence TEXT,
    source TEXT NOT NULL DEFAULT 'legacy'
  )`,
  "INSERT OR REPLACE INTO ws_corpus_subject_v2(thread_id, entity_id, evidence, source) SELECT thread_id, entity_id, evidence, source FROM ws_corpus_subject",
  "DROP TABLE ws_corpus_subject",
  "ALTER TABLE ws_corpus_subject_v2 RENAME TO ws_corpus_subject",
  // Discovered workstreams may be pruned once unused; yours never are.
  "ALTER TABLE ws_corpus_entity ADD COLUMN origin TEXT NOT NULL DEFAULT 'user'",
  "UPDATE ws_corpus_subject SET source = 'full' WHERE source IN ('automatic', 'legacy')",
  "DROP TABLE IF EXISTS ws_drift_dismissed",
  "DROP TABLE IF EXISTS ws_project_shape",
  // Sections follow workstreams, so where a thread was placed and by whom no
  // longer decides anything.
  "DROP TABLE IF EXISTS ws_placement",
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace WHERE kind IN ('analysis', 'opening-goal', 'classify', 'regroup', 'route'))",
  "DELETE FROM ws_trace WHERE kind IN ('analysis', 'opening-goal', 'classify', 'regroup', 'route')",
  `CREATE TABLE ws_name_observation (
    id INTEGER PRIMARY KEY,
    thread_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    at INTEGER NOT NULL,
    names TEXT NOT NULL
  )`,
  "CREATE INDEX ws_name_observation_thread ON ws_name_observation(thread_id)",
  // Storage from before sources were named `manual`, `inherited`, `full`, and
  // `quick` recorded a workstream you chose as `selected`. It is still your choice:
  // read as automatic, it would be replaced by the next analysis.
  "UPDATE ws_corpus_subject SET source = 'manual' WHERE source = 'selected'",
  // `classified` is the earlier name for an automatic workstream, which is `full`.
  "UPDATE ws_corpus_subject SET source = 'full' WHERE source = 'classified'",
  "ALTER TABLE ws_corpus_entity ADD COLUMN partitioned INTEGER NOT NULL DEFAULT 0",
  // Each thread's checkout, and whether its requests point at other
  // repositories, for the workstream choice's checkout hints.
  `CREATE TABLE ws_thread_checkout (
    thread_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    elsewhere INTEGER NOT NULL DEFAULT 0
  )`,
  "CREATE INDEX ws_thread_checkout_path ON ws_thread_checkout(path)",
  // Organizing suggestions, and the workstreams and groups before each accepted one.
  `CREATE TABLE ws_suggestion (
    id TEXT PRIMARY KEY,
    pass_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    reason TEXT NOT NULL,
    summary TEXT NOT NULL,
    key TEXT NOT NULL,
    status TEXT NOT NULL,
    at INTEGER NOT NULL,
    decided_at INTEGER,
    detail TEXT,
    trace_id TEXT
  )`,
  "CREATE INDEX ws_suggestion_status ON ws_suggestion(status, at)",
  `CREATE TABLE ws_topic_snapshot (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    entities TEXT NOT NULL,
    subjects TEXT NOT NULL
  )`,
  // Nothing reads when a title was written or whether it was an opening one.
  "ALTER TABLE ws_title DROP COLUMN provisional",
  "ALTER TABLE ws_title DROP COLUMN retitled_at",
  "ALTER TABLE ws_corpus_entity ADD COLUMN project_id TEXT",
  "ALTER TABLE ws_corpus_entity ADD COLUMN project_source TEXT",
  "ALTER TABLE ws_corpus_entity ADD COLUMN project_revision INTEGER NOT NULL DEFAULT 0",
  "UPDATE ws_corpus_entity SET project_source = 'manual' WHERE project_id IS NOT NULL",
  `CREATE TABLE ws_project_draft (
    draft_key TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  `CREATE TABLE ws_project_thread (
    thread_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source TEXT NOT NULL
  )`,
  `CREATE TABLE ws_project_suggestion (
    id TEXT PRIMARY KEY,
    entity_id TEXT NOT NULL REFERENCES ws_corpus_entity(id) ON DELETE CASCADE,
    association_revision INTEGER NOT NULL,
    project_id TEXT,
    evidence TEXT NOT NULL,
    status TEXT NOT NULL,
    UNIQUE(entity_id, association_revision, project_id)
  )`,
  "DROP TABLE IF EXISTS ws_name_observation",
  // Recaps written before an item was `{ text, detail }` kept their review
  // steps as `{ step, expect }`. Rewriting them lets the recap schema describe
  // one item shape for a stored recap and for the tool that writes a new one.
  // `item.type` reads each element's JSON type; `json_type(item.value)` would
  // parse a plain step string as JSON and fail.
  `UPDATE ws_agent_recap
     SET recap = json_set(recap, '$.review', (
       SELECT json_group_array(CASE
         WHEN item.type = 'object' THEN CASE
           WHEN json_type(item.value, '$.step') IS NULL THEN item.value
           WHEN json_type(item.value, '$.expect') IS NULL THEN json(json_remove(
             json_set(item.value, '$.text', json_extract(item.value, '$.step')),
             '$.step'))
           ELSE json(json_remove(
             json_set(item.value, '$.text', json_extract(item.value, '$.step'),
                      '$.detail', json_extract(item.value, '$.expect')),
             '$.step', '$.expect'))
         END
         ELSE item.value END)
       FROM json_each(recap, '$.review') AS item))
   WHERE json_type(recap, '$.review') = 'array'
     AND json_array_length(recap, '$.review') > 0
     AND recap LIKE '%"step"%'`,
  // `task` was the Waiting title before `goal` held it everywhere, and `tasks`
  // is the list `task` replaced; both are stored without a reader.
  "UPDATE ws_agent_recap SET recap = json_remove(recap, '$.task') WHERE json_type(recap, '$.task') IS NOT NULL",
  "UPDATE ws_agent_recap SET recap = json_remove(recap, '$.tasks') WHERE json_type(recap, '$.tasks') IS NOT NULL",
  // Workstream records carried the projects and thread evidence a page showed
  // and the subjects its earlier design kept; nothing reads or writes them.
  "ALTER TABLE ws_workstream DROP COLUMN subjects",
  "ALTER TABLE ws_workstream DROP COLUMN projects",
  "ALTER TABLE ws_workstream DROP COLUMN evidence",
  // Keys no code reads: the organizer's run state, and the flag that guarded
  // goal-title adoption before titles were generated from analysis.
  "DELETE FROM ws_meta WHERE key IN ('organizer', 'goal_titles_adopted')",
  // Traces once linked to proposals, sections, and organize runs. Those kinds
  // no longer parse, so a row left behind would fail the trace that owns it.
  "DELETE FROM ws_trace_link WHERE kind NOT IN ('thread', 'entry')",
  // The organizer recorded that its first pass had run; the state payload was
  // its only reader, and that field is gone.
  "DELETE FROM ws_meta WHERE key = 'bootstrapped'",
  // A journal row recorded which entry an undo reversed, and which entry
  // undone it; the original's own status records that, and nothing reads
  // either column.
  "ALTER TABLE ws_journal DROP COLUMN undoes",
  "ALTER TABLE ws_journal DROP COLUMN undone_by",
  // A suggestion kept the trace that proposed it, which no view offers.
  "ALTER TABLE ws_suggestion DROP COLUMN trace_id",
  // Analysis stored six keys from model schemas it no longer asks for.
  `UPDATE ws_analysis SET result = json_remove(result, '$.title', '$.subject', '$.drift', '$.driftSectionId', '$.objective', '$.identityVersion') WHERE result IS NOT NULL`,
  // Undo no longer restores a deleted workstream's description or edits one:
  // those steps referred to columns that are going away, so a batch keeps only
  // the steps that still reverse something.
  `UPDATE ws_journal
     SET undo = json_set(undo, '$.steps', (
       SELECT json_group_array(item.value) FROM json_each(undo, '$.steps') AS item
       WHERE json_extract(item.value, '$.kind') NOT IN ('metadata', 'restore-section')
     ))
   WHERE json_extract(undo, '$.kind') = 'batch'
     AND (undo LIKE '%"metadata"%' OR undo LIKE '%"restore-section"%')`,
  "UPDATE ws_journal SET undo = NULL WHERE json_extract(undo, '$.kind') IN ('metadata', 'restore-section')",
  "DELETE FROM ws_meta WHERE key LIKE 'restore-section:%'",
  // Proposal entries could not be applied once their feature was retired, and
  // they were the only rows with the retired action and source.
  "DELETE FROM ws_journal WHERE action = 'proposal'",
  // Workstream records kept a description, aliases, and revisions for an editor
  // that no longer exists; the organizer reads only who created the record.
  "ALTER TABLE ws_workstream DROP COLUMN description",
  "ALTER TABLE ws_workstream DROP COLUMN description_source",
  "ALTER TABLE ws_workstream DROP COLUMN aliases",
  "ALTER TABLE ws_workstream DROP COLUMN metadata_revision",
  "ALTER TABLE ws_workstream DROP COLUMN updated_at",
  "ALTER TABLE ws_workstream DROP COLUMN created_at",
  "ALTER TABLE ws_corpus_entity DROP COLUMN partitioned",
  `UPDATE ws_topic_snapshot SET entities = (
     SELECT json_group_array(json_remove(item.value, '$.partitioned'))
     FROM json_each(ws_topic_snapshot.entities) AS item
   ) WHERE json_valid(entities)`,
  "DELETE FROM ws_meta WHERE key = 'suggestions_splits'",
  `UPDATE ws_suggestion SET status = 'stale', detail = 'Review a scope-based topic division under the two-level identity rules.'
   WHERE kind = 'split' AND status = 'pending'`,
  `CREATE TABLE ws_topic_color (
    topic_id TEXT PRIMARY KEY REFERENCES ws_corpus_entity(id) ON DELETE CASCADE,
    family_id TEXT NOT NULL,
    hue INTEGER NOT NULL,
    level INTEGER NOT NULL
  )`,
  // A workstream's last visible-thread time kept an emptied one on the list;
  // an empty workstream now leaves at once, and nothing reads it.
  "DELETE FROM ws_meta WHERE key = 'last-populated-workstreams'",
  // A suggestion's own model call, so the debug UI can start a thread that
  // carries the prompt and response behind it.
  "ALTER TABLE ws_suggestion ADD COLUMN trace_id TEXT",
  // The project and title BB last reported for each visible, undeleted thread
  // that nothing derived. Project learning plans from it rather than listing
  // every thread BB has.
  `CREATE TABLE ws_project_root (
    thread_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL
  )`,
  // Status values match their labels: Needs input (which absorbs a turn that
  // stopped with work left), Blocked, Ready for review, Waiting, Complete. A
  // reported turn stored as in progress was a Waiting recap.
  `UPDATE ws_analysis SET result = json_set(result, '$.state',
     CASE json_extract(result, '$.state')
       WHEN 'needs_decision' THEN 'needs-input'
       WHEN 'done' THEN 'complete'
       WHEN 'in_progress' THEN CASE WHEN json_extract(result, '$.reported') THEN 'waiting' ELSE 'needs-input' END
       ELSE json_extract(result, '$.state') END)
   WHERE json_valid(result) AND json_type(result, '$.state') = 'text'`,
  // Analysis names the title `title` and the outcome below it `goal`; a row
  // with no outcome yet keeps none, so catch-up still settles one.
  moveJson("ws_analysis", "result", "$.goal", "$.title"),
  moveJson("ws_analysis", "result", "$.threadGoal", "$.goal"),
  moveJson("ws_analysis", "result", "$.needsYou", "$.ask"),
  // A recap's heading is its `headline`.
  moveJson(
    "ws_agent_recap",
    "recap",
    "$.goal",
    "$.headline",
    "recap IS NOT NULL",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.colors.needsYou",
    "$.colors.needsInput",
    "key = 'prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.colors.failure",
    "$.colors.failed",
    "key = 'prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.sidebar.waitingCount",
    "$.sidebar.needsYouCount",
    "key = 'prefs'",
  ),
  // Wake events are named for the statuses and threads they follow; Blocked
  // starts as the Needs input event was set.
  `UPDATE ws_meta SET value = json_set(value, '$.events.blocked', ${jsonAt("value", '$.events."needs-you"')})
   WHERE key = 'snooze-prefs' AND json_valid(value) AND json_type(value, '$.events."needs-you"') IS NOT NULL`,
  moveJson(
    "ws_meta",
    "value",
    '$.events."needs-you"',
    '$.events."needs-input"',
    "key = 'snooze-prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    '$.events."done"',
    '$.events."complete"',
    "key = 'snooze-prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    '$.events."error"',
    '$.events."failed"',
    "key = 'snooze-prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    '$.events."delegate-needs-you"',
    '$.events."child-needs-input"',
    "key = 'snooze-prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    '$.events."delegate-stalled"',
    '$.events."child-stalled"',
    "key = 'snooze-prefs'",
  ),
  // A workstream holds threads and a group holds workstreams; both are rows
  // of ws_workstream. The sections Workstreams created are ws_section.
  "ALTER TABLE ws_workstream RENAME TO ws_section",
  "ALTER TABLE ws_corpus_entity RENAME TO ws_workstream",
  "ALTER TABLE ws_corpus_group RENAME TO ws_workstream_section",
  "ALTER TABLE ws_workstream_section RENAME COLUMN entity_id TO workstream_id",
  "ALTER TABLE ws_corpus_subject RENAME TO ws_thread_workstream",
  "ALTER TABLE ws_thread_workstream RENAME COLUMN entity_id TO workstream_id",
  "ALTER TABLE ws_topic_color RENAME TO ws_workstream_color",
  "ALTER TABLE ws_workstream_color RENAME COLUMN topic_id TO workstream_id",
  "ALTER TABLE ws_project_suggestion RENAME COLUMN entity_id TO workstream_id",
  "ALTER TABLE ws_project_root RENAME TO ws_project_listing",
  // A backup is the workstreams and threads' workstreams before an accepted
  // suggestion, kept as raw rows, so its rows take the new column names.
  "ALTER TABLE ws_topic_snapshot RENAME TO ws_backup",
  "ALTER TABLE ws_backup RENAME COLUMN entities TO workstreams",
  "ALTER TABLE ws_backup RENAME COLUMN subjects TO assignments",
  `UPDATE ws_backup SET assignments = replace(assignments, '"entity_id":', '"workstream_id":')`,
  // Stored JSON names workstreams the way the code does. The keys are
  // distinctive enough to rename as text, at any depth.
  `UPDATE ws_suggestion SET body = replace(replace(replace(replace(body, '"topicId":', '"workstreamId":'), '"topic":', '"workstream":'), '"subgroups":', '"workstreams":'), '"entityId":', '"workstreamId":')`,
  `UPDATE ws_journal SET undo = replace(replace(undo, '"entityId":', '"workstreamId":'), '"restore-topics"', '"restore-workstreams"')
   WHERE undo IS NOT NULL`,
  `UPDATE ws_project_suggestion SET evidence = replace(evidence, '"topicId":', '"workstreamId":')`,
  `UPDATE ws_analysis SET result = replace(result, '"topicError":', '"workstreamError":')`,
  `UPDATE ws_meta SET value = replace(value, '"topicId":', '"workstreamId":') WHERE key = 'layout'`,
  "UPDATE ws_meta SET key = 'tree_revision' WHERE key = 'catalog_revision'",
  "UPDATE ws_meta SET key = 'split_requests' WHERE key = 'topic_division_requests'",
  "UPDATE ws_meta SET key = 'workstream_categories' WHERE key = 'topic_categories'",
  "UPDATE ws_meta SET key = 'migration_backup:' || substr(key, 24) WHERE key LIKE 'topic\\_migration\\_backup:%' ESCAPE '\\'",
  // Previews and the organizer's status are recomputed on demand.
  "DELETE FROM ws_meta WHERE key IN ('topic_reclassification_plan', 'topic_migration_preview', 'live_organization')",
  // Focused workstreams were stored as `prioritized`, and Other as `unsorted`.
  `UPDATE ws_meta SET value = replace(replace(replace(value, '"prioritized":', '"focused":'), '"unsorted"', '"other"'), '"__unsorted"', '"__other"')
   WHERE key = 'sidebar-order'`,
  // Where a thread's workstream came from: the turn-end or start call
  // chose it (`automatic`), or the composer showed it for an earlier draft
  // (`composer`).
  "UPDATE ws_thread_workstream SET source = 'automatic' WHERE source = 'full'",
  "UPDATE ws_thread_workstream SET source = 'composer' WHERE source = 'quick'",
  // Suggested edits use the move, group, and merge verbs.
  `UPDATE ws_suggestion SET body = replace(replace(replace(body, '"op":"move"', '"op":"move-thread"'), '"op":"reparent"', '"op":"move-workstream"'), '"op":"create"', '"op":"group"')`,
  // Recorded model calls hold each prompt's input as it was then, and replay
  // reads it with today's field names, so calls recorded before the rename
  // can't be replayed and are removed.
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace)",
  "DELETE FROM ws_trace",
  // Activity names each change for its subject, in the past tense, and says
  // who made it: you, Workstreams, or someone outside Workstreams.
  "DELETE FROM ws_journal WHERE action = 'edit-workstream'",
  `UPDATE ws_journal SET action = CASE action
     WHEN 'route' THEN 'thread-started'
     WHEN 'move' THEN 'thread-moved'
     WHEN 'batch' THEN 'thread-moved'
     WHEN 'retitle' THEN 'title-updated'
     WHEN 'create-workstream' THEN 'workstream-created'
     WHEN 'rename-workstream' THEN 'workstream-renamed'
     WHEN 'delete-workstream' THEN 'workstream-removed'
     WHEN 'remove-topic' THEN 'workstream-removed'
     WHEN 'categories' THEN 'categories-updated'
     WHEN 'suggestion' THEN 'suggestion-accepted'
     WHEN 'project-association' THEN 'project-learned'
     WHEN 'undo' THEN 'change-undone'
     ELSE action END`,
  `UPDATE ws_journal SET source = CASE source
     WHEN 'user' THEN 'you'
     WHEN 'external' THEN 'outside'
     ELSE 'workstreams' END`,
  "UPDATE ws_journal SET status = 'declined' WHERE status = 'dismissed'",
  // Preference keys named for what they do.
  moveJson(
    "ws_meta",
    "value",
    "$.organize.tidyModel",
    "$.organize.suggestionModel",
    "key = 'prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.sidebar.showForYou",
    "$.sidebar.showUpNext",
    "key = 'prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.newWork.suggestions",
    "$.newWork.organizeAsYouWrite",
    "key = 'prefs'",
  ),
  moveJson(
    "ws_meta",
    "value",
    "$.newWork.homeProjectId",
    "$.advanced.workerProjectId",
    "key = 'prefs'",
  ),
  // A recap reminder asks for a missing recap ("Reminder 1 of 3").
  "ALTER TABLE ws_agent_recap RENAME COLUMN correction_token TO reminder_token",
  moveJson(
    "ws_meta",
    "value",
    "$.corrections",
    "$.reminders",
    "key = 'recapPrefs'",
  ),
  // A dismissed question card is hidden until shown again; the question
  // stays open.
  "ALTER TABLE ws_question ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
  // The color of Workstreams' own automatic choices and suggestions.
  moveJson(
    "ws_meta",
    "value",
    "$.colors.suggestion",
    "$.colors.automatic",
    "key = 'prefs'",
  ),
  // One enhanced response document per assistant message (src/server/postTurn).
  `CREATE TABLE ws_post_turn_document (
    message_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    topic TEXT,
    document TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_post_turn_document_thread ON ws_post_turn_document (thread_id)",
  // Retired split suggestions say workstream, not topic.
  `UPDATE ws_suggestion SET detail = 'Review a scope-based workstream split under the two-level identity rules.'
   WHERE kind = 'split' AND detail = 'Review a scope-based topic division under the two-level identity rules.'`,
  "ALTER TABLE ws_post_turn_document RENAME COLUMN topic TO workstream",
  // The usage ledger (src/server/usage.ts): one row per attempt that may have
  // spent provider money. It outlives model traces, which are pruned and
  // deletable.
  `CREATE TABLE ws_usage (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    source TEXT NOT NULL,
    path TEXT NOT NULL,
    model TEXT NOT NULL,
    thread_id TEXT,
    trace_id TEXT,
    status TEXT NOT NULL,
    calls INTEGER NOT NULL DEFAULT 1,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost REAL,
    prompt_hash TEXT,
    prompt_chars INTEGER,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    replay INTEGER NOT NULL DEFAULT 0
  )`,
  "CREATE INDEX ws_usage_at ON ws_usage(at)",
  "CREATE INDEX ws_usage_thread ON ws_usage(thread_id, at)",
  "CREATE INDEX ws_usage_prompt ON ws_usage(prompt_hash, at) WHERE prompt_hash IS NOT NULL",
  // A pull request tracked in one workstream: the latest snapshot as the app
  // reads it, plus the polling state the server keeps beside it. Rebuilt
  // below as one row per URL with thread links.
  `CREATE TABLE ws_pull_request (
    id TEXT PRIMARY KEY,
    workstream_id TEXT NOT NULL,
    url TEXT NOT NULL,
    host_id TEXT NOT NULL,
    data TEXT NOT NULL,
    next_poll_at INTEGER,
    failures INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (workstream_id, url)
  )`,
  // What became of an enhanced plan (src/server/postTurn/planOutcomes.ts):
  // approved, replied to with one of its suggested replies, or passed by a
  // newer turn. A plan with no row is still open.
  `CREATE TABLE ws_plan_outcome (
    message_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_plan_outcome_thread ON ws_plan_outcome (thread_id)",
  // Which turn opened a durable question, so a newer turn or a recap from a
  // newer turn can supersede it.
  "ALTER TABLE ws_question ADD COLUMN turn_id TEXT",
  // Upgrade installations still on the previous Suggest changes default
  // (claude-sonnet-5.5 at medium) to openai/gpt-6.1-sol at medium, leaving
  // custom model, reasoning, or service-tier choices untouched.
  `UPDATE ws_meta
     SET value = json_set(
       value,
       '$.organize.suggestionModel',
       json('{"kind":"gateway","model":"openai/gpt-6.1-sol","reasoningLevel":"medium"}')
     )
   WHERE key = 'prefs'
     AND json_valid(value)
     AND json_extract(value, '$.organize.suggestionModel.kind') = 'gateway'
     AND json_extract(value, '$.organize.suggestionModel.model') = 'anthropic/claude-sonnet-5.5'
     AND json_extract(value, '$.organize.suggestionModel.reasoningLevel') = 'medium'
     AND json_type(value, '$.organize.suggestionModel.serviceTier') IS NULL`,
  // Upgrade installations still on exact openai/gpt-6.1-sol gateway defaults
  // to openai/gpt-6.2-sol, leaving custom models, reasoning levels, or service
  // tiers untouched.
  `UPDATE ws_meta
     SET value = json_set(
       value,
       '$.analysis.newThreadModel',
       json('{"kind":"gateway","model":"openai/gpt-6.2-sol","reasoningLevel":"none"}')
     )
   WHERE key = 'prefs'
     AND json_valid(value)
     AND json_extract(value, '$.analysis.newThreadModel.kind') = 'gateway'
     AND json_extract(value, '$.analysis.newThreadModel.model') = 'openai/gpt-6.1-sol'
     AND json_extract(value, '$.analysis.newThreadModel.reasoningLevel') = 'none'
     AND json_type(value, '$.analysis.newThreadModel.serviceTier') IS NULL`,
  `UPDATE ws_meta
     SET value = json_set(
       value,
       '$.analysis.turnEndModel',
       json('{"kind":"gateway","model":"openai/gpt-6.2-sol","reasoningLevel":"none"}')
     )
   WHERE key = 'prefs'
     AND json_valid(value)
     AND json_extract(value, '$.analysis.turnEndModel.kind') = 'gateway'
     AND json_extract(value, '$.analysis.turnEndModel.model') = 'openai/gpt-6.1-sol'
     AND json_extract(value, '$.analysis.turnEndModel.reasoningLevel') = 'none'
     AND json_type(value, '$.analysis.turnEndModel.serviceTier') IS NULL`,
  `UPDATE ws_meta
     SET value = json_set(
       value,
       '$.organize.suggestionModel',
       json('{"kind":"gateway","model":"openai/gpt-6.2-sol","reasoningLevel":"medium"}')
     )
   WHERE key = 'prefs'
     AND json_valid(value)
     AND json_extract(value, '$.organize.suggestionModel.kind') = 'gateway'
     AND json_extract(value, '$.organize.suggestionModel.model') = 'openai/gpt-6.1-sol'
     AND json_extract(value, '$.organize.suggestionModel.reasoningLevel') = 'medium'
     AND json_type(value, '$.organize.suggestionModel.serviceTier') IS NULL`,
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_next_at INTEGER",
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_checks INTEGER NOT NULL DEFAULT 0",
  // Upgrade installations still on the previous Enhanced responses default
  // (anthropic/claude-sonnet-5.5 with no custom reasoning or service tier) to
  // openai/gpt-6-luna, leaving custom model choices untouched.
  `UPDATE ws_meta
     SET value = json_set(
       value,
       '$.model',
       json('{"kind":"gateway","model":"openai/gpt-6-luna"}')
     )
   WHERE key = 'presentationPrefs'
     AND json_valid(value)
     AND json_extract(value, '$.model.kind') = 'gateway'
     AND json_extract(value, '$.model.model') = 'anthropic/claude-sonnet-5.5'
     AND json_type(value, '$.model.reasoningLevel') IS NULL
     AND json_type(value, '$.model.serviceTier') IS NULL`,
  // A pull request is tracked once per URL, and threads link to it many to
  // many (src/server/pullRequests/store.ts). Rows that tracked one URL in
  // several workstreams become one: a snapshot that decodes before one that
  // doesn't, then the one GitHub answered for last, then the newest. Every old
  // row's thread becomes a link, whichever row is kept, and the kept snapshot
  // drops the workstream and thread it used to carry.
  `CREATE TABLE ws_pull_request_canonical (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    host_id TEXT NOT NULL,
    data TEXT NOT NULL,
    next_poll_at INTEGER,
    failures INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `INSERT INTO ws_pull_request_canonical
     (id, url, host_id, data, next_poll_at, failures, expires_at, created_at)
   SELECT id, url, host_id,
     CASE WHEN json_valid(data)
       THEN json_remove(data, '$.workstreamId', '$.threadId') ELSE data END,
     next_poll_at, failures, expires_at, created_at
   FROM (
     SELECT *, ROW_NUMBER() OVER (
       PARTITION BY url
       ORDER BY
         valid DESC,
         CASE WHEN valid THEN json_extract(data, '$.lastSuccessAt') ELSE 0 END DESC,
         created_at DESC,
         id
     ) AS pick
     FROM (
       SELECT *,
         CASE WHEN json_valid(data) THEN
           json_type(data, '$.id') IS 'text'
           AND json_type(data, '$.number') IS 'integer'
           AND json_type(data, '$.status') IS 'text'
           AND json_type(data, '$.lastSuccessAt') IN ('integer', 'real')
         ELSE 0 END AS valid
       FROM ws_pull_request
     )
   )
   WHERE pick = 1`,
  `CREATE TABLE ws_pull_request_legacy_link AS
   SELECT json_extract(data, '$.threadId') AS thread_id, url, created_at
   FROM ws_pull_request
   WHERE CASE WHEN json_valid(data) THEN
       json_type(data, '$.threadId') IS 'text'
       AND json_extract(data, '$.threadId') != ''
     ELSE 0 END`,
  "DROP TABLE ws_pull_request",
  "ALTER TABLE ws_pull_request_canonical RENAME TO ws_pull_request",
  `CREATE TABLE ws_thread_pull_request (
    thread_id TEXT NOT NULL,
    pr_id TEXT NOT NULL REFERENCES ws_pull_request(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'explicit',
    role TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (thread_id, pr_id)
  )`,
  "CREATE INDEX ws_thread_pr_pr ON ws_thread_pull_request(pr_id)",
  `INSERT OR IGNORE INTO ws_thread_pull_request
     (thread_id, pr_id, source, role, position, created_at)
   SELECT l.thread_id, p.id, 'explicit', NULL, 0, l.created_at
   FROM ws_pull_request_legacy_link l
   JOIN ws_pull_request p ON p.url = l.url
   ORDER BY l.created_at`,
  "DROP TABLE ws_pull_request_legacy_link",
  `CREATE TABLE ws_pr_watch (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, pr_id TEXT NOT NULL,
    url TEXT NOT NULL, events TEXT NOT NULL, note TEXT, baseline TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', expires_at INTEGER, created_at INTEGER NOT NULL,
    triggered_at INTEGER, trigger_summary TEXT, pending_wake TEXT
  )`,
  "CREATE INDEX ws_pr_watch_thread ON ws_pr_watch(thread_id, status)",
  "CREATE INDEX ws_pr_watch_pr ON ws_pr_watch(pr_id, status)",
  "CREATE INDEX ws_pr_watch_expiry ON ws_pr_watch(expires_at) WHERE status = 'active' AND pending_wake IS NULL",
  `CREATE TABLE ws_pr_review_session (
    session TEXT PRIMARY KEY, thread_id TEXT NOT NULL, status TEXT NOT NULL,
    data_json TEXT NOT NULL, updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_pr_review_thread ON ws_pr_review_session(thread_id, updated_at)",
  "ALTER TABLE ws_question ADD COLUMN review_history TEXT",
  // Pending enhanced-response compositions persisted across plugin reloads
  // (src/server/postTurn).
  `CREATE TABLE ws_post_turn_pending (
    message_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_post_turn_pending_thread ON ws_post_turn_pending (thread_id)",
  // "Ready for review" folded into "complete" as a thread status; stored
  // analyses and recaps keep their review steps and links under state "complete".
  `UPDATE ws_analysis
     SET result = json_set(result, '$.state', 'complete')
   WHERE json_valid(result) AND json_extract(result, '$.state') = 'review'`,
  `UPDATE ws_agent_recap
     SET recap = json_set(recap, '$.state', 'complete')
   WHERE recap IS NOT NULL AND json_valid(recap) AND json_extract(recap, '$.state') = 'review'`,
  // Earlier same-turn assistant message IDs absorbed into an enhanced response (for
  // example, context written immediately before an AskUserQuestion call).
  "ALTER TABLE ws_post_turn_document ADD COLUMN absorbed_message_ids TEXT",
  // Recorded outcomes when an assistant message did not produce a stored Turn
  // Enhanced response (failed, skipped, or model returned `none`), surfaced in debug mode.
  `CREATE TABLE ws_post_turn_issue (
    message_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    reason TEXT NOT NULL,
    trace_id TEXT,
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_post_turn_issue_thread ON ws_post_turn_issue (thread_id)",
  // System 1 drop-sensitivity signals per thread, keyed to latestAttentionAt
  // revision, with optional per-revision dismissal (src/server/upNextSignals.ts).
  `CREATE TABLE ws_up_next_signals (
    thread_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    at INTEGER NOT NULL,
    dismissed_revision INTEGER,
    result TEXT NOT NULL
  )`,
  // When the user's own message reached the thread after a watch's wake was
  // sent; BB rejects the wake on any later dispatch (src/server/prWatch).
  "ALTER TABLE ws_pr_watch ADD COLUMN superseded_at INTEGER",
  // One active watch per thread and pull request: keep the one holding a
  // matched wake, else the oldest, so duplicates cannot wake a thread twice.
  `UPDATE ws_pr_watch SET status = 'cancelled', pending_wake = NULL
   WHERE status = 'active' AND id NOT IN (
     SELECT id FROM (
       SELECT id, ROW_NUMBER() OVER (
         PARTITION BY thread_id, pr_id
         ORDER BY pending_wake IS NULL, created_at, id
       ) AS rank FROM ws_pr_watch WHERE status = 'active'
     ) WHERE rank = 1
   )`,
  "CREATE UNIQUE INDEX ws_pr_watch_one_active ON ws_pr_watch(thread_id, pr_id) WHERE status = 'active'",
  // Failed sends of the current Waiting recap's status check (src/server/recap.ts).
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_send_failures INTEGER NOT NULL DEFAULT 0",
  // Why a refused status check was sent early, so its retry is sent for the
  // same reason (src/server/recap.ts).
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_retry_reason TEXT",
  // When the current Waiting recap's status check first failed to send; its
  // retries stop two minutes later (src/server/recap.ts).
  "ALTER TABLE ws_agent_recap ADD COLUMN waiting_first_failure_at INTEGER",
  // Workstreams todos: personal and agent-captured items that feed into Up Next
  // (src/server/todos/store.ts).
  `CREATE TABLE ws_todo (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    notes TEXT,
    url TEXT,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'open',
    workstream_id TEXT,
    thread_id TEXT,
    due_at INTEGER,
    snoozed_until INTEGER,
    source TEXT NOT NULL DEFAULT 'user',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    completed_at INTEGER
  )`,
  "CREATE INDEX ws_todo_status ON ws_todo (status, updated_at DESC)",
  // Review and comment triage sessions (src/server/reviewTriage).
  `CREATE TABLE ws_review_triage_session (
    session TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_review_triage_thread ON ws_review_triage_session (thread_id, updated_at)",
  // Whether expiring without matching archives the thread once no active watch
  // remains (src/server/prWatch).
  "ALTER TABLE ws_pr_watch ADD COLUMN archive_on_timeout INTEGER NOT NULL DEFAULT 0",
  // Retire automatic workstream project learning and provisional composer
  // provenance; explicit manual/disabled project defaults remain.
  "DROP TABLE IF EXISTS ws_project_draft",
  "DROP TABLE IF EXISTS ws_project_thread",
  "DROP TABLE IF EXISTS ws_project_listing",
  "DROP TABLE IF EXISTS ws_project_suggestion",
  "DELETE FROM ws_meta WHERE key IN ('project-learning-since', 'project-learning-swept-at')",
  "UPDATE ws_workstream SET project_id = NULL, project_source = NULL WHERE project_source = 'learned'",
  "UPDATE ws_thread_workstream SET source = 'automatic' WHERE source = 'composer'",
  "DELETE FROM ws_journal WHERE action = 'project-learned'",
  // Whether the watched pull request merging without matching archives the
  // thread once no active watch remains (src/server/prWatch).
  "ALTER TABLE ws_pr_watch ADD COLUMN archive_on_merge INTEGER NOT NULL DEFAULT 0",
  // Rename archive_on_merge to archive_on_close so watches archive on either
  // merge or close without matching (src/server/prWatch).
  "ALTER TABLE ws_pr_watch RENAME COLUMN archive_on_merge TO archive_on_close",
  // Per-revision dismissal of fallback suggested next actions synthesized when
  // an agent ended a turn without calling WorkstreamsRecap (src/server/analyzer.ts).
  "ALTER TABLE ws_analysis ADD COLUMN next_dismissed_revision INTEGER",
  // Semantic thread embeddings over ws_analysis plus cached structural signals
  // (edited file paths and @thread: mentions) for related/search queries
  // (src/server/embeddings).
  `CREATE TABLE ws_thread_embedding (
    thread_id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    dimensions INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    vector BLOB NOT NULL,
    files_json TEXT,
    mentions_json TEXT,
    signals_revision INTEGER,
    embedded_at INTEGER NOT NULL
  )`,
  "CREATE INDEX ws_thread_embedding_model ON ws_thread_embedding (model, dimensions)",
  // Splits are now proposed inside the unified tidy pass over visible threads
  // (`op: "split"`). Retire standalone split traces and any pending legacy
  // split suggestions, and normalize historical split rows to `edit`.
  "DELETE FROM ws_trace_link WHERE trace_id IN (SELECT id FROM ws_trace WHERE kind = 'split')",
  "DELETE FROM ws_trace WHERE kind = 'split'",
  `UPDATE ws_suggestion SET status = 'stale', detail = 'Superseded by unified organizing suggestions.'
   WHERE kind = 'split' AND status = 'pending'`,
  "UPDATE ws_suggestion SET kind = 'edit' WHERE kind = 'split'",
  // Drop columns left behind when recap reminders were retired.
  "ALTER TABLE ws_agent_recap DROP COLUMN intercepts",
  "ALTER TABLE ws_agent_recap DROP COLUMN checked_seq",
  "ALTER TABLE ws_agent_recap DROP COLUMN capped",
  "ALTER TABLE ws_agent_recap DROP COLUMN reminder_token",
  "ALTER TABLE ws_agent_recap DROP COLUMN proven",
  "ALTER TABLE ws_agent_recap DROP COLUMN accepted_turn",
  // Split hints were retired: tidy assesses splits directly from visible threads.
  "DELETE FROM ws_meta WHERE key = 'split_requests'",
  // Persistent pull request watches record how many wakes each watch sent and
  // which wake sequence was last superseded by a user message
  // (src/server/prWatch).
  "ALTER TABLE ws_pr_watch ADD COLUMN wake_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE ws_pr_watch ADD COLUMN superseded_wake INTEGER NOT NULL DEFAULT 0",
  "UPDATE ws_pr_watch SET wake_count = 1 WHERE status = 'triggered' OR triggered_at IS NOT NULL",
  "UPDATE ws_pr_watch SET superseded_wake = wake_count WHERE superseded_at IS NOT NULL",
];

export function openDatabase(bb: BbPluginApi): Database {
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  return db;
}

export function getMeta(db: Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM ws_meta WHERE key = ?").get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: Database, key: string, value: string): void {
  db.prepare(
    "INSERT INTO ws_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}
