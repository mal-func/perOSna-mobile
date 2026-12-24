# PerOSna — Software Requirements Document

**Version:** 3.0\
**Date:** December 7, 2026\
**Status:** Proposed implementation specification\
**Architecture:** React frontend, FastAPI backend, SQL database, Alembic migrations



---



# 1. Product Overview

## 1.1 Purpose

PerOSna is a personal activity, planning, and memory system designed to maintain continuity across a person's interests, responsibilities, projects, activities, and knowledge.

It should allow users to:

- Organize their lives into meaningful areas.
- Maintain multiple ongoing activities and pursuits.
- Plan activities and tasks across time.
- Track actual engagement, including concurrent activities.
- Record events and preserve historical context.
- Revisit unfinished work without reconstructing everything from memory.
- Explore relationships between otherwise separate interests.
- Compare intended schedules with actual activity.

PerOSna is not intended to be a conventional task manager that assumes users should focus on one goal at a time.

## 1.2 Core principles

1. **Continuity over completion:** Unfinished and dormant pursuits remain meaningful.
2. **Multiple simultaneous interests:** Users can work on multiple things concurrently.
3. **Flexible planning:** Not every activity or task needs a schedule.
4. **Actual history is immutable:** Correcting current state must not silently erase historical events.
5. **Hierarchy and relationships are different:** An item has a primary parent, but can have multiple cross-connections.
6. **Low-friction interaction:** Users should not need to fill out elaborate forms to start or switch activities.
7. **Backend-enforced correctness:** Business rules must not depend exclusively on frontend behaviour.
8. **No AI dependency:** Core functionality must work without AI.



---



# 2. System Scope

The system consists of the following major domains:

1. Hierarchy and personal memory
2. Activity tracking and timer engine
3. Focus group management
4. Planning and scheduling
5. Recurrence and occurrence generation
6. Event history
7. Timeline and chronology
8. Reminders and notifications
9. Search and navigation
10. Analytics and aggregation
11. Context restoration
12. Authentication and user settings

These domains should be logically separated in the backend but operate within one FastAPI application and one database.



---



# 3. Information Architecture and Hierarchy

## 3.1 Primary hierarchy

The hierarchy must support three conceptual levels.

### Level 1: Life Areas

Examples:

- Research
- Health
- Career
- Personal
- Music
- Fitness
- Finance

Life areas represent broad dimensions of a person's life.

### Level 2: Activities, Subjects, and Pursuits

These are peers, not mandatory sequential levels.

Examples:

- Activity: Coding
- Activity: Gym
- Subject: Cognitive Psychology
- Subject: Music Theory
- Pursuit: Build PerOSna
- Pursuit: Learn Guitar

A user must be able to create any of these directly inside a life area.

### Level 3: Actions and Tasks

Examples:

- Read chapter 4
- Implement authentication
- Review experimental results
- Complete workout
- Write introduction

Actions and Tasks are peers.

There must be no forced hierarchy such as:

Life Area → Pursuit → Subject → Activity → Task.

## 3.2 Parent-child rules

- Every hierarchical item may have one primary parent.
- Activities, subjects, and pursuits can belong directly to life areas.
- Actions and tasks can belong directly to an appropriate second-level item.
- Items can have cross-links to other items.
- Cross-links must not change primary hierarchy.
- Unclassified items belong in Inbox.

## 3.3 Other object types

The system should continue supporting non-hierarchical objects:

- Resources
- Notes
- Ideas
- People
- Places
- Events
- Artifacts
- Moments
- Sessions

Resources and knowledge objects can connect to multiple activities, subjects, and pursuits.

## 3.4 Object lifecycle

Objects should support appropriate states:

- Active
- Paused
- Dormant
- Completed
- Archived

Status and importance must be independent properties.

An important pursuit can be dormant. A currently active task can be low priority.



---



# 4. Navigation and User Interface

## 4.1 Primary navigation

The application should have five primary sections.

### Home

Purpose: Overview of current context and quick access.

Must contain:

- Global search.
- Current focus group.
- Active tracking sessions.
- Background sessions.
- Current clock and timer widget.
- Upcoming scheduled tasks.
- Overdue tasks.
- Recent activities based on actual use, not creation date.
- Most recently active life areas.
- Most active life areas.
- Contextual resumption suggestions.
- Quick Add.

Do not display a large static list of every life area.

### Explore

Purpose: Navigate the user's hierarchy and knowledge network.

Must support:

- Browsing life areas.
- Viewing activities, subjects, and pursuits.
- Browsing their child actions and tasks.
- Network view.
- Explicit relationships.
- Unconnected nodes.
- Contextual search.
- Breadcrumb navigation.

The graph is an optional exploration interface, not the primary management interface.

### Timeline

Purpose: View actual historical engagement.

Must support:

- Global chronological tracking.
- Multiple overlapping sessions.
- Past, present, and future navigation where appropriate.
- Day-level inspection.
- Session transitions.
- Unassigned intervals.
- Break intervals.
- Clickable intervals that navigate to the associated item.

