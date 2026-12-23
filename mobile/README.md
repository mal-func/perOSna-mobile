# PerOSna Mobile

Offline-first Android client built with Expo, React Native and on-device SQLite.

## Current status — 2026-12-23

**CI status: passing**

**Branch:** `mobile/offline-first`  
**Reviewed commit:** [39ce7bbc](https://github.com/mal-func/perOSna-mobile/commit/39ce7bbc376015f921562e85b66960d8884bda20)  
**Database schema:** SQLite v8  
**Milestone:** offline-only Android app; synchronization is deferred.

The latest push and pull-request runs both completed successfully:

- [Mobile checks — push run #655](https://github.com/mal-func/perOSna-mobile/actions/runs/51271770349)
- [Mobile checks — pull-request run #656](https://github.com/mal-func/perOSna-mobile/actions/runs/51271777580)
- [General CI — push run #618](https://github.com/mal-func/perOSna-mobile/actions/runs/51271769842)
- [General CI — pull-request run #619](https://github.com/mal-func/perOSna-mobile/actions/runs/51271777529)

The mobile workflow passed all of the following on the reviewed commit:

- SQLite schema/migration verification for versions 1–8 and offline-architecture boundary verification.
- Shared domain typecheck and tests.
- Mobile TypeScript typecheck and local persistence tests.
- Expo dependency compatibility and Expo Doctor.
- Native Android project generation and standalone test APK assembly.
- Android emulator smoke test with airplane mode enabled.
- Test APK artifact upload.

The emulator smoke test creates a life area and activity, enters a Focus session, captures an Inbox item offline, stops and relaunches the app, and confirms the capture remains available. This is a successful basic smoke test, not the full SRS acceptance suite. The general CI push and PR runs also passed frontend lint/tests/production build and FastAPI/MySQL tests; the PR run additionally passed the React/FastAPI/MySQL browser integration suite.

**Interpretation:** the previous runner-allocation blocker is resolved. A working Android CI runner now builds and launches the app in airplane mode. Physical-device verification, full data-recovery testing and production signing are still outstanding. A passing CI run does not establish that every screen and native workflow is production-ready. The SRS section 11 traceability matrix and the 2026-12-22 audit contain older verification notes and should be reconciled with this verified 2026-12-23 status before they are used as the current release dashboard.

## Run locally

From the repository root:

```bash
npm install
npm run mobile:start
```

For Android:

```bash
npm run mobile:android
```

## Implemented native workflows

- **Home:** concurrent Focus and Background sessions, focus groups, inactivity review, duration metrics, today's schedule, and active life areas.
- **Explore:** life-area and activity hierarchy with tracking entry points and drill-down to full node details.
- **Library:** create and browse the full node vocabulary, with optional parent containment, direct item details, and atomic bulk task/action status changes.
- **People:** dedicated person workspace for social context, preferred contact channel, last-contact date and follow-up date.
- **Milestones:** dedicated events and moments workspace with planned/achieved/celebrated/cancelled status and reflection.
- **Resources:** dedicated resources, artifacts, topics and chapters workspace, with local file attachments stored in SQLite, opened/shared through Android, and included in encrypted backups.
- **Graph:** spatial overview of direct relationships, search nodes, filter relationship types, zoom/pan the canvas, inspect incoming/outgoing links, create links, and remove links with append-only event/change-log records.
- **Search:** offline global and hierarchy-scoped search across node titles, descriptions, and properties, grouped by node type, with archived filtering, node-type filters, relationship inspection, and incremental result pagination.
- **Plan:** time blocks, date-only periods, deadlines, user-level availability windows, recurrence creation/materialization and definition editing, occurrence completion, schedule-kind editing/cancellation, recurrence pause/resume/end lifecycle, seven-day planning, one-off and occurrence reminders, snooze/dismiss/cancel actions, and Android local delivery reconciliation.
- **Calendar:** month grid and selected-day agenda for schedules, recurrence occurrences and dated milestones, with milestone detail navigation.
- **Timeline:** horizontally scrollable day/week Actual and Planned views, concurrent session lanes, hierarchy-scoped filtering over primary descendants, event history, and append-only historical corrections. Metrics are explicitly account-wide while a context filter is selected.
- **Inbox:** offline capture/conversion into Notes, Ideas, or Tasks; edit, archive, restore and browse processed captures.
- **Data:** passphrase-encrypted backup export, verification and non-destructive merge restore.
- **Node details:** edit, archive, restore, inspect connected relationships, retain re-entry notes/checkpoints/next steps and per-session context notes, set task status, date-only due dates, priority and effort estimates, assign tasks to people, bulk-update selected task/action statuses, and edit type-specific resource/person/event/place metadata.

All records are stored locally in SQLite. The database is the source of truth; screens read from local repositories and domain logic does not require a network request. Home does not automatically attempt authentication or synchronization. The sign-in and sync adapters are retained as dormant future integration points, not prerequisites for using the phone app.

Tracking, planning and recurrence rules use the shared TypeScript domain package. SQLite repositories and React Native screens are mobile-specific adapters. Local mutations and their domain-event/change-log records are written transactionally. Stable UUIDs and append-only history are retained so a later sync layer can build on this data without replacing local behaviour.

Backups use PBKDF2-SHA256 to derive a key and XChaCha20-Poly1305 authenticated encryption. Export reads a consistent SQLite snapshot. The passphrase is not stored by the app. Native notification identifiers are device-specific and are not reactivated by restoring a backup. Restore is a non-destructive merge: existing records are never overwritten.

## Verification commands

From the repository root:

```bash
npm run domain:typecheck
npm run domain:test
npm run mobile:typecheck
npm run mobile:test
python mobile/scripts/verify_schema.py
python mobile/scripts/verify_offline_boundary.py
cd mobile && npx expo install --check && npx expo-doctor
```

GitHub Actions additionally generates the native Android project, assembles a standalone test APK and runs the airplane-mode emulator smoke test. The latest run passed; use the linked run above for the exact step results. The APK is a test artifact signed with the debug key, not a production release.

## Remaining work

The following items are still open. They are separated into release-safety work and product-completeness work so that a feature gap is not confused with a data-safety blocker.

### 1. Required before relying on this as the primary personal data store

- [ ] **Physical Android device validation.** Install the standalone build and exercise cold start, offline use, backgrounding, force-stop, relaunch and device restart.
- [ ] **Notification validation.** Verify permission granted, denied and later re-enabled; actual delivery; notification tap navigation; snooze/dismiss/cancel; and reboot/rescheduling.
- [ ] **Backup/restore on a real device.** Export through the native share flow, save the file outside app storage, import through the document picker, verify the passphrase, restore into a fresh install and merge into an existing install.
- [ ] **Backup failure/recovery cases.** Wrong passphrase, tampered/malformed file, unsupported version, duplicate records, interrupted restore and large attachments/datasets.
- [ ] **Upgrade path.** Install over an older schema and verify forward migrations, preserved records and backup compatibility on Android.
- [ ] **Broader native acceptance suite.** Test concurrent tracking through process death, historical corrections, hierarchy moves and invalid-parent rejection, recurrence/timezone boundaries, reminder recovery, and offline search.
- [ ] **Signed production build.** Configure a protected release keystore outside the repository; build a signed APK/AAB; verify clean installation and upgrade. Never distribute the debug-signed test APK.
- [ ] **Usability pass.** Validate capture speed, hierarchy navigation, contextual search, timeline correction and resumption flows on a phone-sized screen with realistic personal data.

### 2. Remaining product gaps against the SRS

- **Structured node properties:** a complete, general-purpose editor for all supported structured properties is still incomplete.
- **Activity lifecycle:** tasks/actions have a distinct to-do/in-progress/completed state; a separate completion lifecycle for ordinary activity nodes is still missing.
- **Relationships:** the data model supports typed links and editing, but the UI vocabulary and distinction between primary hierarchy and cross-links need a completeness pass.
- **Search:** dedicated node-type filter controls and richer contextual/property-specific filters remain incomplete.
- **Contextual resumption:** re-entry notes, checkpoints, next steps, session context and recent events exist. A fuller resumption summary and more comprehensive chronological aggregation remain to be built.
- **Task management:** bulk status changes exist; bulk reassignment and dependency-aware prioritization remain incomplete.
- **People and milestones:** current workspaces cover core metadata and follow-up dates. More extensive contact management, milestone reminders and milestone recurrence remain incomplete.
- **Graph exploration:** current graph is a bounded direct-neighbour view with search, relationship filters, zoom and panning. Multi-hop exploration, clustering and a scalable whole-graph layout remain incomplete.
- **Activities workspace:** there is no dedicated Activities primary tab; activity workflows are represented through Explore, Library, Search, details and Timeline.

These are primarily product-completeness gaps, not evidence that the offline persistence boundary is failing. Prioritize them based on whether they reduce the effort required to capture, find, connect and resume pursuits.

## Offline-only release gates

Cloud authentication and synchronization are intentionally deferred. They are not part of the offline-only acceptance criteria.

Do not treat the current sync code as a complete or verified feature. The current remote-application adapter handles only a subset of node and relationship events; it does not yet implement complete replication for all local entity families or the full conflict/reconciliation contract. Before enabling sync, implement and test coverage for nodes, relationships, tracking sessions/segments/corrections, plans, recurrence, reminders, Inbox, attachments and history; apply remote operations transactionally and idempotently; and preserve ordered tracking/correction history. Local reads and writes must remain available when the server is unavailable.

## Future synchronization boundary

The sync layer must remain an optional adapter over the local database and append-only operation history. It must never make local reads or writes wait for the server, and a server acknowledgement must never be confused with local persistence. The web client and FastAPI backend remain intact as future integration targets.

The product goal is continuity across pursuits: retain what the user is doing, where they left off, what they discovered, and how activities, subjects, resources and ideas connect. Search, capture, editing, tracking, planning, timeline history and context restoration must remain useful without AI or network access.

## Making and checking a backup

1. Open **Backup & restore**. Enter a passphrase of at least 12 characters, twice.
2. Tap **Create and share backup file** and save it outside the app.
3. Tap **Choose backup file**, pick the file you just saved, then **Verify file without restoring**. It decrypts the file and shows item, link, session and capture counts without changing anything.
4. Keep the passphrase somewhere separate. It cannot be recovered.

Restore merges: records already on the device win. A fresh install is the only way to get an exact copy of the file's records.
