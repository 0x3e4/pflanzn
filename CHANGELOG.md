# Changelog

All notable changes to Pflanzn will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

### Changed

### Fixed

## [2.4.0] - 2026-12-20

### Added
- Winter interval: under a plant's watering schedule, *In winter every N days* gives it a second interval for the winter months. The due date, badges, home page, daily notification and MCP tools use it then. Winter is November to February; admins change it under Manage → Waterings → *Winter months* (June to August south of the equator).
- *Soil still moist? Ask tomorrow*: a due plant can be postponed to tomorrow without logging a watering, under *Water now* on its page or with the clock button on the home page. The page shows the postponement with an *Undo*; the next watering ends it. In the MCP tools: `postpone_watering`.
- Fertilizing schedule: *Fertilize every N days* per plant, paused in winter unless *Also in winter* is ticked. Due plants get a green badge, a *Fertilizer due* list with *Fertilize* buttons on the home page, the automatic `#needs_fertilizer` filter and a line in the daily notification (which now also goes out when only fertilizer is due). The MCP tools show and set the schedule, `list_plants` filters by it and `get_watering_plan` lists the plants due for fertilizer.
- Toxicity: whether a plant is toxic to pets and to people (*Toxic*, *Safe*, *Not known*), with a badge on its page and the automatic `#toxic` filter on the plants list. `get_plant` and care advice include it.
- A generated description also fills in the winter interval, the fertilizing interval and the toxicity, as long as the plant doesn't have them yet.
- Plant sitter links: Manage → Plant sitter creates a link for whoever waters your plants while you're away, with their name, a last day and a message. The link opens a page made for phones, without an account: every plant with a watering schedule, due ones first, with a photo, its room, the amount and a pet warning, and buttons for *Watered* (or *Watered all*), *Soil still moist* and *Note*. Their waterings show as "watered by Anna (plant sitter)", notes land on the plant's timeline, and the link stops after its last day or when you delete it.
- Export: Manage → Export downloads the whole collection as one ZIP file: `plants.json` with every plant, its schedules and its whole history, a CSV each for plants, waterings, fertilizing, care events and notes, and, with *Include photos*, every photo in a folder per plant. Admins only; each export is noted in the audit log.
- Repotting, pruning, pests: *More → Log repotting, pruning, pests…* on a plant's page logs repotted, pruned, pests found, treated, propagated or other care, with a note and the day. The entries show in the activity feed (new filter *Care*, with delete) and under *Lately* on the home page, the plant page names the latest ones ("Repotted 8 months ago"), and care advice takes them into account. In the MCP tools: `log_care_event`; `get_plant` names the last repotting and recent care events, `get_recent_activity` includes them, and `update_plant` sets the toxicity.
- Notifications in German: Manage → Integrations → *Language* picks English or German for every message. *Automatic* follows `LOCALE`, so `de-AT` gets German.
- The daily watering digest links each plant to its page, so one tap opens it (up to ten plants; a longer list links only the whole list).
- Soil sensors: with `SENSOR_TOKEN` set, Home Assistant, ESPHome or a script send moisture readings to `POST /api/sensors/readings` (the docs have a Home Assistant example). On a plant's page, *Soil sensor* picks the sensor in its pot and *Water below N %* the threshold; a reading of the last 24 hours then decides when it is due, before or after the interval, and a plant with a sensor needs no interval at all. The page shows the reading against the threshold, temperature, a low battery and the last seven days; the home page and the status line show the moisture next to the due badge. The daily notification, the plant sitter page and the MCP tools go by it too (`create_plant`/`update_plant` take `sensor_id` and `moisture_min`, the plant and the watering plan show the moisture).

### Changed
- Frost warnings come once at the start of a cold spell instead of every frosty day, and the next only after three frost-free days, so a winter is no longer a warning a day. Manage → Integrations → *Frost warnings* switches back to *Every frosty day* or to *Never* (heat warnings stay).
- Home page: the status of a plant that needs water is a calmer, tinted chip (an overdue one has a ringed dot). Beneath it is the plant's usual amount per watering as one to three drops and its name, rather than in small print after the species.

### Fixed
- Home page on a phone: a long status ("Overdue 3 days") no longer runs under the buttons of its row; the status line now takes the whole width under the plant's name.

### Security
- Frontend: vite 8.3.7 (build only, nothing of it ships in the image) and react-router 7.18.7 (part of the app). minimatch 11.0.13 through the pnpm override, build and tests only.
- Backend: dnspython 2.9.2.

## [2.3.2] - 2026-12-09

