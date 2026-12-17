# PerOSna Mobile

Offline-first Android client built with Expo, React Native and SQLite.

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

- **Home:** concurrent Focus and Background sessions, pause/resume/mode changes, focus groups, inactivity review, and daily focus/background/gross/unique/unassigned metrics.
- **Explore:** life areas and activities, with activity tracking entry points.
- **Plan:** local time-block schedules, recurring rules, occurrence generation, and completion.
- **Timeline:** recent actual tracking sessions.
- **Inbox:** offline quick capture.
- **Data:** JSON backup export and non-destructive backup merge/restore.
- **Timeline:** append-only historical correction UI.
- **Plan:** schedule editing and cancellation.

All records are stored locally in SQLite. The shared TypeScript domain package is the platform-independent business-logic layer. Its tracking, planning, and recurrence rules are ports of the existing FastAPI domain implementation and contracts in `mal-func/task-manager`; Python unit tests are used as the behavioural reference. SQLite repositories and React Native screens are mobile-specific adapters.

## Verification

```bash
npm run domain:typecheck
npm run domain:test
npm run mobile:typecheck
python mobile/scripts/verify_schema.py
cd mobile && npx expo install --check && npx expo-doctor
```

GitHub Actions runs the same checks on `mobile/offline-first`.

## Not yet production-ready

- Android device/emulator build and interaction testing.
- Local notification permission, scheduling, delivery and rescheduling.
- Schedule editing/cancellation UI and full calendar views.
- Encrypted backup files and automated backup/restore verification.
- Full calendar views and richer schedule editing controls.
- Sync protocol/server adapter and conflict resolution; local change-log records remain a foundation.
- Cross-platform parity tests against the complete backend integration suite.

The mobile app does not require a hosted backend for its local workflows. Do not configure production sync until export/restore and conflict handling have been tested.
