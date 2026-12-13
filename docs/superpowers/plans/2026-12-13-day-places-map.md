# Day Places on the Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a trip owner pin Google places to words in a day plan and see them on the web map, coloured by day.

**Architecture:** A pin is a Google Maps link inside the day's rich text, so there is no new table. The server reads place IDs out of the links and resolves coordinates through a 30-day location cache. The web map moves from Leaflet to the Google Maps JavaScript API and gains a Route/Days switch.

**Tech Stack:** .NET (xUnit, Moq, FluentAssertions, EF Core, AngleSharp), vanilla ES modules, TipTap 3.28, Node test runner, Playwright, Terraform.

**Spec:** `plainer-web/docs/superpowers/specs/2026-12-13-day-places-map-design.md`

**Repos:** `S` = `~/Projects/plainer/plainer-trips-server`, `W` = `~/Projects/plainer/plainer-web`, `I` = `~/Projects/plainer/plainer-infra`. Paths below are relative to the repo named in the task.

## Global Constraints

- Branch `feature/day-places-map` in each repo. In `W`, start from a commit that contains `13aa24f` (the rich-text editor).
- Server code follows `~/Projects/plainer/coding-standards.md`. Web code has no build step and no new runtime npm dependencies.
- Pin link: `https://www.google.com/maps/search/?api=1&query=<name>&query_place_id=<placeId>`. A pin needs host `www.google.com`, path `/maps/search/`, `api=1`, and a place ID matching `^[A-Za-z0-9_-]{1,255}$`.
- Cached coordinates are never used after 30 days. No scheduled job.
- At most 200 distinct places per trip. Search bias: 50 000 m circle around the stop.
- 8 pin colours by day number, repeating. Pin labels `day·order`.
- Place names and link text are user data: build DOM nodes, never HTML strings.
- No iOS changes. Route stops' stored data is out of scope (server issue #195).
- Deploy order: server, then web. The web treats a failed `places` call as "no pins".

## Review Focus

- A hand-pasted link with a place ID like `../x?y=1` reaching Google with the server key → rejected (Task 3).
- Typing right after a pin, also after reopening the editor → the new text is not part of the pin (Task 7).
- The pin dialog takes focus from the editor → the plan is not saved-and-closed, and the selection survives (Task 7).
- Google refuses the browser key or referrer → the map hides and the lists keep working (Task 4).
- The same place on two days in "All" → one marker listing both, not one hidden under the other (Task 6).

---

### Task 1: Prove the pin link survives the iPhone app (stop if it fails)

**Files:** none.

- [ ] **Step 1:** On the Dev web site, open a day's editor, select a word, use the 🔗 button and paste `https://www.google.com/maps/search/?api=1&query=Colosseum&query_place_id=ChIJrRMgU7ZhLxMRxAOFkC7I8Sg`. Save.
- [ ] **Step 2:** In the Dev iOS app, open the same day, edit other text, save.
- [ ] **Step 3:** Run `GET api/trips/{tripId}/days`. Expected: the description still has the `href` with all three query parameters. If not, stop and return to the design.

### Task 2: Location cache expires after 30 days (S)

**Files:**
- Modify: `Plainer.Trips.Application/Persistence/ICachedLocationRepository.cs`, `Plainer.Trips.Infrastructure/Persistence/Repositories/CachedLocationRepository.cs`, `Plainer.Trips.Infrastructure/Maps/CachedLocationProvider.cs`
- Test: `Plainer.Trips.Infrastructure.Tests/CachedLocationProviderTests.cs`

**Interfaces:**
- Produces: `Task DeleteCreatedBeforeAsync(DateTime cutoffUtc, CancellationToken ct = default)` on the repository. `CachedLocationProvider.MAX_AGE_DAYS = 30`.

