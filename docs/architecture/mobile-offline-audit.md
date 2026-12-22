# Mobile offline audit (2026-12-22)

Audit of `mobile/offline-first` at `0e02fa1` against `mobile-offline-srs.md` and the
completion brief. Screens were spot-checked, not all reviewed line by line.

## Baseline

- Domain typecheck and 53 domain tests pass.
- Mobile typecheck and 26 mobile tests pass.
- SQLite schema and offline-boundary checks pass.
- The last finished "Mobile checks" run (2026-12-20) built the debug APK, then failed
  because the emulator did not boot. The app smoke test has not been seen to pass.

## The SRS traceability table (section 11) is broadly accurate

The changes already on the branch match it for: offline SQLite, Inbox, concurrent
tracking, focus groups, corrections, metrics, timeline, calendar, recurrence and
encrypted backup. These are implemented, not verified on a device.

## Gaps confirmed in code

| Area | Gap |
|---|---|
| Hierarchy (P0) | `createNode`, `processInboxItem`, `createRelationship` and `updateRelationship` accept any parent type, multiple parents and cycles. No database safeguard. |
| Hierarchy (P0) | Explore shows one level and ignores `part of` edges. No reparent operation. |
| Planning | Plan screen creates time blocks only. Default end time was a stale hardcoded date (fixed). |
| Reminders | Fixed 10-minute offset; no snooze or dismiss; no one-off schedule reminders. |
| Lists | Fixed limits without continuation: search 100, inbox 100, library 500. |
| Tasks, resumption | No task completion, checkpoints or next step. |
| Dormant sync code | `syncApply.ts` writes `source_node_id`/`target_node_id`, which do not exist in the schema. Not used offline; must be fixed before sync is enabled. |

## Contract difference

The web contract makes activity, subject and pursuit peers under a life area. The mobile
brief asks for Life area → Subject/Pursuit → Activity → Task, with activities also allowed
directly under a life area. Mobile follows the brief, so a future sync must reconcile this.
