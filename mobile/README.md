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
- **Library:** create and browse the full node vocabulary, with optional parent containment and direct item details.
- **People:** dedicated person workspace for social context.
- **Milestones:** dedicated events and moments workspace.
- **Resources:** dedicated resources, artifacts, topics and chapters workspace.
- **Graph:** spatial overview of direct relationships, inspect incoming/outgoing links, create links, and remove links with append-only event/change-log records.
- **Search:** offline global search across node titles, descriptions, and properties, grouped by node type, with relationship inspection.
- **Plan:** time-block schedules, recurrence creation/materialization and definition editing, occurrence completion, schedule editing/cancellation, recurrence pause/resume/end lifecycle, seven-day planning, and Android local reminders.
- **Calendar:** month grid and selected-day agenda for schedules and recurrence occurrences.
- **Timeline:** horizontally scrollable day/week Actual and Planned views, concurrent session lanes, hierarchy-scoped filtering over primary descendants, event history, and append-only historical corrections. Metrics are explicitly account-wide while a context filter is selected.
- **Inbox:** offline capture and transactional conversion into Notes, Ideas, or Tasks.
- **Data:** passphrase-encrypted backup export and non-destructive merge restore.
- **Node details:** edit, archive, restore, and inspect connected relationships.

All records are stored locally in SQLite. Tracking, planning and recurrence rules use the shared TypeScript domain package. SQLite repositories and React Native screens are mobile-specific adapters.

Backups use PBKDF2-SHA256 to derive a key and XChaCha20-Poly1305 authenticated encryption. The passphrase is not stored by the app. Native notification identifiers are device-specific and are not reactivated by restoring a backup.

## Verification

```bash
npm run domain:typecheck
npm run domain:test
npm run mobile:typecheck
python mobile/scripts/verify_schema.py
cd mobile && npx expo install --check && npx expo-doctor
```

GitHub Actions additionally generates an Android native project and builds an ARM64 debug APK.

## Remaining before production

- Full recurrence definition editing (frequency, interval, weekdays, time, and date bounds) and calendar-to-plan editing flows.
- Spatial graph layout and richer relationship-property editing.
- Authenticated sync transport/server adapter, durable conflict persistence/resolution, and web-app integration. The local change log is a sync foundation, not a working sync client.
- Automated encrypted-backup round-trip, wrong-passphrase, malformed-file, and large-backup tests.
- Broader mobile UI and persistence tests, physical Android device/emulator interaction, and notification delivery verification.
- Cross-platform parity checks against the complete backend integration suite.

The implemented local workflows do not require a hosted backend. This branch is not yet a production-ready release.