### Inbox

Purpose: Capture without requiring immediate classification.

Must support:

- Quick notes.
- Tasks.
- Ideas.
- Resources.
- Unclassified activities.
- Later classification and movement into the hierarchy.

### Settings

Purpose: User preferences and system configuration.

Must include:

- Time zone.
- Reminder preferences.
- Inactivity thresholds.
- Tracking preferences.
- Notification permissions.
- Default scheduling preferences.
- Data export and account settings.

The old standalone Activities navigation tab should be removed.



---



# 5. Hierarchy Detail Pages

## 5.1 Life Area Detail

Each life area must have two primary sections.

### Summary

Display:

- Number of second-level items.
- Total accumulated duration.
- Focus duration.
- Background duration.
- Most recently active item.
- Last activity timestamp.
- Active and dormant item counts.
- Pending and completed task counts.
- Planned period.
- Schedule adherence.
- Progress where applicable.

Aggregations must include descendants when appropriate.

Overlapping session time must not be silently double-counted in unique elapsed time.

### Chronological Collection

Display activities, subjects, and pursuits as a chronological collection of events.

Events include:

- Created.
- Scheduled.
- Started.
- Became active.
- Paused.
- Resumed.
- Moved to background.
- Completed.
- Closed or archived.

Show actual timestamps and active intervals.

Provide a toggle between:

1. Chronological view.
2. Network view.

The chronological view must be event-based, not merely a list of object names.

The network view must display explicit relationships and unconnected nodes. It must not infer conceptual connections from temporal proximity.

## 5.2 Activity Detail

Follow the same design pattern.

### Summary

Display:

- Number of actions and tasks.
- Total actual duration.
- Focus duration.
- Background duration.
- Most recently active task.
- Last activity timestamp.
- Pending and completed task counts.
- Planned period.
- Schedule adherence.

### Chronological Collection

Display events associated with child actions and tasks.

Support:

- Creation.
- Scheduling.
- Starting.
- Pausing.
- Resuming.
- Background transitions.
- Completion.
- Rescheduling.

Show actual timestamps and durations.

Provide Chronological and Network views.

This is a contextual event history, not a global time-axis timeline.



---



# 6. Activity Tracking Engine

## 6.1 Purpose

The tracking engine records actual user engagement.

It must support multiple simultaneous sessions.

The previous single-active-context rule is superseded.

## 6.2 Tracking states

Each session must have an explicit state:

- Focus
- Background
- Paused
- Completed

Focus and Background sessions accumulate time.

Paused and Completed sessions do not.

## 6.3 Multiple focus activities

Users must be allowed to have multiple simultaneous Focus sessions.

Example:

- Coding: Focus
- Reading: Focus
- Listening to music: Background

The user should not be repeatedly asked to switch focus between activities already in the focus group.

## 6.4 Focus groups

A focus group is a collection of sessions that the user is currently attending to.

Requirements:

- A focus group can contain multiple sessions.
- Sessions can be added to or removed from a group.
- Switching between two existing focus activities does not require a transition.
- Users can move sessions to Background or Paused.
- Focus groups can be reviewed and closed.
- Group membership must not change hierarchy relationships.
- A session must have only one current tracking state.

## 6.5 Background sessions

Background sessions represent ongoing activities that are not receiving primary attention.

Examples:

- Listening to music.
- Downloading a file.
- Watching a long-running process.
- Waiting for an ongoing activity.

Background time must be recorded separately from Focus time.

Users should be able to designate persistent background activities.

## 6.6 Unassigned tracking

Unassigned remains the default classification for time that has not been assigned to a specific activity.

It must not be treated as a normal user task.

Requirements:

- Unassigned cannot be manually completed.
- Unassigned cannot be put on break.
- Unassigned must not be duplicated.
- Unassigned intervals must be reconstructable.
- Assigned activities can overlap with other assigned activities.
- Unassigned represents unclassified elapsed time, not a forced exclusive timer that prevents concurrent tracking.

The old invariant of exactly one active context must be removed.

The new invariants are:

1. A session cannot occupy multiple states simultaneously.
2. A session cannot have overlapping intervals with itself.
3. Each user has at most one current focus-group membership per session.
4. Concurrent sessions are permitted.
5. Unassigned time must be derived without falsely assigning the same elapsed time to multiple exclusive contexts.
6. All transitions must have authoritative timestamps.

## 6.7 Session transitions

Supported transitions:

- Start.
- Pause.
- Resume.
- Move to background.
- Move to focus.
- Complete.
- Stop.
- Correct historical duration.

Every transition must be validated by the backend.

## 6.8 Abandoned session safeguards

The system must prevent forgotten sessions from accumulating unlimited time without confirmation.

Requirements:

- Configurable inactivity thresholds.
- Optional confirmation prompts.
- Long-running session review.
- Review on application reopening.
- Ability to correct start and end times.
- Persistent background-session exceptions.
- No automatic assumption that lack of device interaction means the user stopped working.

Inactivity detection must be treated as an uncertain signal, not proof that the activity ended.

## 6.9 Time accounting

The system must expose three distinct measures.

### Focus duration

Sum of Focus session durations.

Overlapping sessions can be double-counted.

### Background duration

Sum of Background session durations.

### Unique elapsed duration

Actual wall-clock time, counting overlapping intervals only once.

Example:

Coding and Reading both run for 60 minutes.

- Coding focus: 60 minutes.
- Reading focus: 60 minutes.
- Total focus duration: 120 minutes.
- Unique elapsed duration: 60 minutes.

These metrics must never be presented as interchangeable.

## 6.10 Clock and timer accuracy

Requirements:

- Backend timestamps are authoritative.
- Store timestamps in UTC.
- Display time in the user's configured local time zone.
- Use server timestamps for session transitions.
- Frontend rendering may use a monotonic clock for smooth ticking.
- Do not use repeated interval accumulation as the source of elapsed time.
- Reconcile with backend after refresh, reconnect, sleep, or tab reactivation.
- Handle daylight-saving transitions and time-zone changes correctly.



---



# 7. Planning and Scheduling Engine

## 7.1 Purpose

Planning is independent of actual tracking.

An item can have a planned period without having any active sessions.

An item can also have actual sessions without having a schedule.

## 7.2 Schedulable object types

The following objects must support scheduling:

- Life Areas.
- Activities.
- Subjects.
- Pursuits.
- Actions.
- Tasks.

Scheduling is optional.

## 7.3 Planned periods

A schedulable object may have:

- Planned start date.
- Planned end date.
- Planned start time.
- Planned end time.
- Deadline.
- Target duration.
- Optional availability windows.

The system must distinguish:

- Planned period.
- Deadline.
- Target duration.
- Actual duration.

These are different concepts.

## 7.4 Life Area scheduling

Life areas can have broad planned periods.

Example:

Research: January 1 – March 31.

The system should compare accumulated activity with the planned period.

A life area's end date must not automatically complete or invalidate the life area.

## 7.5 Activity scheduling

Activities can have:

- Planned start.
- Planned end.
- Deadline.
- Target duration.
- Optional recurring availability windows.

An activity can contain unscheduled tasks.

An activity's planned period describes the overall undertaking and does not force all descendants to have schedules.

## 7.6 Task scheduling

Tasks must support:

- Unscheduled.
- Date only.
- Specific start and end time.
- Deadline.
- Planned duration.
- Reminder.
- Recurrence.

The task creation interface must include scheduling options without making them mandatory.

## 7.7 Schedule comparison

The system must calculate:

- Planned start versus actual start.
- Planned end versus actual completion.
- Overdue status.
- Actual duration versus target duration.
- Work performed outside the planned period.
- Pending work after the planned end.
- Schedule adherence.

The system must not assume that all actual work outside a planned period is an error.



---



# 8. Recurrence Engine

## 8.1 Recurring task definitions

A task can be configured to recur:

- Daily.
- On selected weekdays.
- Weekly.
- Monthly.
- At a custom interval.

The recurrence configuration must support:

- Start date.
- Optional end date.
- Optional maximum occurrence count.
- Local time zone.
- Scheduled time.
- Reminder configuration.

## 8.2 Occurrence model

A recurring task is a definition, not a single repeatedly modified task.

The system must generate individual occurrences.

Example:

Recurring task: Read for 30 minutes every day.

Occurrences:

- December 7.
- December 8.
- December 9.
- December 10.

Each occurrence has its own:

- Scheduled date/time.
- Status.
- Actual start.
- Actual completion.
- Actual duration.
- Reminder state.
- Rescheduling history.

## 8.3 Missed occurrences

If an occurrence is not completed:

- It remains incomplete.
- It can become overdue.
- It must not silently disappear.
- It must not automatically complete the recurring definition.
- Future occurrences continue to be generated.

Users can complete, skip, dismiss, or reschedule an individual occurrence.

## 8.4 Recurrence exceptions

The system should eventually support:

- Skip one occurrence.
- Reschedule one occurrence.
- Change this and future occurrences.
- Change the entire recurrence rule.
- Pause recurrence.
- End recurrence.



---



# 9. Reminder and Notification Engine

## 9.1 Purpose

The reminder engine notifies users when scheduled occurrences become due.

## 9.2 Reminder behaviour

A reminder can be configured:

- At the scheduled time.
- A specified duration before the scheduled time.
- At a custom time.

## 9.3 Reminder widget

The reminder interface should display:

- Task title.
- Parent activity.
- Planned time.
- Optional duration.
- Current status.

Actions:

- Start task.
- Snooze.
- Reschedule.
- Dismiss.

## 9.4 Reminder rules

