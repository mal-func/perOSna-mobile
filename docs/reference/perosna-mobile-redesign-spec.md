# PerOSna Mobile — Product & Implementation Specification

**Purpose:** Handoff specification for Claude and parallel implementation agents.  
**Repository:** `mal-func/perOSna-mobile`  
**Target branch:** `mobile/offline-first`  
**Inspected baseline:** `b058427c54e9dc555b37551e714136c03fbc3376`  
**Status:** Product requirements and redesign specification. Treat items explicitly labelled current as existing behaviour; other requirements are proposed work.

## 1. Instructions to implementation agents

1. Read this document and inspect the current branch, domain contracts, migrations, tests and screens before editing.
2. Preserve offline-first behaviour. SQLite is authoritative; core workflows must not require network access.
3. Preserve exactly three hierarchy levels: **Life Area → Activity → Action**. Items, Resources, Metrics, notes and ideas are not hierarchy levels.
4. Do not replace working tracking, planning, recurrence, reminders, history or backup behaviour with UI-only approximations.
5. Define domain contracts, migrations, repositories and tests before or alongside UI changes.
6. Use stable IDs, timestamps and provenance. Preserve historical records and correction semantics.
7. Coordinate shared schema/contract changes before parallel agents modify them.
8. Add database/domain tests and relevant UI/Android acceptance tests. Typechecking alone is not completion.
9. Update root/mobile README, mobile SRS, SRS alignment and audit documents when behaviour changes.
10. Do not implement cloud sync in this milestone. Keep local architecture sync-compatible without server dependencies.
11. Keep unrelated FastAPI/MySQL/web checks out of the mobile CI pipeline.
12. Avoid unrelated refactors. Do not claim completion until CI and applicable device tests pass.

## 2. Current repository baseline

The inspected repository is an Expo / React Native Android app backed by local SQLite and shared TypeScript domain logic.

### Existing product structure

- Three-level hierarchy: Life Area → Activity → Action.
- Four primary destinations: Home, Explore, Timeline and Resources.
- Seven one-time starter Life Areas: Research, Career, Health, Personal, Music, Fitness and Finance.
- Quick capture uses contextual Uncategorised / Untitled Activity / Untitled Action placeholders.
- Concurrent Focus and Background tracking, paused sessions, focus groups, historical corrections and derived elapsed-time metrics.
- Planning, schedules, recurrence, calendar and local reminders.
- Notes/ideas and resource-use records attached to Actions.
- Local event/history records and encrypted backup/restore.
- Logical deletion preserves historical sessions and resource records; deleted-category time is attributed to Uncategorised.
- People are not part of the product UI.
- Graph/cross-links are separate from primary hierarchy.

### Current UI state relevant to this work

- Home currently displays current sessions, Coming up, Recent work, Pick up again and Most active this week. It remains relatively sparse and uses conventional rows/sections.
- Timeline currently has separate Actual/Planned views and day/week scales. It does not yet implement the requested single-axis, NOW-centred temporal canvas.
- Resources currently aggregates tracked Time and manually logged resource-use amounts by hierarchy. It is closer to a consumption report than a balance-ledger system.
- Explore and item detail pages present Life Areas, Activities and Actions with too similar a visual grammar.
- There is no dedicated Library destination. **Do not add one.**
- Money balances, contextual reusable Items and Metrics described below are proposed capabilities; do not assume they already exist.

### Existing documentation to inspect

- `docs/reference/perosna-webapp-srs-v3.md` — original web SRS baseline.
- `docs/architecture/mobile-offline-srs.md` — mobile acceptance SRS.
- `docs/architecture/mobile-web-srd-alignment.md` — original SRS comparison.
- `docs/architecture/mobile-offline-first.md` — architecture.
- `docs/architecture/mobile-offline-audit.md` — implementation audit.
- Root `README.md` and `mobile/README.md`.

The web SRS remains the historical comparison baseline. Later explicit owner decisions in this document supersede it where they conflict. Ignore online-versus-offline differences when assessing product functionality.

## 3. Product principles

