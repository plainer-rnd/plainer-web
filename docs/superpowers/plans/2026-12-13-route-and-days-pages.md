# Route and Days Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The trip page shows the route; each stop has its own Days page with its map and days.

**Architecture:** One HTML page with two views chosen by the `stop` query parameter, moved between with `history.pushState`. One map element and one Google map serve both views. `map-panel.js` loses its mode switch and draws whatever the current view asks for.

**Tech Stack:** Vanilla ES modules, Playwright (`tests/e2e`, fake Google Maps), `node --test` (`tests/unit`).

**Spec:** `docs/superpowers/specs/2026-12-13-route-and-days-pages-design.md`

## Global Constraints

- Website only. No server, database or iOS change.
- Branch `feature/route-and-days-pages`. `js/config.js` holds a local Dev key: never stage it.
- Addresses: `/trip/?id=7&stop=12`, `/join-shared-trip?code=<guid>&stop=12`.
- Day numbers and colours stay trip-wide.
- Copy: "← Route", "Open days" (map popup), "No days planned yet.", "No places pinned yet. Select text in a day plan and press 📍."
- Stop row buttons are named `Open days for <stop>` and `Edit stop <stop>`.
- Stop and trip names are written as text, never markup.

## Review Focus

- Browser Back while a plan or a day title is being typed: the text is saved.
- The open stop disappears (assistant, another tab): the trip page shows and `stop` leaves the address.
- Arriving straight on a Days address, then "← Route": the trip page, not the previous site.
- A day is added and the user switches stop before the server answers: it lands in its own stop, the view does not jump.
- Pencil click or drag on a stop row: edits or reorders, never opens the Days page.

---

### Task 1: Stop address and navigation

**Files:**
- Create: `js/stop-route.js`
- Test: `tests/unit/stop-route.test.js`

**Interfaces:**
- Produces:
  - `parseStopId(search: string): number | null`, a positive integer `stop` parameter, otherwise null.
  - `stopUrl(href: string, stopId: number | null): string`, path plus query with `stop` set or removed; other parameters kept.
  - `createStopRoute({ onChange }): { current(): number|null, open(id), close(), drop() }`. `open` pushes a history entry and calls `onChange`. `close` goes `history.back()` if this page pushed the entry, otherwise pushes the trip address. `drop` replaces the address without `stop`, with no `onChange`. `popstate` calls `onChange`.
  - `createStopNav({ onBack, onSelect }): { element, update(stops: {id,name}[], stopId), focus() }`, the "← Route" button and a `select` labelled "Stop".

- [ ] **Step 1: Write the failing tests**

```js
test('parseStopId', () => {
  assert.equal(parseStopId('?id=1&stop=12'), 12);
  for (const search of ['?id=1', '?stop=', '?stop=abc', '?stop=0', '?stop=-3', '?stop=1.5']) assert.equal(parseStopId(search), null);
});
test('stopUrl keeps the other parameters', () => {
  assert.equal(stopUrl('https://x/trip/?id=7', 12), '/trip/?id=7&stop=12');
  assert.equal(stopUrl('https://x/join-shared-trip?code=abc&stop=12', null), '/join-shared-trip?code=abc');
});
```

- [ ] **Step 2: Run** `node --test tests/unit/stop-route.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `js/stop-route.js`** as above.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: stop address and navigation`.

### Task 2: Split the trip page

**Files:**
- Modify: `js/map-panel.js`, `js/trip-map.js`, `js/trip.js`, `js/rich-editor.js`, `trip/index.html`, `css/app.css`
- Test: create `tests/e2e/stop-pages.spec.js`; update `trip.spec.js`, `trip-map.spec.js`, `day-places.spec.js`, `day-plan.spec.js`, `trip-edit.spec.js`, `trip-structure.spec.js`, `trip-assistant.spec.js`, `ai-planning.spec.js`, `validation-review.spec.js`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `createMapPanel({ pane, canvas, canPin, onOpenStop })`; `render({ groups, coords, stopId = null })`, null draws the route. `highlightStop(id)`, `showDay(dayId)` (highlight only), `showPlace(dayId, placeId): boolean`, `onPoint(handler)`.
  - A pin may carry `action: { text, run }`, drawn as a button in its popup.
  - `createPlanEditor(...)` also returns `finish()`, which saves as Done does.

