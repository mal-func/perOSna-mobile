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

## Current native workflows

- **Home:** concurrent Focus and Background sessions, focus groups, inactivity review, duration metrics, today’s schedule, and active life areas.
- **Explore:** life-area and activity hierarchy with tracking entry points.
- **People:** dedicated person workspace for social context and linked relationships.\n- **Milestones:** dedicated events and moments workspace for life milestones.\n- **Resources:** dedicated resources, artifacts, topics and chapters workspace.\n- **Library:** create and browse the full existing node vocabulary (life areas, activities, subjects, pursuits, actions, tasks, resources, notes, ideas, people, places, events, artifacts, moments, topics, chapters, projects, and things), including optional parent containment.
- **Graph:** inspect incoming/outgoing relationships, create links, and remove links with an append-only event/change-log record.
- **Search:** offline global search across node titles, descriptions, and properties, grouped by node type, with direct relationship inspection.
- **Plan:** time-block schedules, recurrence rules, occurrence generation/completion, schedule editing/cancellation, seven-day planning, and Android local reminders.
- **Calendar:** month grid and selected-day agenda for schedules and recurrence occurrences.
- **Timeline:** horizontally scrollable day/week Actual and Planned views, concurrent session lanes, schedule/occurrence lanes, hierarchy-scoped context filtering over primary descendants, event history, and append-only historical correction UI. Metrics remain account-wide when a context filter is selected. Shared TypeScript engines reconstruct actual intervals, pauses, unassigned gaps, event history, planned schedule/occurrence projections, and contextual hierarchy scope.
- **Inbox:** offline title/body capture, transactional conversion into Notes, Ideas, or Tasks, and archive.
- **Data:** passphrase-encrypted backup export and non-destructive merge restore.

All records are stored locally in SQLite. Tracking, planning and recurrence domain rules are ports of the existing FastAPI implementation and contracts in `mal-func/task-manager`; SQLite repositories and React Native screens are mobile-specific adapters.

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

- Physical Android device/emulator interaction, notification delivery and persistence testing.
- Backup/restore round-trip tests, wrong-passphrase tests, and large-backup performance tests.
- Contextual timeline UI scoped to a selected hierarchy node, richer event filters/markers, and full timeline interaction parity.
- Full node detail/edit/archive workflows, arbitrary relationship properties, spatial graph layout, and dedicated People/Social/Milestones/Resources workspaces.
- Full recurrence definition editing (frequency, interval, weekdays, time, and date bounds), plus calendar-to-plan editing flows. Pause/resume/end lifecycle controls are implemented.
- Authenticated sync transport/server adapter, conflict persistence/resolution UI, and web-app integration. The current change log is a local foundation, not a working sync client.
- Backup/restore round-trip, wrong-passphrase, and large-backup performance tests.
- Cross-platform parity tests against the complete backend integration suite and physical Android device/emulator testing.

The implemented local workflows do not require a hosted backend.