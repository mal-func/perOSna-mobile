# PerOSna Mobile — Software Requirements Specification (SRS)

**Document version:** 1.2  
**Status:** Current mobile acceptance baseline, with owner-approved product decisions  
**Target:** Android application, Expo / React Native, local SQLite  
**Implementation branch:** `mobile/offline-first`  
**Last reviewed:** December 24, 2026

> **Source and precedence:** the original web-app baseline is preserved in [perosna-webapp-srs-v3.md](../reference/perosna-webapp-srs-v3.md). This mobile SRS is the offline implementation/acceptance document. The owner's later decisions supersede the original SRS where they specify a different product: exactly three primary levels (life area → activity → action), no Inbox, people attached to Actions, quick capture into contextual placeholders, and resources as consumption records. See [mobile-web-srd-alignment.md](mobile-web-srd-alignment.md) for the complete comparison. Historical requirements below are interpreted through those decisions.

## 1. Purpose

This document specifies the requirements for the PerOSna mobile application as a self-contained, offline-only Android application. It derives the product requirements from the web application's product philosophy, domain contracts, database design, and planning/recurrence SRS.

The mobile application is intended to preserve continuity across a person's pursuits. It must remember what the person is doing, what they have done, what they learned, what is connected, and where they can resume later. It is not merely a task list or a single timer.

This document distinguishes:
- **Required behaviour:** what the mobile product must do.
- **Current implementation status:** whether the reviewed branch implements and verifies it.
- **Release gates:** what must be completed before the app can be relied on as the user's primary data store or described as production-ready.

A requirement marked implemented is not automatically considered verified on a physical Android device.

## 2. Scope

### 2.1 In scope

- A single-user Android app that works without an account, backend, or network connection.
- Local SQLite persistence as the authoritative source of truth.
- Life areas, activities, actions, supporting notes/ideas, resource-use records, and typed relationships.
- Contextual quick capture into Uncategorised / Untitled activity / Untitled action placeholders; there is no Inbox workflow.
- Concurrent Focus and Background tracking sessions, focus groups, session history, corrections, and elapsed-time metrics.
- Actual and Planned timelines, calendar, schedules, recurrence, and local reminders.
- Global and contextual discovery, item details, and re-entry context.
- Encrypted backup export and non-destructive restore.
- A local event/change log that preserves history and leaves a future synchronization path open.

### 2.2 Explicitly out of scope for this milestone

- Cloud authentication and account onboarding.
- Required connectivity or server-dependent local operations.
- Cross-device synchronization, conflict resolution, and server acknowledgement.
- AI-based summarization, classification, recommendations, or context reconstruction.
- Push notifications delivered by a remote provider.
- A web/mobile shared UI.

Future synchronization must remain an optional adapter over local data. It must not make local reads or writes wait for a server.

## 3. Product principles

1. **Continuity over focus:** multiple pursuits may remain active, paused, dormant, or revisited.
2. **Activities and knowledge belong together:** activity history, notes, ideas, resource use and relationships must be linkable.
3. **Capture with minimal classification:** quick capture creates or reuses missing hierarchy placeholders in the current context; it does not create a separate Inbox.
4. **Graph underneath, useful views above:** the graph is the data model; users should not be forced to navigate one giant graph.
5. **Hierarchy and relationships are different:** primary parentage is distinct from cross-links.
6. **Contextual resumption:** opening an older pursuit should expose its recent history, current state, re-entry note, relevant connections, and next step.
7. **No AI or network dependency:** capture, search, persistence, editing, linking, tracking, planning, and resumption must work locally.
8. **Low maintenance overhead:** common operations should be quick and should not require extensive manual organization.

## 4. Users and operating environment

- Primary user: one person using one Android device.
- Supported environment: Android phone; emulator is supported for development and functional testing.
- Local database: SQLite stored in the app's private application storage.
- Native capabilities: Android local notifications, document picker, and system file sharing.
- Network: optional and unused by core mobile workflows.
- Time: persist instants in UTC; retain date-only values as dates; retain IANA timezone identifiers for local schedules and recurrence.

## 5. Terminology and information model

### 5.1 Primary hierarchy

The primary navigable hierarchy has exactly three levels:

1. **Life area:** broad domain such as Research, Career, Health, Personal, Music, Fitness or Finance. A first-run installation may seed these as starter categories.
2. **Activity:** an ongoing or bounded pursuit, subject, project, skill or repeatable practice.
3. **Action:** a concrete task or unit of work belonging to an activity.