1. PerOSna is a continuity system for pursuits, activity, time, resources, items and personal history—not a conventional task-list app.
2. The primary hierarchy has exactly three levels: Life Area → Activity → Action.
3. Make the most important operation and context visually prominent. Move secondary capabilities into contextual sections, sheets or history views.
4. Use horizontal scrolling as the default for chronological/time-based information.
5. Establish a distinctive visual identity rather than generic lists, tabs and repeated cards.
6. Make data understandable through simple visualisations and plain-language explanations. Complex graphs are not the default.
7. Preserve historical context when nodes are deleted or moved.
8. Keep all core workflows fully usable offline.

## 4. Information architecture

Keep four primary destinations:

- **Home:** current engagement, temporal overview and task resumption.
- **Explore:** Life Areas, Activities, Actions, search and graph/relationships.
- **Timeline:** actual and planned time in one navigable temporal model.
- **Resources:** finite resource balances, metrics and resource/time summaries.

Do not add a Library destination. Notes, ideas, attachments and supporting material remain accessible in their relevant Action/context and through search where appropriate.

Keep Settings, History, Backup, detailed editing and administrative operations secondary.

## 5. Visual identity and interaction language

### Direction

Use **Personal Atlas + Editorial Journal**, with restrained instrument-like visualisation for time and tracking.

- Dark charcoal / warm dark-brown base; optionally support a consistent light theme.
- Warm ivory primary text.
- Muted amber principal accent; restrained rust, olive and slate-blue secondary accents.
- Distinctive display typography for major headings, paired with legible sans-serif for controls and dense information.
- Thin dividers, subtle grids, strong typographic hierarchy and occasional geometric/diagrammatic motifs.
- Do not render every item as a rounded rectangle/card.
- Encode state consistently: Focus amber, Background muted blue, Paused neutral, Completed subdued green, Overdue muted rust, Uncategorised grey. Never rely on colour alone.
- Life Areas may have user-selectable accent colours.
- Use accessible icons/labels. Respect Android system navigation and gesture insets.

### Interaction rules

- Chronology/time collections scroll horizontally.
- Use snapping for discrete day/card navigation where appropriate; do not force snapping on continuous time graphs.
- Preserve scroll position and zoom when navigating back where practical.
- Provide a clear NOW marker/control and date-jump affordance.
- Avoid nested horizontal scrollers competing for gestures.
- Use progressive disclosure for secondary data and operations.
- Keyboard-aware forms must keep the active input visible and scroll it into view.

## 6. Home requirements

Redesign Home as an adaptive overview. It must not be empty when there is little scheduled work and must not become a long static dashboard.

### 6.1 Current engagement — primary

Show all current Focus and Background sessions with:
- Action title and Life Area / Activity context.
- Session mode and state.
- Elapsed duration and useful start-time context.
- State-appropriate quick controls.
- Clear distinction between Focus and Background.

Focus groups remain supported in tracking but should not occupy a large central Home panel. Show group information only when it explains current sessions or provides relevant controls.

### 6.2 Daily temporal strip — persistent

Show a compact horizontal chronology of the day:
- Actual Focus intervals.
- Background intervals, less prominent.
- Unaccounted/unclassified intervals.
- Scheduled intervals and deadlines.
- Current-time marker.

Use the same temporal semantics as the global Timeline. Actual and planned data must be distinguishable.

### 6.3 Return to something — prominent full-width horizontal feed

Replace small/vertical Pick up again rows with a full-width, horizontally paginated feed. Show one detailed candidate at a time, like browsing posts in a social feed; swipe horizontally to inspect the next candidate.

Each candidate should show:
- Action title and Life Area / Activity breadcrumb.
- Why it is suggested.
- Last worked time and session duration where available.
- Latest checkpoint.
- Suggested next step only when grounded in saved context.
- Relevant associated Items.
- Prominent Resume/Start action.
- Secondary inspect/schedule controls.

Prioritise useful re-entry: paused/unfinished work, recent work with checkpoints, upcoming scheduled Actions, older unfinished work and dormant pursuits. Avoid repeated/arbitrary suggestions. Do not invent a next step.

The feed should occupy most of the available content width and provide enough detail to make a resume decision without opening the Action first.

