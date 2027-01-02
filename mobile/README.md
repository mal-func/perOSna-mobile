# PerOSna Mobile

Offline-first Android client built with Expo, React Native and on-device SQLite.

## Current status

Working branch: `mobile/offline-first`. The phone's SQLite database is the source of truth. The core app does not require an account, backend, or network connection.

The mobile CI workflow verifies shared domain logic, mobile TypeScript, SQLite migrations and repository behaviour, the offline architecture boundary, Expo compatibility, Android project generation/build, and basic airplane-mode emulator flows. It does not replace physical-device acceptance testing.

The emulator flows cover hierarchy creation, tracking, capture, items, people, resource use, sleep start and end, and opening the opening-balance form. They do not exercise the graph, scoped search, connections, the item menu, reports, restoring deleted items, usual times, the light theme or animations. Check the latest run under **Actions** for the current result.

## Install the test APK on a phone

1. On GitHub, open **Actions → Mobile checks** and pick the newest green run for `mobile/offline-first`.
2. Under **Artifacts**, download `perosna-android-test-arm64-x86_64` and unzip it.
3. Open the APK on the phone and allow installing from that source.

It is a test build, signed with the Android template's debug key unless you set your own. To sign with your own key, add the repository secrets `PEROSNA_KEYSTORE_BASE64`, `PEROSNA_KEYSTORE_PASSWORD`, `PEROSNA_KEY_ALIAS` and `PEROSNA_KEY_PASSWORD`. Android will not install a build over one signed with a different key: you would have to uninstall first, which deletes the app's data, so export a backup before changing keys.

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

## Product structure

The bar with Home, Explore, Timeline and Resources stays on every page except while the keyboard is open or a sheet covers it.

The primary hierarchy is exactly three levels:

1. **Domain**
2. **Activity**
3. **Action**

Notes, ideas and captured material are supporting records attached beneath an action; they are not additional hierarchy levels or alternative names for the three primary levels.

- **Home:** running and paused sessions first, a sleep control, next steps for open actions, today on the time axis, a "Jump back into" picture feed with its choices inline (recent, a domain, most or least active), then plans, recent work and domain summaries.
- **Explore:** a grid of picture tiles, one per domain, with its time and activity count (hold a tile and drag it to set your own order); search; and a pan-and-zoom network map of domains, activities, actions and their links. Actions cluster inside their domain, each domain has its own colour and, once opened, each activity does; small clusters fold into one blob until you zoom in. Tapping a dot narrows the map to that item and what it contains, keeping linked items outside it; **Whole map** goes back. New installs start with Research, Career, Health, Personal, Music, Fitness and Finance; these are ordinary editable/deletable domains.
- **Item pages:** a domain opens with its picture, a jump-back-in feed and a sideways row of activity cards; an activity with where it stands and a row of action cards; an action with a header showing its state, next step, checkpoint progress and time, with Start / Done, then a calendar of the days worked and one **Notes** list for the chosen day (today unless another is picked) with where you left off, checkpoints (always shown), notes and ideas. Domains and activities show the days worked at the bottom. Each has Connections (add, open, remove) and search inside the item. An activity without its own picture gets a built-in one different from its domain's. Only one session holds Focus: starting, resuming or refocusing one moves the other to Background. Opening an action asks whether to work on it now; if so it moves to Background when its pages are left. An item never has two open sessions. A "Still working?" notification covers whatever is in Focus: no answer within 15 minutes moves it to Background, dated to that deadline (written when the app next runs). Schedule, items, people, resources, measurements, plan versus actual, usual times and the change log are on **More details**. Edit, move, colour and picture, archive and delete are in the **⋮** menu.
- **Colours:** each activity gets a steady colour from a fixed set (repeats happen), which its actions inherit on cards, the timeline and the map. It can be changed, and an activity can have its own picture.
- **Sleep:** **Start sleep** on Home starts an ordinary background session on an action called Sleep (created under Health if there is none); **End sleep** completes it, and its times can be corrected afterwards. Nothing is detected automatically. Renaming the action makes the next sleep create a new one.
- **Timeline:** one horizontal axis opening at NOW. Focus is the prominent lane; background fills the lane quietly when nothing is in Focus and sits under it otherwise; unaccounted time fills gaps. Unscheduled actions are listed below with filters and a Schedule button. Tap a session to change its start and end; tap unaccounted time to record what you were doing. Overlapping Focus time is named before saving but not blocked. A running or paused session ends when its times are saved. **Showing** picks what the axis covers.
- **Resources:** finite balances from an append-only ledger (Money first). **Set an opening balance** opens a form; if entries already exist you choose whether the amount is what you had before them or what you have now (the latter adds a correction, and changes no row), a tappable ring chart of time or any resource by domain (with idle time), and manually recorded Metrics.
- **Items:** books, instruments, apps and so on, created from an action and reused by others under one ID. No Library tab.
- **Calendar:** scheduled actions, date/time blocks, periods, deadlines and recurring occurrences.
- **Reports:** any range of dates, with time per domain and day, completed actions, resource use and schedule adherence. Reached from Resources or Settings.
- **Settings / History / Backup:** secondary screens reached from Home. Settings offers a dark or light theme, applied on the next launch.

