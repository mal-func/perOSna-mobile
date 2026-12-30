# Mobile app compared with the original web SRS (v3.0)

**Baseline:** [Original PerOSna web-app SRS v3.0](../reference/perosna-webapp-srs-v3.md).  
**Later owner specification:** [redesign specification](../reference/perosna-mobile-redesign-spec.md).  
**Comparison rule:** ignore online-versus-offline architecture differences. Where the owner gave a later explicit product instruction, that instruction supersedes the web SRS.

## Changed on request

| Original web SRS | Current mobile decision |
| --- | --- |
| Life areas with activities, subjects and pursuits as peers; actions/tasks beneath them | Exactly three primary levels: life area → activity → action. Subjects and pursuits are represented as activities; actions/tasks use one canonical action level. |
| Inbox for unclassified captures | No Inbox destination. Quick capture immediately files into reusable Uncategorised / Untitled activity / Untitled action placeholders, respecting current context. |
| Focus-group controls and overview | Focus groups remain tracking metadata and are tested in the domain, but are not given a central Home panel. |
| Resources as objects/reference nodes | Resources are finite balances kept as an append-only ledger (opening, added, used, correction, reversal). Time is derived from tracking. Metrics are separate manual measurements, and Items are identifiable objects shared between actions. |
| Recent events and activity feed | Home shows actual work: action, start/end, latest checkpoint and upcoming schedule. Raw node-created/node-updated events stay in item/global History. |
| Connections visible from hierarchy pages | Connections are explored in Explore; item pages show a connection summary and link to the graph. |
| People are not a core web-SRS domain | People are attached to Actions (not a hierarchy level or destination). Each has a unique ID; the same record is reused across Actions, which relates those Actions and their Activities. A person can carry a note. |
| Starter categories and deletion lifecycle | The web SRS lists life-area examples and a DELETE node endpoint, but does not define starter seeding, subtree deletion or historical time attribution. Mobile seeds seven starter areas once and supports cascading logical deletion while preserving history; deleted-category time/resources are reported as Uncategorised. |

## Implemented and aligned

- Offline local persistence, encrypted backup and non-destructive restore.
- Three-level parent-child hierarchy, contextual placeholder creation and seven one-time starter life areas.
- Cascading logical deletion of life areas, activities and actions; descendant schedules/reminders are withdrawn while historical tracking, resource use and audit records are retained and reported as Uncategorised.
- Concurrent Focus and Background sessions, Paused/Completed transitions, focus-group membership, inactivity review and historical corrections.
- Focus/background/gross/unique duration accounting and unclassified time.
- A single NOW-centred time axis for actual, unaccounted and planned time; calendar schedules, date/time blocks, deadlines, multi-day periods and target hours.
- Recurrence, individual occurrences, custom intervals, rescheduling/skipping and "this and future" changes.
- Local reminders, custom lead times, snooze/dismiss and app navigation from notification actions.
- Home resumption feed, recent work, life-area summaries and derived dormancy.
- Running sessions, measurement summaries, items, resource use and session counts on life area and activity pages; last completed action on activity pages.
- Correction history and source in timeline interval details; long-press on empty future time of an item's timeline to schedule it.
- Planned-versus-actual start and end for each timed block, and the average start variance per item.
- Last-active date on search results; Start, Snooze and Reschedule buttons on reminders.
- Contextual item pages, checkpoints, next-step/re-entry context, the same time axis scoped to each item, and separate History.
- Search, relationship graph, resource summaries and hierarchy drill-down.

## Remaining mismatches and limitations

1. **Notification execution:** Start, Snooze and Reschedule open the app; they are not autonomous background actions. Android delivery and reboot recovery still need physical-device acceptance.
2. **Usual-time model:** several weekly windows per life area/activity are supported as scheduling guidance.
3. **Recurrence time-zone semantics:** daily/weekly/monthly/custom intervals and selected weekdays are supported and DST gap/fold resolution is unit-tested, but recurrence limits need stronger acceptance tests.
4. **Timeline completeness:** the axis shows sessions, gaps, plans, unscheduled actions and (when scoped to one item) checkpoints, not every event; those are in History. Long-press scheduling needs a scope to be chosen on the Timeline tab. Item pages show only the days that item was worked on.
5. **Analytics breadth:** date-range reports and app-wide adherence exist; reports cannot be exported.
6. **Search and graph scale:** contextual search and a pan-and-zoom network map exist; performance with large networks, accessibility and device-size testing remain to be validated.
7. **Native acceptance:** CI emulator flows do not prove behaviour on physical devices for keyboard avoidance, notification permissions, reboot, native file sharing, backup restore or force-stop recovery.
8. **Deletion recovery:** deleted items, including notes, can be restored from the bottom of Explore. Cancelled plans and reminders stay cancelled, and removed checkpoints cannot be restored.
9. **Release packaging:** the current CI artifact is a test APK, not a signed production release.

## Intentionally excluded from this comparison

Cloud authentication, server deployment, API hosting, remote push delivery and cross-device synchronization are excluded because the requested milestone is an offline single-device application. The retained web/backend source is not part of mobile CI.

## Refinement round (2026-12-28)

No schema or shared-contract change. Sleep is an ordinary Background session on
an action named "Sleep". An opening balance entered after other entries uses
the existing `opening` kind, plus an `adjustment` row when the owner says the
amount is the current one; "before these entries" dates the opening row just
before the earliest entry. The `accent` node property, previously written only
for life areas, is now also written for activities: a web client should accept
it on either. Activity pictures use the same `__cover__` attachment as life
areas. No web files were changed.


## Usability round (2026-12-30, refinement brief section O)

No schema change. Contract additions a web or sync client should accept:

- `note` and `idea` nodes can now be soft-deleted like other items.
- `checkpoint_renamed` events (checkpoint `update` operation).
- Time recorded after the fact is an ordinary completed session, logged as
  `session_recorded` with a `create` operation on `tracking_session`.
- A correction made in the app to a running or paused session also completes it.
  Previously it was left paused, where time added by resuming it was not shown,
  because a correction replaces the whole segment list.

Checkpoints stay in `node_checkpoints` and re-entry text stays in node
properties; the Notes list only reads them together.

Deviation from the brief (O6): the detail routes were not moved under the tab
layout. A single bar is drawn outside the navigator instead, so routes, back
behaviour and deep links are unchanged. Pressing a tab on a detail page closes
the detail pages and opens that tab.

Not verified on a device: the `NOW` badge fix for the stray line (O4), the bar
with the keyboard open, the date and time pickers, and the new animations.

## Notifications and dated notes (2026-12-30, sections Q)

- New action notes are titled with their local date; older titles are kept. Each action page has a month calendar of tracked days.
- Reminder, ongoing, check-in and sleep notifications are described in `mobile/README.md`, with their Android limits.
- Changed rule: confirming "still working" now restarts the inactivity wait. Before, a session was asked about only once.
- No schema change. The on/off choices and snooze time are stored in the phone's secure store and are not part of backups.