- Reminders must be associated with individual occurrences.
- Completing one occurrence must not complete the recurring task definition.
- Dismissed reminders must not repeatedly reappear without an applicable rule.
- Reminders must respect the user's time zone.
- Missed reminders must be handled after application restart.
- Duplicate reminder delivery must be prevented.

## 9.5 Delivery architecture

Reminder generation and reminder delivery must be separate.

The backend determines when a reminder is due.

A delivery adapter sends the notification through supported channels.

The initial implementation can support in-app notifications. Browser and operating-system push notifications can be added through a delivery provider.



---



# 10. Event History Engine

## 10.1 Purpose

The event engine preserves an append-only history of meaningful changes.

Events are required to reconstruct timelines and activity history.

## 10.2 Event categories

### Object lifecycle events

- Created.
- Updated.
- Completed.
- Archived.
- Restored.
- Reclassified.

### Planning events

- Scheduled.
- Rescheduled.
- Deadline changed.
- Recurrence created.
- Recurrence modified.
- Occurrence generated.
- Occurrence skipped.

### Tracking events

- Session started.
- Session paused.
- Session resumed.
- Session moved to background.
- Session moved to focus.
- Session completed.
- Session stopped.
- Focus group created.
- Focus group closed.

### Context events

- Context note created.
- Next step recorded.
- Resource linked.
- Relationship created.

### Navigation events

Opening an item in the interface may be recorded separately from starting its timer.

Navigation events must not be mistaken for active tracking.

## 10.3 Event properties

Each event should include:

- Event ID.
- User ID.
- Event type.
- Entity type.
- Entity ID.
- Associated session ID, if applicable.
- Associated occurrence ID, if applicable.
- UTC timestamp.
- Optional metadata.
- Source/action origin.
- Idempotency key where necessary.

## 10.4 Event immutability

Events must not be silently overwritten.

If a user corrects an historical session, the system should preserve the original event history and record a correction event or an auditable adjustment.

Current object state can be updated for fast querying.

The event log remains the historical source of truth.



---



# 11. Timeline Engine

There are two separate timeline concepts.

## 11.1 Global Actual Timeline

This is the global record of actual engagement.

Requirements:

- Horizontal scrollable time axis.
- Past and present inspection.
- Date and time labels.
- Multiple overlapping session intervals.
- Focus and Background visual distinction.
- Unassigned intervals.
- Break intervals where applicable.
- Session transitions.
- Live running intervals.
- Clickable intervals.
- Navigation to associated activity or task.
- Historical day reconstruction.

The timeline must not force concurrent sessions into a single non-overlapping sequence.

## 11.2 Planning Chronology

This is the horizontal, scrollable view of planned activities and tasks.

Requirements:

- Past, present, and future.
- Scheduled activities.
- Scheduled tasks and actions.
- Planned start and end periods.
- Deadlines.
- Recurrence occurrences.
- Completed, pending, overdue, and rescheduled states.
- Unscheduled items in a separate contextual section.
- Navigation between hierarchy levels.
- Ability to inspect a date or period.

Planned intervals and actual tracking intervals must be represented separately.

## 11.3 Contextual chronology

Life Area and Activity detail pages have their own chronological collections.

These show events involving their descendants.

They are not separate global timelines.



---



# 12. Search Engine

## 12.1 Global search

Home must support searching across:

- Life areas.
- Activities.
- Subjects.
- Pursuits.
- Actions.
- Tasks.
- Resources.
- Notes.
- Ideas.
- Other supported objects.

## 12.2 Contextual search

When searching inside a life area:

- Search that life area and its descendants.

When searching inside an activity:

- Search the activity and its associated actions/tasks.

## 12.3 Search results

Results must display:

- Object title.
- Object type.
- Hierarchical breadcrumb.
- Relevant parent.
- Status.
- Last active timestamp where applicable.

Selecting a result navigates to its detail page.

Search must not depend on AI.



---



# 13. Analytics and Aggregation Engine

## 13.1 Metrics

The analytics engine should calculate:

- Focus duration.
- Background duration.
- Unique elapsed duration.
- Total number of sessions.
- Number of completed tasks.
- Number of pending tasks.
- Recent engagement.
- Activity frequency.
- Last active timestamp.
- Planned versus actual duration.
- Schedule adherence.

## 13.2 Aggregation rules

- Hierarchical summaries include descendants when appropriate.
- Overlapping sessions must not be silently treated as unique elapsed time.
- Gross session duration and unique elapsed time must be separately available.
- Corrections to historical sessions must update derived analytics.
- Repeated occurrence definitions must not inflate task counts.
- Completed occurrences must remain independently countable.

## 13.3 Performance

Aggregations should be queryable without loading the entire event history into the frontend.

Use database aggregation and cached summaries where necessary.



---



# 14. Context Restoration

## 14.1 Purpose

The system should make it easy to return to an activity after interruption or a long absence.

## 14.2 Session context

A session may optionally record:

- What the user was doing.
- Where they left off.
- What they accomplished.
- What they discovered.
- What remains unfinished.
- Next step.
- Relevant resources.
- Related concepts.

## 14.3 Re-entry interface

When reopening an activity, show:

- Last session.
- Last active timestamp.
- Previous context note.
- Last completed action.
- Pending actions.
- Suggested next step.
- Related resources and activities.

Context capture should be optional and low-friction.

The system must not force a detailed form at every session transition.



---



# 15. Graph and Network Engine

## 15.1 Requirements

- Larger selectable nodes.
- Compact layouts for small graphs.
- Responsive layouts for large graphs.
- Fit graph to actual content.
- Predictable zoom.
- Pointer-anchored zoom.
- Pinch zoom.
- Reliable panning.
- Avoid accidental page-scroll conflicts.
- Distinguish connected and unconnected nodes.
- Show explicit relationship labels.

## 15.2 Relationship rules

Temporal proximity must not create inferred conceptual relationships.

Only explicitly recorded or deliberately generated relationships should appear as conceptual edges.

Graph visualisation is optional.



---



# 16. Context-Aware Creation

## 16.1 Global Quick Add

Global Quick Add should allow creation of:

- Life areas.
- Activities.
- Subjects.
- Pursuits.
- Actions.
- Tasks.
- Resources.
- Notes.
- Ideas.

It should ask only for information that cannot be inferred from context.

## 16.2 Contextual creation

When creating a task inside an activity:

- Automatically assign the activity as parent.
- Inherit the activity category where appropriate.
- Do not default to "other" when a meaningful parent category exists.
- Avoid asking for redundant fields.

When creating an activity inside a life area:

- Automatically assign the life area as parent.
- Inherit relevant context.

## 16.3 Scheduling during creation

Task and activity creation must expose optional scheduling.

The user must be able to create an item without scheduling it.



---



# 17. Backend Architecture and File Separation

## 17.1 Architecture principle

Use a modular monolith.

Keep:

- One FastAPI application.
- One SQL database.
- One authentication system.
- One Alembic migration system.

Do not introduce microservices at this stage.

Each domain must own its models, schemas, business logic, and API router where appropriate.

## 17.2 Proposed backend directory structure

```
back-end/fastapi/
│
├── app/
│   │
│   ├── main.py
│   │
│   ├── core/
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── security.py
│   │   ├── dependencies.py
│   │   ├── exceptions.py
│   │   ├── clock.py
│   │   └── logging.py
│   │
│   ├── domains/
│   │   │
│   │   ├── hierarchy/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── repository.py
│   │   │   ├── service.py
│   │   │   ├── relationships.py
│   │   │   └── router.py
│   │   │
│   │   ├── tracking/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── repository.py
│   │   │   ├── engine.py
│   │   │   ├── state_machine.py
│   │   │   ├── focus_groups.py
│   │   │   ├── sessions.py
│   │   │   ├── service.py
│   │   │   └── router.py
│   │   │
│   │   ├── planning/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── repository.py
│   │   │   ├── scheduling.py
│   │   │   ├── validation.py
│   │   │   ├── service.py
│   │   │   └── router.py
│   │   │
│   │   ├── recurrence/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── rules.py
│   │   │   ├── generator.py
│   │   │   ├── exceptions.py
│   │   │   ├── service.py
│   │   │   └── router.py
│   │   │
│   │   ├── events/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── repository.py
│   │   │   ├── event_types.py
│   │   │   ├── recorder.py
│   │   │   ├── queries.py
│   │   │   └── router.py
│   │   │
│   │   ├── reminders/
│   │   │   ├── models.py
│   │   │   ├── schemas.py
│   │   │   ├── scheduler.py
│   │   │   ├── delivery.py
│   │   │   ├── providers.py
│   │   │   ├── service.py
│   │   │   └── router.py
│   │   │
│   │   ├── timeline/
│   │   │   ├── schemas.py
│   │   │   ├── actual_timeline.py
│   │   │   ├── planning_timeline.py
│   │   │   ├── contextual_timeline.py
│   │   │   └── router.py
│   │   │
│   │   ├── search/
│   │   │   ├── schemas.py
│   │   │   ├── indexing.py
│   │   │   ├── service.py
│   │   │   └── router.py
│   │   │
│   │   ├── analytics/
│   │   │   ├── schemas.py
│   │   │   ├── durations.py
│   │   │   ├── aggregation.py
│   │   │   ├── schedule_comparison.py
│   │   │   └── service.py
│   │   │
│   │   └── context/
│   │       ├── models.py
│   │       ├── schemas.py
│   │       ├── service.py
│   │       └── router.py
│   │
│   ├── workers/
│   │   ├── scheduler_worker.py
│   │   ├── reminder_worker.py
│   │   └── occurrence_worker.py
│   │
│   └── shared/
│       ├── enums.py
│       ├── pagination.py
│       ├── datetime_utils.py
│       └── permissions.py
│
├── migrations/
│   ├── env.py
│   └── versions/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   └── fixtures/
│
├── requirements.txt
└── alembic.ini
```

