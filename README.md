# Comedy Cellar NYC — Lineup

A fast, mobile-friendly lineup viewer for Comedy Cellar NYC with live API, offline fallback, search with suggestions, and lightweight UI.

— Live site: add your URL here —

## Highlights

- Fast, minimal frontend (`public/index.html` + `js/app-minimal.js`)
- Live API with static JSON fallback for GitHub Pages
- Search bar with grouped suggestions (comedian, venue, location, show)
- Date and location filters, deterministic sorting, and helpful badges
- PWA: installable, themed address bar, offline cache via `sw.js`

## Getting Started

Prerequisites
- Node.js 18+ (Node 20+ recommended)

Install and run
```bash
npm install
npm start       # http://localhost:3000
```

Tests
```bash
npm test
```

## Project Structure

```
public/                     # Static assets (served by Express or Pages)
  index.html                # Minimal UI
  styles.css                # Single stylesheet (light-first)
  sw.js                     # Service worker for caching/offline
  script-enhanced.js        # Heavier/feature‑rich script (not used on minimal page)
  js/
    app-minimal.js          # Core UI: fetch, render, filters
    utils/
      AutoComplete.js       # Suggestion dropdown (grouped by type)
      APIClient.js          # Helper (enhanced build)
      ShowSearch.js         # Helper (enhanced build)
routes/, services/          # Backend server + helpers
scripts/build-lineup.js     # Build static public/lineup.json for Pages fallback
server.js                   # Express server entrypoint
```

## How Data Loads

`public/js/app-minimal.js` selects an endpoint at runtime:
- When hosted with a backend: `GET /api/lineup`
- On GitHub Pages: `GET ./lineup.json`

It renders cards from `shows[]` and maintains filters for date and location. Search matches against venue, location, city code, comedians, title heuristics, and notes.

## API

- `GET /api/lineup` → `{ shows: Show[], lastUpdated: string }`
- `GET /api/locations` → `{ [key: string]: string }`

Show shape (typical):
```json
{
  "date": "YYYY-MM-DD",
  "displayDate": "YYYY-MM-DD",
  "time": "8:00 pm",
  "venue": "MacDougal Street",
  "location": "Comedy Cellar (MacDougal St)",
  "city": "New York",
  "cityCode": "nyc",
  "comedians": [ { "name": "...", "bio": "..." }, "..." ],
  "reservationUrl": "https://...",
  "soldout": false,
  "note": "..."
}
```

## Frontend Behavior

- Suggestions
  - `js/utils/AutoComplete.js` shows grouped suggestions after 2+ chars
  - Selecting a suggestion sets the date filter, clears location, scrolls to the show, and briefly highlights it
  - On small screens, the keyboard dismisses on selection to reveal results

- Mobile polish
  - Prevent iOS auto‑zoom: header controls use ≥16px fonts
  - Dropdown uses a fixed portal attached to `body` and tracks visual viewport changes
  - Theme color (`#705697`) set for browser UI (also in the manifest)

- Offline
  - `sw.js` caches essential assets and supports static JSON fallback

## Static Build for GitHub Pages

Create `public/lineup.json` from the scraper (default 30 days):
```bash
node scripts/build-lineup.js
```
If scraping fails, the script keeps the previous `public/lineup.json` (or writes an empty stub) and exits successfully so deploys keep working.

## Configuration

Server
- `PORT` (default 3000)
- `API_ENRICH` optional feature flag used in the backend

Frontend (Pages override)
```html
<script>
if (location.hostname.endsWith('github.io')) {
  window.__API_BASE__ = 'https://<your-host>.up.railway.app';
}
</script>
```

## Troubleshooting

- No shows or fetch error
  - Check the network tab for `/api/lineup` or `./lineup.json`
  - On Pages, ensure `public/lineup.json` exists or set `window.__API_BASE__`

- iOS zoom/keyboard issues
  - Header control fonts are 16px on small screens to prevent auto‑zoom
  - The suggestion dropdown positions within the visual viewport

- Suggestions don’t appear
  - Requires ≥2 characters; ensure data was loaded (the app updates suggestions after fetch)

## Refactor and Optimization Ideas

- AutoComplete positioning
  - Current: fixed portal that adjusts for viewport changes
  - Option: on mobile, simplify to `position: absolute` inside a relatively positioned header container while keeping the portal for desktop

- Module boundaries
  - Split `app-minimal.js` into small modules: `filters.js`, `render.js`, `time.js`, `titles.js` to isolate heuristics and simplify testing

- Precompute search haystacks
  - After fetch, attach `__search` to each show (lowercased concatenation of searchable fields) and use it in filtering

- Memoize derived text
  - Cache `detectShowTitle(show)` and `detectSeriesName(show)` in WeakMaps during a render pass

- CSS slimming
  - Consider separating minimal vs. enhanced CSS bundles and adding a minify step in CI

- Asset hints
  - Add `rel=preload` for the main JS and long cache headers for `public/` assets

If you’d like, I can implement precomputed search and memoized title detection with a small test harness.

## Contributing

Issues and PRs welcome. Keep changes focused and include rationale and tests when applicable.

## License

MIT

