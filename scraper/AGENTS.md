# AGENTS.md — Scraper Layer

HTML parsing utilities that extract show data, comedian bios, pricing, and time information from Comedy Cellar website.

---

## File Overview

**Directory**: `scraper/` contains 7 parsing modules

| File | Lines | Purpose |
|------|-------|---------|
| `parsing.js` | 343 | Show extraction, DOM parsing |
| `time.js` | 127 | Date/time parsing, timezone handling |
| `bio.js` | 223 | Comedian bio extraction, normalization |
| `dedupe.js` | 28 | Duplicate detection logic |
| `reservation.js` | 52 | Reservation URL enrichment |
| `text.js` | 100 | Text processing, cleaning |
| `io.js` | 85 | [UNUSED] I/O utilities |

**Dependencies**: Cheerio (DOM parsing), Axios (HTTP)

---

## Core Patterns

### DOM Extraction Pattern

All scraper modules use Cheerio for reliable DOM parsing:

```javascript
const cheerio = require('cheerio');
const $ = cheerio.load(html);

const title = $('h1').text().trim();
const price = $('.price').text().match(/\$[\d.]+/);
```

**Best Practices**:
- Use `.trim()` on all text extraction
- Handle missing elements gracefully (check `.length` before accessing)
- Use regex for formatted values (prices, times)
- Prefer `.attr('href')` over `.prop('href')`

---

## parsing.js (Show Extraction)

**Purpose**: Main show parsing entry point

**Key Methods**:

**parseShowCard(html, date)** - Extracts single show data
```javascript
{
  title: "Late Night Show",
  time: "8:00 PM",
  venue: "MacDougal Street",
  comedians: ["John Mulaney"],
  price: "$25-35",
  reservationUrl: "...",
  availability: "available" | "soldout" | "waitlist"
}
```

**Detects Special Shows**:
- NYE (New Year's Eve) - `title.includes('NYE')`
- Brunch shows - `time.includes('AM')`
- Holiday specials - Hardcoded date patterns

**Dependencies**: `time.js`, `reservation.js`, `text.js`

---

## time.js (Date/Time Parsing)

**Purpose**: Convert various time formats to standard ISO format

**Key Methods**:

**parseTime(timeString)** - Handles "8:00 PM", "10:30 AM"
```javascript
parseTime("8:00 PM") // → "20:00" (24h format)
parseTime("12:00 AM") // → "12:00"
```

**parseDisplayDate(dateString)** - "Wednesday, Jan 15" → "2025-01-15"

**Timezone Handling**: Assumes ET (Comedy Cellar is NYC-based)

**Dependencies**: None (pure utility functions)

---

## bio.js (Comedian Bio Extraction)

**Purpose**: Extract comedian biographies from profile pages

**Key Methods**:

**extractBio(html)** - Returns cleaned bio text
```javascript
// Removes "Read full bio →" links
// Strips "Bio:" prefixes
// Normalizes whitespace
```

**Normalization Rules**:
- Max length: 500 chars (UI constraint)
- Remove "Read more" and "Read full bio" links
- Collapse multiple newlines
- Preserve paragraph breaks

**Note**: Bio module exists but bios are **not stored** in database (technical debt)

---

## dedupe.js (Duplicate Detection)

**Purpose**: Identify duplicate shows across multiple scraping passes

**Key Method**:

**findDuplicates(newShows, existingShows)** - Returns duplicates by show key
```javascript
// Show key format: "date-time-venue-title"
const showKey = `${show.date}-${show.time}-${show.venue}-${show.title}`;

// Returns Set of duplicate keys
```

**Used By**: `ComprehensiveComedyCellarScraper` to merge API and scraped data

---

## reservation.js (Reservation Enrichment)

**Purpose**: Generate reservation URLs from show IDs

**Key Method**:

**generateReservationUrl(showId, date, time)** - Returns formatted URL
```javascript
// Format: https://www.comedycellar.com/reserve/<showid>/<date>/<time>
const url = `https://www.comedycellar.com/reserve/${showId}/${date}/${time}`;
```

**Used By**: `parsing.js` after show extraction

---

## text.js (Text Processing)

**Purpose**: Common text cleaning utilities

**Key Methods**:

**cleanText(text)** - Normalizes whitespace
```javascript
// Collapse multiple spaces
// Trim leading/trailing
// Remove non-printable chars
```

**truncate(text, maxLength)** - Safe text truncation
```javascript
// Adds ellipsis if truncated
// Prevents mid-word cuts
```

---

## Unused Code

**`io.js`** - I/O utilities that are imported but never used:
- File read/write helpers
- Promise-based fs wrappers

**Can be removed** unless adding file-based scraping operations

---

## Testing

**Test Location**: `tests/scraper.*.test.js`

| Test File | Coverage |
|-----------|----------|
| `scraper.parsing.test.js` | DOM parsing, time conversion |
| `scraper.time.test.js` | Timezone handling |
| `scraper.text.test.js` | Text cleaning |

**Pattern**: Use real HTML samples in `test/fixtures/` if available

---

## Adding New Scrapers

1. Create `scraper/newScraper.js` with module.exports
2. Export `parse(html)` function returning structured data
3. Handle missing data gracefully (null checks)
4. Add tests in `tests/scraper.newScraper.test.js`
5. Document URL patterns being scraped

**Avoid**:
- Inline Cheerio selectors in routes/services
- Hardcoded values (use constants from `config/`)
- Synchronous blocking operations
