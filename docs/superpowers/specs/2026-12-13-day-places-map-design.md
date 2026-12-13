# Day places on the map: design

13 December 2026. For review. Covers `plainer-web`, `plainer-trips-server` and `plainer-infra`.

## Intent

Travellers can already see their route stops on a map. They should also be able to see where each day's activities are, with each day easy to tell apart. Adding a place must be simple: one list, the day plan they already write.

## Goals

- Pin a place to words in a day plan, chosen by the user.
- A map with two modes: **Route** (as today) and **Days**.
- Place search and the map both use Google.

## Not in this release

- iOS changes. Pins appear there as ordinary links that open Google Maps.
- Guessing places from free text, or AI suggesting them.
- Pins at arbitrary points that are not Google places.
- Walking routes, travel times, per-day maps in the PDF.

**Failure even if it works:** pins silently disappear, a wrong place is pinned without the user choosing it, or there is a second list to maintain.

## Constraints

- The server sanitiser removes unknown HTML attributes, and allows only `http`, `https` and `mailto` links.
- The iOS editor drops markup it does not know.
- Google content: coordinates may be cached for up to 30 days; place IDs indefinitely.
- The 4096-character plan limit counts visible text only, so link addresses do not use it up.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| **Google Maps link in the plan text** | No schema change, survives iOS edits. Looks like a plain link on iOS. | **Chosen** |
| Custom "place" tag in the editor | Cleaner model, but needs an iOS release first or iOS edits erase pins | Rejected |
| Separate list of places per day | Reliable to query, but two lists for the user | Rejected |

Map provider: **Google**, replacing Leaflet and OpenStreetMap. Chosen for consistency between search, web and later iOS.

## The pin format

```html
<a href="https://www.google.com/maps/search/?api=1&query=Colosseum&query_place_id=PLACE_ID">Colosseum</a>
```

A link is a pin when the host is `www.google.com`, the path is `/maps/search/`, `api=1` and `query_place_id` is not empty. The link text is the pin's name, and `query` repeats it. A link of this shape pasted by hand is also a pin.

## User experience

### Pinning

1. In the plan editor, select text and press the new 📍 toolbar button.
2. A dialog opens with the text already in the search box and a small map. Results favour places near the stop.
3. The user picks a result, or clicks a place on the small map. The chosen place is shown on the map.
4. **Pin** turns the selection into the link. Cancel changes nothing.

With nothing selected, the button opens the same dialog and inserts the place's name. With the cursor in a pin, it offers **Change place** and **Remove pin** (the words stay).

In the plan, a pin shows as a 📍 chip in the day's colour. Clicking it in read mode focuses its pin on the map. In edit mode it behaves as text.

### The map

```
[ Route | Days ]        Stop: Rome ▾
[ All ] [ Day 4 ] [ Day 5 ] [ Day 6 ]
```

- Route is the default and keeps today's behaviour.
- Days shows one stop. **All** shows that stop's pins; a day chip shows one day and draws a straight line in text order.
- Opening or pointing at a day in the list selects its stop and highlights its pins.
- Pins are labelled `day·order`, for example `4·2`. A place used twice in a day is one pin labelled `4·1,3`; a place used on two days is one pin labelled `4·1 5·1`.
- A clicked pin shows the name and day, with **Open in Google Maps**.
- With no pins: "No places pinned yet. Select text in a day plan and press 📍."

### Colours

Eight colours, assigned by day number and repeating. They must be distinguishable with common colour blindness and readable on the map. The day number is on every pin and chip, so colour is never the only signal. Reordering days changes their colours.

### Who sees it

Owners can pin. People the trip is shared with, including visitors to a share link without an account, see the map read-only.

## Server

- **Search near the stop:** `GET trips/{id}/locations` takes an optional `routeStopId` and biases results to 50 km around that stop. Without coordinates there is no bias.
- **Coordinates:** new `GET trips/{id}/places` reads the pin links in the trip's days and returns `{ placeId, latitude, longitude }` for each. It uses the location cache and is open to anyone who can view the trip. It resolves at most 200 places.
- **Share links:** the anonymous preview response gains the same `places` array, built only from that trip's days. There is no anonymous way to look up an arbitrary place ID.
- A place ID that no longer resolves is left out. The web shows its chip without a map pin and says the place was not found.

## Web

- `trip-model.js`: pure functions to read pins from a plan and build map pins per day.
- `rich-editor.js`: the toolbar button and the chip style. The stored HTML stays a plain link.
- A new small module for the pin dialog.
- `trip-map.js`: rewritten on the Google Maps JavaScript API, keeping `update`, `highlight` and `onPoint`. Loaded only when there is something to show. It takes pins with a label and colour.
- `join.js` gets the same two modes, read-only.
- After a pick, the coordinates come from the existing location details call, so the pin appears at once. Unknown IDs (pasted, undone) are fetched after the save.
- If Google Maps cannot load, the map is hidden and the lists still work, as today.

## Actions that can lose pins

| Action | Behaviour |
|---|---|
| Generate days, "Replace" | The confirmation says how many pinned places will be removed |
| Assistant: replace or merge days | The proposed action says the same |
| Assistant: edit a day's text | The proposed action warns if pins would be lost. The assistant sees only day titles, so it cannot keep them |
| Duplicate day, move day | Pins are kept, since they are part of the text |

## Infrastructure and compliance

- A separate browser API key per environment, restricted to our domains, and a map ID. The server key is not exposed.
- A daily quota cap and a billing alert.
- A pin stores only the place ID in the plan. Its coordinates live only in the location cache.
- A cache entry older than 30 days is never returned: it is fetched again. Expired entries are deleted during normal lookups. There is no scheduled job, so with no lookups at all an expired entry stays until the next one.
- The privacy policy is checked for the change of map provider.

**Not solved here:** route stops keep Google coordinates, names and addresses with no expiry. This predates the feature and is tracked separately in https://github.com/plainer-rnd/plainer-trips-server/issues/195.

## Testing

- Server: link parsing, sanitiser round trip of a pin link, access rules on both endpoints, cache expiry and deletion.
- Web: unit tests for pin reading, labels and colours; end-to-end tests with a fake Google Maps object replacing the Leaflet ones.
- Manual: edit a pinned day in the iOS app and confirm the links survive. **Do this first**, with one hand-made link, before building anything.

## Order of work

1. The iOS round-trip check.
2. Google Maps replaces Leaflet for Route mode, plus keys and cache expiry.
3. Pin button, dialog, search bias and the `places` endpoint.
4. Days mode, then share-link viewers.
5. Warnings on actions that can lose pins.

## Left to the builder

Exact colours, dialog layout, marker drawing, and when during lookups expired cache entries are deleted.