### Added
- Rooms on floor plans: draw each room as a shape on the plan (tap its corners) and note its light, temperature, humidity and how often the windows are opened. Temperature and humidity can be a category or a measured value (°C / %), and a measured value sets the category (humidity under 40 % is dry, over 60 % humid; under 16 °C is cool, over 23 °C warm). Every room gets a light colour of its own, and its label opens the room: what it's like, which plants are in it and a button to water the thirsty ones. A plant is in the room its spot on the plan lies in, so moving it moves it to another room; its page and its sheet on the plan name the room. Rooms belong to the floor plan and are members only like it.
- Rooms in the MCP tools: `get_plant` includes the plant's room with its light, temperature, humidity and airing, so your assistant can take them into account for care advice; `list_plants` and `get_watering_plan` name the room and `list_plants` filters by it; the new `list_rooms` lists every room with its plants, and `update_room` changes a room's details (*"the bathroom hygrometer says 37 %"*). Room details only appear while floor plans are switched on.
- Temperatures in °F: Manage → Customize → *Units* picks °C or °F for room temperatures and the weather check. *Automatic* goes by the server's time zone, so US time zones get °F. Pflanzn still stores °C; the MCP tools keep reporting °C.
- Rooms are hashtags on the plants list: a room and a tag of the same name are one hashtag (plants with the tag or in the room), rooms without a tag get their own, and a coloured dot per room tells same-named rooms on different plans apart. On a plant's page the room links to that list.
- How much water a plant gets: *A little*, *Moderate* or *Plenty*, set under its watering schedule. The home page and the daily watering notification name it next to every plant that is due, each watering keeps the amount it was given (*Watered earlier or a different amount?* picks another one for once), and the AI description suggests it along with the interval. In the MCP tools, `water_plants` takes an `amount`, `create_plant` and `update_plant` a `watering_amount`, and plants, waterings and the watering plan show it.
- Snow counts as watering for outdoor plants that reach rain, as before, but is now shown as snow: "watered due to snow (3 cm)", and Manage → Weather lists rain and snow apart.
- Frost and heat warnings: every weather check looks 24 hours ahead, Manage → Weather shows the lowest and highest temperature and marks *frost* (0 °C or below) and *heat* (from 30 °C), and with notifications set up each weather zone with outdoor plants gets one warning a day naming them (switchable under Manage → Integrations). The MCP overview reports both.

### Changed
- Manage uses the full width on a desktop in every section: Customize, Profile, Weather, Integrations, MCP and Support no longer stop at a narrow column.
- A new sign-in page: Pflanzn's name and what it does beside the form, labelled fields that password managers fill reliably, a button to show the password, a Caps Lock hint, and sign-in errors shown next to the form instead of only in a passing toast.
- Manage and the sign-in page have the leaf texture of the other pages.

### Fixed

## [2.3.1] - 2026-11-18

### Added

### Changed
- Frontend and docs images are based on `nginx:alpine-slim` instead of `nginx:alpine`: Pflanzn uses none of the extra modules (njs, image-filter, xslt, geoip, perl) or curl, so the images are smaller and carry fewer packages. Template rendering with `envsubst` works as before.

### Fixed

### Security
- Frontend and docs images updated to nginx 1.31.9 (from 1.31.8), the fix for the HTTP/2 use-after-free and `send_window` underflow (CVE-2026-123633, CVE-2026-123007, both critical). Pflanzn's own nginx configs don't enable HTTP/2, so the shipped containers weren't exposed. **If your reverse proxy is nginx with HTTP/2** (`listen 443 ssl http2` or `http2 on`), update it to 1.30.7 / 1.31.9 or later, or turn HTTP/2 off until you can. The docs image is now pinned too, because `1.31-alpine` still pointed at 1.31.8.

## [2.3.0] - 2026-11-16

> [!IMPORTANT]
> **The frontend container now listens on port 8080 instead of 4173.** Change the port mapping in
> your compose file to `127.0.0.1:8080:8080` and point your reverse proxy at `localhost:8080`
> (a proxy in Docker: the frontend container on port 8080). To keep your proxy as it is, map the old
> host port instead: `127.0.0.1:4173:8080`.
>
> Also new: Pflanzn can no longer be shown in a frame by default. To embed it (e.g. in a Home
> Assistant dashboard), set `FRAME_ANCESTORS` on the frontend container, e.g.
> `'self' https://ha.example.com`.

