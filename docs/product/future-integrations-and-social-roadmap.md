# PerOSna — Future Integrations, Shared Activity and Recaps

**Status:** Future product direction; not part of the offline-only release.
**Owner:** Product roadmap notes, 2026-12-29.
**Scope:** Mobile app, future web-app integration, external app/device integrations and social features.

This document records the next product directions requested by the owner. It is intentionally a roadmap, not a claim that these capabilities exist or a detailed implementation contract. More future changes can be appended here as they are decided.

## Product direction

PerOSna should grow from a dependable local continuity and activity-recording app into a connected personal activity system. It should be able to:

- Import activity and time information from other apps and services.
- Combine phone and wearable data into useful activity and fitness records.
- Connect people and let them share and collaboratively maintain selected activities.
- Publish a limited activity-presence signal to supported external platforms such as Discord.
- Generate periodic personal recaps that make progress and patterns visible.

The existing offline-first app remains the foundation. These capabilities must be additive: core capture, tracking, history and browsing must continue to work locally when the network, a connector or the PerOSna service is unavailable.

## 1. Cross-app activity and time integrations

### Desired behaviour

Users should be able to connect PerOSna to other apps and services that permit data access and import relevant activity information. The system should be able to record time spent in supported apps or activities, associate imported records with PerOSna activities/actions where possible, and make the imported information visible in the timeline and reports.

Potential sources include productivity, learning, creative, communication, media, calendar and fitness applications. The actual integrations will depend on platform permissions, provider APIs, commercial terms and available user-authorized access.

### Design requirements

- Use explicit, revocable user consent for each provider and data category.
- Prefer official APIs, OAuth scopes, operating-system integrations and documented export formats.
- Do not assume arbitrary apps expose their foreground usage or detailed activity through a public API.
- Treat imported records as externally sourced observations, distinct from user-created Focus/Background sessions.
- Preserve provider, source record ID, observed/imported timestamps, timezone, confidence and import status.
- Make imports idempotent: repeated sync must not create duplicate records.
- Allow users to review, map, exclude, correct or delete imported records.
- Preserve provenance when imported information is edited or mapped to an existing Activity or Action.
- Define overlap rules before combining imported durations with manually tracked sessions. Reports must distinguish observed app usage, manually tracked time, overlapping time and deduplicated/unique time rather than silently double-counting.
- Keep imports incremental and resilient to revoked access, expired credentials, rate limits and provider outages.

### Platform constraints

Android usage access, accessibility services, notification access and background execution have significant permission and policy constraints. Do not use Accessibility Services as a generic substitute for a provider API. Any device-level usage integration must be separately assessed for necessity, Play policy compliance, user transparency and battery impact.

## 2. Fitness, health and wearable data

### Desired behaviour

Connect to fitness platforms and device health repositories to import activity and fitness measurements. The app should be able to use phone sensors and supported fitness watches/wearables when available.

Target measurements include, where provided by the source:

- Active and total calories, with the source's definition retained.
- Distance covered.
- Steps and movement duration.
- Walking, running, cycling and other workout sessions.
- Heart rate and other supported workout measurements.
- Elevation, pace, speed and route summaries where permission and source data allow.
- Other useful fitness metrics exposed by connected devices or providers.

Potential integration routes include Android Health Connect, manufacturer/wearable platforms and official fitness-service APIs. Availability varies by device, region, provider, permissions and subscription.

### Design requirements

- Use Health Connect or the platform's supported health-data interface where appropriate; integrate directly with providers only when justified.
- Request the narrowest read/write permissions needed and explain each category to the user.
- Keep fitness measurements as source-attributed observations, not as manually entered Metrics unless the user chooses to convert or annotate them.
- Preserve units, source, measurement interval, timezone, recording device and data quality where available.
- Distinguish active calories from total calories and avoid adding incompatible calorie estimates.
- Calculate distance only when sufficient source data exists. Prefer a provider's recorded distance; derive it from GPS/sensor samples only when reliable and consented. Do not fabricate distance from steps without clearly labelling it as an estimate.
- Handle duplicate workouts and overlapping records from multiple providers.
- Allow users to disconnect a provider and manage imported data according to clear retention/deletion controls.
- Do not position PerOSna as a medical device or infer medical diagnoses from fitness data.

## 3. Online service and web-app integration

When the product moves online, the existing web app and mobile app should become clients of a shared PerOSna account and synchronization service.

### Core requirements

- Retain SQLite as the mobile local source of truth for local operations and offline use.
- Synchronize supported records between mobile and web without requiring a live connection for local reads or writes.
- Cover the full relevant domain: hierarchy nodes, notes, relationships, tracking sessions and corrections, schedules, recurrence, reminders, resources, items, people, attachments, imported observations, sharing and collaboration metadata.
- Preserve stable IDs, event history and provenance across devices.
- Apply remote changes transactionally and idempotently.
- Define domain-specific conflict resolution. Do not use blind last-write-wins for tracking intervals, corrections, financial/resource records or collaborative edits.
- Show sync state and recover from interrupted uploads/downloads without losing local data.
- Support account export, disconnect and deletion workflows.
- Keep private data private by default. Sync does not imply social visibility.

The sync service should extend the current local-first architecture rather than replace it. Authentication and online access must remain optional for local-only use.

## 4. Connected people and shared activities

### Desired behaviour

Users should be able to connect with other PerOSna users and selectively see activity that those people choose to share. The existing People feature should connect to real PerOSna accounts while retaining its current role as a reusable person record associated with Actions.

A user may invite or link an existing People record to a PerOSna account. After the other person accepts, the local person reference can be associated with that account identity, subject to privacy and consent.

### Shared activity model

