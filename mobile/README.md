# PerOSna Mobile

Offline-first Android client built with Expo, React Native and on-device SQLite.

## Current status (2026-12-24)

Branch `mobile/offline-first`, SQLite schema v9, offline-only Android app. CI runs schema and boundary checks, type checks, tests, builds a test APK and drives it on an emulator in airplane mode. Nothing here has been verified on a physical phone by CI.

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

## Screens

Everything fits three levels: life area, activity, action. Notes and ideas sit under actions.

- **Home:** running sessions, what is scheduled or overdue, recent work with start, end and last checkpoint, and quick capture.
- **Explore:** life areas, archived items, search and the connections graph.
- **Item pages:** most recent work (or checkpoints for an action) first, inline adding, scheduling, a horizontal timeline, a summary, and history.
- **Actions:** focus and background tracking, checkpoints, people and resources involved, notes, "where you left off".
- **Timeline:** actual and planned day/week views with historical corrections.
- **Resources:** time, money and custom units, compared by life area, activity and action.
- **Calendar, Settings, History, Backup:** reached from Home.

Differences from the web SRD are listed in [mobile-web-srd-alignment.md](../docs/architecture/mobile-web-srd-alignment.md).

Data recorded before version 9 is converted on first launch: former subjects and pursuits become activities, other items become notes, Inbox captures move under Uncategorised, and recorded people become records attached to actions. Nothing is deleted.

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

GitHub Actions additionally generates the native Android project, assembles a standalone test APK and runs the airplane-mode emulator smoke test. The APK is a test artifact signed with the debug key, not a production release.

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

### 2. Known gaps

See the "Still different" list in [mobile-web-srd-alignment.md](../docs/architecture/mobile-web-srd-alignment.md).

## Offline-only release gates

Cloud authentication and synchronization are intentionally deferred. They are not part of the offline-only acceptance criteria.

Do not treat the current sync code as a complete or verified feature. The current remote-application adapter handles only a subset of node and relationship events; it does not yet implement complete replication for all local entity families or the full conflict/reconciliation contract. Before enabling sync, implement and test coverage for nodes, relationships, tracking sessions/segments/corrections, plans, recurrence, reminders, people, resources, attachments and history; apply remote operations transactionally and idempotently; and preserve ordered tracking/correction history. Local reads and writes must remain available when the server is unavailable.

## Future synchronization boundary

The sync layer must remain an optional adapter over the local database and append-only operation history. It must never make local reads or writes wait for the server, and a server acknowledgement must never be confused with local persistence. The web client and FastAPI backend remain intact as future integration targets.

The product goal is continuity across pursuits: retain what the user is doing, where they left off, what they discovered, and how activities, subjects, resources and ideas connect. Search, capture, editing, tracking, planning, timeline history and context restoration must remain useful without AI or network access.

## Making and checking a backup

1. Open **Backup & restore**. Enter a passphrase of at least 12 characters, twice.
2. Tap **Create and share backup file** and save it outside the app.
3. Tap **Choose backup file**, pick the file you just saved, then **Verify file without restoring**. It decrypts the file and shows item, link and session counts without changing anything.
4. Keep the passphrase somewhere separate. It cannot be recovered.

Restore merges: records already on the device win. A fresh install is the only way to get an exact copy of the file's records.