**Archive** puts an item away with everything under it, and it can be brought back from the bottom of Explore. **Delete permanently** erases it and everything under it: notes, tracked time, plans, attachments and links cannot be recovered. Money and other resource records are kept, without the link, so balances stay correct.

People are attached to Actions (not a hierarchy level or destination). Each has a unique ID; the same record is reused across Actions, which relates those Actions and their Activities. A person can carry a note. Related-item suggestions are derived from shared people and shared non-time, non-money resource use; conceptual graph links remain explicit.

Quick capture can create an action, note, idea or resource-use entry. A captured note is titled with the day it was added, and what was typed becomes its text. It files records into the three-level hierarchy using reusable placeholders. A global capture is placed under Uncategorised → Untitled activity → Untitled action; capture inside a domain or activity reuses that context and fills only the missing levels.

## Size

`src/db/stress.sqlite.test.ts` fills a database with 200 domains, 3,000 activities, 10,000 actions and 20,000 sessions, and fails if any screen's reading and working-out takes more than 1.5 seconds on the test machine. It does not measure drawing or a real phone. Run it with `STRESS_LOG=1 npx vitest run src/db/stress --disableConsoleIntercept` from `mobile/` to see each time. Long lists are drawn a page at a time.

## Notifications

All notifications are made on the phone; nothing is sent over a network.

| Notification | When | Buttons |
| --- | --- | --- |
| Action reminder | At the start, or 5, 10, 15, 30 or 60 minutes, 1 day or a chosen number of minutes before | Start, Snooze, Reschedule |
| Ongoing | While a session is running; one summary for several | Pause, when one session is running |
| Still working? | About Focus, after the interval chosen in Settings (off switch there too) | Yes, keep in Focus; Move to Background |
| Sleep | While sleeping; "Sleep recorded" with the duration when it ends | I'm awake |

Rules:

- Check-ins cover only the Focus session, not background, paused or sleep sessions. No answer within 15 minutes moves it to Background; a later "Yes" restores Focus if nothing else holds it. Recorded time is not changed. If notifications are unreadable or off, nothing moves.
- A button opens the app and the change is made by the same tracking code as in the app, so it appears in History.
- Deleting, completing or archiving an action cancels its pending reminders. A reminder time already past is not scheduled; the plan says so.

Android limits:

- Delivery uses inexact alarms (the app does not ask for the exact-alarm permission), so it can be a few minutes late.
- The ongoing notification shows the start time, not a ticking timer: there is no foreground service. Android 14 and later let it be swiped away; it returns at the next change or app open.
- Notifications are private on the lock screen if the phone is set to hide sensitive content. Note text is never included.
- Delivery after a reboot, with the app force-stopped or under battery restrictions has not been tested on a device.

## Notes

Action notes support headings, bold, italic, underline, bulleted, numbered and checklist lists, and links. The editor is `react-native-enriched-html` (native, needs the React Native new architecture, no network).

- The formatted form is stored as HTML in the note's `properties_json.richBody`. The note's `description` always holds the same words as plain text, which search, previews and reports use. No schema migration; backups carry both.
- If the plain text is changed somewhere else, the formatted form is no longer shown, so the two cannot disagree on screen.
- Older plain notes open in the editor unchanged and gain formatting only when saved there.
- Lists cannot be nested.

## Money and time capacity