This is the target logical structure. It does not mean every listed file must be created empty at the start. Introduce files when their domain is implemented.

## 17.3 Responsibilities of each backend domain

### core

Owns application infrastructure:

- Database connections.
- Authentication.
- Configuration.
- Dependency injection.
- Time handling.
- Logging.
- Common exceptions.

It must not contain application-specific business rules.

### hierarchy

Owns:

- Life areas.
- Activities.
- Subjects.
- Pursuits.
- Tasks and actions.
- Resources and other objects.
- Parent-child relationships.
- Explicit cross-links.
- Hierarchy validation.

### tracking

Owns:

- Sessions.
- Focus groups.
- Session state machine.
- Start, pause, resume, background, focus, stop and complete transitions.
- Duration calculations.
- Abandoned-session review.
- Tracking invariants.

This is the authoritative owner of actual engagement.

### planning

Owns:

- Planned periods.
- Start and end dates.
- Deadlines.
- Target duration.
- Availability windows.
- Schedule validation.
- Planned-versus-actual semantics.

### recurrence

Owns:

- Recurrence definitions.
- Recurrence rules.
- Occurrence generation.
- Exceptions.
- Missed occurrence handling.

### events

Owns:

- Event schema.
- Event recording.
- Event querying.
- Historical corrections.
- Event types and metadata.

Other domains must use the event recorder rather than independently inventing event formats.

### reminders

Owns:

- Reminder scheduling.
- Due reminder detection.
- Notification delivery.
- Snoozing.
- Dismissal.
- Delivery idempotency.

### timeline

Owns read models for:

- Global actual timeline.
- Planning chronology.
- Contextual chronology.

It should query other domains and should not own session or scheduling business rules.

### search

Owns global and contextual search.

### analytics

Owns aggregations and reporting.

It must distinguish gross durations from unique elapsed time.

### context

Owns session context records, notes, re-entry information, and next steps.

### workers

Owns background execution:

- Generate recurring occurrences.
- Deliver reminders.
- Process scheduled jobs.
- Reconcile overdue work.

Background workers should call domain services rather than directly manipulating domain tables.

## 17.4 Domain interaction rules

- Routers handle HTTP validation and response formatting.
- Services implement use cases.
- Engines and state machines enforce domain rules.
- Repositories handle persistence queries.
- Models define database structures.
- Schemas define API input and output contracts.
- Cross-domain interactions should use explicit service interfaces.
- Avoid circular imports.
- Avoid putting all logic into router functions.
- Avoid one giant service.py containing unrelated business rules.



---



# 18. Database and Data Model Requirements

The database must support at least the following conceptual entities.

## 18.1 Existing entities to retain or evolve

- Users.
- MemoryNodes.
- MemoryRelationships.
- MemorySessions.

## 18.2 New entities

- FocusGroups.
- FocusGroupMemberships, if required by the chosen model.
- SessionEvents or TrackingEvents.
- DomainEvents.
- PlanningSchedules.
- RecurrenceRules.
- TaskOccurrences.
- ReminderDefinitions.
- ReminderDeliveries.
- ContextRecords.
- HistoricalCorrections.

## 18.3 Important modelling rules

- Store timestamps in UTC.
- Preserve the user's time zone for recurrence interpretation.
- Use foreign keys and appropriate indexes.
- Add user ownership to user-specific records.
- Enforce uniqueness where duplicate active records are invalid.
- Use transactions for state transitions.
- Use idempotency for retryable operations.
- Keep historical event records separate from mutable current-state records.

## 18.4 Migrations

All schema changes must use Alembic.

Each migration must:

- Have an explicit revision.
- Include upgrade and downgrade operations where possible.
- Be tested against the supported database.
- Preserve existing user data.
- Be tested from the previous migration state.
- Avoid destructive changes without a migration strategy.

Do not disable database integrity or rely on frontend validation to solve foreign-key issues.



---



# 19. API Requirements

The following are conceptual API groups. Exact paths and payloads should be finalized during implementation.

## 19.1 Hierarchy

- GET /memory/nodes
- POST /memory/nodes
- GET /memory/nodes/{id}
- PATCH /memory/nodes/{id}
- DELETE /memory/nodes/{id}
- GET /memory/nodes/{id}/children
- GET /memory/nodes/{id}/relationships
- POST /memory/relationships

## 19.2 Tracking

- GET /tracking/state
- GET /tracking/sessions
- POST /tracking/sessions/start
- POST /tracking/sessions/{id}/pause
- POST /tracking/sessions/{id}/resume
- POST /tracking/sessions/{id}/background
- POST /tracking/sessions/{id}/focus
- POST /tracking/sessions/{id}/complete
- POST /tracking/sessions/{id}/correct
- GET /tracking/focus-groups
- POST /tracking/focus-groups
- PATCH /tracking/focus-groups/{id}