No subject/pursuit/activity synonyms create additional levels. Notes and ideas are supporting records under actions, not hierarchy levels.

### 5.2 Other node types

The mobile product exposes notes and ideas as supporting records under actions. Resources are finite balances in an append-only ledger (general entries need no action); time is derived from tracking. Items are identifiable objects with one ID shared between actions, and Metrics are manual measurements; none of them is a hierarchy level. People are attached to Actions (not a hierarchy level or destination). Each has a unique ID; the same record is reused across Actions, which relates those Actions and their Activities. A person can carry a note. Idle / unrecorded time is derived from the first tracked session: any interval with nothing running.

### 5.3 Relationships

- Each node may have at most one primary hierarchical parent.
- Primary hierarchy edges may be represented as `contains` (parent to child) or `part of` (child to parent).
- Cross-links are independent typed relationships and may connect nodes across life areas and pursuits.
- Cross-links must not be interpreted as hierarchy edges.
- The system must prevent self-links, duplicate equivalent links, multiple primary parents, and hierarchy cycles.

### 5.4 Tracking model

A tracking session has one current state: `focus`, `background`, `paused`, or `completed`. Different sessions may be Focus or Background simultaneously.

Each active session has exactly one open segment matching its current mode. Paused and completed sessions have no open segment. Pause, resume, mode changes, and completion must preserve interval history.

A focus group is grouping metadata, not an exclusive timer lock.

Unclassified elapsed time is derived as the complement of assigned intervals after the user's tracking-start boundary. It is not represented by a competing timer.

### 5.5 Planned versus actual

Schedules and recurrence occurrences represent intent. Actual duration comes only from tracking segments. Target duration, planned duration, and completed occurrence status must not be reported as actual elapsed time.

## 6. Functional requirements

Priority definitions:
- **P0 — data integrity / offline core:** required before relying on the mobile app as the primary store.
- **P1 — product completeness:** required for parity with the intended PerOSna workflows.
- **P2 — later enhancement:** useful, but not a blocker for the first usable offline release.

### FR-001 — Offline startup and operation (P0)

The application shall start and expose core functionality without an account, backend, or network connection.

- Home, Explore, Timeline, Resources, Search, item details, planning, calendar, history and data-management screens shall read from local storage.
- Local mutations shall not issue network requests.
- Authentication and sync adapters may exist but shall not be imported or invoked by core screens, startup, screen focus, or local writes.
- A network failure shall never be reported as failure of a local operation.

**Acceptance:** install the app, enable airplane mode, cold-launch it, and complete create/read/update/archive/search/tracking/planning/backup workflows without a network connection.

**Reviewed status:** Implemented by architecture and offline-boundary checks; native end-to-end verification remains incomplete.

### FR-002 — Local persistence and migration (P0)

The application shall use SQLite as the source of truth.

- Data shall persist across navigation, app backgrounding, force-stop, and device restart.
- Database initialization and migrations shall be forward-only and transactional.
- Foreign-key integrity shall be enabled.
- A failed transaction shall roll back all related writes.
- A newer unsupported database version shall fail safely without destructive downgrade.
- Each user mutation that requires history shall write its entity state, domain event, and change-log operation atomically.

**Acceptance:** create records, force-stop and reopen the app, restart the emulator/device, and verify records and history. Test every supported migration path and transaction rollback.

**Reviewed status:** Schema versions 1–10, SQLite migration tests and offline-boundary checks are in the mobile CI workflow; full native Android lifecycle verification remains pending.

### FR-003 — Node creation and editing (P0)

The user shall be able to create, inspect, edit, archive, and restore supported node types.

- A node shall have a stable UUID, type, title, optional description, properties, lifecycle status, and timestamps.
- Blank titles shall be rejected.
- Editing one field shall not erase unrelated properties.
- Archiving shall hide an item from active views without deleting its history or relationships.
- Restoring shall return the item to active views.
- A task/activity completion state shall be distinct from archival.

**Reviewed status (updated 2026-12-24):** Create/edit/archive/restore and the three-level node model are implemented. Action completion is distinct from archival. Item pages expose the requested contextual summary, schedules, checkpoints and supporting records; a broader structured-property editor remains outside the current mobile scope.

### FR-004 — Hierarchy navigation and integrity (P0)

The user shall be able to navigate exactly three primary levels: life areas, activities and actions.

