# PerOSna Mobile

Offline-first Android client built with Expo, React Native and on-device SQLite.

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
- **Inbox:** offline capture and transactional conversion into Notes, Ideas, or Tasks.
- **Data:** passphrase-encrypted backup export and non-destructive merge restore.
- **Node details:** edit, archive, restore, inspect connected relationships, retain re-entry notes/checkpoints/next steps and per-session context notes, set task status, date-only due dates, priority and effort estimates, assign tasks to people, bulk-update selected task/action statuses, and edit type-specific resource/person/event/place metadata.

All records are stored locally in SQLite. The database is the source of truth; screens read from local repositories and domain logic does not require a network request. Home does not automatically attempt authentication or synchronization. The sign-in and sync adapters are retained as dormant future integration points, not prerequisites for using the phone app.

Tracking, planning and recurrence rules use the shared TypeScript domain package. SQLite repositories and React Native screens are mobile-specific adapters. Local mutations and their domain-event/change-log records are written transactionally. Stable UUIDs and append-only history are retained so a later sync layer can build on this data without replacing local behaviour.

Backups use PBKDF2-SHA256 to derive a key and XChaCha20-Poly1305 authenticated encryption. Export reads a consistent SQLite snapshot. The passphrase is not stored by the app. Native notification identifiers are device-specific and are not reactivated by restoring a backup. Restore is a non-destructive merge: existing records are never overwritten.

## Verification

```bash
npm run domain:typecheck
npm run domain:test
npm run mobile:typecheck
python mobile/scripts/verify_schema.py
cd mobile && npx expo install --check && npx expo-doctor
```

GitHub Actions additionally checks SQLite migrations and the offline boundary, runs real-SQLite repository and reminder tests (including all schedule kinds, due-date validation, paginated search, one-off reminders, snooze/dismiss, and notification recovery), generates an Android native project, builds a standalone test APK, and attempts an airplane-mode emulator smoke test. A green workflow result and a physical-device verification are still required before release readiness. If a job completes in seconds with `runner_id: 0`, an empty runner name and `steps: []`, no test command ran; this is a GitHub-hosted runner/account configuration issue, not a test result. Check private-repository Actions minutes/spending limits and hosted-runner permissions, or configure a self-hosted runner.

## Offline-only release gates

Cloud authentication and synchronization are intentionally deferred. They are not part of the offline-only acceptance criteria.

Before calling the phone-only app production-ready, complete and verify:

- Real SQLite integration tests for fresh install, sequential migrations, transaction rollback, foreign-key integrity, close/reopen persistence, and idempotent operations.
- Encrypted backup/restore round-trip tests against a real SQLite database, including wrong passphrase, malformed input, duplicate records, interrupted restore, and larger datasets.
- End-to-end native Android checks for first launch without network, create/edit/archive/link flows, tracking across app backgrounding and process restart, planning/recurrence, local reminders, and backup recovery.
- Notification permission denial, reboot/rescheduling behaviour, and Android notification delivery on a physical device.
- Usability and completeness checks for contextual search/creation, hierarchy navigation, relationship editing, timeline history/corrections, and the re-entry context needed to resume an older pursuit.
- A signed Android release build and installation/update test after the debug build and device checks pass.

## Future synchronization boundary

The existing sync code is not required for this milestone and should not be treated as verified. When synchronization is resumed, it must remain an optional adapter over the local database and append-only operation history. It must never make local reads or writes wait for the server, and a server acknowledgement must never be confused with local persistence. The web client and FastAPI backend remain intact as future integration targets.

The product goal is continuity across pursuits: retain what the user is doing, where they left off, what they discovered, and how activities, subjects, resources and ideas connect. Search, capture, editing, tracking, planning, timeline history and context restoration must remain useful without AI or network access.

## Making and checking a backup

1. Open **Backup & restore**. Enter a passphrase of at least 12 characters, twice.
2. Tap **Create and share backup file** and save it outside the app.
3. Tap **Choose backup file**, pick the file you just saved, then **Verify file without restoring**.
   It decrypts the file and shows item, link, session and capture counts without changing anything.
4. Keep the passphrase somewhere separate. It cannot be recovered.

Restore merges: records already on the device win. A fresh install is the only
way to get an exact copy of the file's records.
