# Route and Days as separate pages

Website only. No server, database or iOS change.

## Intent

The trip page mixes the route and every day of every stop, with a map that has to be switched between two
modes. Split them: the trip page is about the route, and each stop has its own page for its days. Each page
has one map with one job, so the Route / Days switch goes away.

## Pages

```
TRIP PAGE  /trip/?id=7                 DAYS PAGE  /trip/?id=7&stop=12
┌──────────────────────────┐           ┌──────────────────────────┐
│ Trip name, dates, actions│           │ Trip name, dates, actions│
│ Stops · Days · Validation│           │ ← Route     Antibes ▾    │
│ [ map: numbered stops ]  │  click a  │ (All) (Day 2) (Day 3)    │
│ Route             [+]    │  stop ──▶ │ [ map: this stop's pins ]│
│  1 Nice            ✎     │           │ Days            [✦] [+]  │
│  2 Antibes         ✎     │           │  2 Old town walk         │
│  3 Picasso museum        │           │  3 Picasso museum        │
└──────────────────────────┘           └──────────────────────────┘
```

### Trip page
- Stats, planning progress and the validation card, as now.
- Map of the numbered route stops. A pin's popup gets an "Open days" link.
- Route list. Clicking a row opens that stop's Days page.
- A ✎ button on each row, shown on hover and keyboard focus (always shown on touch screens), opens the
  existing inline editor: planned days, transport, remove. Drag to reorder and `+` to add are unchanged.
  Adding a stop stays on this page.

### Days page
- "← Route" link and a stop picker listing every stop in route order.
- Day chips and a map of this stop's pinned places, coloured by day. With nothing pinned, the map shows the
  stop's surroundings. A stop with no known position and no pins shows no map.
- The stop's days as now: open, edit, pin places, drag, duplicate, delete, add, generate with AI.
- A stop with no days shows "No days planned yet." and the add buttons.
- Day numbers and colours stay trip-wide, so day 3 is day 3 everywhere.

### Both
- The trip header and its actions (assistant, share, export, menu) stay on both pages.
- The phone's Overview / Stops / Days tabs are removed; a phone uses the same two pages.
- When the assistant changes the trip, the user stays on the current page.
- The shared-link page has the same two pages, read-only (`/join-shared-trip?code=…&stop=12`).
- A `stop` that does not exist, including one just removed, shows the trip page and drops it from the address.

## Days without a stop

The database does not allow them: `Day.RouteStopId` is required and deleting a stop deletes its days. The
website's "Other days" group is only a fallback for the stop and day lists disagreeing for a moment, since
they are read separately. It gets no place in the new layout; such a day shows after the next refresh.

## Approaches

1. **One HTML page with two views, chosen by the address (picked).** Switching is instant, nothing is read
   again, the assistant and unsaved edits carry on, and Back, reload and bookmarks work through the browser
   history.
2. **A second HTML page for days.** Simpler routing, but every click reloads the trip and costs a map load
   on top, restarts the assistant panel and duplicates the header.

## Not included
- A list of every stop's days in one place. Today's trip page has it; after the split each page lists one stop.
- A map of the pinned places of all stops at once (there is none today either).
