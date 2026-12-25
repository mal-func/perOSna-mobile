# Mobile offline implementation audit

**Reviewed:** December 24, 2026  
**Branch:** `mobile/offline-first`  
**Current schema:** v10  
**Comparison baseline:** [original web-app SRS v3.0](../reference/perosna-webapp-srs-v3.md)

This is the current audit. Older status notes in earlier commits are superseded by this file and [mobile-web-srd-alignment.md](mobile-web-srd-alignment.md).

## Product shape

The mobile app is an offline-first Android application with SQLite as its local source of truth. Its primary hierarchy is exactly:

**Life area → Activity → Action**

Notes and ideas are supporting records under actions. Quick capture uses contextual placeholders instead of an Inbox. People are attached to actions with unique IDs and reused across them, which derives relations between actions and activities.

The four primary destinations are Home, Explore, Timeline and Resources. Calendar, Search, Settings, History and Backup are secondary routes. Focus groups remain available as tracking metadata, but are not given a central Home panel. Resources represent tracked time and logged money/custom units, with aggregate and hierarchy drill-down views.

## Automated test scope

The active CI workflow is `.github/workflows/mobile.yml`. The unrelated general web/FastAPI/MySQL workflow and the legacy generated web/backend workflow have been removed from this mobile repository.

The mobile workflow covers:

- SQLite schema and migration verification (v1–v10), including the lifecycle index.
- Offline-boundary static checks.
- Shared TypeScript domain typecheck and tests.
- Mobile app typecheck and Vitest tests.
- SQLite integration tests for hierarchy, quick capture, tracking, planning, recurrence, reminders, resources, timeline, history and encrypted backup/restore.
- Expo dependency compatibility and Expo Doctor.
- Android native project generation and standalone test APK build.
- Airplane-mode emulator smoke and workspace flows.

Additional regression tests added in this review cover:
- Notification Start resuming an existing paused action session instead of silently doing nothing.
- Notification Start creating one session when none exists, avoiding duplicates and resuming paused sessions.
- Recurring-plan editing preserving the stored reminder lead time.
- Shared non-time/non-money resource use producing derived relationships; shared money use does not.
- Global and contextual resource capture using the correct placeholder action.
- Active multi-day periods remaining visible on Home.
- Paused-session re-entry age using the pause time rather than the original start.
- Home recent-work data retaining the action and completion timestamp.
- Android keyboard-safe checkpoint entry, Home recent-work navigation and resource quick capture (Maestro emulator scenario).
- Starter category one-time seeding, no reseeding after deletion, subtree deletion, cancellation of future planning/reminders, retained sessions, Uncategorised time/resource aggregation, and fresh-install backup restore without duplicate starter areas or lost deletion tombstones.

## Implemented product requirements

- Three-level hierarchy, contextual placeholder capture, archive/restore, seven one-time starter life areas and hierarchy validation.
- Cascading logical deletion of life areas, activities and actions; future schedules/recurrences/reminders are withdrawn, while sessions, corrections, resource entries and audit records are retained.
- Deleted-category session intervals are excluded from assigned Focus/Background totals and appear as Uncategorised in the timeline; resource use remains in aggregate totals under an Uncategorised row.
- Concurrent Focus and Background sessions, Paused/Completed states, focus groups, inactivity safeguards and historical corrections.
- Focus/background/gross/unique elapsed metrics and unclassified time.
- Schedules with date/time, date-only plans, deadlines, multi-day periods, targets, recurrence and local reminders.
- Calendar materialization and planned-versus-actual summaries.
- Home recent work, start/end/checkpoint context, pick-up suggestions, most-active areas and ongoing period visibility.
- Checkpoints-first action pages, horizontal contextual timelines and separate event history.
- Resource aggregation and drill-down from life area to activity to action.
- Explicit graph relationships and derived shared-resource related-item suggestions.
- Local search, encrypted backup verification and non-destructive restore.

## Remaining gaps versus the original web SRS

1. Full event-by-event contextual chronology across all descendants is not in the item timeline; the timeline is a compact view of sessions, plans and unplanned actions. The separate History screen retains the broader event log.
2. The full analytics suite is not complete: configurable date-range reports and all planned-start/planned-end/actual-start/actual-completion variance metrics are not yet exposed.
3. Usual-time availability is a limited weekly window model; different windows per weekday and multiple windows per day are not fully supported.
4. Recurrence needs stronger timezone/DST and boundary acceptance, including all recurrence limits and edge cases.
5. The graph remains a bounded direct-neighbour view; multi-hop exploration, clustering and large-network performance need work.
6. Accessibility and responsive layout have not had a systematic phone-size/device pass.
7. Physical Android validation remains open for keyboard avoidance, notifications, reboot recovery, force-stop lifecycle, file sharing/document picker and backup restore.
8. Deleted items have no in-app undo/recycle-bin workflow; records remain preserved in the database and backups.
9. A signed production APK/AAB and install/upgrade acceptance remain outstanding.

## Release decision

The app is suitable for controlled emulator and local testing. It should not yet be treated as the only trusted store for important personal data until physical-device lifecycle tests, native notification and backup/restore acceptance, upgrade testing and signed release verification pass.

Cloud authentication and cross-device synchronization are intentionally deferred. They are not blockers for the offline-only milestone.
