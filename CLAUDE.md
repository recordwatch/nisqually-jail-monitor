# Nisqually Jail Roster — Project Context

## What it is
A public jail roster monitor for Nisqually Corrections (Nisqually Indian
Tribe), which also holds inmates under contract for many cities (Olympia,
Lacey, Tumwater, Tacoma, Federal Way…). Built from the same template as the
`recordwatch/*-county-monitor` repos; the detail parser follows the Kitsap
monitor (`recordwatch/ksco-scraper`), which uses the same jail software.

## Pending verification
Built or noticed but not yet seen resolved. Remove an item once it is
confirmed, noting the date and evidence.
1. **County-side outage (noted 2026-12-27, user-confirmed):** no scrape has
   succeeded since 2026-12-11 23:27 UTC. Every run fails at the first request
   with `UND_ERR_CONNECT_TIMEOUT` to `nit-pscapp.nisqually-nsn.gov:81`, and the
   user confirmed the jail's site is in an outage on its side. An earlier guess
   that GitHub's runners were blocked was wrong; no change of host is needed.
   Runs show green by design (the 24-hour health rule alerts once, then
   reminds daily). When it returns: check the first run writes data, then fill
   the gap from the release search (`Status=OUT+OF+CUSTODY&ReleaseFrom=2026-12-11
   &ReleaseTo=<today>`), marking those rows as filled in later (date only, no
   time), and confirm the counts survived the next run.

2. **Reappearance** (added 2026-12-27): the first real `REAPPEARED` line in a
   run log. Check that booking keeps its earlier release in
   `releaseReversals` and has no duplicate record.

## Source
"Web Jail Viewer" by Executive Information Services, at
`http://nit-pscapp.nisqually-nsn.gov:81` — **plain http on port 81**.
GitHub Actions reaches it fine; the Claude Code cloud sandbox cannot (its
proxy only supports https on 443), so all live testing happens in Actions.

- `/Home/BookingSearchResult?...&Status=IN+CUSTODY&page=N` — in-custody list,
  40 rows per page: booking #, first/last/middle, race, sex, booking date,
  release date, scheduled release. **Asking for a page past the end returns
  the last page again**, so paging stops on a short page or a repeated page.
- Same endpoint with `Status=OUT+OF+CUSTODY&ReleaseFrom=MM/DD/YYYY&ReleaseTo=MM/DD/YYYY`
  and a **blank** LastName lists releases in that range. Both dates are
  required; `LastName=%` or an open-ended range returns nothing, and no
  dates at all returns everyone ever released. Dates only — no times.
- `/Home/BookingSearchDetail?BookingNumber=N` — Kitsap-format detail page:
  inmate ID, age, height, weight, hair, eyes, and per charge: violation,
  level, clearance, arrest agency, arrest date, court case, next court date,
  bond type and amounts. The results page's "View" links point at row
  indexes, not bookings — build detail URLs from the booking number.

## Architecture
- **Scraper:** `scrape.js` (orchestrator) + `scrapers/nisqually.js` (Cheerio parsing), Node 20 built-in fetch
- **Schedule:** `.github/workflows/scrape.yml`, cron every 30 min (backup only — see Scheduling)
- **Storage:** JSON committed to `data/` — no server, no database
- **Frontend:** React + Vite in `frontend/`, built and pushed to the `gh-pages` branch

## Key facts / gotchas
- Booking `id` = booking number (unique per booking). `inmateId` is per person.
- Booking dates have no time. For bookings we watched happen, `firstSeen` is
  the start time for length-of-stay; baseline entries use the date.
  Date-only strings must be parsed as local midnight (`T00:00:00`).
- Releases: when someone leaves the custody list, `releasedAt` = scrape time
  (`releaseSource: 'observed'`). The release list's date is stored as
  `officialReleaseDate`; if it's a different day than we noticed, the date
  replaces the time (`releaseSource: 'official-date'`).
- Bookings that start and end between runs only appear in the release list;
  they're added with `fromReleaseList: true`.
