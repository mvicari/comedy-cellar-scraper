# AGENTS.md — Routes Layer

Express API endpoints organized by domain with validation, error handling, and rate limiting.

---

## Route Overview

**Directory**: `routes/` contains 4 route modules

| File | Lines | Purpose |
|------|-------|---------|
| `api.js` | 197 | Lineup data, location endpoints |
| `admin.js` | 164 | Admin operations (scrape trigger, settings) |
| `monitoring.js` | 57 | Health checks, metrics |
| `analytics.js` | 60 | User analytics events |

---

## Route Organization

All routes follow this pattern:

```javascript
const router = express.Router();
const logger = require('../utils/logger').child('RouteName');
const ValidationService = require('../services/ValidationService');

// Middleware
router.use(express.json()); // Parse JSON bodies

// Endpoint
router.get('/endpoint', async (req, res) => {
  try {
    const validated = ValidationService.validateSchema(params);
    const data = await SomeService.method(validated);
    res.json(data);
  } catch (error) {
    logger.error('Endpoint error', { error: error.message });
    res.status(error.status || 500).json({ error: error.message });
  }
});

module.exports = router;
```

---

## Error Response Format

**Client Errors (400)**:
```javascript
{
  "error": "Invalid date format",
  "message": "Date must be YYYY-MM-DD",
  "details": { received: "invalid-date" }
}
```

**Server Errors (500)**:
```javascript
{
  "error": "Failed to fetch lineup",
  "message": "Scraper temporarily unavailable"
}
```

---

## routes/api.js

**Purpose**: Public API for lineup data and locations

**Endpoints**:

### GET /api/lineup
Returns upcoming shows with filters.

**Query Parameters**:
- `date` (optional): YYYY-MM-DD format
- `location` (optional): `macdougal`, `village`, `fbpc`, or `all`
- `dataSource` (optional): `confirmed`, `available`, or `all`

**Response**:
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
      "cityCode": "nyc",
      "comedians": [...],
      "price": "$25-35",
      "reservationUrl": "...",
      "availability": "available",
      "soldOut": false,
      "hasLineup": true
    }
  ],
  "lastUpdated": "2025-01-15T12:00:00Z"
}
```

**Rate Limit**: 100 requests per 15 minutes

### GET /api/locations
Returns available venue codes.

**Response**:
```json
{
  "all": "All locations",
  "macdougal": "Comedy Cellar (MacDougal St)",
  "village": "Village Underground",
  "fbpc": "Fat Black Pussycat"
}
```

---

## routes/admin.js

**Purpose**: Admin operations requiring `ADMIN_API_KEY` header

**Middleware**:
```javascript
const ADMIN_API_KEY = process.env.ADMIN_API_KEY;
if (req.headers['admin-api-key'] !== ADMIN_API_KEY) {
  return res.status(401).json({ error: 'Unauthorized' });
}
```

**Endpoints**:

### POST /admin/refresh
Triggers immediate lineup refresh (bypasses scheduler).

**Response**:
```json
{
  "message": "Refresh triggered",
  "taskId": "task_123456"
}
```

### POST /admin/settings
Updates app configuration.

**Body**:
```json
{
  "key": "SCRAPE_DAYS_AHEAD",
  "value": "90"
}
```

### GET /admin/stats
Returns scraper statistics.

**Response**:
```json
{
  "totalShows": 847,
  "lastScrapeDuration": 4.2,
  "cacheHitRate": 0.87,
  "uptime": "15d 4h 23m"
}
```

---

## routes/monitoring.js

**Purpose**: Health checks and metrics (no auth required)

**Endpoints**:

### GET /health
Returns service health status.

**Response**:
```json
{
  "status": "healthy",
  "uptime": "15d 4h 23m",
  "memory": {
    "used": "256MB",
    "total": "512MB"
  },
  "lastScrape": "2025-01-15T12:00:00Z"
}
```

### GET /metrics
Returns performance metrics.

**Response**:
```json
{
  "totalShows": 847,
  "dbSize": "4.2MB",
  "cacheHitRate": 0.87,
  "requestsPerMinute": 12.3
}
```

---

## routes/analytics.js

**Purpose**: Log user analytics events (favorites, filter usage, clicks)

**Endpoints**:

### POST /analytics/event
Logs an analytics event.

**Body**:
```json
{
  "sessionId": "session_abc123",
  "event": "filter_applied",
  "data": {
    "filterType": "location",
    "value": "macdougal"
  }
}
```

**Behavior**: Async write to `analytics` table, returns 202 immediately

---

## Middleware

### Security Middleware (middleware/security.js)
Applied globally in `server.js`:
- Helmet headers (X-Frame-Options, X-Content-Type-Options)
- CORS validation (only allowed origins)
- Request logging

### Rate Limiting
Applied to `/api/*` routes:
- 100 requests per 15-minute window
- Resets automatically after window expires

---

## Adding New Routes

1. Create `routes/newfeature.js` following route organization pattern
2. Define Joi schemas in `ValidationService.defineSchemas()`
3. Add route to `server.js`:
   ```javascript
   app.use('/api/newfeature', require('./routes/newfeature'));
   ```
4. Add tests in `tests/routes/newfeature.test.js`
5. Document endpoints in `README.md` if public API

**Pattern**: Keep routes thin — business logic belongs in `services/`