- Activities may represent subjects, pursuits, projects or practices, but these are not additional hierarchy levels or alternate UI categories.
- Actions represent concrete tasks or units of work under an activity.
- Notes and ideas are supporting records under actions, not additional hierarchy levels.
- A node shall have at most one primary parent.
- Parent changes shall validate node types, reject cycles, and preserve a valid hierarchy.
- The same node shall appear in different views without being duplicated.

**Acceptance:** create a life area, activity and action; navigate in both directions; move/reparent a node; reject invalid parent types, multiple parents and cycles; confirm that cross-links do not change hierarchy navigation.

**Reviewed status (updated 2026-12-24):** Three-level normalization, parent-type rules, one-parent constraints and hierarchy triggers are implemented and SQLite-tested. Explore and item pages provide life-area → activity → action navigation; reparenting and cross-links remain separate. Physical-device and large-data acceptance remain open.

### FR-005 — Typed cross-relationships (P1)

The user shall be able to create, inspect, edit and remove typed cross-links between nodes.

- Relationships shall have stable IDs, source, target, type and optional properties.
- Incoming and outgoing relationships shall be inspectable from Explore and item context.
- Relationship changes and deletions shall be recorded in append-only history.
- Relationship editing shall not mutate primary parentage.
- Derived related-item suggestions may be shown when actions in different activities share a non-time, non-money resource type. These suggestions must be distinguishable from explicit user-created graph edges.
- Temporal proximity alone must never create a conceptual relationship.

**Reviewed status:** Explicit typed cross-links and derived shared-resource suggestions are implemented. SQLite tests cover resource-derived relationships and ensure money use does not create spurious links.

### FR-006 — Contextual quick capture (P0)

The user shall be able to capture a note, idea or action from Home or from a life area, activity or action page without manually constructing missing hierarchy levels.

- Global capture is filed under Uncategorised → Untitled activity → Untitled action.
- Capture inside a life area creates/reuses an Untitled activity and Untitled action within that area.
- Capture inside an activity creates/reuses an Untitled action within that activity.
- Capture inside an action attaches supporting notes/ideas to that action.
- Placeholder creation and capture persistence shall be transactional and idempotent at the operation boundary.
- No Inbox destination or later classification queue is presented.

**Reviewed status:** Implemented in the three-level capture repository and SQLite tests. Physical-device capture speed/usability remains to be accepted.

### FR-007 — Tracking sessions (P0)

The user shall be able to start multiple concurrent Focus and Background sessions.

- A session may target a node or be unassigned where supported.
- Each session shall support explicit pause, resume, Focus/Background mode change, and completion transitions.
- Paused sessions shall remain visible and resumable.
- A session transition shall atomically close/open segments and update the current-state projection.
- The system shall not enforce an exactly-one-active-session invariant.
- Elapsed time shall be derived from persisted segment timestamps, not timer ticks.

**Reviewed status:** Shared domain engine and local repository implement concurrent sessions and transitions; domain tests pass. Native lifecycle behaviour still needs testing.

### FR-008 — Focus groups (P1)

The user shall be able to group concurrent Focus sessions.

- Focus groups shall not prevent other Focus sessions from running.
- Sessions may join and leave groups while retaining membership history.
- Pausing/completing a session shall not erase its historical membership.
- The user shall be able to close a group.

**Reviewed status:** Implemented in the local tracking model and Home workflow; physical use remains unverified.

### FR-009 — Inactivity safeguards (P1)

The app shall identify sessions that may have been left running unintentionally.

- Ordinary active sessions shall be eligible for inactivity review after the configured threshold.
- Persistent Background sessions may be exempt.
- The user shall be able to confirm that a session is still active.
- Review acknowledgement shall be persisted.

**Reviewed status:** Implemented in the domain/repository and Home UI; test on device, including background/force-stop behaviour.

### FR-010 — Historical tracking corrections (P0)

The user shall be able to correct historical session intervals without rewriting source history.

- A correction shall contain a reason, corrected segments, and correction timestamp.
- Corrected intervals shall be positive, ordered, non-overlapping, and not extend beyond the correction time.
- Corrections shall be append-only overlays.
- Original segments and previous corrections shall remain available for audit.
- Timeline and metrics shall use the effective correction view.

**Reviewed status:** Implemented in shared domain logic and Timeline workflow; verify the complete edit flow on Android.

### FR-011 — Tracking metrics (P0)

The application shall distinguish:
- Focus duration.
- Background duration.
- Gross tracked duration, where overlaps count more than once.
- Unique elapsed duration, where overlaps count once.
- Unclassified elapsed duration after the tracking-start boundary.
- Planned and target duration, separately from actual duration.