- Reappearance: if a booking marked released is listed again, it goes back
  to `in_custody`, the run logs `REAPPEARED`, and the undone release is kept
  in `releaseReversals` (`{ releasedAt, officialReleaseDate, releaseSource,
  reversedAt }`, oldest first; added 2026-12-27, same as Clark). Before that
  the release was silently erased, so "0 reversals" in older data proves
  nothing.
- Details are fetched for new bookings, new releases, release-list-only
  bookings, plus `REFRESH_PER_RUN` (60) least-recently-checked people —
  with about 240 people and runs every 20 minutes, everyone refreshes about
  every 80 minutes.
- Race codes: only W/B/H/A/U are named. N, I and P appear but aren't
  documented, so they show as-is. Charge levels F/GM/M are named; others
  (e.g. T) show as-is.
- The jail's own data can be odd (e.g. a booking date in the future).
- Safety: if the roster comes back empty, or more than 10% **and** more than
  5 of the people in custody last run are missing from it by booking
  number, the run exits non-zero without marking anyone released (was a 50%
  head count drop until 2026-12-09; backtest of 4,481 runs 2026-10..12-09:
  at most 13 of 261 people, 5.0%, left between two runs). This also catches
  a page lost mid-paging and junk new rows that hide losses. A trip writes
  nothing, so it repeats every run until handled: for a real large drop, run
  the workflow by hand with `allow_large_drop` checked (`ALLOW_LARGE_DROP=1`).
  An empty roster is never accepted.
- Results-table headers are checked on every page before it is read
  (`RESULT_HEADERS` in `scrapers/nisqually.js`), because columns are read by
  position. The labels were confirmed from run 48382011673 (2026-12-09): the
  first column is "View" (Wahkiakum's copy of the same software leaves it
  blank), the same on the custody and release searches. A changed roster
  header fails the run with nothing written. A changed release-list header
  logs the error and releases fall back to "when we noticed" (`observed`);
  later runs fill in the official date once the list reads again.
- Tests: `npm test` (header checks, the guard, the release-list fallback and
  reappearance:
  end-to-end runs of `scrape.js` against built pages in a throwaway
  `DATA_DIR`).

## Scheduling (important)
- GitHub's own `schedule:` cron is unreliable for small repos — Kitsap's
  measured gaps were 3–9 hours (median ~5.5 h), not 30 minutes.
- The real trigger is an external **cron-job.org** job that POSTs about
  every 20 minutes (measured 2026-12-21: median gap 20 min over the last 100 runs) to
  `https://api.github.com/repos/recordwatch/nisqually-jail-monitor/actions/workflows/scrape.yml/dispatches`
  with body `{"ref":"main"}`, using the same fine-grained token as the county
  repos (Actions: read & write). That token must include this repo, and it
  **expires in August 2027**.

## Data files
- `data/change_log.json` — every booking ever seen, newest `bookedAt` first
- `data/stats.json` — precomputed stats (`stats.js`)
- `data/status.json` — `{ inCustody, lastUpdated }`

## Look
- Gray look since 2026-12-30, shared with wajaildata.org: palette in `frontend/src/theme.css` (from `mason-jail-roster` `GRAY_COLORS`), Barlow Condensed headings, Lato body, Cardo italic names in a lighter card, charcoal top bar, double line kept under the header
- Light only: dark mode and its toggle were removed (user's call); page is cream `#F2EFE6`, name cards `#FBF9F4`
- Red, yellow and green are only for data, never decoration; no blue
- Dates read like the dateline at the top (`prettyDateTime` and `longDateTime` in `frontend/src/format.js`)

## Local dev
- Saved pages: `CUSTODY_DIR=<dir with page1.html…> RELEASES_DIR=<dir> DETAIL_DIR=<dir with detail_<booking>.html> node scrape.js`
- When copying this template elsewhere, **don't copy `data/*.json`** — the
  scraper commits live data, so it comes along with `git ls-files`.
- Frontend: copy `data/*.json` into `frontend/public/data/`, then `cd frontend && npm run dev`