- [ ] **Step 1: Write failing tests**
  - `FindLocationDetailsAsync_Refetches_WhenCachedEntryIsOlderThan30Days`: cached entry with `CreatedAt = DateTime.UtcNow.AddDays(-31)`; assert the inner provider is called once, `DeleteCreatedBeforeAsync` once, and a new entry is added.
  - `FindLocationDetailsAsync_UsesCache_At29Days`: assert the inner provider is never called.
  - Repository integration test `CachedLocationRepositoryTests.DeleteCreatedBefore_RemovesOnlyOlderEntries`, based on `RepositoryTestsBase`: add entries aged 31 and 1 days, delete before 30, assert only the new one remains.
- [ ] **Step 2:** `dotnet test Plainer.Trips.Infrastructure.Tests --filter "CachedLocation"`. Expected: FAIL (no such method).
- [ ] **Step 3:** Implement. An expired hit counts as a miss. On every miss, delete expired entries (`ExecuteDeleteAsync`) before fetching.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat: expire cached locations after 30 days`.

### Task 3: Read pins and serve their coordinates (S)

**Files:**
- Create: `Plainer.Trips.Application/RichText/PlacePinReader.cs`, `Plainer.Trips.Domain/Model/TripPlace.cs`, `Plainer.Trips.Application/Services/{ITripPlacesService,TripPlacesService}.cs`, `Plainer.Trips.Api/Controllers/TripPlacesController.cs`
- Modify: `Plainer.Trips.Application/Setup.cs`, `.../Services/LinkService.cs`, `Plainer.Trips.Domain/Model/Link.cs`, `Plainer.Trips.Api/Models/` (link preview response), `Plainer.Trips.Api/Utils/Mapper.cs`
- Test: `Plainer.Trips.Application.Tests/RichText/PlacePinReaderTests.cs`, `TripPlacesServiceTests.cs`, `LinkServiceTests.cs`, `Plainer.Trips.ApiTests/TripPlacesApiTests.cs`

**Interfaces:**
- Produces:
  - `static IReadOnlyList<string> PlacePinReader.ReadPlaceIds(string? description)` — document order, duplicates kept.
  - `record TripPlace(string PlaceId, double Latitude, double Longitude)`
  - `ITripPlacesService.FindAsync(long tripId, CancellationToken ct)` checks access (`includeSharedTrips: true`); `ResolveAsync(IEnumerable<Day> days, CancellationToken ct)` does not. Both return `IReadOnlyList<TripPlace>`.
  - `GET api/trips/{tripId}/places` → `TripPlace[]` in the usual envelope. `LinkPreviewApiResponse` and `LinkedTripPreview` gain `Places`.

- [ ] **Step 1: Write failing reader tests**
  - `Reads_PlaceIds_InDocumentOrder` (two pins, `&amp;` in the href) → `["a","b"]`.
  - `Ignores` theory, each → empty: host `evil.com`, path `/maps/place/`, no `api=1`, empty ID, ID `../x?y=1` (percent-encoded), plain text, `null`.
  - `PinLink_SurvivesSanitiser`: `ReadPlaceIds(RichTextHtml.Normalize(pinHtml))` → `["a"]`.
- [ ] **Step 2:** `dotnet test Plainer.Trips.Application.Tests --filter "PlacePinReader"`. Expected: FAIL.
- [ ] **Step 3:** Implement the reader with AngleSharp and the Global Constraints rules. Run again. Expected: PASS.
- [ ] **Step 4: Write failing service tests**
  - A repeated ID is resolved once.
  - A lookup that throws `TripsApplicationException` is left out and the others are returned.
  - 201 distinct IDs → 200 lookups.
  - The result carries the requested ID, even when Google returns a different `Location.Id`.
  - `FindAsync` for an inaccessible trip throws `EntityNotFoundException` with no lookups.
- [ ] **Step 5:** Implement. Resolve sequentially through `ILocationProvider` (the `DbContext` is not thread-safe). Register the service.
- [ ] **Step 6:** Add `Preview_Returns_PlacesFromTheTripsDays` to `LinkServiceTests` (constructor gains `ITripPlacesService`), and API tests: owner gets places; another user gets 404; anonymous preview with an uncached place ID returns 200 with that place.
- [ ] **Step 7:** `make test`. Expected: all pass.
- [ ] **Step 8:** Commit `feat: trip places from pinned day plans`.

### Task 4: Google Maps replaces Leaflet, plus keys (I, W)

**Files:**
- Create: `I:setup-env/maps.tf`; `W:js/google-maps.js`, `W:tests/e2e/fake-google-maps.js`
- Modify: `W:js/trip-map.js`, `js/config.js`, `js/trip-model.js` (`mapPins`), `css/app.css`, `tests/e2e/fake-api.js`, `tests/e2e/trip-map.spec.js`, `tests/unit/trip-model.test.js`, `package.json` (drop `leaflet`), `README.md`, `policy/index.html`

**Interfaces:**
- Produces:
  - `config.js`: `googleMaps: { apiKey, mapId }` per environment (replaces `mapTiles`).
  - `google-maps.js`: `loadGoogleMaps(): Promise<google.maps>`; rejects on load error or `window.gm_authFailure`.
  - `createTripMap({ section, canvas })` → `{ update(pins, { line }), highlight(stopId), onPoint(handler) }`.
  - Pin: `{ id, stopId, label, title, heading, meta, latitude, longitude, colour?, href? }`. `line` is an array of `[lat, lng]`, empty for none.

- [ ] **Step 1:** In `maps.tf`, enable `maps-backend.googleapis.com` and create one browser key per environment, restricted to that API and to these referrers. Dev: `http://localhost:8000/*`, `https://*--plainer.netlify.app/*`. Prod: `https://plainer.co.uk/*`, `https://www.plainer.co.uk/*`. `terraform plan` should show only additions. Applying it, creating a map ID per environment, and setting a daily quota cap and billing alert are console/owner actions: ask before doing them.
- [ ] **Step 2:** Write the fake: `google.maps.importLibrary`, `Map`, `marker.AdvancedMarkerElement` (appends its `content` to the canvas), `Polyline`, `LatLngBounds`, `InfoWindow`. `fake-api.js` serves it for `https://maps.googleapis.com/maps/api/js*`.
- [ ] **Step 3:** Rewrite the specs against `.map-pin-wrap` (our content element, carrying `aria-label`, `is-active`, `is-dim`) instead of `.leaflet-marker-icon`. Keep every existing behaviour. Replace the two Leaflet tests with:
  - script request aborted → `#pane-map` hidden, day rows visible;
  - `gm_authFailure()` called → `#pane-map` hidden, day rows visible.
  In the unit test assert `mapPins(groups)[0]` has `label: '1'`, `title: 'Stop 1: Oslo'`, `heading: '1. Oslo'`, `stopId: 11`.