**Reviewed status:** Implemented in the shared domain engine and Home/Timeline read models; domain tests pass.

### FR-012 — Actual timeline (P0)

The user shall be able to inspect historical tracking activity by day and week.

- Concurrent sessions shall appear in separate lanes or otherwise remain distinguishable.
- The timeline shall show Focus/Background intervals and relevant events/transitions.
- The user shall be able to scope a timeline to a node and its primary descendants.
- Historical corrections shall affect the displayed effective intervals without deleting the original event history.

**Reviewed status (updated 2026-12-26):** Implemented as one horizontal axis used on Home, item pages and the Timeline tab; concurrent sessions use secondary lanes, and interval details show correction history. Native usability testing remains pending.

### FR-013 — Planning schedules (P1)

The user shall be able to create, inspect, edit, and cancel schedules independently of actual tracking sessions.

Supported schedule kinds:
- Period.
- Time block.
- Deadline.
- User-level availability window.

Requirements:
- Node-attached schedules shall target a valid schedulable node.
- Availability shall be user-level and shall not be attached to a node.
- Date-only boundaries shall remain date-only; the app shall not invent a time.
- A deadline shall remain distinct from a planned end.
- Timezone shall be retained for local interpretation.
- Schedule edits and cancellation shall be recorded in history.

**Reviewed status (updated 2026-12-22):** The Plan UI now creates, inspects, edits, and cancels time blocks, date-only periods, deadlines, and user-level availability windows. Date-only boundaries remain date-only; availability has no node target. SQLite repository tests cover all four kinds and period/deadline edits. Physical Android date/time usability remains unverified.

### FR-014 — Recurrence (P1)

The user shall be able to create and manage daily, weekly, monthly, and custom recurrence definitions.

- A recurrence definition shall be separate from each generated occurrence.
- Definitions shall support interval, weekday selection where applicable, local time, timezone, start/end dates, and optional duration.
- Occurrence materialization shall be idempotent.
- Editing a rule shall not rewrite completed historical occurrences.
- Occurrences shall support pending, in-progress, completed, skipped, dismissed, overdue, and rescheduled states.
- Rescheduling shall preserve the original occurrence and link the replacement.
- Pausing, resuming, and ending a rule shall preserve existing occurrence history.
- Date generation shall use local calendar semantics and timezone rules, not fixed 24-hour UTC increments.

**Reviewed status:** Domain engine and local repository implement recurrence generation and lifecycle. Plan UI exposes recurrence creation/editing and occurrence actions; verify timezone, rule-edit, and rescheduling behaviour on Android.

### FR-015 — Reminders (P1)

The app shall support local reminders for one-off schedules and recurrence occurrences.

- Reminder intent shall be persisted before requesting OS delivery.
- Notification permission denial shall not erase the local reminder.
- The app shall reconcile persisted reminders with native scheduler state on launch and resume.
- Notification IDs shall be treated as device-specific and shall not be reused after backup restore.
- Tapping a notification shall open the relevant node or planning item and record the open event.
- The user shall be able to cancel, snooze, and dismiss reminders.
- Delivery failures shall be retryable and shall not block app startup.
- A date-only occurrence shall require an explicit reminder instant; the app shall not infer midnight.

**Reviewed status (updated 2026-12-22):** Local reminders now cover recurrence occurrences and one-off timed schedules. The user can snooze or dismiss occurrence and schedule reminders; snoozing updates the persisted fire time and reconciles native delivery. Permission-denied intent remains stored, and schedule notification taps route back to the schedule editor. Automated lifecycle tests cover snooze, dismissal, one-off creation/cancellation, and permission denial. Physical notification delivery, permission re-enable, and reboot/rescheduling remain unverified.

### FR-016 — Calendar (P1)

The user shall be able to inspect a month grid and a selected-day agenda containing planned schedules and recurrence occurrences.

- Calendar data shall be derived from local schedules and occurrences.
- A selected date shall retain date-only semantics.
- Opening a planned item shall navigate to its edit/detail workflow.
- Actual tracking shall remain separate from planned calendar entries.

**Reviewed status (updated 2026-12-22):** Local Calendar shows time blocks, periods, deadlines, recurrence occurrences and date-only milestones. Milestone entries open their event/moment detail screen. Verify edge cases around timezone and date-only values on Android.

### FR-017 — Global and contextual search (P1)

The user shall be able to search locally across node titles, descriptions and structured properties.