## 19.3 Planning

- GET /planning/schedules
- POST /planning/schedules
- PATCH /planning/schedules/{id}
- DELETE /planning/schedules/{id}
- GET /planning/calendar

## 19.4 Recurrence

- POST /recurrence/rules
- GET /recurrence/rules
- PATCH /recurrence/rules/{id}
- POST /recurrence/rules/{id}/pause
- POST /recurrence/rules/{id}/resume
- GET /recurrence/occurrences
- PATCH /recurrence/occurrences/{id}

## 19.5 Events

- GET /events
- GET /events/{entity_type}/{entity_id}
- GET /events/{entity_type}/{entity_id}/history

## 19.6 Timeline

- GET /timeline/actual
- GET /timeline/planned
- GET /timeline/contextual/{entity_id}

## 19.7 Reminders

- GET /reminders
- POST /reminders
- PATCH /reminders/{id}
- POST /reminders/{id}/snooze
- POST /reminders/{id}/dismiss

## 19.8 Search and analytics

- GET /search
- GET /search/contextual/{entity_id}
- GET /analytics/overview
- GET /analytics/nodes/{id}
- GET /analytics/schedule-comparison

All endpoints must enforce user ownership and authorization.



---



# 20. Frontend Architecture

The React frontend should also be feature-oriented.

Suggested structure:

```
front-end/react/src/
│
├── app/
│   ├── App.tsx
│   ├── router.tsx
│   └── providers/
│
├── features/
│   ├── home/
│   ├── hierarchy/
│   ├── tracking/
│   ├── focus/
│   ├── planning/
│   ├── recurrence/
│   ├── reminders/
│   ├── timeline/
│   ├── search/
│   ├── analytics/
│   ├── context/
│   ├── inbox/
│   └── explore/
│
├── components/
│   ├── ui/
│   ├── navigation/
│   ├── forms/
│   └── shared/
│
├── hooks/
├── lib/
│   ├── api/
│   ├── datetime/
│   └── formatting/
│
└── types/
```

Each feature should own its:

- API client.
- Components.
- Hooks.
- Types.
- Query and mutation logic.
- Feature-specific state.

Shared components must not contain domain business logic.

The frontend should not independently calculate authoritative session durations or recurrence occurrences.



---



# 21. Non-Functional Requirements

## 21.1 Reliability

- Tracking transitions must be transactional.
- Concurrent API requests must not corrupt session state.
- Duplicate requests must be handled safely.
- Application restarts must not lose historical time.
- Background jobs must be retryable.
- Reminder delivery must avoid duplicates.

## 21.2 Performance

- Timeline queries must be date-range based.
- Search must not require loading all objects.
- Analytics must use backend aggregation.
- Graph rendering must support large networks.
- The interface must remain responsive while sessions run.

## 21.3 Security

- All personal records must be user-scoped.
- API authorization must be enforced server-side.
- Secrets must be stored in environment variables.
- Database credentials must never be exposed to the frontend.
- Sensitive event metadata must follow the same access rules as its associated object.

## 21.4 Accessibility and usability

- Keyboard navigation.
- Clear visual distinction between Focus, Background, and Paused.
- Responsive layouts.
- Readable timeline labels.
- Accessible reminders.
- Minimal mandatory data entry.

## 21.5 Time-zone correctness

- UTC storage.
- Local-time display.
- Correct recurrence across daylight-saving transitions.
- Explicit time-zone handling for planned dates and reminders.
- Historical timestamps must not change when the user changes their current time zone.



---



# 22. Testing Requirements

## 22.1 Tracking engine tests

- Multiple Focus sessions can run concurrently.
- Multiple Background sessions can run concurrently.
- One session cannot be Focus and Background simultaneously.
- Paused sessions do not accumulate time.
- Completed sessions do not accumulate time.
- Focus switches do not unnecessarily stop other focus sessions.
- Repeated requests do not duplicate transitions.
- Concurrent requests preserve valid state.
- Unassigned time is derived correctly.
- Historical corrections update durations.

## 22.2 Planning tests

- Items can exist without schedules.
- Life areas can have planned periods.
- Activities can have planned periods independently of child tasks.
- Tasks can have date-only schedules.
- Tasks can have time ranges.
- Deadlines work independently of planned periods.
- Actual work outside a planned period is represented correctly.

## 22.3 Recurrence tests

- Daily recurrence.
- Selected weekday recurrence.
- Weekly recurrence.
- Monthly recurrence.
- End-date handling.
- Time-zone transitions.
- Missed occurrences.
- Rescheduled occurrences.
- Individual occurrence completion.
- Editing future recurrence without corrupting historical occurrences.

## 22.4 Event tests

- Every meaningful transition creates an event.
- Event timestamps are authoritative.
- Events cannot be silently overwritten.
- Historical corrections are auditable.
- Event queries return chronological results.

## 22.5 Timeline tests