### 6.4 Life-area overview — secondary/adaptive

Show a horizontal set of Life Area summaries when useful:
- Most recently active Activity.
- Time this week.
- Current ongoing activity count.
- Upcoming schedule indicator.

Do not display every Action or an exhaustive hierarchy on Home.

### 6.5 Other Home behaviour

- Keep quick capture easily accessible.
- Keep search, calendar and settings accessible but visually secondary.
- Recent work represents actual work (started/ended sessions and checkpoints), not raw `node created` / `node updated` events. Raw event logs belong in History.
- Adapt section emphasis to current data. Do not show empty placeholder panels merely to fill space.

## 7. Timeline — single-axis continuous temporal canvas

This is a core product requirement.

### 7.1 Core model

Replace the current separate horizontal/vertical session-tab mental model with **one horizontal time axis**. All time accounting is represented on this same axis.

- Default viewport is focused on the current time (`NOW`).
- Users scroll left to inspect the past and right to inspect the future.
- Provide an obvious NOW control to return to the current-time position.
- Default scale may be day/week depending on context, but NOW must be the initial focal point.
- Support zoom between hours/day/week/month/year where useful.
- Use a continuous temporal coordinate system; unrelated session lists must not be the primary timeline representation.

### 7.2 One primary axis and task prominence

At any instant, only one task is the **Focus** task. Represent it as the prominent interval on the primary axis.

- Focus task: strongest visual weight and highest contrast.
- Background sessions: shown on the same time graph, but subdued and visually secondary. Do not give Background tasks equal prominence to Focus.
- Unaccounted/unclassified time: shown on the same axis, filling intervals not covered by tracked sessions.
- Planned intervals: shown on the same temporal coordinate system with a distinct visual treatment.
- Concurrent Background sessions may overlap. Preserve their records/durations, but do not turn the main graph into multiple equally prominent task lanes.
- Do not imply Background sessions are Focus sessions.
- If no Focus session exists in an interval, show Background and/or Unaccounted time correctly.

Preserve tracking-engine definitions:
- Gross elapsed time can include concurrent sessions.
- Unique elapsed time counts wall-clock intervals once.
- Focus and Background duration are separately reportable.
- Unaccounted time is not a mutually exclusive timer/session; it is derived from the complement of tracked coverage over the selected interval.

### 7.3 Past and future

Left of NOW:
- Actual historical sessions and unaccounted intervals.
- Corrections and completed work.
- Removed-category intervals appear as Uncategorised and identify the removed category where applicable.

Right of NOW:
1. Show scheduled Actions/occurrences at their actual scheduled date/time.
2. Show scheduled Activities/periods and deadline/milestone markers at their real temporal positions.
3. After scheduled items, show unscheduled Actions in creation-time order, clearly labelled **Unscheduled**. Do not assign fabricated timestamps or pretend they are scheduled.
4. Do not interleave unscheduled Actions as if they occupy real time. Recommended initial design: a clearly separated continuation after scheduled chronology.

### 7.4 Contextual timelines

Reuse the same component and semantics on Home, global Timeline, Life Area, Activity and Action pages.

- Global Timeline starts centred on NOW.
- Home shows a compact current-day slice with access to full Timeline.
- Life Area/Activity/Action timelines are scoped to that item and descendants.
- Contextual timelines initially focus on the latest relevant actual activity/session while retaining a visible NOW reference and a way to jump to NOW.
- Action timeline shows that Action's sessions, schedule, checkpoints and unaccounted periods in scope.
- Tapping an interval opens a detail sheet with source, start/end, duration, mode and correction/history details.
- Planned items are visually distinct from actual tracking.
- Long-pressing empty future time may offer schedule creation; never silently create a schedule from a gesture.

### 7.5 Timeline acceptance tests

- Initial global view opens focused on NOW.
- Left/right navigation works and preserves chronological ordering.
- NOW returns to current position.
- Exactly one Focus task is visually primary at a given instant.
- Background sessions are visible but subdued.
- Unaccounted time appears on the same axis and fills correct gaps.
- Overlapping Background sessions do not corrupt unique/gross duration calculations.
- Planned occurrences retain actual date/time.
- Unscheduled Actions appear after scheduled items in creation order and are labelled.
- Removed categories remain identifiable in historical intervals.
- DST, timezone, midnight and zoom-boundary cases are tested.