- Results shall be grouped or filterable by node type.
- Archived items shall be optionally included.
- Selecting a result shall expose its details and connected items.
- Search shall not require a server or network.
- Contextual search shall support narrowing results to a selected life area, activity or action.

**Reviewed status (updated 2026-12-24):** Global local search covers titles/descriptions, type filters, archived filtering, hierarchy scope and incremental 100-result pages. Results expose hierarchy breadcrumbs and connected items. Property-specific query filters and physical-device usability remain to be validated.

### FR-018 — Item detail and contextual resumption (P0)

An item detail screen shall help the user resume older work.

It shall expose:
- Recent actual work and session start/end context.
- Re-entry note and next step.
- Checkpoints first on action pages.
- Child activities/actions where applicable.
- Relevant resources and connection counts.
- A horizontal chronology of tracked sessions, planned work and unplanned actions.
- A separate event history rather than raw node-created/node-updated events in Home.

**Reviewed status (updated 2026-12-26):** Item pages expose running sessions in scope, recent work, re-entry context, next step, checkpoints, planned work, resource and measurement summaries, items, connection counts and the scoped time axis. It does not reproduce every descendant event, which remains in History.

### FR-019 — Activity and task management (P1)

Activities shall support optional actions without forcing every activity into a checklist.

- Users shall be able to create, edit, complete, reopen where appropriate and archive actions.
- Actions shall remain connected to their parent activity.
- Action status shall be distinct from node archival.
- Activities shall expose recent work, checkpoints where applicable, next steps, sessions, time totals and linked resources.
- Scheduling an action shall be optional and shall support a date and time.

**Reviewed status (updated 2026-12-24):** Actions can be created under activities, scheduled, tracked, completed/reopened and given checkpoints, notes and next-step context. People can be added to an Action. Richer task prioritisation and bulk task management are not part of the current mobile UI.

### FR-020 — Resource consumption and reporting (P1)

Resources shall be finite, depletable quantities, not another primary hierarchy category. A balance is the sum of its ledger rows (opening, addition, consumption, adjustment, reversal); corrections add rows and never edit them. Each resource type is one account.

Items shall be created from an action, keep their origin and be reused by reference. Metrics shall declare how values aggregate (total, latest, average, average per day) and may be recorded without an action. See the [redesign specification](../reference/perosna-mobile-redesign-spec.md) for Home, Timeline and page requirements.

- Tracked time is derived automatically from actual tracking segments.
- Money and user-defined units may be logged against an action; logging from a higher context creates/reuses the required placeholder action.
- The Resources destination shall aggregate totals and show distribution by life area, activity and action.
- Derived related-item suggestions may use shared non-time, non-money resource types; temporal proximity alone must never create a conceptual relationship.
- People are attached to Actions (not a hierarchy level or destination). Each has a unique ID; the same record is reused across Actions, which relates those Actions and their Activities. A person can carry a note.

**Reviewed status:** Resource logging, aggregation and hierarchy drill-down are implemented and covered by SQLite tests. Shared-resource derived relationships are implemented; richer resource analytics remain a product-completeness area.

### FR-021 — Graph exploration (P2)

The user shall be able to inspect the graph as an alternate view of the same records.

- Users shall be able to select a focus node and inspect incoming/outgoing connections.
- Explicit relationship types shall be visible and editable.
- Derived resource-based suggestions shall remain distinguishable from explicit graph edges.
- The graph shall support progressive detail and remain usable as the graph grows.
- The graph shall not replace chronological navigation as the default.

**Reviewed status (updated 2026-12-24):** Explore contains explicit typed relationships and a bounded direct-neighbour graph with search, filtering, pinch zoom and panning. Derived related-item suggestions use shared non-time/non-money resource types. Multi-hop exploration, clustering and large-graph performance remain incomplete.

### FR-022 — Encrypted backup export (P0)

The user shall be able to export a consistent encrypted snapshot of local data.

- The export shall include all user data required to reconstruct the local database, including nodes, relationships, tracking sessions/segments, corrections, schedules, recurrence, occurrences, reminders, events and change log. Legacy Inbox tables may remain in backup compatibility data, but there is no active Inbox workflow.
- Export shall read a consistent SQLite snapshot.
- Encryption shall use authenticated encryption and a password-based key derivation function.
- The passphrase shall not be stored by the app.
- Native notification IDs shall be stripped/replaced with device-neutral reminder intent.

**Reviewed status:** Implemented in code; encrypted backup integration tests cover relational data and larger datasets. Native Android file-sharing still requires device verification.