### Added
- Reminders: a note can have a *Remind me* date and time. Reminders show under *Reminders* above the activity feed (with a delete button) and as dashed days in the plant's calendar; click today or a later day in the calendar and choose *Add reminder* to start one. The MCP tool `add_plant_note` takes an optional `remind_at` (a date alone means 09:00). New columns `plant_notes.remind_at` and `reminded_at`, added on start.
- Notifications through [Apprise](https://github.com/caronc/apprise-api): due reminders, and once a day at a set time the plants whose watering schedule says they need water. The compose example has an `apprise` service (`caronc/apprise:latest`, alias `pflanzn-apprise`, web UI on `127.0.0.1:8001`); an Apprise you already run works too. New variables `APPRISE_URL`, `APPRISE_KEY`, `APPRISE_TAG` and `APPRISE_URLS`; what is sent and when is set under the new **Manage → Integrations**, which also has *Send a test*. New endpoints `GET /api/notifications/status` and `POST /api/notifications/test` (admin).
- Activity feed filter: chips for watering, rain, fertilizing, photos, notes and care advice narrow the feed (remembered per browser), so waterings no longer push everything else out of view. `GET /api/plants/{id}/activities` takes `?types=`.
- Several AI providers at once: every provider with a key can be used, and with more than one, the AI buttons ask which (the last choice comes first); the care advice dialog has its own choice. `/api/config` lists them in `llm_providers`; the generate endpoints take `?provider=`.
- Drag photos onto the plants list: dropped on a plant's card or row they are added to that plant, anywhere else *Add Plant* opens with them. A dashed frame shows where they will go.
- The plant page shows what is known about the species under its name: the family (from GBIF), other common names and a link to Wikipedia. `GET /api/plants/{id}/plantnet` returns `family`, `genus`, `common_names` and `wikipedia_url`.
- Pl@ntNet's daily allowance: admins see under Manage → Integrations how many identifications are left today; with fewer than 50 left, each identification says how many remain, and a used-up limit is reported as such (HTTP 429) instead of a generic failure. New endpoint `GET /api/identification/quota`, new variable `PLANTNET_DAILY_LIMIT` (default 500, display only).
- Manage → Integrations also lists the configured AI providers and their models.
- Home: *Reminders* in the side column lists the reminders of the next two weeks with their plant and time. New endpoint `GET /api/reminders?days=` (1 to 90, default 14).
- Manage → Customize has many more settings, stored with your account: theme (system, light or dark; the navigation button now saves it too), compact density, reduce motion, the start page (Home, Plants or Locations), the view and sort Plants and Locations start with, which Home sections are shown, which types the activity feed shows at first, the date format, 12- or 24-hour clock and first day of the week, the image quality of photos (automatic, data saver or high), and, with more than one AI provider, the provider the AI buttons use without asking.
- MCP: `list_reminders` (reminders of the next N days, for all plants or one), `update_note` (change a note's text, move its reminder or remove it; nothing is deleted), `get_watering_plan` (when each scheduled plant is due in the next N days) and `get_species_info` (family, genus, common names, facts and links from Pl@ntNet and GBIF). `get_plant` now includes upcoming reminders and each note's `remind_at`; `get_overview` the plants that need water now, the reminders of the next 7 days and whether notifications are set up.
- Home: three blocks below the photos. *Lately* lists what happened in the last two weeks across all plants (waterings, rain, fertilizing, photos, notes, care advice), with a "Water all" or a rainy day as one line; members also see who did it. *Care rhythm* shows the last twelve weeks as a calendar with care days and the waterings of the last 7 days; hover, focus or tap a day for what happened (arrow keys move between days, a tap pins it on a phone). *Your areas* shows the tags as tiles with their plants and how many need water, each opening the filtered list. New endpoint `GET /api/statistics/recent`; `/manage?section=statistics` (and `support`) open those sections directly.

### Changed
- Compose example: MariaDB and Redis are pinned (`mariadb:12.3.3`, the LTS series, and `redis:8.10.3`) instead of `latest`, so a pull never upgrades the database behind your back; MariaDB upgrades its system tables itself after you raise the version (`MARIADB_AUTO_UPGRADE`). **If you followed the old example**, check which MariaDB your data runs on (`docker compose exec mariadb mariadb --version`; `latest` was 13.0 in November 2026) and pin that version or a newer one: MariaDB can't move back to an older version.
- Audit log: the filters sit in one row on a wide screen instead of two full-width dropdowns, and the action and entity lists offer what actually occurs in the log (including `mcp.*` and `oauth.*`), from the new `GET /api/audit/facets`.
- Past care advice appears in the activity feed again (folded), besides the Care advice block.
- Photos in the Plants and Locations grids and the main photo on a plant or location page load in a larger size on high-resolution screens (HiDPI, 2K, 4K) instead of being scaled up from the small preview. *Data saver* under Customize keeps the old sizes.
- Signing in without a link to return to opens the start page (Home unless changed under Customize) instead of always Plants.
- Frontend image: nginx is pinned to `1.31.8-alpine` instead of the floating `1.31-alpine`, so a rebuild can't reuse an older cached base image.
- The frontend sends a Content Security Policy, a Permissions-Policy and `Cross-Origin-Opener-Policy` with the app, and `index.html` is revalidated on every load. Showing Pflanzn in a frame now needs `FRAME_ANCESTORS` (see the note at the top).
- Manage is wider on desktop (up to 1760px instead of 1200px), so the audit log, plants, users and waterings tables fit on larger and 2K/4K screens. Profile, Customize, Weather, Integrations, MCP and Support keep a reading width of 960px.
- Tags with a pre-release suffix (`2.3.0-beta.1`) no longer create a GitHub release or GHCR images; only plain `X.Y.Z` tags do.
- About, rewritten: the version with links to the documentation, what's new and the source; the name in two columns (how to say it, what it means) instead of a narrow column with half the page empty; and nine feature cards for what Pflanzn does today, replacing the old six (which still mentioned basic authentication and missed Claude, MCP, the watering schedule, locations, floor plans, rain watering and statistics).
- Phones get a 16px page margin instead of 32px on each side, like Manage already had, so a 390px phone shows 358px of content instead of 326px. The old phone rule never applied, because it came before the rule it was meant to override.

### Fixed
- The photo arrows on the plant page were drawn over the open *More* menu.
- The audit log and share link expiry dates ignored the configured `LOCALE` and used the browser's language.
- `nosniff` and the Referrer-Policy were missing on the build assets, the service worker and the web app manifest (a location's own `add_header` had dropped them).
- A wide table in Manage (such as the audit log) pushed the page past the edge of the window instead of scrolling inside the table.
- Notes in the activity feed showed their time in UTC as if it were local time.
- Frontend tests failed on Node 25 and later, whose own global `localStorage` hides jsdom's; the test workers now run with `--no-experimental-webstorage` (Node 24 accepts it too).
- Relative days ("today", "2 days ago") followed the browser's language, so a German browser showed "heute" and "gestern" in the English interface. They are always English now; absolute dates still follow `LOCALE`.

## [2.2.0] - 2026-11-09

### Added
- A link to the documentation (`/docs/`) on the About page and in Manage → Support; it opens in a new tab and says so with the external-link arrow.

### Changed
- Manage: About, the documentation, what's new, the source on GitHub and the version moved from the foot of the sidebar into Manage → Support. On a phone they no longer sit squeezed into the scrolling tab strip.
- The frontend container is now the gateway: it forwards `/api`, `/mcp` and `/.well-known/oauth-*` to the backend and `/docs/` to the docs container, so the reverse proxy only needs the frontend (one `location /` block) and backend and docs need no published port. Upstreams are looked up per request, so a recreated backend is found again and the frontend starts without it. New frontend variables: `BACKEND_UPSTREAM` (default `http://pflanzn-backend:8000`), `TRUSTED_PROXIES` (whose `X-Forwarded-For` gives the client IP; default private networks), `MAX_UPLOAD_MB` and `UPSTREAM_RESOLVER`, which replaces `DOCS_RESOLVER`. **`DOCS_UPSTREAM` now defaults to `http://pflanzn-docs:80`**: give the docs service that alias (as in the compose example) or set it, otherwise `/docs` falls back to GitHub. A proxy that sends `/api` straight to the backend keeps working.
- Compose example: backend and docs get the aliases `pflanzn-backend` and `pflanzn-docs` and no published port; the frontend listens on `127.0.0.1:4173` and only gets `DOMAIN` and `MAX_UPLOAD_MB` instead of the whole `.env`; Redis moves to the internal network with the database.
- The MCP endpoint moves to `/mcp`, like Hecate's. `/api/mcp` keeps working, so existing connections stay connected; the OAuth metadata names whichever path the client used. **Reverse proxy:** forward `/mcp` to the backend as well (nginx: `location ~ ^/(api(/|$)|mcp/?$|\.well-known/oauth-)`), and don't rewrite it to `/api/mcp`.

### Fixed
- iOS: the tag chips at the top of the plants list (and sideways swipes near the top of any page) could refuse to scroll or get stuck. The pull-to-refresh gesture took over any touch at the top of the page and moved the page under a sideways swipe that drifted down a few pixels; it now only starts on a clear downward drag, never inside a row that scrolls sideways, and no longer makes iOS wait on every touch.

### Security
- Location names (and the crop of a location) reached the map tooltips as HTML, so a member could put script into a name that ran for whoever hovered the marker, an admin included. They are text now. Leaflet, loaded from unpkg, is pinned with Subresource Integrity.
- With `AUTH_MODE=local` and `ADMIN_USER`/`ADMIN_PASSWORD` left empty (as in `.env.example`), the first start created an admin named "" with the password "". The backend now refuses to start until they are set, and an empty password never logs in. Check for such an account: `SELECT id FROM users WHERE username = '';`
- `/api/oauth/authorize` redirected malformed requests (wrong `response_type`, missing PKCE) to the client's `redirect_uri` before the user decided anything. Since anyone can register a client, that was an open redirect from your domain. Those errors are shown as a 400 now; redirects happen only after Allow or Deny.
- Plant and location photos and both identification uploads decoded images of any size up to Pillow's own limit (about 179 MP), so a small, highly compressed file could take more than a gigabyte of memory per request. They are capped at 64 MP before decoding now, like floor plans, and Pillow's global limit matches.
- Error responses no longer repeat the exception's text, which could carry the OpenWeatherMap API key (requests puts the full URL, `appid` included, into its errors), SQL or file paths. They say what failed and the kind of error, e.g. "Care helper failed (RateLimitError)"; the full text goes to the backend log. The OpenWeatherMap error is cleaned where it happens, so the key stays out of the log too. **If OpenWeatherMap ever failed on your instance, rotate the key.**
- `GET /api/config` (no login needed) named the admin account (`admin_user`), enough to keep it locked out with failed logins. It's gone; the users list, which only admins see, marks the default admin with `is_default_admin` instead.
- The OIDC login meant to use PKCE but didn't: the method was passed where authlib ignores it, so the identity provider got no challenge and no verifier was sent. It's on now. If your provider requires a fixed PKCE setting per client, allow S256.
- With `AUTH_MODE=no` and MCP on, any website a visitor opened could send write calls to `/mcp` as a plain-text POST (no CORS preflight). `/mcp` now requires `Content-Type: application/json`, which every MCP client sends.
- An `AUTH_MODE` that is none of `no`, `local`, `oidc` (a typo such as `locla`) skipped the SECRET_KEY check and the session binding while password login kept working. The backend now refuses to start with such a value.
- The MCP consent page showed only the host of a redirect address, so a native-app address like `x-evil://claude.ai/cb` read as "claude.ai". Addresses that aren't http(s) are shown with their scheme now.
- Signing out now deletes the app's offline copies of plants, locations, the profile, statistics and photos. Before, they stayed in the browser and could be read offline by the next person on a shared device.

## [2.1.0] - 2026-11-08

### Added
- Statistics, rebuilt: the watering status of the whole collection (overdue, due today and tomorrow, fine, no schedule; the due parts open the filtered plants list), a year of care as a calendar, waterings per week for twelve weeks split into by hand and by rain, plants per tag and top species as bars, the most cared-for plants of the last 90 days and the plants longest without water. Totals now include fertilizing and show the last 30 days against the 30 before. Every chart has a table view; colours are validated for colour-blind readers in both themes. New endpoint `GET /api/statistics/activity`.
- The plants list opens filtered from links: `?needs_water=1` and `?tag=<name>`.
- Documentation site (MkDocs Material, in the app's colours and fonts, light and dark): getting started, a user guide for plants, locations and AI, MCP, access, configuration, architecture and the changelog. It ships as its own image, `ghcr.io/0x3e4/pflanzn-docs`, and is served both at `{DOMAIN}/docs/` (the frontend forwards it to the docs container, or to the docs on GitHub when there is none) and on a domain of its own. The compose example has the new `docs` service; `DOCS_UPSTREAM` and `DOCS_RESOLVER` on the frontend point elsewhere if needed.
- The MCP guide has a screenshot of Manage → MCP, and the link there now opens `/docs/mcp/`.
- MCP guide ([docs/mcp.md](https://github.com/0x3e4/pflanzn/blob/main/docs/mcp.md)): enabling the server, the three sign-in modes, connecting Claude, Claude Code and other clients, every tool with its access, and example prompts. Manage → MCP links to it.
- Generating a plant's description with AI also asks for its usual watering interval and fills it in when the plant has none. An interval set by hand stays; the toast then names the suggestion. Works with every provider.

### Changed
- A warmer look: green-black grounds in the dark theme and warm cream in the light one instead of neutral grey, Alegreya for headings and the wordmark, and a few drawn leaves across the top of each page. Layout, watering blue and the status colours are unchanged; every text colour meets WCAG AA in both themes.
- README screenshots show the new look.
- A deeper forest green for buttons, the active tag and the camera button instead of the bright Material green; links and highlights in a soft sage.
- The installed app's title and status bar take the page ground instead of the old grey and green (manifest, `theme-color`), and loading placeholders are tinted to match.
- Home: the collection figures sit in one row under the plants that need water, so a short list leaves no hole.
- Plant cards show a long name on two lines before cutting it off; tall plant photos are cropped to a sensible height on the plant page.
- Phone: the tag filter on the plants list scrolls as one row.
- Plant page: every care advice sits in the Care advice block, the newest open and the earlier ones under "Earlier advice" with their dates, instead of scattered through the activity feed.
- Fonts (Alegreya, Inter) are bundled with the app instead of loaded from Google Fonts, so they also work offline.
- New frontend dependency releases are accepted after 7 days instead of 14 (`minimumReleaseAge` in `frontend/pnpm-workspace.yaml`).

### Fixed
- "Show older" in a plant's activity feed loads older entries from the server; before, only the newest 20 were ever reachable.
- A one-line plant description no longer leaves a large empty box under it.
- Date and time fields use the app's font instead of the browser's.
- The icon-only "Add a note" buttons have an accessible name.

### Removed
- Chart.js: the statistics charts are plain HTML now, which drops the library from the frontend bundle.

### Security
- Frontend build and test dependencies: follow-redirects 1.16.2, glob 14.0.3 and minimatch 11.0.3 (pnpm overrides). None of them ship in the image.

## [2.0.0] - 2026-11-07

### Added
- Pl@ntNet link next to a plant's species, in `PLANTNET_LANGUAGE`.
- The AI care helper looks at the three latest photos and the plant's notes, fertilizing, location, watering plan and last advice, and uses facts from the species' Pl@ntNet page. Answers come in four sections: diagnosis, likely causes, what to do now, what to watch for.
- With Claude or OpenAI, the care helper can also search the web; Claude also reads pages (`CARE_WEB_SEARCH`, on by default). OpenAI care advice now uses the Responses API.
- `CLAUDE_EFFORT` sets how hard Claude thinks (`low`, `medium`, `high`, `xhigh`, `max`); empty keeps the model's default.
- A plant without a description offers the one another plant of the same species already has, next to "Write with AI".

### Changed
- Care advice in the activity feed shows its sections as headings and the steps as a numbered list; it opens on the diagnosis, the rest is one tap away.
- Floor plan: markers that would overlap are shown as one, with a count, led by the plant that needs water most; tap it to zoom in. Markers get smaller on phone-sized plans, and the zoom buttons (now with a reset) sit top right, clear of the bottom navigation.
- Home shows what needs water today: the due plants with a Water button each and "Water all", what comes up next, the collection's figures and the latest photos. The species bar list and the autoplaying carousel are gone.
- Plant page: "Water now" is the one primary action, right under the name (under the photo on a phone), with Fertilize, Add photo and a More menu (identify, AI care advice, AI description, archive, delete) beside it. Watering at another time opens from "Watered earlier? Set the time". The header shows the watering status, the latest care advice has its own block, and the activity feed no longer scrolls inside a box.
- Plants list: square cards with the water, photo and identify buttons on the photo; two columns on a phone, with species and sort behind a Filter button.
- Location page: "Add photo" is the one primary action under the name, with "Add a harvest time" behind a disclosure, Identify crop and a More menu (AI description, archive, delete); the bottom button bar is gone. "Use my location" is a quiet button.
- Navigation: the links and the theme and camera icons sit together on the right, instead of the icons floating mid-bar.
- Signed-out visitors no longer see buttons that only answer "you must be logged in": each page shows one "Sign in to …" line instead, which returns to the page after signing in.
- The Plants and Locations lists and Home load each plant without its full watering, fertilizing, note and care advice history (`GET /api/plants/?summary=true`, with counts instead), so they stay quick as the history grows. Without the parameter the endpoint answers as before.
- Location tags, notes and harvest times are stored on the server, so they show on every device and for everyone with access. Until now they lived only in the browser they were entered in: the first visit to a location page with this version moves them to the server (signed in, once per browser; nothing is lost if it can't reach the server).
- Manage, Statistics: a row of figures instead of icon tiles, and the top species as a table beside the chart.
- Locations list: the same square cards, with the photo and identify buttons on the photo and two columns on a phone.
- Manage, Plants: restoring an archived plant looks different from archiving (an outline and its own icon), archived rows are muted, and the table buttons have names for screen readers.
- One watering-status colour everywhere: red means water now, amber means soon, neutral means fine (it was blue for overdue).
- Primary buttons use a deeper green with white text (white on #4caf50 was 2.8:1, below the 4.5:1 minimum). Watering is always blue, on every water button. Keyboard focus shows a light ring on every control. Labels use sentence case instead of spaced capitals, and the footer is a quiet line instead of a green band.

### Removed
- "Archive location" in the location page's More menu: it only said it wasn't available yet.
- The footer. About, GitHub and the version are at the bottom of the Manage menu; signed-out visitors find About in the navigation.

### Internal
- Backend: no more deprecated `datetime.utcnow()`, class-based Pydantic `Config` or `on_event("startup")`; ruff is clean.
- CSS: 83 paddings, margins and gaps that were 1–2px off the spacing scale (3, 5, 7, 9, 14, 15, 18, 25, 30px) now use it; the 10px values stay.
- Frontend: all tests pass (two sign-in tests assumed local auth without setting it); the plant page's activity feed no longer remounts on every render.

### Security
- A user could take over another account (including admin) by renaming themselves to its email.
- The PlantNet API key could appear in identify error messages and logs. **Rotate `PLANTNET_API_KEY`.**
- Share-link aliases no longer grant access; only the random token does.
- OIDC refresh tokens are now bound to the server and revoked on logout (one re-login for OIDC users).
- Startup refuses an unset or example `SECRET_KEY` when auth is enabled.
- Client IPs are no longer taken from client-supplied headers; client registration is capped.
- External MCP tokens require `MCP_OAUTH_AUDIENCE` and an asymmetric JWT signature.
- Weather zones are no longer visible to share-link viewers.
- Replaced python-jose with PyJWT (CVE-2024-33663, CVE-2026-85394); this also drops ecdsa (CVE-2024-23342, CVE-2026-33936).
- Bumped certifi to 2026.10.23 (GHSA-6q48-6c7w-9gw2) and vitest to 4.1.12 (@vitest/mocker).
- Frontend build and test dependencies: undici 7.30.1, zod 4.6.7, fast-uri 3.1.9 and serialize-javascript 7.1.4 (pnpm overrides). None of them ship in the image.

### Fixed
- The plant page's photo was forced square and stretched, with mismatched corners under its date caption (a card style leaked onto it).
- Identifying from a plant card no longer blanks the whole list while it runs; the identification dialog's close button no longer overlaps its title and is a real button.
- Uploading a photo or identifying a plant or crop showed no progress outside the plant page's AI actions; the loading overlay now appears for every upload and identification (cards, plant and location pages, the header camera).
- Signed-out visitors saw a plant's species as the page title instead of its name.
- "Due tomorrow" in amber was hard to read on the light theme.
- Care help and AI descriptions with Claude failed since the anthropic SDK 1.x bump (`temperature` is no longer accepted).
- The OpenAI provider failed on every request since the openai SDK 1.x bump (`openai.ChatCompletion` was removed).
- Long care advice was cut off; the answer limit is higher now.
- Generating a description with a newer Claude model saved an empty text: thinking used up the answer limit. The limit is higher now, and an empty answer is reported as an error.
- After editing a plant, its page showed "Water today" until reloaded (the update didn't return the last watering).
- "Water now" and "Fertilize" on the plant page also showed "Water today" until reloaded, and the new time an hour off when the browser's timezone differed from the server's.
- The note dialogs on the plant and location pages now close with Escape and return focus to their button.
- Manage → Plants could break when the sign-in state changed while it was open (a hook ran conditionally).
- More changes show without reloading the page: changing tags no longer blanks the care advice and outdoor settings; picking a species after identifying updates the page (and the card) once it's saved, with an error if it isn't; a new photo is shown right after uploading instead of the previous one; deleting a photo updates the activity feed and calendar; a saved profile shows its new name at once; refreshing a location after an edit no longer blanks the page.
- Lists and pages no longer show cached data when the server takes more than 3 seconds to answer; the cache is only used offline.
- Uploading the same photo twice in a row did nothing the second time.
- The calendars marked days one day off when the browser's timezone differed from the server's `TZ`.
- Pull to refresh reloaded the page twice.
- The identify button on location cards showed without a Pl@ntNet key.
- A white line ran along the bottom of every page (the focus ring of the page area after navigating).
- Location hashtags dropped umlauts (`#kr_uterbeet`), and a tag with capital letters couldn't be removed.

## [1.2.0] - 2026-10-22

### Added
- MCP endpoint (`MCP_ENABLED`) with built-in OAuth or an external OAuth server (`MCP_OAUTH_ISSUER`).
- Separate MCP sign-in via any OIDC provider or GitHub (`MCP_LOGIN_PROVIDER`).
- Floor plans: upload plans of your home, place plants on them and see which need water
  (third view on the Plants page). Admins switch it on under Manage → Floor plans; plans
  and their addresses are visible to signed-in members only.
- `AI_ENABLED` and `LLM_ENABLED` switches.
- List view for the Plants and Locations pages (grid/list toggle, remembered per device),
  built for phones: compact rows with thumbnail and quick water/upload buttons.
- Per-plant watering schedule ("water every N days") on the plant detail page and in the
  Add Plant dialog. Due plants show a badge and appear under the automatic `#needs_water`
  filter, which combines with a regular tag (e.g. `#office` + `#needs_water`). New "Due"
  sort option. MCP `list_plants` gains a `needs_water` filter.

### Changed
- Backend runs on Python 3.14 (image `python:3.14-slim`); dependency versions unchanged.
- Request bodies over `MAX_UPLOAD_MB` (default 30) are refused before they are parsed.
- Identification buttons are hidden without a PlantNet key.
- Login returns to the requested page (`?next=`).

### Fixed
- LLM endpoints returned 500 when no provider was configured; now 404.
- **Security:** frontend image updated to pnpm 10.34.7 (from 10.33.0) and nginx 1.31
  (mainline, from 1.30). pnpm 10.33.0 is affected by the advisories fixed in 10.34.x,
  including path traversal and lockfile integrity bypasses during install.

## [1.1.1] - 2026-10-19

### Added

### Changed

### Fixed
- Frontend container build. `pnpm-lock.yaml` still recorded the pre-bump vite range
  in its `overrides` block, which `pnpm install --frozen-lockfile` rejects.

## [1.1.0] - 2026-10-19

### Added
- `OIDC_REQUIRE_VERIFIED_EMAIL` (default `true`) controls whether OIDC logins need a
  verified email.
- *Visibility* field on the location detail page (`private` / `shared` / `public`).
- `GET /api/config` reports the running `version`.
- `ENABLE_API_DOCS` to turn Swagger UI, ReDoc and `/openapi.json` back on.

### Changed
- **Breaking for OIDC:** sign-in is refused unless the identity provider sends
  `email_verified=true`. authentik 2025.10 and later send `false` by default: map a
  verified claim in authentik, or set `OIDC_REQUIRE_VERIFIED_EMAIL=false` if your users
  cannot change their own email address at the IdP.
- Auth cookies now default to `SameSite=Lax` (previously `None` over HTTPS). Set
  `COOKIE_SAMESITE` only if the frontend and API are served from different sites.
- **Location visibility is now enforced** (see README → Access and visibility).
  `private` locations — the default, and every location created so far — are no
  longer shown to share-link viewers; set them to `shared` or `public` to keep sharing.
- API docs are off by default; set `ENABLE_API_DOCS=true` to enable them.

### Fixed

### Security
- Require a session or a valid share link to read plants, tags, locations and
  statistics when `SHOW_PROTECTED_VIEW=true`. These endpoints were readable anonymously.
- Lock an account for 15 minutes after 10 failed logins, and give unknown usernames the
  same response time as wrong passwords.
- Refuse upload paths that only share a name prefix with the upload folder (e.g.
  `uploads_backup`).
- Block cross-site form submissions from acting as a logged-in user (`SameSite=Lax`).
- Stop linking OIDC logins to existing accounts through unverified email addresses.
- Require a session or a valid share link to load uploaded photos when
  `SHOW_PROTECTED_VIEW=true`. `/api/uploads` previously served every file anonymously.
- Hide `private` locations and their photos from share-link viewers, and everything but
  `public` locations from anonymous visitors.
- Pin GitHub Actions to commit SHAs, so a moved or hijacked tag can't change what CI runs.

## [1.0.6] - 2026-08-21

### Added

### Changed

### Fixed

### Security
- Require admin authentication to create users. `POST /api/users/` accepted
  unauthenticated requests and honoured a client-supplied role, so anyone could
  create themselves an admin account and then simply log in.
- Restrict role changes to admins. Any authenticated user could previously promote
  themselves to admin via `PUT /api/users/{id}`.
- Require authentication for every state-changing endpoint across plants, tags and
  locations. These previously accepted anonymous writes and deletes whenever
  `AUTH_MODE` was `local` or `oidc`.
- Enforce share links as read-only. A share token no longer authorises writes.

## [1.0.5] - 2026-07-27

### Added

### Changed

### Fixed
- Fix plant identification failing on optimized photos

## [1.0.4] - 2026-07-24

### Added

### Changed
- Update backend and frontend dependencies

### Fixed
- Keep the sort direction toggle inline with its dropdown
- Fix the frontend container build failing on a stale lockfile

## [1.0.3] - 2026-06-25

### Added
- Remember plant and location filter and sort selections

### Changed
- Update backend and frontend dependencies

### Fixed

## [1.0.2] - 2026-06-07

### Added
- Admin audit log of write actions and auth events

### Changed

### Fixed

## [1.0.1] - 2026-06-06

### Added

### Changed
- Update backend and frontend dependencies

### Fixed
- Hecate badge now links to its scan page

## [1.0.0] - 2026-05-11

Initial tagged release. Establishes the baseline for the semantic versioning timeline.
All prior development history is captured in the git log; future changes will be
tracked here.

### Added
- Release pipeline with semver image tags and SECURITY policy

### Changed

### Fixed