## 8. Three-level hierarchy and item pages

### 8.1 Life Area

Treat a Life Area as a broad domain/region, not a task list.

Prioritise:
1. Activities.
2. Recent engagement/history within the area.
3. Current and upcoming activity.
4. Summary statistics and resource/metric summaries.
5. Connections summary.

Keep graph exploration, editing, archive/delete and detailed logs secondary.

### 8.2 Activity

Treat an Activity as an ongoing pursuit/project/practice.

Prioritise:
1. Current state and recent engagement.
2. Next step/checkpoint.
3. Actions.
4. Actual and planned horizontal chronology.
5. Associated Items and resource/metric summaries.
6. Connections and detailed history.

Do not present an Activity as merely a folder of generic rows.

### 8.3 Action

Treat an Action as a concrete unit of work.

Prioritise:
1. Title and state.
2. Start/resume and completion controls.
3. Checkpoint / next step.
4. Schedule and recurrence.
5. Associated Items.
6. Resource transactions and metric observations.
7. Notes, attachments, relationships, history and administrative controls.

Keep secondary features discoverable but visually quiet.

### 8.4 Hierarchy invariants

- Exactly three primary levels: Life Area → Activity → Action.
- Notes, ideas, Resources, Items and Metrics are not hierarchy levels.
- Cross-links are not parent-child relationships.
- No People workflow/UI.
- Preserve one-time starter areas and logical deletion/history semantics.

## 9. Resources, Items and Metrics tracking model

Use shared tracking infrastructure for IDs, timestamps, provenance, local persistence and aggregation. Keep separate domain semantics. Do not collapse these into one generic record type.

### 9.1 Resources: finite, depletable quantities

A Resource is a finite quantity that is depleted by consumption and may be replenished. Money is the first concrete Resource.

Do not classify books or durable objects as Resources merely because they are used.

Recommended entities:
- `resource_types`: resource definition and unit.
- `resource_accounts`: account/balance; initially one global Money account.
- `resource_transactions`: additions, consumption and adjustments.
- Optional Action association/allocation fields.

Money requirements:
- Stable IDs, unit/currency and opening balance.
- Additions/replenishments, consumption, adjustments/reversals.
- Timestamp and optional note.
- Optional originating Action; general income/expenses must also be possible.
- Balance derived from ledger: opening + additions − consumption + adjustments.
- Do not overwrite balance as source of truth.
- Corrections use reversal/adjustment records, preserving history.

Do not implement arbitrary user-defined Resources as if every Resource necessarily has money semantics. Design type/unit support for other finite consumables with appropriate balance rules.

### 9.2 Time

Time is not a manually maintained Resource account. Derive it from the existing tracking engine.

Expose Focus, Background, gross elapsed, unique elapsed, unaccounted and planned-versus-actual durations. Do not duplicate or independently mutate tracking time in the Resources domain.

### 9.3 Items: contextual creation and global identity

Items are identifiable objects, not necessarily depletable: books, equipment, instruments, devices or software.

Creation is contextual:
1. User creates an Item while working in an Action.
2. PerOSna creates a globally unique Item ID and records the originating Action.
3. Other Actions can search for and associate the existing Item.
4. Reuse references the existing Item ID; never create duplicates simply because the Item is used in another Action.

Recommended entities:
- `items`: global identity, name, type/category, description/metadata, creation context and timestamps.
- `item_action_links`: many-to-many Item/Action association with relationship/association metadata.
- `item_usage_events`: optional explicit usage events/duration/notes linked to Item and Action.

Keep creation provenance separate from current associations. The original creation Action remains identifiable after reuse elsewhere.

Item requirements:
- Stable unique ID.
- Contextual creation from an Action.
- Search existing Items before offering creation.
- Associate one Item with multiple Actions.
- Item detail lists associated Actions, Activities and Life Areas, origin, usage history and last use.
- Global search finds Items.
- No Library destination.

