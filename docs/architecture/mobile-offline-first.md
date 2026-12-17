# PerOSna mobile and offline-first architecture

## Decision

The mobile application is a local-first client. SQLite on the device is the source
of truth for local reads and writes. The app must remain useful with no network
connection. The existing FastAPI service remains a reference implementation and
a future synchronization target; it is not required to run the mobile app.

The existing web client and FastAPI service remain in this repository. Mobile
work is additive and must not break their current build or API contracts.

## Repository boundaries

- `front-end/react/`: existing web application; retain its current HTTP-backed
  architecture.
- `back-end/fastapi/`: existing server implementation and future sync API.
- `packages/domain/`: platform-independent TypeScript domain logic and types.
  It must not import React, React Native, Expo, browser APIs, SQLite, or HTTP.
- `mobile/`: Expo / React Native application, local SQLite adapter, navigation,
  notifications, and native UI.
- Mobile persistence is implemented behind repository interfaces. Domain
  functions accept plain data and deterministic timestamps/IDs as inputs.
- Shared domain behaviour should be consumed by mobile and, where practical,
  adapted into the web application. UI components are not shared across React
  DOM and React Native.

## Offline data model

The initial local schema should preserve the existing domain identity and
semantics: UUID identifiers, UTC instants, date-only calendar values, and IANA
timezones for local schedules and recurrence. It should cover hierarchy nodes
and typed relationships, tracking sessions and segments, focus groups and
membership history, planning schedules, recurrence rules and occurrences,
reminders, append-only domain events, and a local change log for future sync.

SQLite is authoritative on-device. Every user action that changes domain state
must commit its records and corresponding local event/change-log entry in one
transaction. Network availability must not gate local writes.

## Tracking invariants

- A session has one current state: focus, background, paused, or completed.
- Multiple sessions may be Focus or Background concurrently.
- Each active session has exactly one open segment matching its current mode.
- Paused and completed sessions have no open segment.
- Pause closes the open segment; resume creates a new segment.
- A mode change closes the old segment and opens the new segment at the same
  instant.
- Focus groups are metadata for concurrent focus work, not exclusive timer locks.
- Unassigned time is derived as the complement of assigned intervals after the
  user's tracking-start boundary. It is not represented by a competing timer.
- Focus and Background totals sum per-session intervals. Gross duration counts
  overlaps more than once; unique elapsed duration unions overlaps.

## Sync preparation

The local change log should carry a stable operation ID, entity type and ID,
operation type, payload/version, creation time, and sync state. Local entity IDs
are UUIDs. Tracking transitions and corrections are not resolved by blind
last-write-wins: preserve ordered transition/correction history and reconcile
using domain-specific rules. The sync protocol, authentication, conflict
resolution, and server acknowledgement are intentionally deferred until the
local model and export/restore path are reliable.

## Delivery sequence

1. Extract and test platform-independent domain functions.
2. Implement SQLite schema, migrations, transactional repositories, and export/
   restore.
3. Implement the Expo application shell and local-first screens.
4. Add local notifications and lifecycle/recovery safeguards.
5. Implement optional synchronization only after local correctness is verified.

## Verification gates

- Domain tests cover legal/illegal transitions, concurrency, overlaps,
  corrections, and elapsed-time accounting.
- SQLite tests cover migrations, constraints, transaction rollback, restart
  recovery, and idempotent writes.
- App tests cover offline startup, session continuity across app restarts,
  export/restore, and navigation.
- A native Android build and device test are required before describing the app
  as production-ready.