### FR-023 — Non-destructive backup restore (P0)

The user shall be able to restore an encrypted backup into a fresh or existing installation.

- Wrong passphrases and malformed/tampered files shall fail safely.
- Restore shall be transactional.
- Existing records shall never be overwritten by merge restore.
- Duplicate records shall be skipped safely.
- Foreign-key consistency shall be preserved.
- Device-specific notification IDs shall be recreated only by the receiving device's scheduler after permission is granted.

**Reviewed status (updated 2026-12-22):** Implemented and automated-tested, including fresh-install tracking boundary, broken-link and invalid-row rejection, duplicate occurrence merging, newer-version rejection and a non-destructive verify step (`restore.sqlite.test.ts`). Native document-picker import and post-restore reminder delivery are not device-tested.

### FR-024 — Navigation and screen hierarchy (P1)

The four primary destinations shall be Home, Explore, Timeline and Resources. Calendar, Search, Settings, History and Backup shall remain secondary routes reachable from Home or contextual screens.

There shall be no Inbox or Workspace destination. Life area and activity pages prioritise recent work, actions prioritise checkpoints, and graph navigation belongs in Explore rather than being embedded throughout item pages.

**Reviewed status:** Four icon-labelled tabs and secondary routes are implemented. Physical-device checks for system navigation-bar overlap and small-screen usability remain open.

### FR-025 — Starter life areas and deletion with historical preservation (P0)

On a new installation with no user-created life areas, the app shall seed these starter categories once:

- Research
- Career
- Health
- Personal
- Music
- Fitness
- Finance

Starter categories are ordinary user-owned life areas: users may rename, edit, archive or delete them. Seeding shall not re-create a category after the user deletes it. When upgrading an existing database, seed the defaults only if it has no user-created life areas (an Uncategorised placeholder alone does not count as a user-created area).

Users shall be able to delete a life area, activity or action.

- Deleting a life area deletes that life area and all primary descendants (activities, actions and supporting notes/ideas).
- Deleting an activity deletes that activity and all primary descendants.
- Deleting an action deletes that action and its supporting records.
- Deletion is a logical removal, not a physical row deletion. Preserve node identity, hierarchy links, sessions, segments, corrections, resource entries, attachments, event history and backup data.
- Cancel future schedules and reminders, end recurrence rules, and dismiss pending occurrences belonging to the deleted subtree.
- Historical sessions retain their original node reference for auditability, but their elapsed intervals are no longer attributed to the removed category. Count those intervals as Uncategorised time in tracking metrics and the global timeline.
- The timeline shall show the Uncategorised lane and identify the removed category (life area, activity or action) responsible for the historical interval.
- Resource consumption attached to deleted descendants shall remain in aggregate totals and appear under an Uncategorised (removed categories) row.
- Starter life areas shall use stable identifiers across installations so backup restore does not duplicate them. A restored deletion tombstone shall keep the corresponding starter category and its descendants removed.
- Active sessions may continue, but Home shall identify them as Uncategorised and must not navigate to a deleted item.

**Reviewed status (2026-12-24):** Implemented with schema v10 starter-category seeding, subtree soft deletion, planning/reminder cancellation, preserved historical rows, unclassified timeline metrics and resource-report aggregation. Automated SQLite regression tests cover seeding, deletion cascades, preserved sessions, unclassified time and resource totals. Physical-device confirmation remains open.

## 7. Non-functional requirements

### NFR-001 — Offline independence (P0)

Core workflows shall not depend on internet connectivity, authentication, remote validation, or server availability.

### NFR-002 — Data durability (P0)

Committed local mutations shall survive app restarts and device restarts. Multi-record changes shall be atomic.

### NFR-003 — Data integrity (P0)

- Foreign keys shall be enabled.
- UUIDs shall be stable.
- Instants shall be stored in UTC.
- Date-only values shall remain date-only.
- Timezone identifiers shall be IANA names.
- Primary hierarchy shall be acyclic and have at most one parent per child.
- Domain event history and correction records shall be append-only.

### NFR-004 — Backup security (P0)

Backups shall use authenticated encryption. The app shall never claim that a backup is recoverable without the user's passphrase. Backup restore shall reject unsupported formats and malformed payloads.

The live SQLite database is stored in the Android app's private storage. The reviewed implementation encrypts exported backups; it does not add a separate application-level encryption layer to the live database. If application-level database encryption is required, it must be specified and implemented separately.

### NFR-005 — Performance and scale (P1)

