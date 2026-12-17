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

- **Home:** concurrent Focus and Background sessions, pause/resume/mode changes, focus groups, inactivity review, and focus/background/gross/unique/unassigned metrics.
- **Explore:** life areas and activities, with tracking entry points.
- **Plan:** time-block schedules, recurring rules, occurrence generation/completion, schedule editing/cancellation, and Android local reminders for timed occurrences.
- **Timeline:** recent sessions and append-only historical correction UI.
- **Inbox:** offline quick capture.
- **Data:** JSON backup export and non-destructive merge restore.

All records are stored locally in SQLite. Tracking, planning and recurrence domain rules are ports of the existing FastAPI implementation and contracts in `mal-func/task-manager`; SQLite repositories and React Native screens are mobile-specific adapters.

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
- Encrypted backup files; the current JSON export is plaintext. Restore merges records and skips duplicate keys.
- Full calendar views and richer recurrence-rule editing.
- Sync transport/server adapter, conflict persistence/resolution UI, and web-app integration.
- Cross-platform parity tests against the complete backend integration suite.

The implemented local workflows do not require a hosted backend.