- [ ] **Step 4:** `npm run test:unit && npx playwright test trip-map`. Expected: FAIL.
- [ ] **Step 5:** Implement. Load with `loading=async&libraries=marker&v=weekly`. Keep today's rules: load only when there are pins, move the view only when positions change, `scrollwheel: false`. Put the real keys and map IDs in `config.js` (public, referrer-restricted).
- [ ] **Step 6:** `npm test`. Expected: PASS. Update the README map note and name Google Maps in the privacy policy.
- [ ] **Step 7:** Check by hand on a deploy preview that real pins render. Commit in each repo.

### Task 5: Search near the stop (S)

**Files:**
- Modify: `Plainer.Trips.Application/Maps/ILocationProvider.cs`, `Infrastructure/Maps/{LocationProvider,CachedLocationProvider}.cs`, `Application/Services/{ILocationService,LocationService}.cs`, `Api/Controllers/LocationController.cs`
- Test: `LocationServiceTests.cs`, `LocationProviderTests.cs`

**Interfaces:**
- Produces: `record LocationBias(double Latitude, double Longitude)`; `FindLocationsAsync(string input, string? sessionToken = null, LocationBias? bias = null)`; `GET api/trips/{tripId}/locations?description=&sessionToken=&routeStopId=`.

- [ ] **Step 1: Write failing tests**
  - Service: stop with coordinates → provider gets its bias; unknown stop, stop at `0,0`, or no `routeStopId` → `null`.
  - Provider: with a bias the request body has `locationBias.circle.center` and `radius: 50000`; without, it has no `locationBias`.
  Existing Moq setups of `FindLocationsAsync` need the third argument.