- Common local reads and writes shall remain responsive for ordinary personal datasets.
- Queries shall use appropriate indexes.
- Large result sets shall use explicit limits with pagination or continuation rather than silently hiding older records.
- Graph and timeline queries shall be scoped where practical.

Search and history lists use local pagination. The graph remains a bounded direct-neighbour view and requires additional large-network scale testing.

### NFR-006 — Reliability (P0)

Notification failures, unavailable native notification APIs, or denied permissions shall not prevent local app startup or local data operations.

### NFR-007 — Maintainability and future sync compatibility (P1)

- Shared domain logic shall remain platform-independent.
- Local repository code shall isolate SQLite from UI components.
- Every sync-relevant local mutation shall have stable identity and a durable local change-log operation.
- Future synchronization shall be optional and shall never replace SQLite as the local read/write authority.
- Migrations and backup format versions shall be managed independently.

### NFR-008 — Usability (P1)

- Capture and common tracking actions shall require few steps.
- The hierarchy shall be understandable on a phone.
- Item details shall make resumption easy.
- Empty, error, permission-denied, and offline states shall be explicit.
- Destructive actions shall require confirmation.

## 8. Data requirements

The local database shall persist at least the following logical entities:

- Memory nodes and typed relationships.
- Tracking sessions, segments, focus groups, and group membership history.
- Tracking-start boundary and tracking corrections.
- Planning schedules.
- Recurrence definitions and materialized occurrences.
- Reminders and native delivery metadata.
- Append-only domain events.
- Local change log/outbox operations.
- Legacy Inbox table rows retained only for migration/backup compatibility; no current Inbox workflow.
- Schema and backup-format version metadata.

A mutation that changes domain state and requires history shall commit the entity mutation, domain event, and change-log operation in one transaction.

## 9. External interface requirements

### 9.1 Android notifications

- Request notification permission only in a user-initiated reminder workflow.
- Persist reminder intent even if permission is denied.
- Reconcile scheduled notification state when the app starts or returns to foreground.
- Use stable reminder identity in notification payloads; native scheduler identifiers remain device-local.

### 9.2 File export and import

- Export shall use the Android system share sheet or document/file destination.
- Import shall use the Android document picker.
- File size limits and unsupported format errors shall be visible.
- Restore shall not silently replace local data.

### 9.3 Development and diagnostics

- Development builds may use Metro/Expo tooling.
- Standalone release builds shall include the JavaScript bundle and operate without a development server.
- Logs shall make local persistence and native notification failures diagnosable without requiring network access.

## 10. Acceptance test plan

The offline-only release shall not be accepted solely on typechecking or unit tests. The following end-to-end scenarios are required on an Android emulator and then a physical Android device.

1. **First launch offline:** clear app data, enable airplane mode, launch, and create a life area, activity and action.
2. **Hierarchy integrity:** create valid nested nodes; attempt invalid parent assignments, multiple parents, self-links, and cycles; confirm rejection.
3. **Persistence:** edit, archive, restore, force-stop, relaunch, and restart the device; verify data and relationships.
4. **Tracking concurrency:** run multiple Focus and Background sessions concurrently; pause, resume, change mode, and complete them.
5. **Tracking lifecycle:** background the app, kill the process, relaunch, and verify active segments and elapsed duration.
6. **Metrics:** compare Focus, Background, gross, unique, and unclassified elapsed values with known overlapping intervals.
7. **Historical corrections:** correct an interval; verify corrected timeline/metrics and retained original history.
8. **Contextual resumption:** save notes/checkpoint/next step; leave the pursuit; reopen it and verify the information is visible.
9. **Planning:** create time blocks, periods, deadlines, and availability; verify date-only and timezone behaviour.
10. **Recurrence:** test daily, weekly, monthly, and custom rules; pause/resume/end; edit future definitions; complete, skip, and reschedule occurrences.
11. **Reminders:** test permission granted/denied/re-enabled, notification tap navigation, cancellation, snooze/dismiss, app restart, and device reboot.
12. **Search:** search titles, descriptions, properties, archived items, and a selected hierarchy scope.
13. **Relationships:** create/edit/remove cross-links; verify hierarchy is unchanged and history is recorded.
14. **Quick capture:** capture globally and from life-area/activity/action context; verify placeholder reuse and three-level parentage.
15. **Resources:** log time/money/custom units against actions; verify aggregate totals, hierarchy drill-down and derived relations from shared non-time/non-money resources.
16. **Backup round trip:** export encrypted backup, restore into a fresh install, verify every supported entity family and relationships, then restore into an existing install and confirm merge behaviour.
17. **Backup failure cases:** wrong passphrase, tampered file, malformed payload, duplicate data, interrupted restore, and oversized file.
18. **No-network regression:** repeat core workflows with airplane mode enabled and confirm no network/authentication error is surfaced.
19. **Release build:** create a signed Android release, install/update it, and verify database migration and backup compatibility.
20. **Starter categories and deletion:** verify first-run defaults, no duplicate reseeding after deletion, deleting an activity/life area cascades to descendants, future schedules/reminders stop, historical time/resources remain available as Uncategorised with the removed category identified, and restoring an encrypted backup to a fresh install preserves deletion tombstones without duplicating starter areas.

