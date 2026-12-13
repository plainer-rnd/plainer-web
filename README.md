# Plainer website

Static site for https://plainer.co.uk: hand-written HTML and CSS, no framework, no build step. Deployed from this repo to Netlify (`netlify.toml` copies the site into `build/`). `package.json` is dev-only test tooling and is not deployed.

- `index.html`, `support/`, `wtm/`, `policy/`, `404.html`: pages (folder-per-page for clean URLs)
- `css/site.css`: design tokens (`:root`, light and `:root[data-theme="dark"]`) plus one block per component
- `css/app.css`: styles for the signed-in area and the login/sign-up pages (same palette, `.pl` scope)
- `login/`, `signup/`, `trips/`, `trip/`, `profile/`, `join-shared-trip/`: the personal area, vanilla ES modules in `js/`
- `js/config.js`: Dev/Prod config picked by hostname; `js/firebase.js`: Firebase Auth and session helpers; `js/theme.js`: theme toggle
- `js/`: the rest are small modules: `*-model.js` are pure logic (no DOM, unit-tested), `api.js`/`api-utils.js`/`public-api.js` call the backend, `trip*.js`, `share-dialog.js`, `dialogs.js`, `inline-edit.js`, `validation-review.js` and `ai-days-dialog.js` are the trip page UI, `auth-ui.js`/`auth-utils.js`/`app-header.js`/`user-display.js` are shared by the signed-in pages
- `js/site.js`: optional enhancement (copy email, menu close, sticky download bar). Pages work without it
- `assets/`: images (WebP + JPG at 400/800 px), icons, OG image, QR code
- `_redirects`, `_headers`: Netlify redirects and headers
- `apple-app-site-association`: universal links for the iOS app

## Develop

    python3 -m http.server 8000   # then open http://localhost:8000

`_redirects` and `_headers` only apply on Netlify. For the signed-in pages use `PORT=8000 node tests/serve.js` instead (see Run locally below).

## Conventions

- The header and footer are copied into every page between `<!-- header:start/end -->` and `<!-- footer:start/end -->`. Update all pages together (only `aria-current="page"` differs per page).
- No inline styles. Links are root-relative.
- After changing `site.css` or `site.js`, bump the `?v=` query in every page.

## Deploy to Netlify

`netlify.toml` has no framework build: the build command copies the deployable files into `build/` (the publish directory) and leaves out `README.md`, `tests/`, `docs/`, `node_modules/`, `package*.json` and other dev-only files. If you add a new dev-only file or folder at the root, add it to the `--exclude` list there.

- Pushes to `main` go to production (`plainer.co.uk`); every other branch and PR gets a preview (`<branch>--plainer.netlify.app`, `deploy-preview-<n>--plainer.netlify.app`), which uses the **Dev** Firebase project and backend (see below).
- `_redirects` and `_headers` are read by Netlify from the published folder; they do nothing when serving locally (`tests/serve.js` mimics the few rewrites the tests need).

### Verify before going live (and before printing the cards)

Use the deploy preview first, then the real domain, on an iPhone in a private tab:

- `/wtm`, `/wtm/` and `/contact` all load (the first redirects to `/wtm/`, the last to `/support/`)
- An unknown URL such as `/nope` serves the home page (the SPA-style fallback in `_redirects`); `404.html` is not used for it
- `/apple-app-site-association` returns JSON
- `/join-shared-trip?code=x` loads the share page without a redirect (it must stay a `200` rewrite for universal links)
- Every App Store button opens the listing, and the `/wtm/` button uses `ct=wtm2026`

### Notes

- After editing `css/site.css` or `js/site.js`, bump the `?v=` query on the links in every page so browsers fetch the new file.
- Don't add a Content-Security-Policy until Google Fonts and Google Maps are allowed in it.
- Asset file names are not content-hashed, so keep the short cache times in `_headers`.

## Before launch