**Provisional usage rule pending owner confirmation:** recommended initial behaviour is that association establishes contextual use, while optional explicit usage events record more detailed use. Keep association and usage-event semantics separate.

### 9.4 Metrics: manually recorded measurements

Metrics are measurements, not finite balances. Initial input is manual. Design source metadata/adapters for later phone integrations, but do not implement automatic integrations in this milestone.

Recommended entities:
- `metric_definitions`: name, unit, value type, aggregation semantics and display settings.
- `metric_observations`: value, timestamp/period, optional Action association, note and source.

Examples:
- Steps: sum.
- Calories consumed: sum.
- Distance: sum.
- Weight: latest/average.
- Sleep duration: sum/average by night.
- Resting heart rate: latest/average.

Never assume every Metric is additive. Define aggregation semantics explicitly.

Metrics should be recordable contextually within Actions and inspectable globally through Resources. Allow observations without Action context.

### 9.5 Shared infrastructure and provenance

Every record should have stable ID, created/updated/occurred timestamps as appropriate, source/provenance, optional originating Action, correction/deletion semantics and offline persistence.

Aggregation must preserve links to source records and must not erase original Action context.

## 10. Resources destination and visualisation

Resources is the global view for finite resource balances and manually recorded Metrics, with Time as a derived tracking summary. Do not make it a generic list of entries or complex analytics dashboard.

### Landing screen

- Money balance and recent balance change.
- Consumption/replenishment summary for selected period.
- User-pinned Metric summaries.
- Time summary sourced from tracking.
- Simple comparison of resource consumption by Life Area.
- Clear paths to detail pages.

### Money detail

- Current balance.
- Opening balance and additions/consumption.
- Transaction history.
- Consumption by Life Area → Activity → Action.
- Add funds, record consumption, adjustment/reversal.
- General transactions without Action association.

### Metric detail

- Current/period summary using metric-specific aggregation.
- Horizontal date navigation.
- Simple trend/comparison chart.
- Observation history and manual entry.
- Optional Action context.

### Time detail

- Link to shared Timeline.
- Focus/Background/gross/unique/unaccounted summaries.
- Planned-versus-actual analysis.
- No duplicate tracking engine.

### Visualisation rules

Use the least complex visualisation that answers the question:
1. At-a-glance values with units and period.
2. Horizontal bars for category comparisons.
3. Simple time-series lines for trends.
4. Complex graphs only in explicit detail/analysis views.

Annotate charts in plain language where possible. Do not rely on colour alone. Provide accessible labels and exact values. Time filters and chronological histories use horizontal navigation.

## 11. Item interface and discovery

- No Library tab.
- Create Items contextually within an Action.
- Search existing Items before creating a new one.
- Display associated Items on Action pages.
- Selecting an Item opens its global detail page.
- Item page shows identity, origin, associated Actions, Activity/Life Area context, last use and usage history.
- Global search searches Item names and relevant metadata.
- Items must not be confused with Resources or hierarchy nodes.

## 12. Open design decisions / provisional defaults

The following were not explicitly confirmed by the owner. Use these defaults unless later clarified; do not block unrelated work.

1. **Item usage:** association establishes contextual use, with optional explicit usage events for detail. Keep association and usage events separate.
2. **Money-to-Action association:** optional. Support general income/expenses without Action association.
3. **Metric access:** record within Actions and inspect globally in Resources; allow observations without Action context.
4. **Unscheduled future Actions:** show in a clearly labelled continuation after scheduled future items, ordered by creation time. Do not assign fake schedule timestamps.
5. **Contextual timeline initial anchor:** latest relevant actual activity, while keeping NOW visible and one tap away.

## 13. Offline, backup, deletion and future sync

- SQLite remains authoritative.
- All Resource, Item and Metric operations work offline.
- Use migrations; never silently drop existing data.
- Backup/export/restore includes every new entity and association.
- Restore preserves IDs, relationships, transaction history and deletion tombstones.
- Deleting an Action must not erase financial/resource/metric/item usage history. Preserve provenance and display removed hierarchy context/Uncategorised as appropriate.
- Deleting an Activity/Life Area preserves historical records and identifies removed category in historical views.
- Do not physically cascade-delete records needed for history or ledger correctness.
- Stable IDs and append-only transaction/observation/event records support future sync.
- Future sync is out of scope. Do not add network dependency or server-authoritative balance logic.