- Concurrent sessions overlap correctly.
- Date-range queries return correct intervals.
- Unassigned intervals are correct.
- Past days can be reconstructed.
- Running intervals update correctly.
- Planning and actual timelines remain distinct.

## 22.6 Frontend tests

- Focus group interactions.
- Session state updates.
- Reminder actions.
- Recurrence editing.
- Contextual creation.
- Search and navigation.
- Timeline zoom and scrolling.
- Graph layout and interaction.



---



# 23. Implementation Roadmap

## Phase 0 — Architecture and audit

- Audit current database schema and API contracts.
- Identify existing timer/session functionality.
- Map existing frontend components to the new feature domains.
- Define domain boundaries.
- Define event schema.
- Define migration strategy.
- Preserve existing data and functionality.

Deliverable: approved technical design and migration plan.

## Phase 1 — Backend modularisation

- Create domain packages.
- Move hierarchy logic.
- Move tracking logic.
- Separate routers, services, repositories, schemas, and models.
- Preserve API compatibility where possible.
- Add domain-level tests.

Deliverable: modular backend with existing features working.

## Phase 2 — Tracking engine redesign

- Introduce focus groups.
- Support concurrent Focus sessions.
- Support Background sessions.
- Add state machine.
- Add event recording.
- Add duration aggregation.
- Add inactivity safeguards.
- Add historical correction.
- Replace the single-active-context invariant.

Deliverable: reliable concurrent tracking engine.

## Phase 3 — Planning engine

- Add planned periods.
- Add deadlines.
- Add target durations.
- Add schedule comparison.
- Update creation and editing forms.

Deliverable: activities and tasks can be planned independently of tracking.

## Phase 4 — Recurrence and reminders

- Add recurrence definitions.
- Generate individual occurrences.
- Handle missed occurrences.
- Add reminder scheduling.
- Add in-app notification widget.
- Add snooze and rescheduling.

Deliverable: recurring tasks and reminders work end-to-end.

## Phase 5 — Timeline systems

- Build global actual timeline.
- Build planning chronology.
- Build contextual chronology.
- Support overlapping intervals.
- Add historical navigation.
- Add live interval rendering.

Deliverable: complete planning and actual chronology.

## Phase 6 — Navigation and analytics

- Redesign Home.
- Introduce Explore.
- Remove standalone Activities tab.
- Add contextual search.
- Add life area summaries.
- Add activity summaries.
- Add schedule-versus-actual analytics.

Deliverable: unified navigation and overview.

## Phase 7 — Context restoration and polish

- Add session context records.
- Add re-entry points.
- Add recent activity based on actual use.
- Improve graph usability.
- Improve responsive design.
- Add performance optimisations.

Deliverable: complete continuity-oriented personal system.



---



# 24. Acceptance Criteria

The system is ready for the first complete release when:

1. Users can organize objects into the defined hierarchy.
2. Users can create activities and tasks without schedules.
3. Users can schedule life areas, activities, and tasks independently.
4. Users can create recurring tasks with individual occurrences.
5. Users receive reminders for due occurrences.
6. Users can track multiple concurrent Focus sessions.
7. Users can track Background sessions separately.
8. Users can pause and resume sessions independently.
9. Abandoned sessions can be reviewed and corrected.
10. Gross duration, focus duration, background duration, and unique elapsed time are distinguishable.
11. Every meaningful tracking transition is historically recorded.
12. Global actual timelines support overlapping sessions.
13. Planning chronology displays past, present, and future planned items.
14. Contextual chronology displays the event history of hierarchy descendants.
15. Life area and activity pages provide meaningful summaries.
16. Search works globally and contextually.
17. The app can restore previous engagement context.
18. The backend is separated into maintainable domain modules.
19. Database migrations preserve existing data.
20. Automated tests cover the core domain invariants.



---



# 25. Explicitly Deferred Features

The following should not block the initial implementation:

- AI-generated activity summaries.
- AI-generated relationship discovery.
- Automatic inference of what the user is doing.
- Complex optimisation of daily schedules.
- Social or collaborative features.
- External calendar integrations.
- Advanced analytics dashboards.
- Cross-device activity sensing.
- Sophisticated predictive reminders.

These can be added after the underlying tracking and planning systems are reliable.



---



# 26. Final Architectural Decision

PerOSna should remain a **modular monolith**, not a microservices system.

The most important backend separation is:

1. Hierarchy
2. Tracking
3. Planning
4. Recurrence
5. Events
6. Reminders
7. Timeline
8. Search
9. Analytics
10. Context restoration

The tracking engine owns actual activity. The planning engine owns intended activity. The event engine preserves historical truth. The timeline engine presents those records in different chronological perspectives.

These responsibilities must remain separate even though they interact.

The first implementation priority is the domain architecture and the event-backed concurrent tracking engine. Scheduling, recurrence, and reminders should be built on top of that foundation.

**The system should preserve the user's actual behaviour rather than forcing the user's behaviour into a rigid productivity model.**