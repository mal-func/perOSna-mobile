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
- The old scoped time axis, with plans, is still on item pages, folded away
  under "Plans on a time axis".