## 14. Testing requirements

### Domain/database

- Money opening balance, addition, consumption, adjustment and reversal.
- Balance calculation and transaction ordering.
- Invalid amounts/units/references.
- General Money transaction without Action.
- Action-linked transaction and hierarchy aggregation.
- Contextual Item creation and unique ID.
- Reuse Item across multiple Actions without duplicate identity.
- Item origin remains stable after additional associations.
- Item usage event provenance and aggregation.
- Metric definition validation and unit consistency.
- Metric aggregation semantics (sum, latest, average, duration).
- Observations with and without Action context.
- Correct aggregation at Action, Activity, Life Area and global levels.
- Deleted/moved hierarchy nodes preserve historical attribution.
- Backup/restore round trips for all new entities and relationships.
- Migrations from every supported schema version.
- Idempotency and duplicate prevention.

### UI/interaction

- Full-width horizontal Return to Something feed, one candidate at a time.
- Resume candidate order and explanation.
- Home adaptation for no sessions/no plans, active sessions, overdue work and dormant pursuits.
- Timeline starts at NOW and scrolls both directions.
- Single primary Focus axis; Background less prominent; Unaccounted on same axis.
- Future scheduled chronology and unscheduled creation-order continuation.
- Contextual timelines open at latest relevant activity and can jump to NOW.
- Resource balance and transaction drill-down.
- Item search/reuse from multiple Actions.
- Manual Metric entry and trend display.
- Keyboard avoidance and Android system navigation insets.
- Accessibility labels, text scaling and large data sets.

### Android acceptance

Test on a physical Android phone:
- Offline cold start and normal use.
- Process death/relaunch and reboot.
- Notifications and schedule persistence.
- Timeline gestures, zoom and horizontal navigation.
- Keyboard visibility and form scrolling.
- Backup export/import and recovery.
- Large Item/Resource/Metric histories.

## 15. Implementation workstreams

Agree shared contracts/migrations before parallel implementation.

### A — Design system and navigation
Define tokens, typography, colours, icons, insets, spacing and interaction patterns. Redesign visual primitives without changing domain behaviour. Ensure keyboard/system-navigation safety.

### B — Timeline engine and UI
Implement the single-axis NOW-centred temporal canvas. Preserve tracking calculations/concurrency. Integrate prominent Focus, subdued Background, Unaccounted, Planned and Unscheduled views. Build reusable contextual timeline component.

### C — Home redesign
Implement current engagement, compact daily chronology, full-width horizontal resumption feed and adaptive Life Area summaries. Keep raw event history out of Home.

### D — Resources/Money ledger
Define resource account/transaction contracts and migrations. Implement balance derivation, additions, consumption, corrections and hierarchy aggregation. Redesign Resources UI.

### E — Items
Implement contextual creation from Action, global unique identity, many-to-many Action associations, search/reuse and Item detail. Preserve provenance and usage history.

### F — Metrics
Implement manual Metric definitions/observations, unit and aggregation semantics, contextual recording and global summaries. No automatic integrations in this milestone.

### G — Explore and item-page redesign
Visually distinguish Life Area, Activity and Action. Prioritise recent engagement, next step/checkpoints and children. Move secondary functions into contextual spaces.

### H — QA, docs and release verification
Add domain, migration, UI and Android tests. Update SRS, alignment, audit and both README files. Verify mobile CI and physical-device acceptance.

## 16. Definition of done

A workstream is complete only when:
- Requirements are implemented in domain model and UI.
- Migrations preserve existing data.
- Offline operation is verified.
- Automated tests cover normal, edge and historical cases.
- Existing tracking/planning/reminder/backup behaviour remains intact.
- Accessibility and phone usability are checked.
- Documentation matches actual behaviour.
- CI passes for the final commit.

The redesign is not complete merely because screens look different. The interface must make existing and new domain concepts easier to understand and operate without weakening data correctness or offline reliability.