## 11. Implementation traceability at current branch review

| Requirement area | Current implementation | Remaining verification or gap |
|---|---|---|
| Offline startup and local SQLite | Implemented; local database is authoritative and offline-boundary checks exist | Physical-device lifecycle acceptance remains open |
| Schema migrations and hierarchy integrity | Schema v11; three-level migration, resource ledger, items and metrics, lifecycle-aware views and hierarchy triggers | Upgrade from older installed versions on a physical device |
| Primary hierarchy | Life area → activity → action; notes/ideas remain supporting records | Review all edge cases with realistic user data |
| Starter categories and deletion | Seven one-time starter life areas; cascading logical deletion; preserved history and Uncategorised time/resources | Physical-device confirmation; no in-app undo for deleted items |
| Quick capture | Contextual placeholder creation; no Inbox UI or classification queue | Phone usability and capture latency |
| Concurrent tracking | Multiple Focus/Background sessions, pause/resume/complete, focus groups, inactivity review and corrections | Process death, reboot and long-running session acceptance on device |
| Duration metrics | Focus, Background, gross, unique and unclassified duration calculations | Cross-check long-range totals on device |
| Planning and calendar | Date/time blocks, date-only plans, deadlines, multi-day periods, targets and recurring occurrences | DST/time-zone and long-duration period edge cases |
| Recurrence and reminders | Daily/weekly/monthly/custom intervals, this-and-future edits, snooze/dismiss and local reminder reconciliation | Physical delivery, permissions and reboot recovery |
| Home and contextual pages | Recent work, start/end/checkpoint details, pick-up suggestions, ongoing periods, checkpoints-first action pages | UI acceptance across small screens and keyboard-open states |
| Resources, items, metrics and derived relations | Append-only resource ledger, idle time, items shared between actions, manual metrics rolled up per level, suggestions from shared people, items and non-money resources | Broader analytics and large-data performance |
| People | Add, reuse and remove people on Actions; person pages, notes and search; derived relations | Device acceptance |
| Search and graph | Contextual search, graph relationships and pinch zoom | Large-network performance, accessibility and device acceptance |
| Timeline and history | One NOW-centred axis with actual, unaccounted and planned time, correction details, planned-versus-actual, long-press scheduling on item timelines and a separate event history | Timeline is not a full event-by-event reconstruction of every descendant |
| Backup and restore | Authenticated encrypted export, verification and non-destructive merge logic | Native share/picker, restore and failure recovery on a physical device |
| Keyboard and navigation | Android resize mode, keyboard-aware scrolling, icon-labelled tabs and safe-area layout | Physical-device keyboard/system-bar acceptance |
| CI | Mobile/domain tests, schema and offline-boundary checks, Expo validation, Android build and emulator workflows | Latest code changes must complete the PR workflow; CI is not physical-device verification |
| Signed release and device validation | Not completed | Production signing, install/upgrade and physical acceptance required |
| Cross-device sync | Intentionally deferred | Implement full entity coverage and conflict handling only after offline acceptance |
## 12. Release decision

The current branch includes one-time starter life areas and cascading logical deletion that preserves historical data. Deleted-category time and resource consumption remain available as Uncategorised. The branch is suitable for **controlled emulator and local testing**, with disposable/test data until the release gates below pass.

It is not yet suitable to be treated as the only trusted store for important personal data. The remaining blockers are physical-device lifecycle validation, native notification delivery and recovery, backup/restore round trips and failure cases, upgrade testing from older schemas, and a signed production build. The mobile/web mismatches are tracked in [mobile-web-srd-alignment.md](mobile-web-srd-alignment.md).

Authentication and synchronization are not release blockers for this milestone and must remain deferred. The offline application must remain fully useful if the server is unavailable.
