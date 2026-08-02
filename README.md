# Comedy Cellar NYC — Lineup Viewer

> A fast, beautiful, mobile-first lineup viewer for Comedy Cellar NYC shows.

**Live Site:** [ccscraper.littlebrain.one](https://ccscraper.littlebrain.one) | **GitHub Pages:** [mvicari.github.io/comedy-cellar-scraper](https://mvicari.github.io/comedy-cellar-scraper)

---

## Why This Exists

Comedy Cellar is one of NYC's most iconic comedy clubs, hosting surprise drop-ins from famous comedians and up-and-coming talent every night. But their official website can be slow, clunky on mobile, and hard to navigate when you just want to quickly check tonight's lineup.

**This project solves that.**

We built a lightning-fast, mobile-optimized interface that makes it effortless to:
- 🔍 **Search** for specific comedians instantly
- 📅 **Browse** upcoming shows with a clean calendar picker
- 🏪 **Filter** by venue (MacDougal, Village Underground, Fat Black Pussycat, etc.)
- ⭐ **Discover** celebrity drop-ins (many comedians perform under pseudonyms!)
- 📱 **Install** as a PWA on your phone for quick access
- ⚡ **Load** instantly with offline support

### The Problem We Solved

Before this tool:
- Official site requires multiple clicks to see lineups
- Hard to search for specific comedians across dates
- Difficult to compare venues and showtimes
- Celebrity drop-ins are hidden (they use fake names like "Doug Bell" for Jim Norton or "Nicolas Corda" for Mike Birbiglia)
- Poor mobile experience with small text and zooming issues
- No way to quickly scan weeks ahead

This viewer puts all that information at your fingertips in a clean, fast interface.

---

## Features

### 🎯 Core Features
- **Smart Search** - Type any comedian name, venue, or show title. Autocomplete suggestions grouped by type
- **Calendar Picker** - Visual date selection with month navigation (only shows months with scheduled performances)
- **Live Updates** - Real-time data from Comedy Cellar's API, updated every 6 hours
- **Celebrity Pseudonyms** - Automatically highlights likely celebrity drop-ins with golden borders
  - Hover/tap for details on who's probably performing (e.g., "Doug Bell" → Jim Norton)
- **Multi-Venue Support** - Filter by Comedy Cellar, Village Underground, Fat Black Pussycat, or view all
- **Filter by Lineup Availability** - Show only confirmed lineups or shows without lineups yet
- **Responsive Design** - Works beautifully on phones, tablets, and desktops
- **Offline Support** - Service worker caches data so you can browse even without connection

### 🎨 UI/UX Polish
- **Clean, minimal design** inspired by VS Code's Quiet Light theme
- **No clutter** - Just the information you need, nothing more
- **Readable typography** with proper spacing and contrast
- **Mobile-first** - Large touch targets, no zoom issues, swipe-friendly
- **Live timestamp** - Shows "2h ago" and updates every 30 seconds
- **Smooth animations** - Calendar transitions, filter updates, highlight effects
- **Progressive Web App** - Install on iOS/Android home screen

### 🔧 Technical Features
- **Vanilla JavaScript** - No frontend frameworks or build tools required; minimal dependencies
- **Express backend** for live data serving and API endpoints
- **SQLite database** with Drizzle ORM for data persistence
- **Web scraper** with smart detection of show titles, special events, and pricing
- **Static JSON fallback** for GitHub Pages deployment (no backend required)
- **Intelligent caching** with warm-up, expiration, and disk persistence
- **Request deduplication** - Prevents concurrent scraping redundancy
- **Rate limiting** to protect the API
- **WebSocket support** for future real-time updates
- **Comprehensive error handling** and graceful degradation

---

## How It Works

### For Users

1. **Visit the site** - Opens instantly with cached data (even offline)
2. **Browse shows** - Scroll through upcoming performances grouped by date
3. **Use filters** - Click calendar icon to pick a date, select a venue, or search for comedians
4. **Spot celebrities** - Look for golden-bordered name badges (likely famous drop-ins)
5. **Book tickets** - Click "Reserve" buttons to go directly to Comedy Cellar's booking page

### For Developers

#### Architecture Overview

```
┌─────────────────┐
│   Frontend      │  Vanilla JS + HTML + CSS
│   (public/)     │  • script.js - Core app logic
│                 │  • style.css - Responsive styles
│                 │  • AutoComplete.js - Search suggestions
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Backend       │  Express + Node.js
│   (server.js)   │  • API routes (/api/lineup, /api/locations)
│                 │  • Static file serving
│                 │  • WebSocket server
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Scraper       │  Cheerio + Axios
│ (comprehensive- │  • Fetches Comedy Cellar website
│  scraper.js)    │  • Parses show data, comedians, pricing
│                 │  • Detects special shows (NYE, brunch, etc.)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Database      │  SQLite + Drizzle ORM
│   (db/)         │  • Shows, comedians, venues
│                 │  • Relationships, analytics
│                 │  • Cache with TTL
└─────────────────┘
```

#### Data Flow

1. **Scraper runs** (on startup, then scheduled via cron)
   - Fetches upcoming shows from Comedy Cellar API
   - Auto-detects furthest available date (up to 90+ days)
   - Parses HTML for show details, comedian bios, pricing
   - Identifies special shows (New Year's Eve, brunch, holiday specials)
   - Stores in SQLite database

2. **API serves data** via Express routes
   - `/api/lineup` - Returns all shows with filters
   - `/api/locations` - Returns venue list
   - Data is cached in-memory with 15-minute TTL

3. **Frontend renders** with vanilla JavaScript
   - Fetches from API (or `lineup.json` on GitHub Pages)
   - Applies filters (date, location, search query)
   - Renders show cards with badges, pricing, availability
   - Updates live timestamp every 30 seconds
   - Manages calendar popup state and date selection

4. **Service Worker caches** assets and responses
   - Offline-first strategy for core assets
   - Network-first for API calls with fallback
   - Enables PWA installation

#### Performance Optimizations

- **No build step** - Vanilla JavaScript served directly (no Webpack, Vite, or TypeScript compilation)
- **Request deduplication** - Concurrent scraping requests are locked; duplicate requests return the same promise instead of scraping twice
- **Bulk database inserts** - Shows are inserted via atomic transactions instead of sequential queries (400+ calls → 1 transaction)
- **Data persistence** - Lineup cache persists to disk and auto-loads on server restart for instant availability
- **Smart caching** - 15-minute TTL on API responses with intelligent cache warm-up on startup

#### Key Files

```
├── public/
│   ├── index.html              # Main page structure
│   ├── style.css               # All styles (responsive, mobile-first)
│   ├── script.js               # Core app logic (filters, rendering, calendar)
│   ├── AutoComplete.js         # Search autocomplete dropdown
│   ├── celebrity-pseudonyms.json  # Celebrity alias database
│   ├── lineup.json             # Static fallback data for GitHub Pages
│   └── sw.js                   # Service worker for PWA/offline
│
├── server.js                   # Express server entry point
├── comprehensive-scraper.js    # Main scraper (fetches & parses data)
│
├── routes/
│   └── api.js                  # API route handlers
│
├── services/
│   ├── DatabaseService.js      # SQLite queries via Drizzle ORM
│   ├── CacheService.js         # In-memory caching with expiration
│   ├── MonitoringService.js    # Health checks and metrics
│   └── SchedulerService.js     # Cron job scheduling
│
├── db/
│   ├── schema.js               # Database schema (shows, comedians, venues)
│   └── config.js               # Drizzle ORM configuration
│
├── scraper/
│   ├── time.js                 # Date/time parsing utilities
│   └── dedupe.js               # Duplicate detection logic
│
└── lib/
    ├── ComedyCellarAPIClient.js   # API wrapper for Comedy Cellar
    └── utils/                     # Logger, config helpers
```

---

## Getting Started

### Prerequisites
- **Node.js 22+**
- **npm 10+**

### Installation

```bash
# Clone the repository
git clone https://github.com/mvicari/comedy-cellar-scraper.git
cd comedy-cellar-scraper

# Install dependencies
npm install

# Set up environment variables
cp dotenv_example .env
# Edit .env with your settings (optional for local dev)

# Start the development server
npm run dev
```

The app will be available at **http://localhost:3000**

### Available Scripts

```bash
npm start          # Start production server
npm run dev        # Start with nodemon (auto-restart on changes)
npm test           # Run Jest tests
npm test:watch     # Run tests in watch mode
npm run test:coverage  # Generate coverage report
npm run ci         # Run lint, coverage, and production dependency audit
npm run lint       # Run ESLint
npm run lint:fix   # Auto-fix linting issues

# Database commands
npm run db:generate  # Generate migration from schema changes
npm run db:migrate   # Apply pending migrations
npm run db:studio    # Open Drizzle Studio (database GUI)
npm run db:push:sqlite  # Push schema to database (no migrations)

# Build for deployment
node scripts/build-lineup.js  # Generate static lineup.json for GitHub Pages
```

### Environment Variables

Create a `.env` file with these variables (see `dotenv_example` for full list):

```bash
# Server
PORT=3000
NODE_ENV=development

# Admin dashboard (generate independent, random values)
ADMIN_API_KEY=
SESSION_SECRETS=
ADMIN_ALLOWED_ORIGINS=http://localhost:3000
CORS_ALLOWED_ORIGINS=http://localhost:3000

# Scraping
API_BASE_URL=https://www.comedycellar.com
SCRAPE_DAYS_AHEAD=60
SCRAPE_AUTO_DETECT_MAX_DATE=true
SCRAPE_ENRICH_RES_ALMOST=false

# Logging
LOG_LEVEL=info

# Analytics (optional)
ANALYTICS_ENABLED=false

# WebSocket
WEBSOCKET_PORT=8080
```

The browser dashboard at `/admin` exchanges `ADMIN_API_KEY` for a rolling 20-minute server-side session.
`SESSION_SECRETS` is a comma-delimited signing-secret list with the newest value first; each value must be at
least 32 bytes. Keep the previous value in the list during a rotation so existing sessions continue to work.
Session records persist in the configured SQLite database, so the database file and signing secrets must survive
restarts. The production cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, and host-only, so production must use
HTTPS and preserve `X-Forwarded-Proto` through the trusted proxy. The same secure cookie requirement means local
browser login also needs HTTPS; header-based `X-Admin-API-Key` API access remains available for local HTTP tooling.
Admin login origins are added to the global CORS allowlist automatically. Never put the admin key in a URL or browser
storage.

---

## Deployment

### GitHub Pages (Static)

The app can run entirely static on GitHub Pages using pre-generated JSON:

1. **Generate static data:**
   ```bash
   node scripts/build-lineup.js
   ```

2. **Commit `public/lineup.json`** to your repo

3. **Enable GitHub Pages** pointing to the `public/` directory

4. **(Optional)** Set up GitHub Actions to regenerate `lineup.json` every 6 hours:
   - See `.github/workflows/` for example workflow
   - Scrapes fresh data and commits to repo automatically

### DigitalOcean Droplet (Live Backend)

For real-time data, persistent admin sessions, and scheduled refreshes, use the hardened Docker Compose deployment in [`deploy/`](deploy/README.md):

1. **Provision a 1 GB Ubuntu Droplet** and enable 1 GB of swap

2. **Store production secrets** in the root-readable `/etc/comedy-cellar.env`

3. **Persist application data** at `/var/lib/comedy-cellar`

4. **Start the app and Caddy** with `deploy/compose.yml`

5. **Validate the temporary HTTPS hostname** before changing production DNS

The app container has explicit memory and CPU limits for the entry-level Droplet. Caddy handles HTTPS, and the included systemd timer creates integrity-checked SQLite snapshots every day.

---

## Celebrity Pseudonyms

One of the coolest features is automatic detection of celebrity drop-ins. Comedy Cellar performers often use fake names to avoid drawing crowds. We track 24+ known pseudonyms:

| Pseudonym | Real Identity | Notes |
|-----------|--------------|-------|
| Doug Bell | Jim Norton | Comedy Cellar regular |
| Jeff Bailey | Sam Morril | Previously "Harry Lime" |
| Nicolas Corda | Mike Birbiglia | Workshopping material |
| Herbert Green | Ray Romano | Also uses "Paul Morgan" |
| Hrundi Bakshi | Kumail Nanjiani | Reference to Peter Sellers |
| Terry Todd | Judd Apatow | Film director testing sets |
| Jeff Lamp | Aziz Ansari | Parks & Rec star |
| Cameron Shi | Andrew Schulz | Flagrant podcast host |
| Eliot Dunkin | Louis CK | Recent 2025 alias |
| Jimmy Jammer | Louis CK | Earlier comeback name |

See [`public/celebrity-pseudonyms.json`](public/celebrity-pseudonyms.json) for the full list.

---

## API Reference

### `GET /api/lineup`

Returns all upcoming shows with optional filters.

**Query Parameters:**
- `date` (optional) - Filter by date (YYYY-MM-DD)
- `location` (optional) - Filter by venue/location
- `dataSource` (optional) - `confirmed` | `available` | `all`

**Response:**
```json
{
  "shows": [
    {
      "id": "2025-01-15-8:00-macdougal",
      "date": "2025-01-15",
      "displayDate": "Wed, Jan 15",
      "time": "8:00 PM",
      "venue": "MacDougal Street",
      "location": "Comedy Cellar (MacDougal St)",
      "city": "New York",
      "cityCode": "nyc",
      "comedians": [
        {
          "name": "John Mulaney",
          "bio": "Emmy-winning comedian and writer..."
        }
      ],
      "price": "$25-35",
      "reservationUrl": "https://...",
      "availability": "available",
      "soldOut": false,
      "almostSoldOut": false,
      "hasLineup": true,
      "title": "Late Night Show",
      "note": "Special guest appearance"
    }
  ],
  "lastUpdated": "2025-01-01T12:00:00Z"
}
```

### `GET /api/locations`

Returns available venues/locations.

**Response:**
```json
{
  "all": "All locations",
  "macdougal": "Comedy Cellar (MacDougal St)",
  "village": "Village Underground",
  "fbpc": "Fat Black Pussycat"
}
```

---

## Contributing

Contributions are welcome! Here's how you can help:

### Reporting Issues
- Check existing issues first to avoid duplicates
- Provide clear steps to reproduce bugs
- Include screenshots for UI issues
- Mention your browser/device for mobile bugs

### Feature Requests
- Explain the use case and problem being solved
- Consider if it fits the "fast and minimal" philosophy
- Be specific about desired behavior

### Pull Requests
- Fork the repo and create a feature branch
- Follow existing code style (ESLint config provided)
- Add tests for new features
- Keep changes focused and atomic
- Update README if adding features or changing behavior

### Development Guidelines
- **Keep it fast** - No unnecessary dependencies or bloat
- **Mobile-first** - Test on actual devices, not just DevTools
- **Accessibility** - Proper ARIA labels, keyboard navigation
- **No frameworks** - Vanilla JS keeps bundle tiny and fast
- **Progressive enhancement** - Works without JS for core content

---

## Acknowledgments

- **Comedy Cellar** - For being an incredible comedy venue and having a (mostly) scrapable website
- **Jim Norton, Sam Morril, Mike Birbiglia** - And all the comedians who inspire us to build tools like this
- **The NYC comedy community** - For keeping live comedy thriving
- **Contributors** - Everyone who's reported bugs, suggested features, or submitted PRs

---

## License

MIT License - feel free to use this code for your own projects!

---

## Support

If this tool helps you catch more shows at Comedy Cellar, consider:
- ⭐ **Starring the repo** on GitHub
- ☕ **[Buying me a coffee](https://buymeacoffee.com/mvicari)** to support development
- 🎤 **Sharing** with fellow comedy fans
- 🐛 **Reporting bugs** to make it better for everyone

---

**Built with ❤️ for comedy fans in NYC and beyond.**