The owner wants a shared activity to appear on both participants' devices as a copy that both can manipulate and change. This should be implemented as a first-class collaborative/shared activity with a clear shared identity and synchronized participant-specific local views, not as two unrelated copies that happen to have the same title.

The design must specify:

- A canonical shared activity identity and membership list.
- Which Life Area, Activity, Action, notes, plans, attachments and history are shared.
- Whether participants can edit the shared object, create child Actions, archive it, or invite others.
- Owner, editor and read-only permissions, with explicit invitations and revocation.
- Attribution for every change: who changed what, when, and from which device.
- Conflict handling for simultaneous edits, deletes, moves, completion and tracking corrections.
- Separation of shared activity data from each participant's private notes, personal tracking and unrelated records.
- A way to leave a shared activity without deleting it for other participants.
- Safe handling when one participant loses access or deletes their account.
- Clear UI indicators for shared versus private records.

A participant's private time should not automatically become visible to collaborators. Shared activity visibility and time-sharing must be separately configurable. The app should avoid exposing unrelated device usage, location, health or fitness information through a shared activity.

### People integration

The current local People record should remain useful even when it is not linked to an account. Linking must not create duplicate people records. Users should be able to unlink an account while retaining the local historical person reference, subject to data-retention rules.

## 5. External activity presence (Discord and similar platforms)

### Desired behaviour

Allow users to display selected PerOSna activity on external platforms such as Discord, similar to a presence/status integration.

Possible display fields include:

- Current shared/public Activity or Action title.
- A short user-written status or activity description.
- An optional elapsed-time indicator.
- A link to a public or access-controlled PerOSna page, when supported.

### Privacy and safety requirements

- Presence is opt-in and off by default.
- Users choose which activity categories and fields can be displayed.
- Never publish private notes, sensitive activity names, personal health data, location or collaborator details by default.
- Provide pause, disconnect and preview controls.
- Respect the platform's API, rich-presence, application review and rate-limit requirements.
- Do not assume every platform permits arbitrary presence updates from a mobile app; implement only through supported official integrations.
- Presence should not expose the user's full PerOSna timeline.

## 6. Periodic personal recaps

### Desired behaviour

Create monthly or otherwise configurable recaps inspired by Spotify Wrapped and YouTube Recap. Recaps should turn the user's activity history into an engaging, visual summary of what they did and how their pursuits evolved.

Potential content:

- Time spent by Life Area and Activity.
- Focus and Background time, with overlap explained.
- Most active pursuits and newly started activities.
- Completed Actions, checkpoints and milestones.
- Streaks or consistency patterns where the data supports them.
- Fitness summaries such as distance, workouts and calories, if the user connected those sources.
- Changes from the previous month or selected comparison period.
- A timeline of meaningful highlights and user-selected memories.

### Design requirements

- Default to a monthly recap, with options for other periods.
- Generate from recorded data and explain the definitions behind each metric.
- Distinguish measured, imported, estimated and manually entered data.
- Avoid presenting missing tracking as inactivity or assuming that more time is always better.
- Let users inspect the underlying records, correct source data and exclude categories.
- Make recaps private by default; sharing a recap must be a separate explicit action.
- Support local recap generation from local data when possible; online services may add cross-device aggregation later.
- Do not fabricate milestones, infer emotions or make unsupported claims about the user's life.

## 7. Suggested delivery sequence

This sequence is provisional and should be revisited when each phase is scoped.

1. **Offline foundation and release acceptance:** finish physical-device testing, backup/restore acceptance and signed release work.
2. **Online account and mobile/web synchronization:** define the shared API and complete conflict-safe synchronization while preserving offline operation.
3. **External data foundation:** add provider connection management, consent, provenance, import scheduling, deduplication and source-specific mapping.
4. **Fitness integrations:** begin with supported platform health repositories and add selected wearable/provider integrations.
5. **Connected people and shared activities:** account linking, invitations, shared object identity, permissions, attribution and conflict resolution.
6. **External presence:** implement Discord first if the official integration and platform constraints support the desired experience; keep it opt-in.
7. **Monthly recaps:** create private, inspectable recaps using local and synchronized records, then add optional sharing.

The order may change. Each integration should be independently useful and should not block core PerOSna functionality.

## 8. Cross-cutting architecture and privacy principles

- Offline-first remains a permanent product property, not just a temporary development phase.
- Integrations are optional adapters. Provider failure must not make local PerOSna features fail.
- Use least-privilege permissions, explicit consent, revocation and clear data deletion controls.
- Store credentials securely using platform-provided secure storage; never put provider secrets in source control.
- Maintain source provenance and immutable audit history for imported and collaborative changes.
- Design for duplicate delivery, retries, rate limits, partial sync, provider schema changes and account disconnection.
- Treat shared activity, external presence and recap sharing as separate privacy decisions.
- Avoid silently converting imported observations into user-authored tracking sessions.
- Keep units, timezone semantics and duration overlap rules explicit.
- Do not add a generic integration framework until multiple concrete providers demonstrate the need; begin with small provider adapters using common contracts.

## 9. Future additions

This is the canonical place to record future product directions requested by the owner. Add new dated sections here as decisions are made. Do not treat an idea recorded here as approved implementation scope until it is separately prioritized and specified.

### 2027-01-02 — Trackers under Resources (not implemented; needs more thought)

- **Food:** eating is an action; each note is a dated entry following a template with the food and its calories, and the Resources page totals calories consumed from those entries. Still open: how the template is filled and corrected, and what happens to an entry that does not follow it.
- **Social:** time or occasions of interaction, based on the people a person records on their actions.
- **Emotion:** based on how many emotional events are recorded. Still open: what counts as an event and how it is entered.