- [ ] **Step 2:** `dotnet test Plainer.Trips.Application.Tests --filter Location`. Expected: FAIL.
- [ ] **Step 3:** Implement, then `make test`. Expected: PASS. Commit `feat: bias place search to the route stop`.

### Task 6: Pin model (W)

**Files:**
- Create: `js/places-model.js`, `tests/unit/places-model.test.js`

**Interfaces:**
- Produces:
  - `PIN_COLOURS` (8 hex strings), `dayColour(dayNumber)`
  - `parsePinHref(href): string | null`, `pinHref(placeId, name): string`
  - `readPins(description): { placeId, name }[]` (no DOM, so it runs under Node)
  - `dayPlacePins(days, coords, dayId = null): { pins, line, missing }` where `coords` is `Map<placeId, {latitude, longitude}>`, `pins` uses Task 4's shape and `missing` lists unresolved place IDs.

- [ ] **Step 1: Write failing tests**
  - `parsePinHref(pinHref('abc_-1', 'A & B'))` → `'abc_-1'`; the Task 3 ignore cases → `null`.
  - `dayColour(1) === dayColour(9)`, `dayColour(1) !== dayColour(2)`.
  - `readPins` returns names with entities decoded and inner tags removed, in text order.
  - Day 4 with places a, b, a → labels `4·1,3` and `4·2`; `line` has 3 points when `dayId` is that day.
  - `dayId: null` → `line` is `[]`; place a on days 4 and 5 → one pin labelled `4·1 5·1`, coloured as day 4.
  - An ID absent from `coords` is in `missing`, has no pin, and keeps the others' order numbers.
  - Each pin has `href` equal to its Google Maps link.
- [ ] **Step 2:** `npm run test:unit`. Expected: FAIL. **Step 3:** Implement. **Step 4:** PASS. Check the palette for colour-blind separation and contrast (dataviz skill validator). **Step 5:** Commit.

### Task 7: Pin button, dialog and chips (W)

**Files:**
- Create: `js/place-dialog.js`, `tests/e2e/day-places.spec.js`
- Modify: `js/rich-editor.js`, `js/trip.js`, `css/app.css`, `tests/e2e/fake-api.js`, `fake-google-maps.js`

**Interfaces:**
- Consumes: `loadGoogleMaps`, `pinHref`, `parsePinHref`, `dayColour`.
- Produces:
  - `openPlaceDialog({ api, tripId, stopId, query, current }): Promise<{placeId, name} | {remove: true} | null>`
  - `createPlanEditor({ …, onPinPlace })` where `onPinPlace({ text, current })` returns that promise.
  - `renderRichText(html, { colour, onPlace } = {})`: pins get class `place-chip`; a click calls `onPlace(placeId)` and does not navigate or start editing.

- [ ] **Step 1: Write failing E2E tests**
  - Select "Akershus", press `Pin a place`: the search box holds "Akershus" and the request has `routeStopId=11`. Pick a result, press `Pin`: the saved description has `query_place_id=` and the link text is still "Akershus".
  - Nothing selected → the place's name is inserted as a pin.
  - Cursor in a pin → `Change place` and `Remove pin`; remove keeps the words.
  - Cancel → no `PUT`, editor still open, selection unchanged.
  - Click on a map place (fake emits `placeId`) → it becomes the chosen place.
  - Type after a new pin; close, reopen, type at the end of the pin → neither is inside the `<a>`.
  - Selection across two paragraphs → button disabled.
  - Google fails to load → search still works, the dialog has no map.