**Resources → Money** has a budget for this week, this month or any dates, both days included. It shows what was actually spent in those days, what is left (negative when overspent), and amounts earmarked for actions. An earmark moves no money: only a recorded ledger entry does. Each entry counts in the period that contains its own date.

**Repeating money** (salary, rent, subscriptions) is daily, weekly, monthly or yearly, every N, with an optional end. Dates that arrive wait as "Due" until confirmed or skipped. Confirming posts one ledger entry with an ID made from the rule and date, so it cannot post twice. Changing a rule ends it and starts a new one, leaving recorded entries alone.

**Resources → Time** shows Today, This week, This month or custom days. Overlapping time is counted once. Planned and actual are separate views and are never added. Plans without a clock time are listed but take no time.

Recurring expectations do not send notifications.

## SRS documents

- [Owner feedback on visual design and interaction, 2026-12-26](../docs/reference/perosna-mobile-feedback-2026-12-26.md) — the latest decisions.
- [Original PerOSna web-app SRS v3.0](../docs/reference/perosna-webapp-srs-v3.md) — preserved source document.
- [Mobile/web SRS alignment](../docs/architecture/mobile-web-srd-alignment.md) — what was changed on request, what is aligned, and what remains different.
- [Mobile offline acceptance SRS](../docs/architecture/mobile-offline-srs.md) — offline implementation and release requirements.
- [Future integrations and social roadmap](../docs/product/future-integrations-and-social-roadmap.md) — planned app/device integrations, fitness data, online sync, connected people and shared activities, Discord presence, and periodic recaps.

The mobile SRS additionally specifies one-time starter categories and deletion/history semantics. The original web SRS includes a conceptual DELETE node endpoint but does not define cascading deletion or how historical time should be attributed after deletion.

The web-app SRS remains the comparison baseline. The mobile app intentionally differs where the owner requested a simpler three-level hierarchy, no Inbox, and resource reporting with idle time. Online authentication and synchronization are excluded from the mobile release comparison.

## Local data and architecture

All core records are stored locally in SQLite. Screens read from local repositories and shared TypeScript domain logic; local operations do not depend on network requests. Sign-in and sync adapters are dormant future integration points.

Local mutations and their domain-event/change-log records are written transactionally. Stable UUIDs and append-only history preserve a path to later synchronization without making a server authoritative for single-device use.

Backups use PBKDF2-SHA256 key derivation and XChaCha20-Poly1305 authenticated encryption. Export reads a consistent SQLite snapshot. The passphrase is not stored. Restore is a non-destructive merge: existing records are not overwritten. Native notification identifiers are device-specific and are not reactivated by restoring a backup.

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

GitHub Actions additionally generates the native Android project, assembles a standalone test APK and runs the airplane-mode emulator flows. The APK is a test artifact, not a production release.

## Remaining release gates

- [ ] Physical Android validation: cold start, offline use, backgrounding, force-stop, relaunch and device restart.
- [ ] Notification validation: granted/denied/re-enabled permissions, delivery, Start/Snooze/Dismiss actions and reboot rescheduling.
- [ ] Backup/restore on a real device: export/share, document picker, wrong passphrase, tampered file, fresh-install restore, merge restore and interrupted recovery.
- [ ] Upgrade validation from supported older SQLite schemas on Android.
- [ ] Native acceptance for concurrent sessions through process death, historical corrections, invalid hierarchy operations, recurrence/timezone boundaries, search and contextual resumption.
- [ ] Signed production APK/AAB using a protected release keystore; verify clean install and upgrade.
- [ ] Phone usability pass for keyboard avoidance, capture, navigation, timelines and large data sets.

## Future synchronization boundary

Sync is intentionally out of scope for the offline milestone and is not considered complete. Before enabling it, cover nodes, relationships, tracking sessions/segments/corrections, schedules, recurrence, reminders, resources, attachments and history; apply remote operations transactionally and idempotently; and preserve ordered tracking/correction history. Local reads and writes must remain usable if a server is unavailable.

## Making and checking a backup

1. Open **Backup & restore** and enter a passphrase of at least 12 characters twice.
2. Tap **Create and share backup file** and save it outside app storage.
3. Tap **Choose backup file**, select the saved file, then **Verify file without restoring**.
4. Keep the passphrase somewhere separate. It cannot be recovered.

Restore merges records; existing device records win. A fresh install is required for an exact copy of the backup contents.
