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
- **Plan:** time-block schedules, recurring rules, occurrence generation/completion, schedule editing/cancellation, a seven-day date filter, and Android local reminders for timed occurrences.
- **Timeline:** recent sessions and append-only historical correction UI.
- **Inbox:** offline quick capture.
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
- Full calendar views and richer recurrence-rule editing.
- Sync transport/server adapter, conflict persistence/resolution UI, and web-app integration.
- Cross-platform parity tests against the complete backend integration suite.

The implemented local workflows do not require a hosted backend.