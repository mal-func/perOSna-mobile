# Owner feedback: visual design and interaction (2026-12-26)

These are later owner decisions. They take precedence over the
[redesign specification](perosna-mobile-redesign-spec.md) and the
[web SRS](perosna-webapp-srs-v3.md) where they differ.

Overall goal: the app should be something you want to look at. More animation,
more visual appeal and interactive components throughout, with a sense of fresh
information rather than plain lists.

| # | Request | Acceptance |
|---|---|---|
| F1 | Rename the floating "Capture" button | It reads "Quick note" |
| F2 | Explore is not a list | Large square tiles with a picture and name per life area, like a music app's genre grid |
| F3 | Life area pictures | A default background for each, replaceable with the user's own photo |
| F4 | Explore tiles show summaries | Time spent and number of activities, not activity names |
| F5 | Resources is visual | An interactive circular chart; tapping a part opens its breakdown |
| F6 | Background tasks show on the timeline | Recorded for their whole duration and visible, less prominent than Focus |
| F7 | Life area pages have a jump-back-in feed | Horizontal cards with a sort menu: recent, most active, least active, last opened |
| F8 | Home feed heading | "Jump back into" with a menu: recent, each life area, most active, least active |
| F9 | Each level has its own time view | A life area shows only its own time. An activity or action shows which days it was worked on and for how long, with no empty stretches or other tasks |
| F10 | Unscheduled tasks on the Timeline tab | Listed under the horizontal timeline, filterable, each with a way to schedule it |
| F11 | Connections are a network map | Existing links are drawn; all life areas appear even without links; pan, zoom and tap to move around |

## Implementation status

All of F1 to F11 are implemented. Type checks, unit tests and the Android
bundle pass. The new visuals and gestures have not yet been reviewed on a
phone, so treat look and feel as open until the owner has tried them.

Choices made while implementing, open to change:

- The default pictures are original artwork painted by
  `mobile/scripts/make_covers.py`, not photographs.
- A chosen photo is stored in the database, so backups include it.
- "Last opened" is offered on life area pages and is kept only on this phone.
- "Most active" and "least active" look at the last 30 days.
- Item pages no longer carry the scoped time axis. Each shows only its own
  days and durations; plans stay on the Timeline tab, which can be scoped to
  a life area.

## Follow-up (2026-12-27)

The owner asked for the activity and action timelines to work as described,
the remaining gaps to be closed, and the animation to be polished. Done:

- Per-item timelines with no empty time and no other items.
- Several usual times per activity or life area.
- Reports for any dates, with schedule adherence.
- Restoring deleted items from the bottom of Explore.
- A light theme (Settings, applies on the next launch) and a bundled display
  font (Fraunces).
- Motion: screen and tab transitions, springing sheets and buttons, a ring
  that draws itself and counts up, settling pictures, a pulse on running
  sessions and hopping tab icons. All of it stops when the phone's
  "remove animations" setting is on.

The animation and the light theme have not been reviewed on a phone.

## Refinement brief (2026-12-28)

The owner's refinement brief (items A to N) is implemented. Choices made where
it left room:

- "Next steps" on Home omits running actions, and Recent work omits what Next
  steps lists. "Jump back into" is unchanged, so it can show the same action.
- Action pages keep checkpoints and "Where you left off" above Notes.
- A search from an item page covers it and everything inside it; notes are
  included, checkpoints and linked items outside it are not.
- The map opens showing everything and narrows once something is tapped.

Screens have not been checked on an Android phone.