- Replace `PROVIDER_TOKEN` in every App Store link (`grep -r PROVIDER_TOKEN .`) and regenerate `assets/qr-app-store.svg` with the `ct=web_qr` link.
- Fill the `[CONFIRM STEPS …]` FAQ answers on `/support/`.
- Confirm the "no data collected" claim still holds now that the app has sign-in.

## Personal area: environments and tests

- **Dev vs Prod:** `js/config.js` picks the Firebase web config and backend URL by `location.hostname`. `plainer.co.uk` and `www.plainer.co.uk` are Prod; anything else (Netlify deploy previews, localhost) is Dev. Firebase web config values are public identifiers. Add every Dev preview domain to the Dev Firebase project's Authorized domains.
- **Theme:** every page sets `data-theme` on `<html>` from an inline script in `<head>` (localStorage `plainerTheme`, else the OS setting). Keep that script identical on all pages.
- **Signed-in hint:** `js/firebase.js` stores `localStorage.plainerSignedIn`; `js/site.js` uses it to show "My trips" in the public header without loading Firebase. Protected pages always check the real session.
- **Backend API:** `js/api.js` calls `plainer-trips-server` (`config.apiBaseUrl` + `/api/...`) with the Firebase ID token as Bearer. The server must allow the web origin through its `Cors:AllowedOrigins` setting (Netlify previews: `https://*--plainer.netlify.app`).
- **Pure logic:** `js/trips-model.js` (status, filtering, labels) mirrors the iOS app's `TripInfoModel`. Trips have no end date, so there is no "Past" status.
- **Pure logic:** also `js/trip-model.js` (trip page: day plan text, itinerary grouping, date ranges, drag/move helpers) and `js/save-queue.js` (autosave queue). No DOM there, so Node's test runner covers them.
- **Autosave:** the trip page has no Save button. Edits show at once and are sent through `js/save-queue.js` (in order per item). Structure changes (add / move / remove stops and days) are sent one after another and then re-read from the server, because day positions are computed there. Last write wins; the page refreshes when you return to the tab.
- **Trip data quirks:** a day's `description` is rich-text HTML (see Day plans below). A stop's `plannedDays` is a target (the list shows "Planned / Actual"). A stop's name comes from its place, so stops can't be renamed here. The day-update API can't move a day to another stop, so days are reordered within their stop only.
- **Day plans (rich text):** a day's plan is TipTap HTML, the same editor family and version (3.28) as the iPhone app's TenTap, so both read and write the same markup. `js/rich-editor.js` holds the editor (bold, italic, underline, strikethrough, H2/H3, bulleted/numbered lists, checklists, quotes, links, text color, highlight) and the read-only view, which parses a plan through the editor's schema so unknown tags and attributes are dropped and stored HTML is never inserted as it is (the server sanitizes too). Plans without tags (older or imported days) are plain text, shown one paragraph per line. The editor saves on Done, Ctrl/Cmd+Enter or when the focus leaves it; Esc cancels. The 4096-character limit counts visible text only, like the server (`visibleLength`/`planCounter` in `js/trip-model.js`); a counter shows from 3600. TipTap is vendored as one ES module, `js/vendor/tiptap.js` (loaded lazily; plans show as plain lines until it arrives), built by `npm run build:tiptap` (`scripts/build-tiptap.mjs`, dev-only, not deployed). To upgrade, change the `@tiptap/*` versions and the matching `overrides` in `package.json` together (all `@tiptap` packages must resolve to one version, or the bundle gets two copies of the core), keep them in step with the app, rebuild and bump `?v=` on the import in `js/rich-editor.js`.
- **Run locally:** `PORT=8000 node tests/serve.js`, then open http://localhost:8000/login/. It uses the Dev Firebase project and backend, so the Dev backend must allow `http://localhost:8000` in `Cors__AllowedOrigins`.
- **Tests:** `npm install && npx playwright install chromium`, then `npm test`. Unit tests use Node's test runner; E2E tests replace `config.js` and the Firebase CDN modules with fakes, so they need no network or credentials.
- **Route and days:** the trip page shows the route; `?stop=<id>` shows one stop's days (`js/stop-route.js`, both on the trip page and the shared-link page).
- **Trip map:** the trip page shows a Google map (`js/trip-map.js`; the library is loaded by `js/google-maps.js` only when there is something to show) with every stop that has coordinates, or on a stop's days the places pinned in its plans. `googleMaps` in `js/config.js` holds a browser key and map ID per environment. They are not committed: the Netlify build fills them in (`scripts/maps-keys.mjs`) from the site's `MAPS_WEB_KEY_PROD`, `MAPS_MAP_ID_PROD` and `MAPS_WEB_KEY_DEV` environment variables. Locally, put them in `js/config.js` and leave that change uncommitted. The key is public and restricted to our domains (`plainer-infra/setup-env/maps.tf`); the map ID is created in the Google Cloud console. With no key, or if Google refuses it, the map is hidden and the lists still work. E2E tests replace Google Maps with `tests/e2e/fake-google-maps.js`.
- **Maps spending guard:** the Google Cloud project `plainer-dev` caps Maps JavaScript API map loads at 1,000 a day, shared by Prod, Dev previews and localhost (IAM & Admin → Quotas), and has a monthly billing alert for Maps Platform spend (Billing → Budgets & alerts, "Google Maps monthly alert"). The alert only emails; it does not stop anything. Both were set by hand, not in Terraform. If the map stops appearing late in a busy day, check the cap first.
- **Trip assistant:** owners get an Assistant button on the trip page (`js/trip-chat.js`, `js/chat-model.js`) that toggles a side panel (not a modal) next to the trip: on wide screens the page makes room for it, so the trip can be edited while chatting. It talks to `POST trips/{id}/chat`: the server keeps no conversation, so the whole history (up to 50 messages of 2000 characters) is sent each time. A reply may propose changes; they run only after the user confirms (second call with the plan id and the same history), then the page reads the trip back (waiting while the user is typing in a field). The conversation, the unsent draft and whether the panel was open are kept in `sessionStorage` per trip, so they survive hiding the panel and reloading the page. The server only plans for trips the user owns.
- **Share by link:** the Share dialog can create a link (`<site>/join-shared-trip?code=<guid>`, via `POST/GET/DELETE links`; Regenerate and Turn off delete the old link). The URL is opened by the iPhone app as a universal link (`apple-app-site-association` lists the exact path `/join-shared-trip`), so `_redirects` rewrites it with `200` instead of redirecting to a trailing slash. Where the app doesn't take it, `join-shared-trip/index.html` (`js/join.js`) shows the trip read-only through the anonymous `GET links/{code}/preview` (no token is sent), with one action: log in to add it to your list (back to this page after login or sign-up, via `?next=`), or "Add to my trips" when already signed in (`GET links/{code}` joins it, then the trip opens). iPhone/iPad visitors first get "Open in the Plainer app" (`plainer://join-shared-trip?code=`) and the App Store, with "Just view the trip here" as a second choice; everyone else sees the trip right away. The code is a secret in the URL, so the page sends `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `noindex`. The Dev app builds its links with `/join-shared-trip-dev` (see `eas.json`), so `_redirects` serves the same page there too.
- **Delete account:** Profile has a Delete account section (`js/profile.js`, `js/account-model.js`). Like the iPhone app, it asks for the password, re-authenticates and deletes the Firebase account (`deleteAccount` in `js/firebase.js`), clears what the browser kept (signed-in hint, assistant conversations, dismissed review issues; the theme stays) and goes to `/login/?deleted=1`. **It does not erase the account's data on the server** (trips, shares, links stay in the database): there is no backend endpoint for that yet, and the app has the same gap. Accounts that sign in with Apple or Google are pointed to the app.