Behaviour:
- Markup order: header, `#pane-overview`, `#stop-nav`, `#pane-map`, `#pane-days`, `#pane-stops`. Each view hides what is not its own. The tabs, `.trip-cols`, `state.pane` and the mode switch go.
- Route row: number, a button (name and meta) that opens the stop, a ✎ button (`data-stop-open`) that opens the existing inline editor. ✎ shows on row hover, keyboard focus, and always without hover. Read-only rows have the first button only.
- `renderDays` draws the current stop's group only; "Other days" is never drawn.
- The first visit to a stop expands its first day.
- Before the view changes: blur a focused `.inline-input`, then `planEditor?.finish()`. A plan over the limit stays open and reappears on return.
- Opening a stop scrolls to the top and focuses the back button; returning focuses that stop's open button.
- `render` calls `route.drop()` when the current stop is not in `state.stops`.

- [ ] **Step 1: Write the failing tests** in `stop-pages.spec.js` (fixture stops: Oslo 11, Bergen 12, Flåm 13):
  - `the trip page shows the route and no days`: `#pane-days` hidden, no "Route"/"Days" mode buttons, pins `1,2,3`.
  - `a stop row opens its days`: click "Open days for Bergen" → URL has `stop=12`, one `.group`, route list and overview hidden; `goBack()` restores the trip page.
  - `the popup link opens the days`: click "Stop 1: Oslo", then "Open days" → `stop=11`.
  - `the stop picker switches stops`.
  - `arriving on a days address, Route leads to the trip page`.
  - `an unknown stop shows the trip page`: `stop=999` → route visible, `stop` gone.
  - `removing the open stop elsewhere returns to the trip page`: change the fixture, fire `focus`.
  - `Back saves a plan being typed`: type, `goBack()`, expect the PUT with the text.
  - `Back saves a title being typed`: same for the day title input.
  - `the pencil edits and does not navigate`.
  - `a day added just before switching stays with its stop`: delay the POST, switch with the picker, expect the URL unchanged and the day under Oslo.
- [ ] **Step 2: Run** `npx playwright test stop-pages`. Expected: FAIL on the missing buttons.
- [ ] **Step 3: Implement** the behaviour above.
- [ ] **Step 4: Update the older specs.** Day interactions go to `&stop=<id>`; tests of the mode switch and phone tabs are replaced by the new views; tests that compare two stops' days at once are rewritten per stop. No assertion about saving, pins or AI is dropped.
- [ ] **Step 5: Run** `npm test`. Expected: all pass except `shared-trip-link` tests that depend on days, which Task 3 rewrites.
- [ ] **Step 6: Commit** `feat: route and days as separate pages`.

### Task 3: Split the shared-link page

**Files:**
- Modify: `js/join.js`, `join-shared-trip/index.html`, `css/app.css`, `README.md` (only where it describes the map modes)
- Test: `tests/e2e/shared-trip-link.spec.js`

**Interfaces:**
- Consumes: Tasks 1 and 2.

Behaviour: the same two views, read-only. The join bar and trip header show on both. A route row is one button, `Open days for <stop>`. An unknown `stop` is dropped. "Add to my trips" still works from either view.

- [ ] **Step 1: Write the failing tests:** `a visitor opens a stop's days and comes back`; `a shared days address opens that stop`; `an unknown stop in a shared link shows the route`.
- [ ] **Step 2: Run** `npx playwright test shared-trip-link`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: everything passes.
- [ ] **Step 5: Screenshot** both views on desktop and 390px with the real map on `localhost:8000`, and check them.
- [ ] **Step 6: Commit** `feat: split the shared trip page the same way`.