- [ ] **Step 2:** `npx playwright test day-places`. Expected: FAIL.
- [ ] **Step 3:** Implement. While the dialog is open, set the editor's existing `prompting` flag so focus-out does not save. Coordinates for the chosen place come from `GET trips/{id}/locations/{placeId}`.
- [ ] **Step 4:** `npm test`. Expected: PASS. **Step 5:** Commit.

### Task 8: Days mode on the trip page (W)

**Files:**
- Create: `js/map-panel.js`
- Modify: `js/trip.js`, `js/trip-map.js`, `trip/index.html`, `css/app.css`, `tests/e2e/day-places.spec.js`, `fake-api.js`

**Interfaces:**
- Consumes: `createTripMap`, `mapPins`, `dayPlacePins`, `GET trips/{id}/places`.
- Produces: `createMapPanel({ pane, canvas })` → `{ render({ groups, coords }), showDay(dayId), showPlace(dayId, placeId), onPoint(handler) }`.

- [ ] **Step 1: Write failing E2E tests**
  - Route is selected by default and shows the three stop pins.
  - Days → a stop selector and chips `All` plus that stop's days; pins labelled `1·1`, `2·1`; a day chip filters and draws a line.
  - Opening or pointing at a day in another stop switches the selector to it.
  - Clicking a chip in a plan switches to Days and opens that pin's popup, which has `Open in Google Maps`.
  - Trip with no pins → Days shows "No places pinned yet. Select text in a day plan and press 📍." and the switch stays.
  - A new pin appears on the map without reload; a pasted pin link appears after its save.
  - `places` returns 500 → Route mode works, no error dialog.
  - An unresolved ID → its chip says the place was not found.
  - Phone width: no horizontal scroll with 14 day chips.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Fetch `places` on load and after a save that introduces an ID not in `coords`; add picked places to `coords` directly. `#pane-map` is hidden only when there are neither stop pins nor day pins.
- [ ] **Step 4:** `npm test`. Expected: PASS. **Step 5:** Commit.

### Task 9: Read-only viewers (W)

**Files:**
- Modify: `js/join.js`, `join-shared-trip/index.html`, `tests/e2e/shared-trip-link.spec.js`, `tests/e2e/day-places.spec.js`, `fake-api.js` (preview returns `places`)

**Interfaces:**
- Consumes: `createMapPanel`, preview `places`, `renderRichText(html, { colour, onPlace })`.

- [ ] **Step 1: Write failing tests:** anonymous preview shows both modes and chips, with no request to `trips/*`; a trip shared with a signed-in user shows the map and no `Pin a place` button.
- [ ] **Step 2:** Run (FAIL). **Step 3:** Implement. **Step 4:** `npm test` (PASS). **Step 5:** Commit.

### Task 10: Warn before pins are lost (S, W)

**Files:**
- Modify: `S:Plainer.Trips.Application/Services/ChatService.cs`, `W:js/ai-days-dialog.js`, `W:js/trip.js`
- Test: `S:ChatServiceTests.cs`, `W:tests/e2e/ai-planning.spec.js`

**Interfaces:**
- Consumes: `PlacePinReader.ReadPlaceIds`.
- Produces: proposed action descriptions end with ` (removes N pinned place[s])` when N > 0. `openGenerateDaysDialog` gains `pinnedCount`.

- [ ] **Step 1: Write failing tests**
  - `Propose_WarnsAboutLostPins` theory: `DeleteDayStep`, `DeleteDaysAtRouteStopStep`, `DeleteRouteStopStep`, `MergeDaysStep`, `UpdateDayStep` whose new description omits a pin. No suffix when nothing is lost.
  - Web: the replace option reads `Replace the 2 existing days (removes 1 pinned place)`.
- [ ] **Step 2:** Run both (FAIL). **Step 3:** Implement. Count in `ProposeAsync`, where days are loaded.
- [ ] **Step 4:** `make test` in `S`, `npm test` in `W`. Expected: PASS. **Step 5:** Commit.
