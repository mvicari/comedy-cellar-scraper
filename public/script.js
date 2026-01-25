// Debounce utility - delays execution until after wait milliseconds of no calls
const debounce = (func, wait) => {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
};

// Load config
// config/default is for Node.js only

// Filter shows by data source (confirmed/available/all)
const filterShowsByDataSource = (shows, dataSource) => {
  if (dataSource === 'all') return shows;
  return shows.filter(s => {
    const hasComedians = Array.isArray(s.comedians) && s.comedians.length > 0;
    return dataSource === 'confirmed' ? hasComedians : !hasComedians;
  });
};

// Service Worker auto-update: detect new versions and reload automatically
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(registration => {
    // Check for updates immediately and periodically
    registration.update();
    setInterval(() => registration.update(), 60 * 60 * 1000); // Check hourly

    // When a new service worker is waiting, activate it and reload
    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      if (newWorker) {
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            // New version available - tell it to take over and reload
            newWorker.postMessage({ action: 'skipWaiting' });
          }
        });
      }
    });
  }).catch(err => console.log('SW registration failed:', err));

  // When the new service worker takes control, reload the page
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const headerEl = document.querySelector('header');
  const mainEl = document.querySelector('main');
  const dateSelect = document.getElementById('filter-date');
  const locationSelect = document.getElementById('filter-location');
  const dataSourceSelect = document.getElementById('filter-data-source');
  const searchInput = document.getElementById('filter-search');
  const tonightBtn = document.getElementById('tonight-btn');
  const favoritesBtn = document.getElementById('favorites-btn');
  const themeToggle = document.getElementById('theme-toggle');
  const listEl = document.getElementById('shows');
  const errorEl = document.getElementById('error');
  const filterToggle = document.getElementById('filter-toggle');
  const headerControls = document.querySelector('.header-controls');
  let pendingScrollToShowId = null;
  // Simple skeleton loader shown before first render
  const showSkeleton = () => {
    if (!listEl) return;
    listEl.innerHTML = '';
    const count = 5;
    for (let i = 0; i < count; i++) {
      const li = document.createElement('li');
      li.className = 'show skeleton-card';
      li.innerHTML = `
        <div class="skeleton-time"></div>
        <div class="skeleton-main">
          <div class="skeleton-line w-60"></div>
          <div class="skeleton-line w-90"></div>
          <div class="skeleton-chip-row">
            <span class="skeleton-chip"></span>
            <span class="skeleton-chip"></span>
            <span class="skeleton-chip"></span>
          </div>
        </div>
        <div class="skeleton-ctas">
          <span class="skeleton-pill"></span>
          <span class="skeleton-btn"></span>
        </div>`;
      listEl.appendChild(li);
    }
  };
  const hideSkeleton = () => {
    if (!listEl) return;
    listEl.querySelectorAll('.skeleton-card').forEach(n => n.remove());
  };
  const lastUpdatedEl = document.getElementById('last-updated');

  const FAVORITES_KEY = 'comedy-cellar-favorites';
  let favoriteComedians = new Set(JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]'));
  let showFavoritesOnly = false;

  const saveFavorites = () => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favoriteComedians]));
  };

  // Theme logic
  const THEME_KEY = 'comedy-cellar-theme';

  const applyTheme = (isDark) => {
    document.body.classList.toggle('dark-mode', isDark);
    if (themeToggle) {
      const sun = themeToggle.querySelector('.sun-icon');
      const moon = themeToggle.querySelector('.moon-icon');
      if (sun && moon) {
        sun.style.display = isDark ? 'block' : 'none';
        moon.style.display = isDark ? 'none' : 'block';
      }
      const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
      themeToggle.setAttribute('aria-label', label);
      themeToggle.setAttribute('title', label);
    }
  };

  // Initialize theme
  const storedTheme = localStorage.getItem(THEME_KEY);
  const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

  if (storedTheme === 'dark' || (!storedTheme && systemPrefersDark)) {
    applyTheme(true);
  } else {
    applyTheme(false);
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const isDark = document.body.classList.contains('dark-mode');
      applyTheme(!isDark);
      localStorage.setItem(THEME_KEY, !isDark ? 'dark' : 'light');
    });
  }

  // Listen for system changes if no override is set
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
    if (!localStorage.getItem(THEME_KEY)) {
      applyTheme(e.matches);
    }
  });

  // Filter Toggle Logic
  const FILTER_COLLAPSED_KEY = 'comedy-cellar-filter-collapsed';

  const applyFilterCollapse = (isCollapsed) => {
    if (headerControls && filterToggle) {
      headerControls.classList.toggle('collapsed', isCollapsed);
      filterToggle.classList.toggle('active', !isCollapsed);
    }
  };

  // Initialize filter collapse state (default to collapsed)
  const storedFilterState = localStorage.getItem(FILTER_COLLAPSED_KEY);
  const isFilterCollapsed = storedFilterState === null ? true : storedFilterState === 'true';
  applyFilterCollapse(isFilterCollapsed);

  if (filterToggle) {
    filterToggle.addEventListener('click', () => {
      const isCurrentlyCollapsed = headerControls.classList.contains('collapsed');
      const newState = !isCurrentlyCollapsed;
      applyFilterCollapse(newState);
      localStorage.setItem(FILTER_COLLAPSED_KEY, newState);
    });
  }

  const toggleFavorite = (comedianName) => {
    const normalized = comedianName.toLowerCase().trim();
    if (favoriteComedians.has(normalized)) {
      favoriteComedians.delete(normalized);
    } else {
      favoriteComedians.add(normalized);
    }
    saveFavorites();
    render();
  };

  const isFavorite = (comedianName) => {
    return favoriteComedians.has(comedianName.toLowerCase().trim());
  };

  // Format last updated timestamp as human-readable text
  const formatLastUpdated = (isoString) => {
    if (!isoString) return '-';
    try {
      const date = new Date(isoString);
      const now = new Date();
      const diffMs = now - date;
      const diffSecs = Math.floor(diffMs / 1000);
      const diffMins = Math.floor(diffSecs / 60);
      const diffHours = Math.floor(diffMins / 60);
      const diffDays = Math.floor(diffHours / 24);

      if (diffSecs < 60) return 'just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      if (diffDays < 7) return `${diffDays}d ago`;

      // For older dates, show the date
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return isoString;
    }
  };

  // Update the last updated display
  const updateLastUpdatedDisplay = () => {
    if (lastUpdatedTimestamp && lastUpdatedEl) {
      lastUpdatedEl.textContent = formatLastUpdated(lastUpdatedTimestamp);
      // Add tooltip with exact timestamp
      try {
        const date = new Date(lastUpdatedTimestamp);
        lastUpdatedEl.title = date.toLocaleString(undefined, {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        });
      } catch {
        lastUpdatedEl.title = lastUpdatedTimestamp;
      }
    }
  };

  const API_BASE = (typeof window !== 'undefined' && window.__API_BASE__) ? window.__API_BASE__ : '';
  const isGitHubPages = location.hostname.endsWith('github.io');
  const LINEUP_URL = API_BASE
    ? `${API_BASE}/api/lineup`
    : (isGitHubPages ? './lineup.json' : '/api/lineup');

  let allShows = [];
  let autoComplete = null;
  let availableDates = [];
  let celebrityPseudonyms = { patterns: [] }; // Celebrity pseudonym database
  let lastUpdatedTimestamp = null; // Store the actual timestamp for dynamic updates

  // Automagic layout: Observe header and footer for any size change
  const footerEl = document.querySelector('footer');

  const updateLayoutSpacing = () => {
    // Use requestAnimationFrame to ensure we measure AFTER layout reflow
    requestAnimationFrame(() => {
      try {
        if (headerEl) {
          const hHeight = headerEl.offsetHeight; // offsetHeight is more stable than getBoundingClientRect for simple height
          document.documentElement.style.setProperty('--header-height-dynamic', `${hHeight}px`);
          document.documentElement.style.scrollPaddingTop = `${hHeight + 24}px`;
        }
        if (footerEl) {
          const fHeight = footerEl.offsetHeight;
          document.documentElement.style.setProperty('--footer-height-dynamic', `${fHeight}px`);
          if (mainEl) mainEl.style.paddingBottom = `${fHeight + 24}px`;
        }
      } catch (error) {
        console.error('Failed to update layout spacing:', error);
      }
    });
  };

  if (headerEl || footerEl) {
    updateLayoutSpacing();
    const ro = new ResizeObserver(() => {
      updateLayoutSpacing();
      // Double check after a small delay to handle slow reflows/wrapping
      setTimeout(updateLayoutSpacing, 100);
    });
    if (headerEl) ro.observe(headerEl);
    if (footerEl) ro.observe(footerEl);

    window.addEventListener('resize', updateLayoutSpacing);
    window.addEventListener('load', updateLayoutSpacing);
  }

  // Create a stable DOM id for a show (aligned with Show.generateId)
  const makeShowId = (show) => {
    try {
      const ds = String(show.displayDate || show.date || '').toLowerCase();
      const ts = String(show.time || '').replace(/[^\w]/g, '').toLowerCase();
      const vs = String(show.venue || '').replace(/[^\w]/g, '').toLowerCase();
      return `${ds}-${ts}-${vs}`;
    } catch (_) {
      return '';
    }
  };

  // Normalize venue/location string to a stable key (e.g., "Fat Black Pussycat" => "fatblackpussycat")
  const venueKey = (s) => String(s || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

  const getTimePeriod = (timeStr) => {
    if (!timeStr) return null;
    const match = timeStr.match(/(\d{1,2}):?(\d{2})?\s*(am|pm)?/i);
    if (!match) return null;
    let hour = parseInt(match[1], 10);
    const ampm = (match[3] || '').toLowerCase();
    if (ampm === 'pm' && hour !== 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
    if (hour >= 12 && hour < 17) return { label: 'Afternoon', class: 'afternoon' };
    if (hour >= 17 && hour < 21) return { label: 'Evening', class: 'evening' };
    if (hour >= 21 || hour < 4) return { label: 'Late Night', class: 'late-night' };
    return null;
  };

  // Friendly venue label mapping (inlined from constants/venues.js)
  const VENUE_NAMES = {
    // MacDougal Street aliases
    macdougal: 'Comedy Cellar (MacDougal St)',
    comedycellar: 'Comedy Cellar (MacDougal St)',
    macdougalst: 'Comedy Cellar (MacDougal St)',
    cellarmacougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacougal: 'Comedy Cellar (MacDougal St)',
    ccmacdougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacougalst: 'Comedy Cellar (MacDougal St)',
    comedycellarmacougalst: 'Comedy Cellar (MacDougal St)',
    // Village Underground aliases
    villageunderground: 'Village Underground',
    vu: 'Village Underground',
    villageu: 'Village Underground',
    cellarvu: 'Village Underground',
    cellarvillageunderground: 'Village Underground',
    comedycellarvillageunderground: 'Village Underground',
    // Fat Black Pussycat aliases
    fatblackpussycat: 'Fat Black Pussycat',
    fbpc: 'Fat Black Pussycat',
    fatblackpussy: 'Fat Black Pussycat',
    fatblackpussycatlounge: 'Fat Black Pussycat',
    fbpclounge: 'Fat Black Pussycat',
    // Las Vegas (Rio) aliases
    lasvegas: 'Comedy Cellar Las Vegas (Rio)',
    vegas: 'Comedy Cellar Las Vegas (Rio)',
    rio: 'Comedy Cellar Las Vegas (Rio)',
    riolasvegas: 'Comedy Cellar Las Vegas (Rio)',
    comedycellarlasvegas: 'Comedy Cellar Las Vegas (Rio)',
    ccvegas: 'Comedy Cellar Las Vegas (Rio)'
  };

  // Get venue label from mapping
  const friendlyVenueLabel = (key, fallback = '') => {
    return VENUE_NAMES[key] || fallback || key;
  };

  // Robust YYYY-MM-DD parser that avoids Date(string) quirks across engines/BFCache
  const safeParseYMD = (ymd) => {
    const s = String(ymd || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const dt = new Date(y, mo, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== d) return null;
    return dt;
  };

  // Detect a series name (phrases that end with the word "series")
  const detectSeriesName = (show) => {
    const parts = [show.showDescription, show.note].filter(Boolean);
    for (const raw of parts) {
      const text = String(raw);
      const m = text.match(/([A-Z][^\n\r]{3,}?\bseries)\b/i);
      if (m) return m[1].trim();
    }
    return '';
  };

  // Heuristic title detection from description/note without a fixed allowlist
  const detectShowTitle = (show) => {
    if (show.showTitle) return show.showTitle;
    if (show.title) return show.title;
    const parts = [show.showDescription, show.note].filter(Boolean);
    if (!parts.length) return '';
    const comedians = (show.comedians || []).map(c => typeof c === 'string' ? c : (c.name || ''));
    const comediansSet = new Set(comedians.map(n => n.toLowerCase()));
    const triggers = ['show', 'series', 'special', 'live', 'podcast', 'tour', 'recording', 'debate'];
    const triggerRe = new RegExp(`\\b(${triggers.join('|')})\\b`, 'i');
    const candidates = [];
    const isDisclaimer = (t) => /important\s*note|not\s+a\s+regular\s+comedy\s+cellar\s+show/i.test(t);
    const add = (txt, w = 0) => {
      const t = String(txt || '').trim();
      if (!t) return;
      if (comediansSet.has(t.toLowerCase())) return;
      if (isDisclaimer(t)) return; // ignore generic disclaimer text
      candidates.push({ t, w });
    };
    for (const raw of parts) {
      const text = String(raw);
      let m;
      // quoted
      const qre = /["“”'‘’]\s*([^"“”'‘’]+?)\s*["“”'‘’]/g;
      while ((m = qre.exec(text)) !== null) add(m[1], 2);
      // after descriptors
      const are = /(show|series|special|live|podcast|tour|recording|presents|present)[:\---]\s*([A-Za-z0-9'&][^\.;\n\r]+?)(?=[\.;\n\r]|$)/gi;
      while ((m = are.exec(text)) !== null) add(m[2], 3);
      // title case sequences
      const tre = /(^|[\.\---:;\n\r\(\[])\s*([A-Z][\w'&]+(?:\s+[A-Z][\w'&]+){1,6}(?:\s+(?:Show|Series|Live|Special|Podcast|Tour))?)/g;
      while ((m = tre.exec(text)) !== null) add(m[2], 1);
    }
    if (!candidates.length) return '';
    const score = ({ t, w }) => {
      const words = t.split(/\s+/);
      let s = w;
      if (words.length >= 2 && words.length <= 8) s += 2; else if (words.length <= 12) s += 1;
      if (triggerRe.test(t)) s += 2;
      if (isDisclaimer(t)) s -= 5;
      // Boost clean Title Case phrases without trailing generic words like 'show' unless part of title
      const titleCase = words.every(x => /^(?:[A-Z][\w'&]+|in|of|the|and|with|to|for|a|an)$/i.test(x));
      if (titleCase) s += 2;
      const tc = words.filter(x => /^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(x)).length;
      if (tc / Math.max(1, words.length) > 0.6) s += 1;
      return s;
    };
    candidates.sort((a, b) => score(b) - score(a));
    const best = candidates[0];
    return score(best) >= 2 ? best.t : '';
  };

  // Convert time like "10:30 pm" or "7pm" to 24h HH:MM
  const to24h = (t) => {
    if (!t) return '';
    try {
      const m = String(t).trim().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
      if (!m) return '';
      let h = parseInt(m[1], 10);
      const min = m[2] ? m[2] : '00';
      const ap = m[3].toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      return `${String(h).padStart(2, '0')}:${min.padStart(2, '0')}`;
    } catch (_) {
      return '';
    }
  };

  // Within the same displayDate, treat 00:00–05:59 as 24:00–29:59 so late shows sort last
  const sortKeyTime = (t) => {
    const hhmm = to24h(t);
    if (!hhmm) return '9999';
    if (hhmm < '06:00') {
      const h = parseInt(hhmm.slice(0, 2), 10) + 24;
      return `${String(h).padStart(2, '0')}${hhmm.slice(3)}`;
    }
    return hhmm.replace(':', '');
  };

  // Robust URL fixer for client-side sanitization
  const fixUrlClient = (url) => {
    if (!url) return '';
    let fixed = url.trim();
    // Aggressive protocol cleanup
    fixed = fixed.replace(/^(?:(?:https?|ftp):\/\/|https?:\/\/|https?\/\/)+/i, 'https://');
    // Fix missing protocol
    if (!/^https?:\/\//i.test(fixed) && /^www\./i.test(fixed)) {
      fixed = 'https://' + fixed;
    }
    // Typo fixes
    fixed = fixed.replace(/instegram\.com/gi, 'instagram.com')
      .replace(/twtter\.com/gi, 'twitter.com')
      .replace(/yotube\.com/gi, 'youtube.com');

    // Basic URL object attempt
    try {
      const u = new URL(fixed);
      if (u.protocol === 'http:') u.protocol = 'https:';
      return u.href;
    } catch (e) { return fixed; }
  };

  const render = () => {
    if (allShows && allShows.length) {
      errorEl.hidden = true;
    }
    const q = searchInput.value.trim().toLowerCase();
    const loc = locationSelect.value;
    const date = dateSelect.value;
    const dataSource = dataSourceSelect ? dataSourceSelect.value : 'all';

    const filtered = allShows.filter(s => {
      const hasComedians = Array.isArray(s.comedians) && s.comedians.length > 0;
      const matchDataSource = dataSource === 'all' ||
        (dataSource === 'confirmed' && hasComedians) ||
        (dataSource === 'available' && !hasComedians);
      if (!matchDataSource) return false;

      if (date && (s.displayDate || s.date) !== date) return false;

      if (loc && loc !== 'all') {
        const vk = venueKey(s.venue);
        const lk = venueKey(s.location);
        const ck = venueKey(s.cityCode);
        if (vk !== loc && lk !== loc && ck !== loc) return false;
      }

      if (q) {
        const derived = detectShowTitle(s);
        const hay = [
          s.venue,
          s.location,
          s.city, s.cityCode,
          s.showTitle, s.title, s.showDescription, s.note, derived,
          ...(Array.isArray(s.comedians) ? s.comedians.map(c => c.name || c) : [])
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (showFavoritesOnly && favoriteComedians.size > 0) {
        const comedians = Array.isArray(s.comedians) ? s.comedians : [];
        const hasFavorite = comedians.some(c => {
          const name = (typeof c === 'string' ? c : c.name || '').toLowerCase().trim();
          return favoriteComedians.has(name);
        });
        if (!hasFavorite) return false;
      }

      return true;
    });

    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<li class="empty">No shows match your filters.</li>';
      return;
    }

    const showAllDates = !date;

    filtered
      .sort((a, b) => {
        const ad = (a.displayDate || a.date || '').localeCompare(b.displayDate || b.date || '');
        if (ad !== 0) return ad;
        const ta = sortKeyTime(a.time || '');
        const tb = sortKeyTime(b.time || '');
        if (ta !== tb) return ta.localeCompare(tb);
        // Tiebreakers for deterministic order
        const va = friendlyVenueLabel(venueKey(a.venue), a.venue || '');
        const vb = friendlyVenueLabel(venueKey(b.venue), b.venue || '');
        const vc = va.localeCompare(vb);
        if (vc !== 0) return vc;
        return (detectShowTitle(a) || '').localeCompare(detectShowTitle(b) || '');
      })
      .forEach(show => {
        // Insert a visible date divider when browsing all dates
        const ds = show.displayDate || show.date || '';
        if (showAllDates) {
          if (!render._lastDate || render._lastDate !== ds) {
            const divider = document.createElement('li');
            divider.className = 'date-break';
            const d = safeParseYMD(ds);
            if (d) {
              const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
              const mo = d.toLocaleDateString(undefined, { month: 'short' });
              const dy = d.getDate();
              divider.innerHTML = `<div class="date-divider"><span class="wd">${wd}</span><span class="md">${mo} ${dy}</span></div>`;
            } else {
              divider.innerHTML = `<div class="date-divider"><span class="md">${ds}</span></div>`;
            }
            listEl.appendChild(divider);
            render._lastDate = ds;
          }
        }
        const li = document.createElement('li');
        li.className = 'show';
        const sid = makeShowId(show);
        if (sid) li.id = `show-${sid}`;
        const comedians = (show.comedians || []).map(c => typeof c === 'string' ? c : (c.name || 'Unknown')).join(', ');
        let price = '';
        const rawPrice =
          show.coverPrice !== undefined && show.coverPrice !== null && show.coverPrice !== ''
            ? show.coverPrice
            : show.cover;
        if (rawPrice !== undefined && rawPrice !== null && rawPrice !== '') {
          const num =
            typeof rawPrice === 'number'
              ? rawPrice
              : parseFloat(String(rawPrice).replace(/[^0-9.]/g, ''));
          if (!Number.isNaN(num)) {
            price = `$${Math.round(num)}`;
          }
        }
        const sold = show.soldout ? '<span class="badge sold-out" title="Sold out">Sold out</span>' : '';
        // Venue display with Mint/VU override
        let displayVenue = (show.location && String(show.location).trim())
          ? show.location
          : friendlyVenueLabel(venueKey(show.venue), show.venue || '');
        // If API indicates Mint or roomId 2, standardize to Village Underground
        if (show.mint === true || show.roomId === 2 || /village underground/i.test(String(displayVenue))) {
          displayVenue = 'Village Underground';
        }
        const mintBadge = show.mint ? '<span class="badge mint" title="Streaming on Mint Comedy">Mint</span>' : '';
        const almostBadge = show.almostSoldOut ? '<span class="badge almost" title="This show is almost sold out">Almost sold out</span>' : '';
        const availableBadge = (!show.soldout && !show.almostSoldOut) ? '<span class="badge available" title="Seats available">Available</span>' : '';
        // New Year's Eve badge for Dec 31 shows
        const isNYE = ds.endsWith('-12-31');
        const nyeBadge = isNYE ? '<span class="badge nye" title="New Year\'s Eve Show">New Year\'s Eve</span>' : '';
        // Holiday show badge - use isHoliday flag from API (detected from description field)
        const isHoliday = show.isHoliday === true;
        const holidayBadge = isHoliday ? '<span class="badge holiday" title="Holiday Show">Holiday Show</span>' : '';
        // Brunch badge for Sunday 1:30pm shows
        const isBrunch = show.showTitle === 'Brunch';
        const brunchBadge = isBrunch ? '<span class="badge brunch" title="Brunch Show">Brunch</span>' : '';
        const eventTitle = detectShowTitle(show);
        const seriesName = detectSeriesName(show);
        const rawNote = (show.showDescription || show.note || '').trim();
        const noteClass = /important\s*note/i.test(rawNote) ? 'show-note important' : 'show-note';
        // Build per-comedian spans with bio tooltips
        // Sort by name length for optimal packing (shorter names together)
        const sortedComedians = (show.comedians || []).slice().sort((a, b) => {
          const nameA = typeof a === 'string' ? a : (a.name || '');
          const nameB = typeof b === 'string' ? b : (b.name || '');
          return nameA.length - nameB.length;
        });
        const comedianFragments = sortedComedians.map(c => {
          if (!c) return null;

          const name = typeof c === 'string' ? c : (c.name || 'Unknown');
          const bio = typeof c === 'string' ? '' : (c.bio || '');
          let website = typeof c === 'string' ? '' : (c.website || '');
          const isPseudo = isPseudonym(name);
          const pseudonymDetails = isPseudo ? getPseudonymDetails(name) : null;

          // Build tooltip text: pseudonym gets real name, otherwise use bio
          let tooltipText = '';
          if (pseudonymDetails) {
            tooltipText = `🌟 Possibly ${pseudonymDetails.realName}`;
            if (bio) {
              tooltipText += `\n\n${bio}`;
            }
          } else if (bio) {
            tooltipText = bio;
          }

          const pseudoClass = isPseudo ? ' celebrity-pseudonym' : '';
          const isFav = isFavorite(name);
          const favClass = isFav ? ' favorited' : '';

          const wrapper = document.createElement('span');
          wrapper.className = `comedian-wrapper${favClass}`;

          const favStar = document.createElement('button');
          favStar.className = `fav-star${favClass}`;
          favStar.dataset.comedian = name;
          favStar.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
          favStar.title = isFav ? 'Remove from favorites' : 'Add to favorites';
          favStar.textContent = '★';
          wrapper.appendChild(favStar);

          if (website) {
            const link = document.createElement('a');
            link.href = website;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = `comedian${pseudoClass}`;
            if (tooltipText) {
              link.dataset.bio = tooltipText;
              link.setAttribute('aria-label', tooltipText);
            }
            link.textContent = name;
            wrapper.appendChild(link);
          } else {
            const span = document.createElement('span');
            span.className = `comedian${pseudoClass}`;
            if (tooltipText) {
              span.dataset.bio = tooltipText;
              span.setAttribute('aria-label', tooltipText);
            }
            span.textContent = name;
            wrapper.appendChild(span);
          }

          return wrapper;
        }).filter(Boolean);

        const comediansHtml = comedianFragments.map(frag => frag.outerHTML).join(' ');

        const dateLabel = (() => {
          const ds = show.displayDate || show.date;
          if (!ds) return '';
          const d = safeParseYMD(ds);
          if (!d) return '';
          const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
          const mo = (d.getMonth() + 1);
          const dy = d.getDate();
          return `${wd} ${mo}/${dy}`;
        })();

        const extUrl = show.forwardUrl || show.website || show.externalUrl || show.url || '';
        const timePeriod = getTimePeriod(show.time);
        const timePeriodBadge = timePeriod ? `<div class="time-period ${timePeriod.class}">${timePeriod.label}</div>` : '';

        li.innerHTML = `
          <div class="show-time"><div class="t"></div></div>
          <div class="show-main"></div>
          <div class="show-ctas">
            <div class="primary-ctas"></div>
            <div class="secondary-ctas"></div>
          </div>`;

        const timeDiv = li.querySelector('.show-time .t');
        if (timeDiv) timeDiv.textContent = show.time || '';

        if (dateLabel || timePeriodBadge || sold || availableBadge || almostBadge) {
          const timeDivContainer = li.querySelector('.show-time');
          if (timeDivContainer) {
            const frag = document.createDocumentFragment();
            if (dateLabel) {
              const dDiv = document.createElement('div');
              dDiv.className = 'd';
              dDiv.textContent = dateLabel;
              frag.appendChild(dDiv);
            }
            if (timePeriodBadge) {
              const tempDiv = document.createElement('div');
              tempDiv.innerHTML = timePeriodBadge;
              frag.appendChild(tempDiv.firstChild);
            }
            if (sold) {
              const tempDiv = document.createElement('div');
              tempDiv.innerHTML = sold;
              frag.appendChild(tempDiv.firstChild);
            }
            if (availableBadge) {
              const tempDiv = document.createElement('div');
              tempDiv.innerHTML = availableBadge;
              frag.appendChild(tempDiv.firstChild);
            }
            if (almostBadge) {
              const tempDiv = document.createElement('div');
              tempDiv.innerHTML = almostBadge;
              frag.appendChild(tempDiv.firstChild);
            }
            timeDivContainer.appendChild(frag);
          }
        }

        const showMain = li.querySelector('.show-main');

        const venueDiv = document.createElement('div');
        venueDiv.className = 'show-venue';
        const venueText = document.createTextNode(displayVenue);
        venueDiv.appendChild(venueText);
        if (mintBadge) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = mintBadge;
          venueDiv.appendChild(tempDiv.firstChild);
        }
        if (nyeBadge) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = nyeBadge;
          venueDiv.appendChild(tempDiv.firstChild);
        }
        if (holidayBadge) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = holidayBadge;
          venueDiv.appendChild(tempDiv.firstChild);
        }
        if (brunchBadge) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = brunchBadge;
          venueDiv.appendChild(tempDiv.firstChild);
        }
        showMain.appendChild(venueDiv);

        if (eventTitle && !isBrunch) {
          const titleDiv = document.createElement('div');
          titleDiv.className = 'show-title';
          titleDiv.textContent = eventTitle;
          showMain.appendChild(titleDiv);
        }

        if (seriesName) {
          const seriesDiv = document.createElement('div');
          seriesDiv.className = 'show-series';
          seriesDiv.textContent = seriesName;
          showMain.appendChild(seriesDiv);
        }

        if (rawNote) {
          const noteDiv = document.createElement('div');
          noteDiv.className = noteClass;
          noteDiv.textContent = rawNote;
          showMain.appendChild(noteDiv);
        }

        if (comediansHtml) {
          const comediansDiv = document.createElement('div');
          comediansDiv.className = 'show-comedians';
          comediansDiv.innerHTML = comediansHtml;
          showMain.appendChild(comediansDiv);
        } else if (!eventTitle && !seriesName && !isNYE && !isHoliday && !isBrunch) {
          const comediansDiv = document.createElement('div');
          comediansDiv.className = 'show-comedians no-lineup';
          comediansDiv.innerHTML = '<em>no comedians listed yet</em>';
          showMain.appendChild(comediansDiv);
        }

        const primaryCtas = li.querySelector('.show-ctas .primary-ctas');
        if (price) {
          const priceSpan = document.createElement('span');
          priceSpan.className = 'price';
          priceSpan.setAttribute('aria-label', 'Cover price');
          priceSpan.textContent = price;
          primaryCtas.appendChild(priceSpan);
        }
        if (show.reservationUrl) {
          const reserveBtn = document.createElement('a');
          reserveBtn.className = 'btn';
          reserveBtn.href = show.reservationUrl;
          reserveBtn.target = '_blank';
          reserveBtn.rel = 'noopener noreferrer';
          reserveBtn.textContent = 'Reserve';
          primaryCtas.appendChild(reserveBtn);
        }

        if (extUrl) {
          const secondaryCtas = li.querySelector('.show-ctas .secondary-ctas');
          const websiteBtn = document.createElement('a');
          websiteBtn.className = 'btn btn-secondary';
          websiteBtn.href = extUrl;
          websiteBtn.target = '_blank';
          websiteBtn.rel = 'noopener noreferrer';
          websiteBtn.textContent = 'Website';
          secondaryCtas.appendChild(websiteBtn);
        }

        listEl.appendChild(li);
      });

    // If an autocomplete target is pending, scroll and highlight
    if (pendingScrollToShowId) {
      const targetId = pendingScrollToShowId;
      pendingScrollToShowId = null;
      requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        const mainElScroll = document.querySelector('main');
        if (el && mainElScroll) {
          try {
            // Main is now the scroll container - calculate relative to main
            const mainRect = mainElScroll.getBoundingClientRect();
            const rect = el.getBoundingClientRect();
            const relativeY = rect.top - mainRect.top + mainElScroll.scrollTop - 8;
            mainElScroll.scrollTo({ top: Math.max(0, relativeY), behavior: 'smooth' });
          } catch (error) {
            console.error('Failed to scroll to show:', error);
          }
          el.classList.add('flash-highlight');
          setTimeout(() => el.classList.remove('flash-highlight'), 1600);
        }
      });
    }
  };

  listEl.addEventListener('click', (e) => {
    const star = e.target.closest('.fav-star');
    if (star) {
      e.preventDefault();
      e.stopPropagation();
      const comedianName = star.dataset.comedian;
      if (comedianName) {
        toggleFavorite(comedianName);
      }
    }
  });

  const populateLocations = async (shows) => {
    try {
      // Prefer backend-provided locations if available
      const res = await fetch('/api/locations');
      if (res.ok) {
        const locs = await res.json(); // expected shape: { macdougal: 'Comedy Cellar (MacDougal St)', ... }
        const entries = Object.entries(locs)
          .map(([k, v]) => [venueKey(k), v])
          .sort((a, b) => a[1].localeCompare(b[1]));
        const options = ['<option value="all">All locations</option>']
          .concat(entries.map(([k, v]) => `<option value="${k}">${v}</option>`));
        locationSelect.innerHTML = options.join('');
        return;
      }
    } catch (_) { /* fall back to deriving from shows */ }

    // Extract unique locations from shows (using location field only to avoid duplicates)
    const locationMap = new Map();
    shows.forEach(show => {
      if (show.location && show.location.trim()) {
        // Normalize location to base venue (remove room specifiers)
        let baseLocation = show.location.trim();

        // Group room variations under main venue
        if (baseLocation.includes('Fat Black Pussycat')) {
          baseLocation = 'Fat Black Pussycat';
        } else if (baseLocation.includes('Comedy Cellar (MacDougal St)') || baseLocation.includes('MacDougal')) {
          baseLocation = 'Comedy Cellar (MacDougal St)';
        } else if (baseLocation.includes('Village Underground')) {
          baseLocation = 'Village Underground';
        }

        const locationKey = venueKey(baseLocation);
        if (locationKey && !locationMap.has(locationKey)) {
          locationMap.set(locationKey, baseLocation);
        }
      }
    });

    const options = ['<option value="all">All locations</option>']
      .concat([...locationMap.entries()]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([key, label]) => `<option value="${key}">${label}</option>`));
    locationSelect.innerHTML = options.join('');
  };

  const populateDates = (shows) => {
    const dataSource = dataSourceSelect ? dataSourceSelect.value : 'all';
    const filteredShows = filterShowsByDataSource(shows, dataSource);

    const set = new Set(filteredShows.map(s => (s.displayDate || s.date)).filter(Boolean));
    availableDates = [...set].sort();
    const opts = ['<option value="">All dates</option>']
      .concat(availableDates.map(d => {
        const dt = safeParseYMD(d);
        if (dt) {
          const wd = dt.toLocaleDateString(undefined, { weekday: 'short' });
          const mo = dt.getMonth() + 1;
          const dy = dt.getDate();
          const label = `${wd} ${mo}/${dy}`; // e.g., Mon 9/22
          return `<option value="${d}">${label}</option>`;
        }
        return `<option value="${d}">${d}</option>`;
      }));
    dateSelect.innerHTML = opts.join('');

    // Default to All dates (no auto-select)
    if (!dateSelect.value) dateSelect.value = '';
  };

  const fetchWithTimeout = (url, opts = {}, ms = 7000) => {
    const c = new AbortController();
    const t = setTimeout(() => c.abort('timeout'), ms);
    return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(t));
  };

  // Initialize autocomplete if available
  try {
    if (typeof AutoComplete !== 'undefined' && searchInput) {
      autoComplete = new AutoComplete(searchInput, (suggestion) => {
        // When a comedian is selected, clear filters to show all their shows
        try {
          // Clear date and location filters to show all shows for this comedian
          if (dateSelect) {
            dateSelect.value = '';
          }
          if (locationSelect) {
            locationSelect.value = 'all';
          }
          // The search input already contains the comedian name from selectSuggestion
          // Just need to trigger render to apply the search
        } catch (error) {
          console.error('Failed to clear date/location filters:', error);
        }
        // Render immediately to show all shows for this comedian
        try { render(); } catch (error) {
          console.error('Failed to render shows:', error);
        }
      }, {
        minLength: 2,
        maxSuggestions: 8,
        debounceDelay: 150
      });
    }
  } catch (_) {
    // Non-fatal if autocomplete is unavailable
  }

  // Load celebrity pseudonyms database
  const loadPseudonyms = async () => {
    try {
      const res = await fetch('./celebrity-pseudonyms.json');
      if (res.ok) {
        celebrityPseudonyms = await res.json();
      }
    } catch (e) {
      // Non-fatal - pseudonyms are optional enhancement
    }
  };

  // Check if a comedian name matches a known pseudonym pattern
  const isPseudonym = (name) => {
    if (!name || !celebrityPseudonyms.patterns) return false;
    const normalized = String(name).trim();
    return celebrityPseudonyms.patterns.some(pattern =>
      normalized.toLowerCase().includes(pattern.toLowerCase())
    );
  };

  // Get the real name for a pseudonym
  const getRealName = (pseudonymName) => {
    if (!pseudonymName || !celebrityPseudonyms.pseudonyms) return null;
    const normalized = String(pseudonymName).trim().toLowerCase();
    const match = celebrityPseudonyms.pseudonyms.find(p =>
      normalized.includes(p.name.toLowerCase())
    );
    return match ? match.realName : null;
  };

  // Get full pseudonym details
  const getPseudonymDetails = (pseudonymName) => {
    if (!pseudonymName || !celebrityPseudonyms.pseudonyms) return null;
    const normalized = String(pseudonymName).trim().toLowerCase();
    return celebrityPseudonyms.pseudonyms.find(p =>
      normalized.includes(p.name.toLowerCase())
    ) || null;
  };

  const load = async () => {
    try {
      errorEl.hidden = true;
      showSkeleton();

      // Load pseudonyms in parallel with lineup data
      loadPseudonyms(); // Fire and forget

      // Fetch shows; prefer live API if configured, but fall back to static JSON
      let data;
      let res;
      const usingAPI = /\/api\/lineup$/.test(LINEUP_URL);
      try {
        res = await fetchWithTimeout(LINEUP_URL, { cache: 'no-cache' }, 15000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      } catch (apiErr) {
        if (usingAPI) {
          // Fallback to static file hosted with the site
          try {
            const fallback = isGitHubPages ? './lineup.json' : '/lineup.json';
            const fres = await fetchWithTimeout(fallback, { cache: 'no-cache' }, 7000);
            if (!fres.ok) throw new Error(`fallback HTTP ${fres.status}`);
            data = await fres.json();
          } catch (fallbackErr) {
            throw apiErr; // bubble original API error if fallback also fails
          }
        } else {
          throw apiErr;
        }
      }
      allShows = data.shows || [];
      lastUpdatedTimestamp = data.lastUpdated;
      updateLastUpdatedDisplay();
      await populateLocations(allShows);
      populateDates(allShows);
      render();
      hideSkeleton();
      // Provide shows to autocomplete
      try { if (autoComplete) autoComplete.updateShows(allShows); } catch { }
    } catch (e) {
      hideSkeleton();
      errorEl.hidden = false;
      errorEl.querySelector('.msg').textContent = `Failed to load lineup: ${e.message}`;
    }
  };

  // Wire events
  [dateSelect, locationSelect].forEach(el => el.addEventListener('change', render));
  searchInput.addEventListener('input', debounce(render, 150));

  // Tonight button - quick filter to today's shows
  if (tonightBtn) {
    tonightBtn.addEventListener('click', () => {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const todayStr = `${yyyy}-${mm}-${dd}`;

      // Check if today is in the available dates
      if (dateSelect) {
        const options = Array.from(dateSelect.options).map(opt => opt.value);
        if (options.includes(todayStr)) {
          dateSelect.value = todayStr;
          tonightBtn.classList.add('active');
          render();
        } else {
          // Show subtle feedback that there are no shows tonight
          tonightBtn.classList.add('no-shows');
          setTimeout(() => tonightBtn.classList.remove('no-shows'), 1500);
        }
      }
    });

    // Remove active state when date changes to something else
    dateSelect.addEventListener('change', () => {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const todayStr = `${yyyy}-${mm}-${dd}`;
      if (dateSelect.value !== todayStr) {
        tonightBtn.classList.remove('active');
      }
    });
  }

  if (favoritesBtn) {
    favoritesBtn.addEventListener('click', () => {
      showFavoritesOnly = !showFavoritesOnly;
      favoritesBtn.classList.toggle('active', showFavoritesOnly);
      favoritesBtn.setAttribute('aria-pressed', showFavoritesOnly);
      render();
    });
  }

  if (dataSourceSelect) {
    // When data source changes, update date dropdown, calendar, and re-render
    dataSourceSelect.addEventListener('change', () => {
      populateDates(allShows);
      // Clear date selection if current date is not in filtered list
      if (dateSelect.value && !availableDates.includes(dateSelect.value)) {
        dateSelect.value = '';
      }
      // Update calendar if it's visible
      if (!calendarPopup.classList.contains('hidden')) {
        updateAvailableShowDates();
        buildCalendar(currentCalendarMonth, currentCalendarYear);
      }
      render();
    });

    // Set default to 'all' on page load
    if (!dataSourceSelect.value) {
      dataSourceSelect.value = 'all';
    }

    // Calendar functionality
    const calendarToggle = document.getElementById('calendar-toggle');
    const calendarPopup = document.getElementById('calendar-popup');
    const calendarBackdrop = document.getElementById('calendar-backdrop');
    const calendarGrid = document.getElementById('calendar-grid');
    const calendarMonthYear = document.getElementById('calendar-month-year');
    const calendarPrevMonth = document.getElementById('calendar-prev-month');
    const calendarNextMonth = document.getElementById('calendar-next-month');

    let currentCalendarMonth = new Date().getMonth();
    let currentCalendarYear = new Date().getFullYear();
    let availableShowDates = new Set();
    let minShowMonth = null; // { month, year }
    let maxShowMonth = null; // { month, year }

    // Close calendar popup helper
    const closeCalendar = () => {
      calendarPopup.classList.add('hidden');
      calendarBackdrop.classList.add('hidden');
      document.body.classList.remove('calendar-open');
    };

    // Build calendar grid for a given month/year
    const buildCalendar = (month, year) => {
      const firstDay = new Date(year, month, 1);
      const lastDay = new Date(year, month + 1, 0);
      const daysInMonth = lastDay.getDate();
      const startDayOfWeek = firstDay.getDay(); // 0 = Sunday
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      calendarMonthYear.textContent = firstDay.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

      // Update navigation button states
      if (minShowMonth && maxShowMonth) {
        const isAtMin = year === minShowMonth.year && month === minShowMonth.month;
        const isAtMax = year === maxShowMonth.year && month === maxShowMonth.month;
        calendarPrevMonth.disabled = isAtMin;
        calendarNextMonth.disabled = isAtMax;
      }

      // Clear grid
      calendarGrid.innerHTML = '';

      // Add day labels
      const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      dayLabels.forEach(label => {
        const dayLabel = document.createElement('div');
        dayLabel.className = 'calendar-day-label';
        dayLabel.textContent = label;
        calendarGrid.appendChild(dayLabel);
      });

      // Add empty cells for days before month starts
      for (let i = 0; i < startDayOfWeek; i++) {
        const emptyDay = document.createElement('div');
        emptyDay.className = 'calendar-day empty';
        calendarGrid.appendChild(emptyDay);
      }

      // Add days of the month
      for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month, day);
        date.setHours(0, 0, 0, 0);
        const dateStr = date.toISOString().split('T')[0]; // YYYY-MM-DD format

        const dayEl = document.createElement('div');
        dayEl.className = 'calendar-day';
        dayEl.textContent = day;
        dayEl.dataset.date = dateStr;

        // Check if this date has shows based on current filter
        const hasShows = availableShowDates.has(dateStr);
        if (!hasShows) {
          dayEl.classList.add('disabled');
        }

        // Highlight today
        if (date.getTime() === today.getTime()) {
          dayEl.classList.add('today');
        }

        // Highlight selected date
        if (dateSelect.value === dateStr) {
          dayEl.classList.add('selected');
        }

        // Click handler
        if (hasShows) {
          dayEl.addEventListener('click', () => {
            dateSelect.value = dateStr;
            closeCalendar();
            render();
          });
        }

        calendarGrid.appendChild(dayEl);
      }

      // Fill remaining cells to always have 6 rows (42 day cells total)
      const totalDayCells = startDayOfWeek + daysInMonth;
      const cellsNeeded = 42 - totalDayCells;
      for (let i = 0; i < cellsNeeded; i++) {
        const emptyDay = document.createElement('div');
        emptyDay.className = 'calendar-day empty';
        calendarGrid.appendChild(emptyDay);
      }
    };

    // Update available show dates based on current filter
    const updateAvailableShowDates = () => {
      const dataSource = dataSourceSelect ? dataSourceSelect.value : 'all';
      const filteredShows = filterShowsByDataSource(allShows, dataSource);

      const parsedDates = filteredShows.map(s => {
        const dateStr = s.date || s.displayDate;
        if (!dateStr) return null;
        try {
          const d = safeParseYMD(dateStr);
          return d ? d.toISOString().split('T')[0] : null;
        } catch {
          return null;
        }
      }).filter(Boolean);

      availableShowDates = new Set(parsedDates);

      // Calculate min and max months with shows
      if (parsedDates.length > 0) {
        const sortedDates = [...parsedDates].sort();
        const minDate = safeParseYMD(sortedDates[0]);
        const maxDate = safeParseYMD(sortedDates[sortedDates.length - 1]);

        if (minDate && maxDate) {
          minShowMonth = { month: minDate.getMonth(), year: minDate.getFullYear() };
          maxShowMonth = { month: maxDate.getMonth(), year: maxDate.getFullYear() };
        }
      } else {
        minShowMonth = null;
        maxShowMonth = null;
      }
    };

    // Toggle calendar visibility
    calendarToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = calendarPopup.classList.contains('hidden');
      if (isHidden) {
        updateAvailableShowDates();

        // Start with current selected date or today
        if (dateSelect.value) {
          const selectedDate = safeParseYMD(dateSelect.value);
          if (selectedDate) {
            currentCalendarMonth = selectedDate.getMonth();
            currentCalendarYear = selectedDate.getFullYear();
          }
        }

        buildCalendar(currentCalendarMonth, currentCalendarYear);
        calendarPopup.classList.remove('hidden');
        calendarBackdrop.classList.remove('hidden');
        document.body.classList.add('calendar-open'); // Add blur to lineup
      } else {
        closeCalendar();
      }
    });

    // Navigate months - handle both click and touch
    const handlePrevMonth = (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Don't navigate before min month
      if (minShowMonth && currentCalendarYear === minShowMonth.year && currentCalendarMonth === minShowMonth.month) {
        return;
      }
      currentCalendarMonth--;
      if (currentCalendarMonth < 0) {
        currentCalendarMonth = 11;
        currentCalendarYear--;
      }
      buildCalendar(currentCalendarMonth, currentCalendarYear);
    };

    const handleNextMonth = (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Don't navigate past max month
      if (maxShowMonth && currentCalendarYear === maxShowMonth.year && currentCalendarMonth === maxShowMonth.month) {
        return;
      }
      currentCalendarMonth++;
      if (currentCalendarMonth > 11) {
        currentCalendarMonth = 0;
        currentCalendarYear++;
      }
      buildCalendar(currentCalendarMonth, currentCalendarYear);
    };

    // Desktop click handlers
    calendarPrevMonth.addEventListener('click', handlePrevMonth);
    calendarNextMonth.addEventListener('click', handleNextMonth);

    // Mobile touch handlers - need to handle touchstart to prevent synthetic click events
    const preventSyntheticClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    calendarPrevMonth.addEventListener('touchstart', preventSyntheticClick, { passive: false });
    calendarPrevMonth.addEventListener('touchend', handlePrevMonth, { passive: false });
    calendarNextMonth.addEventListener('touchstart', preventSyntheticClick, { passive: false });
    calendarNextMonth.addEventListener('touchend', handleNextMonth, { passive: false });

    // Close calendar when clicking outside or on backdrop
    document.addEventListener('click', (e) => {
      if (!calendarPopup.contains(e.target) && e.target !== calendarToggle) {
        closeCalendar();
      }
    });

    calendarBackdrop.addEventListener('click', closeCalendar);
  }

  // Pull-to-refresh for mobile
  const pullRefreshEl = document.getElementById('pull-refresh');
  if (pullRefreshEl && mainEl && 'ontouchstart' in window) {
    let startY = 0;
    let pulling = false;
    let refreshing = false;
    const threshold = 80;

    const canPull = () => window.scrollY <= 0;

    // Helper for haptic feedback
    const triggerHaptic = () => {
      if (navigator.vibrate) navigator.vibrate(10);
    };

    mainEl.addEventListener('touchstart', (e) => {
      if (canPull() && !refreshing) {
        startY = e.touches[0].clientY;
        pulling = true;
      }
    }, { passive: true });

    mainEl.addEventListener('touchmove', (e) => {
      if (!pulling || refreshing) return;
      const currentY = e.touches[0].clientY;
      const pullDistance = Math.max(0, currentY - startY);

      if (pullDistance > 0 && canPull()) {
        const progress = Math.min(pullDistance / threshold, 1);
        const translateY = Math.min(pullDistance * 0.5, 60);
        pullRefreshEl.style.transform = `translateY(${translateY}px)`;
        pullRefreshEl.classList.toggle('visible', progress > 0.2);

        const text = pullRefreshEl.querySelector('.pull-refresh-text');
        if (text) {
          text.textContent = progress >= 1 ? 'Release to refresh' : 'Pull to refresh';
        }

        // Haptic feedback when threshold reached
        if (progress >= 1 && !pullRefreshEl.classList.contains('ready')) {
          pullRefreshEl.classList.add('ready');
          triggerHaptic();
        } else if (progress < 1) {
          pullRefreshEl.classList.remove('ready');
        }
      }
    }, { passive: true });

    const resetPull = () => {
      pulling = false;
      pullRefreshEl.style.transform = '';
      pullRefreshEl.classList.remove('visible');
      pullRefreshEl.classList.remove('ready');
    };

    mainEl.addEventListener('touchend', async (e) => {
      if (!pulling || refreshing) return;
      const endY = e.changedTouches[0].clientY;
      const pullDistance = endY - startY;

      if (pullDistance >= threshold && canPull()) {
        refreshing = true;
        pullRefreshEl.classList.add('refreshing', 'visible');
        pullRefreshEl.style.transform = 'translateY(60px)';

        try {
          await load();
        } finally {
          refreshing = false;
          pullRefreshEl.classList.remove('refreshing');
          resetPull();
        }
      } else {
        resetPull();
      }
    }, { passive: true });

    mainEl.addEventListener('touchcancel', resetPull, { passive: true });
  }

  load();

  // Update the "Last updated" timestamp every 30 seconds
  setInterval(updateLastUpdatedDisplay, 30000);

  // Recompute after fonts load (to handle late font metric changes)
  try {
    if (document.fonts && document.fonts.ready) {
      // The ResizeObserver will catch this automatically if dimensions change
    }
  } catch (error) {
    console.error('Failed to check font readiness:', error);
  }

  // Arc/Chromium BFCache handling: on pageshow from cache, re-render UI
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      try { populateDates(allShows); } catch { }
      try { render(); } catch { }
    }
  });

  // Simple tooltip for comedian bios (hover/tap)
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip hidden';
  document.body.appendChild(tooltip);
  let tooltipVisible = false;
  let currentComedian = null;
  let isTouch = false;

  // Detect if this is a touch device
  const isTouchDevice = () => {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  };

  const showTip = (text, x, y, websiteUrl = null, comedianName = null) => {
    // Clear tooltip content
    tooltip.innerHTML = '';

    // Add text content safely (replace newlines with br, escape HTML)
    const textDiv = document.createElement('div');
    text.split('\n').forEach((line, index) => {
      if (index > 0) {
        textDiv.appendChild(document.createElement('br'));
      }
      textDiv.appendChild(document.createTextNode(line));
    });
    tooltip.appendChild(textDiv);

    // Add buttons row (favorite + website)
    const hasFavorite = comedianName && isTouchDevice();
    const hasWebsite = websiteUrl;

    if (hasFavorite || hasWebsite) {
      const isFav = comedianName ? isFavorite(comedianName) : false;

      const btnRow = document.createElement('div');
      btnRow.className = 'tooltip-btn-row';

      if (hasWebsite) {
        const websiteBtn = document.createElement('a');
        websiteBtn.href = websiteUrl;
        websiteBtn.target = '_blank';
        websiteBtn.rel = 'noopener noreferrer';
        websiteBtn.className = 'tooltip-btn';
        websiteBtn.textContent = 'Visit Website';
        btnRow.appendChild(websiteBtn);
      }
      if (hasFavorite) {
        const favBtn = document.createElement('button');
        favBtn.className = `tooltip-fav-btn${isFav ? ' favorited' : ''}`;
        favBtn.dataset.comedian = comedianName;
        favBtn.textContent = isFav ? '★ Favorited' : '☆ Favorite';
        btnRow.appendChild(favBtn);
      }
      tooltip.appendChild(btnRow);
    }
    tooltip.classList.remove('hidden');
    // Position after text content paints to get offsetWidth
    requestAnimationFrame(() => {
      const pad = 12;
      const edgeMargin = 16;
      let left = x + pad;
      // Push tooltip away from right edge with more breathing room
      if (left + tooltip.offsetWidth + edgeMargin > window.innerWidth) {
        left = window.innerWidth - tooltip.offsetWidth - edgeMargin;
      }
      tooltip.style.left = Math.max(edgeMargin, left) + 'px';
      tooltip.style.top = Math.max(edgeMargin, y + pad) + 'px';
    });
    tooltipVisible = true;
  };
  const hideTip = () => {
    tooltip.classList.add('hidden');
    tooltipVisible = false;
    currentComedian = null;
  };

  // Handle clicks/taps on tooltip buttons (both click and touchend for mobile)
  const handleTooltipButtonInteraction = (e) => {
    const favBtn = e.target.closest('.tooltip-fav-btn');
    const websiteBtn = e.target.closest('.tooltip-btn');

    if (favBtn) {
      e.preventDefault();
      e.stopPropagation();
      const comedianName = favBtn.dataset.comedian;
      if (comedianName) {
        // Toggle favorite directly without calling render() to keep tooltip open
        const normalized = comedianName.toLowerCase().trim();
        if (favoriteComedians.has(normalized)) {
          favoriteComedians.delete(normalized);
        } else {
          favoriteComedians.add(normalized);
        }
        saveFavorites();

        const isFav = favoriteComedians.has(normalized);
        favBtn.textContent = isFav ? '★ Favorited' : '☆ Favorite';
        favBtn.classList.toggle('favorited', isFav);
        // Also update the main list star if visible
        document.querySelectorAll(`.fav-star[data-comedian="${comedianName}"]`).forEach(star => {
          star.classList.toggle('favorited', isFav);
        });
      }
    } else if (websiteBtn && websiteBtn.href) {
      // On touch devices, programmatically open the link since native click may be blocked
      e.preventDefault();
      e.stopPropagation();
      window.open(websiteBtn.href, '_blank', 'noopener,noreferrer');
      hideTip();
    }
  };

  tooltip.addEventListener('click', handleTooltipButtonInteraction);
  tooltip.addEventListener('touchend', handleTooltipButtonInteraction);

  // Handle touch events to prevent mouse events from interfering
  // Handle touch events
  document.addEventListener('touchstart', (e) => {
    isTouch = true;

    // Check if tapping inside the tooltip
    if (tooltipVisible && tooltip.contains(e.target)) {
      // Allow the event to proceed (e.g. clicking the link inside)
      return;
    }

    // Check if tapping inside the calendar popup - don't interfere
    const calendarPopup = document.getElementById('calendar-popup');
    if (calendarPopup && calendarPopup.contains(e.target)) {
      return;
    }

    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      // If it's a link, prevent navigation on first tap
      if (el.tagName === 'A') {
        e.preventDefault();
      }

      if (currentComedian === el && tooltipVisible) {
        hideTip();
      } else {
        currentComedian = el;
        const rect = el.getBoundingClientRect();
        // Pass website URL to showTip if available
        showTip(el.dataset.bio, rect.left + rect.width / 2, rect.top, el.dataset.website, el.textContent.trim());
      }
    } else if (tooltipVisible) {
      hideTip();
    }
  }, { passive: false }); // passive: false needed for preventDefault

  // Handle mouse events (works alongside touch logic for hybrid devices)
  document.addEventListener('mouseover', (e) => {
    // console.log('mouseover', e.target); // Debug log (disabled)
    // Removed isTouch check to ensure mouse always works even if touch was recently detected elsewhere
    const el = e.target.closest('.comedian');
    if (el) {
      // Debug info to verify bio presence
      // console.log('Hovered comedian:', el.textContent, 'Bio:', el.dataset.bio);
    }
    if (el && el.dataset.bio) {
      currentComedian = el;
      showTip(el.dataset.bio, e.clientX, e.clientY, el.dataset.website, el.textContent.trim());
    } else if (tooltipVisible) {
      hideTip();
    }
  });

  document.addEventListener('mousemove', (e) => {
    if (!tooltipVisible) return;
    tooltip.style.left = (e.clientX + 8) + 'px';
    tooltip.style.top = (e.clientY + 8) + 'px';
  });

  // Fallback click handler for non-touch devices or if touch events aren't working
  document.addEventListener('click', (e) => {
    if (isTouch) return; // Skip on touch devices since we handle touchstart
    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      if (currentComedian === el && tooltipVisible) {
        hideTip();
      } else {
        currentComedian = el;
        showTip(el.dataset.bio, e.clientX || el.getBoundingClientRect().x, e.clientY || el.getBoundingClientRect().y, el.dataset.website, el.textContent.trim());
      }
    } else if (tooltipVisible) {
      hideTip();
    }
  });

  // Reset touch flag after a delay to allow for mixed input
  document.addEventListener('touchend', () => {
    setTimeout(() => { isTouch = false; }, 500);
  });

  // Register/refresh the service worker so app JS and assets update reliably
  if ('serviceWorker' in navigator && !location.hostname.endsWith('github.io')) {
    try {
      navigator.serviceWorker.register('/sw.js').then(reg => {
        // If a waiting SW exists (updated), ask it to activate immediately
        if (reg.waiting) {
          reg.waiting.postMessage({ action: 'skipWaiting' });
        }
        // If a new SW takes control, reload once to get fresh assets
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloaded) return;
          reloaded = true;
          window.location.reload();
        });
      }).catch(() => { });
    } catch { }
  }

  // Scroll-to-top button functionality
  const scrollToTopBtn = document.getElementById('scroll-to-top');
  if (scrollToTopBtn) {
    // Detect scroll amount from whichever container is actually scrolling
    const getScrollY = () => {
      // Check both window scroll and main scroll
      const windowScroll = window.scrollY || window.pageYOffset || 0;
      const mainScroll = mainEl ? mainEl.scrollTop : 0;
      return Math.max(windowScroll, mainScroll);
    };

    // Toggle button visibility based on scroll position
    const toggleScrollBtn = debounce(() => {
      const scrollY = getScrollY();
      if (scrollY > 300) {
        scrollToTopBtn.classList.remove('hidden');
        scrollToTopBtn.classList.add('visible');
      } else {
        scrollToTopBtn.classList.remove('visible');
        setTimeout(() => {
          if (!scrollToTopBtn.classList.contains('visible')) {
            scrollToTopBtn.classList.add('hidden');
          }
        }, 300);
      }
    }, 100);

    // Listen to both possible scroll containers
    window.addEventListener('scroll', toggleScrollBtn, { passive: true });
    if (mainEl) {
      mainEl.addEventListener('scroll', toggleScrollBtn, { passive: true });
    }

    // Scroll to top - scroll both containers to be safe
    scrollToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (mainEl) {
        mainEl.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }
});

