# AGENTS.md — Frontend (public/)

Vanilla JavaScript PWA with no build step. Uses Service Worker for offline support and WebSocket for real-time updates.

---

## File Overview

**Directory**: `public/` contains frontend PWA files

| File | Lines | Purpose |
|------|-------|---------|
| `index.html` | 180 | SPA structure, semantic markup |
| `script.js` | 1,477 | Main app logic, rendering, filters |
| `AutoComplete.js` | 573 | Fuse.js fuzzy search |
| `style.css` | 2,495 | Responsive styles (careful - large) |
| `sw.js` | 404 | Service Worker, caching strategy |
| `manifest.json` | 45 | PWA manifest, icons |
| `lineup.json` | 847+ | Static fallback for GitHub Pages |
| `celebrity-pseudonyms.json` | 80 | Celebrity alias mapping |

---

## No Build Step

**Key Pattern**: Frontend is vanilla JS served directly - no Webpack, Vite, or TypeScript compilation.

**Benefits**:
- Instant iteration (no bundler rebuild)
- Tiny bundle (just ES6 code)
- Simple debugging (source maps not needed)
- No node_modules in frontend

**Trade-offs**:
- No tree-shaking (entire script.js loads)
- No hot module replacement during dev
- Manual dependency management (use npm but browser-compatible only)

---

## script.js (Main App Logic)

**Architecture**: Event-driven state management with render functions

**Key Sections**:

### State Management
```javascript
let appState = {
  shows: [],
  filteredShows: [],
  filters: { date: null, location: 'all', dataSource: 'all' },
  calendarOpen: false,
  selectedMonth: null
};
```

### Core Functions

**renderShows()** - Rebuilds DOM based on filteredShows state
**filterShows()** - Applies all filters and updates filteredShows
**updateLiveTimestamp()** - Every 30s, shows "Updated X min ago"
**setupWebSocket()** - Listens for lineup updates, auto-refreshes on broadcast

### Event Listeners

```javascript
// Calendar
document.getElementById('calendar-btn').addEventListener('click', openCalendar);
document.querySelectorAll('.date-option').forEach(el => {
  el.addEventListener('click', selectDate);
});

// Filters
document.getElementById('location-filter').addEventListener('change', applyFilters);
document.getElementById('search-input').addEventListener('input', debounceSearch);
```

**Pattern**: Use event delegation where possible for performance

---

## AutoComplete.js (Fuzzy Search)

**Library**: Fuse.js v6.6.5 (lightweight fuzzy search)

**Search Fields**:
- Comedian names
- Venue names
- Show titles
- Combined strings (for multi-word queries)

**Config**:
```javascript
const fuse = new Fuse(allShows, {
  keys: ['comedians.name', 'venue', 'title'],
  threshold: 0.4, // Fuzzy match
  includeScore: true,
  minMatchCharLength: 2
});
```

**Optimization Note**: Index recreated per keystroke - consider memoizing if performance issues

---

## style.css (Responsive Styles)

**Warning**: 2,495 lines - very large file. Be careful with edits.

**Organization**:
- CSS Variables (colors, spacing, breakpoints)
- Base styles (typography, reset)
- Component styles (cards, filters, calendar, modal)
- Responsive overrides (media queries at 768px, 480px)
- Utility classes (.flex, .hidden, .text-truncate)

**Mobile-First**:
- Default styles = mobile (< 480px)
- `@media (min-width: 768px)` for tablet/desktop
- Large touch targets (44px min)
- No zoom issues (viewport meta tag, rem units)

**Color Variables**:
```css
:root {
  --bg-primary: #1e1e1e;
  --bg-secondary: #252526;
  --accent: #569cd6;
  --text-primary: #d4d4d4;
  --border: #3c3c3c;
  --gold: #ffd700; /* Celebrity badges */
}
```

---

## sw.js (Service Worker)

**Cache Strategy**:
- **API calls**: Network-first with 5-minute timeout to `lineup.json` fallback
- **Static assets**: Cache-first (index.html, style.css, script.js)
- **Images**: Cache-first if loaded, 1-hour expiration

**Key Methods**:

**fetchWithCache()** - Network-first for API
```javascript
try {
  const response = await fetch(url);
  const data = await response.json();
  await cache.put(url, data);
  return data;
} catch (error) {
  const cached = await cache.match(url);
  if (cached) return cached.json();
  throw error;
}
```

**Cache Names**:
- `v1-api-cache` - API responses
- `v1-static-cache` - Core assets
- `v1-images-cache` - Images

**Update Pattern**: On WebSocket message, invalidate `v1-api-cache`

---

## PWA Manifest (manifest.json)

**Display**: Standalone mode, orientation portrait
**Icons**: 192x192, 512x512 (iOS and Android)
**Theme Color**: `#1e1e1e` (dark theme)

**Install**: Eligible on iOS (Add to Home Screen) and Android

---

## Accessibility Features

**ARIA Labels**: All interactive elements have aria-label
```html
<button aria-label="Filter by location">📍</button>
<button aria-label="Open calendar picker">📅</button>
```

**Focus Management**:
- Focus returns to search input after calendar selection
- Keyboard navigation for date picker
- Visible focus indicators

**Touch Targets**: Minimum 44px for all buttons/links

---

## LocalStorage Usage

**Keys**:
- `theme` - 'light' or 'dark'
- `favorites` - Array of show IDs
- `lastLocation` - Persisted location filter

**Pattern**: Check availability before accessing, handle quota errors

---

## Performance Notes

### Bottlenecks
1. **Fuse.js search** - Index rebuilt per keystroke
2. **DOM manipulation** - renderShows() rebuilds entire list
3. **Large CSS** - 2,495 lines parsed on every load

### Optimizations
1. **Virtual scrolling** - Consider for 100+ shows
2. **Fuse index memoization** - Cache search index
3. **CSS splitting** - Split style.css into modules

---

## Adding Features

1. Add HTML in `index.html` with semantic markup
2. Add styles in `style.css` using existing variables
3. Add JS logic in `script.js`:
   - Update `renderShows()` if affects display
   - Add event listeners
   - Update `appState` as needed
4. Add tests (manual QA for frontend changes)
5. Update Service Worker cache strategy if adding new assets

**Avoid**: Changing HTML structure frequently - use CSS/JS instead
