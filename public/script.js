import {
  debounce,
  detectSeriesName,
  detectShowTitle,
  filterShowsByDataSource,
  fixUrlClient,
  formatLastUpdated,
  friendlyVenueLabel,
  hasLineupInfo,
  icsEscape,
  makeShowId,
  sortKeyTime,
  stripTimePrefix,
  to24h,
  venueKey
} from './modules/show-utils.mjs';
import {
  formatDateLabel,
  safeParseYMD,
  todayYMD,
  tomorrowYMD,
  toLocalYMD,
  weekendYMDs
} from './modules/date-utils.mjs';
import {
  fetchWithTimeout,
  getLineupUrl,
  registerServiceWorker
} from './modules/browser-services.mjs';

document.addEventListener('DOMContentLoaded', () => {
  const headerEl = document.querySelector('header');
  const mainEl = document.querySelector('main');
  const dateFilterBtn = document.getElementById('filter-date-btn');
  const locationSelect = document.getElementById('filter-location');
  const dataSourceSelect = document.getElementById('filter-data-source');
  const searchInput = document.getElementById('filter-search');
  const chipTonight = document.getElementById('chip-tonight');
  const chipTomorrow = document.getElementById('chip-tomorrow');
  const chipWeekend = document.getElementById('chip-weekend');
  const showCountEl = document.getElementById('show-count');
  const scheduleHeadingEl = document.getElementById('schedule-heading');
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
  // Drop junk entries (empty strings, non-strings) that may linger in storage
  let favoriteComedians = new Set(
    (JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]') || [])
      .filter(n => typeof n === 'string' && n.trim())
      .map(n => n.toLowerCase().trim())
  );
  let showFavoritesOnly = false;
  let favRevision = 0; // bumped on every change so cached filter results invalidate

  const saveFavorites = () => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favoriteComedians]));
    favRevision++;
    updateFavCountBadge();
    syncPushFavorites(); // keep server copy current while push-subscribed
  };

  // Small count badge on the header favorites button
  const updateFavCountBadge = () => {
    if (!favoritesBtn) return;
    let badge = favoritesBtn.querySelector('.fav-count');
    if (favoriteComedians.size > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'fav-count';
        favoritesBtn.appendChild(badge);
      }
      badge.textContent = favoriteComedians.size;
    } else if (badge) {
      badge.remove();
    }
  };
  updateFavCountBadge();

  // Title-case a stored (lowercased) favorite name for display
  const displayFavName = (name) => String(name).replace(/\b\w/g, ch => ch.toUpperCase());

  // Popover for managing the favorites list
  let favManagerEl = null;
  const closeFavManager = () => {
    if (favManagerEl) {
      favManagerEl.remove();
      favManagerEl = null;
    }
  };

  const openFavManager = (anchorEl) => {
    closeFavManager();
    favManagerEl = document.createElement('div');
    favManagerEl.className = 'fav-manager';
    favManagerEl.setAttribute('role', 'dialog');
    favManagerEl.setAttribute('aria-label', 'Manage favorite comedians');

    const title = document.createElement('div');
    title.className = 'fav-manager-title';
    title.textContent = 'Favorite comedians';
    favManagerEl.appendChild(title);

    const list = document.createElement('ul');
    list.className = 'fav-manager-list';
    [...favoriteComedians].sort().forEach(name => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = displayFavName(name);
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'fav-manager-remove';
      rm.setAttribute('aria-label', `Remove ${displayFavName(name)} from favorites`);
      rm.textContent = '✕';
      rm.addEventListener('click', () => {
        favoriteComedians.delete(name);
        saveFavorites();
        li.remove();
        if (!favoriteComedians.size) closeFavManager();
        render();
      });
      li.append(span, rm);
      list.appendChild(li);
    });
    favManagerEl.appendChild(list);

    if (pushSupported()) {
      const pushRow = document.createElement('button');
      pushRow.type = 'button';
      pushRow.className = 'fav-manager-push push-toggle';
      pushRow.textContent = pushToggleLabel();
      pushRow.title = 'Get a notification when a favorite is added to a lineup';
      pushRow.addEventListener('click', () => handlePushToggle(pushRow));
      favManagerEl.appendChild(pushRow);
    }

    document.body.appendChild(favManagerEl);

    // Position under the anchor, clamped to the viewport
    try {
      const rect = anchorEl.getBoundingClientRect();
      const width = Math.min(280, window.innerWidth - 24);
      let left = Math.min(rect.left, window.innerWidth - width - 12);
      favManagerEl.style.left = `${Math.max(12, left)}px`;
      favManagerEl.style.top = `${rect.bottom + 8}px`;
      favManagerEl.style.width = `${width}px`;
    } catch { /* default CSS position */ }

    // Close on outside click
    setTimeout(() => {
      const onDoc = (e) => {
        if (favManagerEl && !favManagerEl.contains(e.target)) {
          closeFavManager();
          document.removeEventListener('click', onDoc);
        }
      };
      document.addEventListener('click', onDoc);
    }, 0);
  };

  // Transient toast for user feedback on async actions
  let toastTimer = null;
  const showToast = (msg) => {
    let toast = document.getElementById('app-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'app-toast';
      toast.className = 'app-toast';
      toast.setAttribute('role', 'status');
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3500);
  };

  // --- Web Push notifications for favorites ---
  const PUSH_FLAG_KEY = 'comedy-cellar-push-enabled';
  // github.io serves the static fallback without a service worker, so no push there
  const pushSupported = () =>
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window &&
    !location.hostname.endsWith('github.io');

  const urlBase64ToUint8Array = (base64String) => {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  };

  const getPushSubscription = async () => {
    if (!pushSupported()) return null;
    try {
      const reg = await navigator.serviceWorker.ready;
      return await reg.pushManager.getSubscription();
    } catch {
      return null;
    }
  };

  const postPushSubscription = async (sub) => {
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), favorites: [...favoriteComedians] })
    });
  };

  const subscribePush = async () => {
    const keyRes = await fetch('/api/push/public-key');
    if (!keyRes.ok) throw new Error('Push not available on this server');
    const { publicKey } = await keyRes.json();
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
    await postPushSubscription(sub);
    localStorage.setItem(PUSH_FLAG_KEY, '1');
  };

  const unsubscribePush = async () => {
    const sub = await getPushSubscription();
    if (sub) {
      try {
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint })
        });
      } catch { /* best effort */ }
      await sub.unsubscribe();
    }
    localStorage.removeItem(PUSH_FLAG_KEY);
  };

  // Keep the server's copy of the favorites list in sync while subscribed
  const syncPushFavorites = debounce(async () => {
    if (localStorage.getItem(PUSH_FLAG_KEY) !== '1') return;
    const sub = await getPushSubscription();
    if (!sub) return;
    try { await postPushSubscription(sub); } catch { /* retried on next change */ }
  }, 2000);

  const pushToggleLabel = () =>
    localStorage.getItem(PUSH_FLAG_KEY) === '1' ? '🔔 Notifications on' : '🔔 Notify me';

  // Sync every push-toggle surface: header bell + any text toggles in the
  // favorites banner/manager
  const pushBtn = document.getElementById('push-btn');
  const updatePushUI = () => {
    const on = localStorage.getItem(PUSH_FLAG_KEY) === '1';
    if (pushBtn) {
      pushBtn.hidden = !pushSupported();
      pushBtn.classList.toggle('active', on);
      pushBtn.setAttribute('aria-pressed', String(on));
      const label = on
        ? 'Lineup notifications on — click to disable'
        : 'Notify me when favorites are added to a lineup';
      pushBtn.title = label;
      pushBtn.setAttribute('aria-label', label);
    }
    document.querySelectorAll('.push-toggle').forEach(b => {
      b.textContent = pushToggleLabel();
    });
  };

  const handlePushToggle = async (btn) => {
    if (!pushSupported()) return;
    btn.disabled = true;
    try {
      if (localStorage.getItem(PUSH_FLAG_KEY) === '1') {
        await unsubscribePush();
        showToast('Lineup notifications turned off');
      } else if (Notification.permission === 'denied') {
        showToast('Notifications are blocked for this site — enable them in your browser settings');
      } else {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          await subscribePush();
          showToast(favoriteComedians.size
            ? 'You’ll be notified when a favorite is added to a lineup'
            : 'Notifications on — star some comedians to get lineup alerts');
        } else {
          showToast('Notification permission was not granted');
        }
      }
    } catch (e) {
      console.error('Push toggle failed:', e);
      showToast('Could not enable notifications — the server may not support push yet');
    }
    btn.disabled = false;
    updatePushUI();
  };

  if (pushBtn) {
    pushBtn.addEventListener('click', () => handlePushToggle(pushBtn));
  }
  updatePushUI();

  // Banner: favorites performing within the next 7 days
  const FAV_BANNER_DISMISS_KEY = 'comedy-cellar-fav-banner-dismissed';
  const updateFavBanner = () => {
    let banner = document.getElementById('fav-banner');
    if (!banner) {
      if (!listEl || !listEl.parentNode) return;
      banner = document.createElement('div');
      banner.id = 'fav-banner';
      banner.className = 'fav-banner';
      banner.hidden = true;
      listEl.parentNode.insertBefore(banner, listEl);
    }
    if (!favoriteComedians.size) {
      banner.hidden = true;
      return;
    }

    const appendManageBtn = () => {
      const manageBtn = document.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'fav-banner-btn';
      manageBtn.textContent = 'Manage';
      manageBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openFavManager(manageBtn);
      });
      banner.appendChild(manageBtn);
    };

    const appendBellBtn = () => {
      if (!pushSupported()) return;
      const bellBtn = document.createElement('button');
      bellBtn.type = 'button';
      bellBtn.className = 'fav-banner-btn push-toggle';
      bellBtn.textContent = pushToggleLabel();
      bellBtn.title = 'Get a notification when a favorite is added to a lineup';
      bellBtn.addEventListener('click', () => handlePushToggle(bellBtn));
      banner.appendChild(bellBtn);
    };

    // While the favorites filter is active, the banner becomes a management
    // strip — the always-available path to viewing/removing favorites
    if (showFavoritesOnly) {
      banner.innerHTML = '';
      const text = document.createElement('span');
      text.className = 'fav-banner-text';
      const n = favoriteComedians.size;
      text.textContent = `★ Filtering by your ${n} favorite${n === 1 ? '' : 's'}`;
      banner.appendChild(text);
      appendManageBtn();
      appendBellBtn();
      banner.hidden = false;
      return;
    }

    if (sessionStorage.getItem(FAV_BANNER_DISMISS_KEY) === '1') {
      banner.hidden = true;
      return;
    }

    const start = todayYMD();
    const endD = new Date();
    endD.setDate(endD.getDate() + 6);
    const end = toLocalYMD(endD);
    const names = new Set();
    for (const s of allShows) {
      const ds = s.displayDate || s.date || '';
      if (ds < start || ds > end) continue;
      for (const c of (s.comedians || [])) {
        const raw = typeof c === 'string' ? c : (c.name || '');
        if (raw && favoriteComedians.has(raw.toLowerCase().trim())) names.add(raw);
      }
    }
    if (!names.size) {
      banner.hidden = true;
      return;
    }

    banner.innerHTML = '';
    const text = document.createElement('span');
    text.className = 'fav-banner-text';
    text.textContent = `★ ${names.size} of your favorites perform this week`;
    banner.appendChild(text);

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'fav-banner-btn';
    viewBtn.textContent = 'View';
    viewBtn.addEventListener('click', () => {
      showFavoritesOnly = true;
      if (favoritesBtn) {
        favoritesBtn.classList.add('active');
        favoritesBtn.setAttribute('aria-pressed', 'true');
      }
      render();
    });
    banner.appendChild(viewBtn);

    appendManageBtn();
    appendBellBtn();

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'fav-banner-dismiss';
    dismissBtn.setAttribute('aria-label', 'Dismiss');
    dismissBtn.textContent = '✕';
    dismissBtn.addEventListener('click', () => {
      sessionStorage.setItem(FAV_BANNER_DISMISS_KEY, '1');
      banner.hidden = true;
    });
    banner.appendChild(dismissBtn);

    banner.hidden = false;
  };

  // Theme logic
  const THEME_KEY = 'comedy-cellar-theme';

  const applyTheme = (isDark) => {
    document.body.classList.toggle('dark-mode', isDark);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = isDark ? '#20373D' : '#D9E3E7';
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
      headerControls.setAttribute('aria-hidden', String(isCollapsed));
      headerControls.inert = isCollapsed;
      filterToggle.classList.toggle('active', !isCollapsed);
      filterToggle.setAttribute('aria-expanded', String(!isCollapsed));
    }
  };

  // Keep the full utility bar visible on larger screens, while preserving a
  // compact first view on phones. A user's explicit choice wins thereafter.
  const storedFilterState = localStorage.getItem(FILTER_COLLAPSED_KEY);
  const defaultFilterCollapsed = window.matchMedia('(max-width: 640px)').matches;
  const isFilterCollapsed = storedFilterState === null ? defaultFilterCollapsed : storedFilterState === 'true';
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

  const API_BASE = window.__API_BASE__ || '';
  const isGitHubPages = location.hostname.endsWith('github.io');
  const LINEUP_URL = getLineupUrl({ apiBase: API_BASE, hostname: location.hostname });

  let allShows = [];
  let autoComplete = null;
  let availableDates = [];
  // Date filter state: a single YYYY-MM-DD, or a Set of dates (This Weekend), or neither (all dates)
  let selectedDate = '';
  let weekendDates = null;
  // Dates whose "lineup TBA" group the user has expanded
  const expandedTBADates = new Set();
  // Date just expanded — render() widens the page window so its rows are visible
  let pendingRevealDate = null;
  let celebrityPseudonyms = { patterns: [] }; // Celebrity pseudonym database
  let lastUpdatedTimestamp = null; // Store the actual timestamp for dynamic updates

  // Pagination state for infinite scroll
  let paginationState = {
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: true,
    isLoading: false,
    lastRenderedPage: 0,
    structuralDirty: false, // set when items shift (e.g. TBA expand) to force a full repaint
    currentFilter: { date: '', location: '' }
  };
  let visibleShows = []; // Shows currently rendered
  const SHOWS_PER_PAGE = 20;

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

  const updateDateButtonLabel = () => {
    if (!dateFilterBtn) return;
    let label = 'All dates';
    if (weekendDates) label = 'This Weekend';
    else if (selectedDate) label = formatDateLabel(selectedDate);
    dateFilterBtn.textContent = label;
    dateFilterBtn.classList.toggle('active', !!(selectedDate || weekendDates));
  };

  const updateChipStates = () => {
    if (chipTonight) {
      chipTonight.classList.toggle('active', !weekendDates && selectedDate === todayYMD());
      chipTonight.disabled = !availableDates.includes(todayYMD());
    }
    if (chipTomorrow) {
      chipTomorrow.classList.toggle('active', !weekendDates && selectedDate === tomorrowYMD());
      chipTomorrow.disabled = !availableDates.includes(tomorrowYMD());
    }
    if (chipWeekend) {
      chipWeekend.classList.toggle('active', !!weekendDates);
      const wknd = weekendYMDs();
      chipWeekend.disabled = !availableDates.some(d => wknd.has(d));
    }
  };

  // Central setter for the date filter (single date, weekend set, or all dates)
  const setDateFilter = (date, weekend = null) => {
    selectedDate = date || '';
    weekendDates = weekend;
    updateDateButtonLabel();
    updateChipStates();
    render();
  };

  const clearAllFilters = () => {
    selectedDate = '';
    weekendDates = null;
    if (locationSelect) locationSelect.value = 'all';
    if (dataSourceSelect) dataSourceSelect.value = 'confirmed';
    if (searchInput) searchInput.value = '';
    showFavoritesOnly = false;
    if (favoritesBtn) {
      favoritesBtn.classList.remove('active');
      favoritesBtn.setAttribute('aria-pressed', 'false');
    }
    populateDates(allShows);
    updateDateButtonLabel();
    render();
  };

  // --- Shareable URL state ---
  const syncUrl = () => {
    try {
      const p = new URLSearchParams();
      if (weekendDates) p.set('date', 'weekend');
      else if (selectedDate) p.set('date', selectedDate);
      if (locationSelect && locationSelect.value && locationSelect.value !== 'all') p.set('loc', locationSelect.value);
      const src = dataSourceSelect ? dataSourceSelect.value : 'confirmed';
      if (src && src !== 'confirmed') p.set('src', src);
      const q = searchInput ? searchInput.value.trim() : '';
      if (q) p.set('q', q);
      if (showFavoritesOnly) p.set('fav', '1');
      const qs = p.toString();
      const url = qs ? `${location.pathname}?${qs}` : location.pathname;
      if (url !== `${location.pathname}${location.search}`) {
        history.replaceState(null, '', url);
      }
    } catch { /* URL state is best-effort */ }
  };

  const applyParamsFromUrl = () => {
    try {
      const p = new URLSearchParams(location.search);
      const d = p.get('date') || '';
      if (d === 'weekend') {
        weekendDates = weekendYMDs();
        selectedDate = '';
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        selectedDate = d;
        weekendDates = null;
      } else {
        selectedDate = '';
        weekendDates = null;
      }
      const loc = p.get('loc');
      if (locationSelect) {
        locationSelect.value = loc || 'all';
        if (locationSelect.selectedIndex === -1) locationSelect.value = 'all';
      }
      const src = p.get('src');
      if (dataSourceSelect) {
        dataSourceSelect.value = (src === 'all' || src === 'available') ? src : 'confirmed';
      }
      if (searchInput) searchInput.value = p.get('q') || '';
      showFavoritesOnly = p.get('fav') === '1';
      if (favoritesBtn) {
        favoritesBtn.classList.toggle('active', showFavoritesOnly);
        favoritesBtn.setAttribute('aria-pressed', String(showFavoritesOnly));
      }
      updateDateButtonLabel();
      updateChipStates();
    } catch { /* URL state is best-effort */ }
  };

  const downloadShowICS = (show, displayVenue, eventTitle) => {
    try {
      const ds = show.displayDate || show.date;
      const t24 = to24h(show.time || '');
      if (!ds || !t24) return;
      const [y, mo, d] = ds.split('-').map(Number);
      const [hh, mm] = t24.split(':').map(Number);
      // Show times are NY wall-clock; emit them with TZID so calendars place them correctly
      const start = new Date(y, mo - 1, d, hh, mm);
      const end = new Date(start.getTime() + 90 * 60000); // default 90-minute show
      const fmt = (dt) =>
        `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}${String(dt.getDate()).padStart(2, '0')}` +
        `T${String(dt.getHours()).padStart(2, '0')}${String(dt.getMinutes()).padStart(2, '0')}00`;
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

      const dv = String(displayVenue || '');
      let address = '';
      if (/macdougal|comedy cellar/i.test(dv)) address = '117 MacDougal St, New York, NY 10012';
      else if (/village underground|fat black/i.test(dv)) address = '130 W 3rd St, New York, NY 10012';
      const location = address ? `${dv}, ${address}` : dv;

      const summary = eventTitle ? `${eventTitle} — Comedy Cellar` : `Comedy Cellar — ${dv}`;
      const comedians = (show.comedians || [])
        .map(c => typeof c === 'string' ? c : (c.name || ''))
        .filter(Boolean)
        .join(', ');
      const descParts = [];
      if (comedians) descParts.push(`Lineup: ${comedians}`);
      if (show.reservationUrl) descParts.push(`Reserve: ${show.reservationUrl}`);

      const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Comedy Cellar Lineup//EN',
        'BEGIN:VEVENT',
        `UID:${show.timestamp || makeShowId(show) || Date.now()}@ccscraper`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=America/New_York:${fmt(start)}`,
        `DTEND;TZID=America/New_York:${fmt(end)}`,
        `SUMMARY:${icsEscape(summary)}`,
        descParts.length ? `DESCRIPTION:${icsEscape(descParts.join('\n'))}` : '',
        `LOCATION:${icsEscape(location)}`,
        show.reservationUrl ? `URL:${show.reservationUrl}` : '',
        'END:VEVENT',
        'END:VCALENDAR'
      ].filter(Boolean);

      const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `comedy-cellar-${ds}-${t24.replace(':', '')}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      console.error('Failed to build calendar file:', e);
    }
  };

  // Cache for filtered/sorted shows to avoid recomputation on pagination
  let cachedSortedShows = null;
  let cachedFilterKey = null;

  // Optimization #3: Pre-create badge template elements for efficient cloning
  const createBadgeTemplate = (text, className, title) => {
    const span = document.createElement('span');
    span.className = `badge ${className}`;
    span.title = title;
    span.textContent = text;
    return span;
  };

  const badgeTemplates = {
    mint: createBadgeTemplate('Mint', 'mint', 'Streaming on Mint Comedy'),
    soldOut: createBadgeTemplate('Sold out', 'sold-out', 'Sold out'),
    almost: createBadgeTemplate('Almost sold out', 'almost', 'This show is almost sold out'),
    nye: createBadgeTemplate('New Year\'s Eve', 'nye', 'New Year\'s Eve Show'),
    holiday: createBadgeTemplate('Holiday Show', 'holiday', 'Holiday Show'),
    brunch: createBadgeTemplate('Brunch', 'brunch', 'Brunch Show')
  };

  // Helper to clone a badge template
  const cloneBadge = (key) => badgeTemplates[key] ? badgeTemplates[key].cloneNode(true) : null;

  // Return New York wall-clock parts so "Next up" is correct for the venue,
  // regardless of the viewer's local timezone.
  function newYorkNowParts(now = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(now);
      const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
      return {
        date: `${values.year}-${values.month}-${values.day}`,
        time: `${values.hour}:${values.minute}`
      };
    } catch (_) {
      return {
        date: toLocalYMD(now),
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      };
    }
  }

  function showChronologyKey(show) {
    const showDate = String(show.displayDate || show.date || '');
    const showTime = to24h(show.time || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(showDate) || !showTime) return '';
    const parsedDate = safeParseYMD(showDate);
    if (!parsedDate) return '';
    // The Cellar lists after-midnight performances under the previous evening
    // and sorts them after the 11pm shows, so carry those times into the next day.
    if (showTime < '06:00') parsedDate.setDate(parsedDate.getDate() + 1);
    return `${toLocalYMD(parsedDate)}T${showTime}`;
  }

  function findNextUpShow(shows, activeDate, activeWeekendDates, now = new Date()) {
    const newYorkNow = newYorkNowParts(now);
    if (activeWeekendDates) return null;
    const previousDate = safeParseYMD(newYorkNow.date);
    previousDate.setDate(previousDate.getDate() - 1);
    const previousDateYMD = toLocalYMD(previousDate);
    const isLateNightCarryover = newYorkNow.time < '06:00';
    if (activeDate && activeDate !== newYorkNow.date &&
      !(isLateNightCarryover && activeDate === previousDateYMD)) return null;

    const nowKey = `${newYorkNow.date}T${newYorkNow.time}`;
    const candidates = shows
      .map((show, index) => ({ show, index, key: showChronologyKey(show) }))
      .filter(candidate => candidate.key && candidate.key >= nowKey)
      .sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index);
    return candidates.length ? candidates[0].show : null;
  }

  function classifyVenuePresentation(show, displayVenue) {
    const details = [show.venue, show.location, show.city, show.cityCode, show.roomId, displayVenue]
      .filter(value => value !== undefined && value !== null)
      .join(' ');
    const normalized = venueKey(details);

    if (/villageunderground|cellarvu/.test(normalized) || show.roomId === 2 || show.roomId === '2') {
      return {
        venue: 'village-underground',
        room: 'village-underground',
        theme: 'mineral',
        venueLabel: 'Village Underground',
        roomLabel: 'Main Room'
      };
    }
    if (/fatblackpussycat|fbpc/.test(normalized)) {
      const room = /lounge/.test(normalized) || show.roomId === 'lounge' ? 'fbpc-lounge' : 'fbpc-bar';
      return {
        venue: 'fat-black-pussycat',
        room,
        theme: 'moss',
        venueLabel: 'Fat Black Pussycat',
        roomLabel: room === 'fbpc-lounge' ? 'Lounge' : 'Bar'
      };
    }
    if (/macdougal|macougal|comedycellar/.test(normalized) || show.roomId === 1 || show.roomId === '1') {
      return {
        venue: 'macdougal',
        room: 'macdougal',
        theme: 'apricot',
        venueLabel: 'Comedy Cellar',
        roomLabel: 'Main Room'
      };
    }
    return {
      venue: venueKey(show.venue || displayVenue) || 'other',
      room: 'other',
      theme: 'slate',
      venueLabel: displayVenue,
      roomLabel: ''
    };
  }

  // Show count under the page title (active filters are visible in the
  // filter controls themselves, so no separate chips row)
  const updateResultsBar = (count) => {
    if (showCountEl) showCountEl.textContent = `${count} show${count === 1 ? '' : 's'}`;
    if (!scheduleHeadingEl) return;
    if (selectedDate) {
      const selected = safeParseYMD(selectedDate);
      scheduleHeadingEl.textContent = selected
        ? selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
        : 'Upcoming shows';
    } else if (weekendDates) {
      scheduleHeadingEl.textContent = 'This weekend';
    } else {
      scheduleHeadingEl.textContent = 'Upcoming shows';
    }
  };

  const render = () => {
    hideTip();
    if (allShows && allShows.length) {
      errorEl.hidden = true;
    }
    const q = searchInput.value.trim().toLowerCase();
    const loc = locationSelect.value;
    const date = selectedDate;
    const weekendKey = weekendDates ? [...weekendDates].join(',') : '';
    const dataSource = dataSourceSelect ? dataSourceSelect.value : 'all';

    // Reset pagination when filters change (favRevision matters only when the
    // favorites filter is active — the favorites set is part of the filter then)
    const favKey = showFavoritesOnly ? `fav${favRevision}` : '';
    const currentFilterKey = `${date}-${weekendKey}-${loc}-${q}-${dataSource}-${showFavoritesOnly}-${favKey}`;
    const filtersChanged = paginationState.currentFilterKey !== currentFilterKey;
    if (filtersChanged) {
      paginationState.page = 1;
      paginationState.currentFilterKey = currentFilterKey;
      visibleShows = [];
      cachedSortedShows = null; // Clear cache when filters change
      cachedFilterKey = null;
    }

    // Use cached results if available (for pagination "Load More")
    let sortedShows;
    if (cachedSortedShows && cachedFilterKey === currentFilterKey) {
      sortedShows = cachedSortedShows;
    } else {
      const filtered = allShows.filter(s => {
        const matchDataSource = dataSource === 'all' ||
          (dataSource === 'confirmed' && hasLineupInfo(s)) ||
          (dataSource === 'available' && !hasLineupInfo(s));
        if (!matchDataSource) return false;

        const ds = s.displayDate || s.date;
        if (date && ds !== date) return false;
        if (weekendDates && !weekendDates.has(ds)) return false;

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

      // Optimization #1: Schwartzian transform - precompute sort keys once per item
      // instead of recomputing them repeatedly during O(n log n) comparisons
      const decorated = filtered.map(show => ({
        show,
        dateKey: show.displayDate || show.date || '',
        timeKey: sortKeyTime(show.time || ''),
        venueKey: friendlyVenueLabel(venueKey(show.venue), show.venue || ''),
        titleKey: detectShowTitle(show) || ''
      }));

      decorated.sort((a, b) => {
        const dc = a.dateKey.localeCompare(b.dateKey);
        if (dc !== 0) return dc;
        const tc = a.timeKey.localeCompare(b.timeKey);
        if (tc !== 0) return tc;
        const vc = a.venueKey.localeCompare(b.venueKey);
        if (vc !== 0) return vc;
        return a.titleKey.localeCompare(b.titleKey);
      });

      sortedShows = decorated.map(d => d.show);
      cachedSortedShows = sortedShows;
      cachedFilterKey = currentFilterKey;
    }

    // Update results bar with total + active filter chips
    updateResultsBar(sortedShows.length);
    updateFavBanner();

    // Empty state with an exit
    if (!sortedShows.length) {
      listEl.innerHTML = '';
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.appendChild(document.createTextNode('No shows match your filters. '));
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn btn-clear-filters';
      clearBtn.textContent = 'Clear filters';
      clearBtn.addEventListener('click', clearAllFilters);
      empty.appendChild(clearBtn);
      listEl.appendChild(empty);
      syncUrl();
      return;
    }

    // Build the render item list. When browsing "All shows" across dates, collapse
    // lineup-less shows into one expandable "lineup TBA" row per date.
    const collapseTBA = dataSource === 'all' && !date;
    let renderItems;
    if (collapseTBA) {
      renderItems = [];
      let i = 0;
      while (i < sortedShows.length) {
        const ds = sortedShows[i].displayDate || sortedShows[i].date || '';
        const dateShows = [];
        while (i < sortedShows.length && (sortedShows[i].displayDate || sortedShows[i].date || '') === ds) {
          dateShows.push(sortedShows[i]);
          i++;
        }
        dateShows.filter(hasLineupInfo).forEach(s => renderItems.push({ type: 'show', show: s, date: ds }));
        const tba = dateShows.filter(s => !hasLineupInfo(s));
        if (tba.length) {
          if (expandedTBADates.has(ds)) {
            tba.forEach(s => renderItems.push({ type: 'show', show: s, date: ds }));
            renderItems.push({ type: 'tba-toggle', expanded: true, date: ds, count: tba.length });
          } else {
            renderItems.push({ type: 'tba-toggle', expanded: false, date: ds, count: tba.length });
          }
        }
      }
    } else {
      renderItems = sortedShows.map(s => ({ type: 'show', show: s, date: s.displayDate || s.date || '' }));
    }

    const totalItems = renderItems.length;

    // If a TBA group was just expanded near the end of the rendered window, its
    // revealed rows may now sit past the pagination boundary — widen the window
    // so the user actually sees what they expanded.
    if (pendingRevealDate) {
      let lastIdx = -1;
      for (let i = 0; i < renderItems.length; i++) {
        if (renderItems[i].date === pendingRevealDate) lastIdx = i;
      }
      if (lastIdx >= 0) {
        const neededPage = Math.floor(lastIdx / SHOWS_PER_PAGE) + 1;
        if (neededPage > paginationState.page) paginationState.page = neededPage;
      }
      pendingRevealDate = null;
    }

    const endIdx = paginationState.page * SHOWS_PER_PAGE;

    // Append only when this render is exactly the next page of an unchanged item
    // list. Any other re-render (TBA expand/collapse, favorite toggle, etc.) must
    // repaint everything rendered so far — items may have shifted positions, and
    // re-appending a shifted window would duplicate earlier shows at the bottom.
    const isAppend = paginationState.page > 1 &&
      paginationState.page === paginationState.lastRenderedPage + 1 &&
      !paginationState.structuralDirty;

    if (isAppend) {
      // Remove existing load more button if present
      const existingLoadMore = listEl.querySelector('.load-more-container');
      if (existingLoadMore) existingLoadMore.remove();
    } else {
      listEl.innerHTML = '';
      visibleShows = [];
      render._lastDate = null; // Reset date divider tracking
    }

    const showAllDates = !date;
    const nextUpShow = findNextUpShow(sortedShows, date, weekendDates);

    // Get only the items we need to render (respecting pagination)
    const startIdx = isAppend ? (paginationState.page - 1) * SHOWS_PER_PAGE : 0;
    const newItems = renderItems.slice(startIdx, endIdx);

    // Update pagination state
    paginationState.hasMore = endIdx < totalItems;
    paginationState.lastRenderedPage = paginationState.page;
    paginationState.structuralDirty = false;

    // Optimization #2: Use DocumentFragment for batch DOM insertion
    const fragment = document.createDocumentFragment();

    newItems.forEach(item => {
      // Insert a visible date divider when browsing all dates
      const itemDate = item.date;
      if (showAllDates) {
        if (!render._lastDate || render._lastDate !== itemDate) {
          const divider = document.createElement('li');
          divider.className = 'date-break';
          divider.setAttribute('role', 'presentation');
          const heading = document.createElement('h2');
          heading.className = 'date-divider date-group-heading';
          const d = safeParseYMD(itemDate);
          if (d) {
            const dateTime = document.createElement('time');
            dateTime.dateTime = itemDate;
            dateTime.setAttribute('aria-label', d.toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric'
            }));
            const weekday = document.createElement('span');
            weekday.className = 'wd';
            weekday.textContent = d.toLocaleDateString(undefined, { weekday: 'short' });
            const monthDay = document.createElement('span');
            monthDay.className = 'md';
            monthDay.textContent = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            dateTime.append(weekday, monthDay);
            heading.appendChild(dateTime);
          } else {
            const monthDay = document.createElement('span');
            monthDay.className = 'md';
            monthDay.textContent = itemDate;
            heading.appendChild(monthDay);
          }
          divider.appendChild(heading);
          fragment.appendChild(divider);
          render._lastDate = itemDate;
        }
      }

      // Collapsed/expanded "lineup TBA" group row
      if (item.type === 'tba-toggle') {
        const li = document.createElement('li');
        li.className = 'tba-group';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tba-toggle';
        btn.dataset.date = item.date;
        btn.setAttribute('aria-expanded', String(item.expanded));
        btn.textContent = item.expanded
          ? 'Hide lineup-TBA shows'
          : `+ ${item.count} more show${item.count === 1 ? '' : 's'} · lineup TBA`;
        li.appendChild(btn);
        fragment.appendChild(li);
        return;
      }

      const show = item.show;
      const ds = itemDate;
      const li = document.createElement('li');
      li.className = 'show show-card';
      const sid = makeShowId(show);
      if (sid) li.id = `show-${sid}`;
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
      const hasSoldOut = show.soldout;
      // Venue display with Mint/VU override
      let displayVenue = (show.location && String(show.location).trim())
        ? show.location
        : friendlyVenueLabel(venueKey(show.venue), show.venue || '');
      // If API indicates Mint or roomId 2, standardize to Village Underground
      if (show.mint === true || show.roomId === 2 || /village underground/i.test(String(displayVenue))) {
        displayVenue = 'Village Underground';
      }
      const venuePresentation = classifyVenuePresentation(show, displayVenue);
      li.dataset.venue = venuePresentation.venue;
      li.dataset.room = venuePresentation.room;
      li.dataset.venueTheme = venuePresentation.theme;
      if (ds) li.dataset.date = ds;
      if (show.time) li.dataset.time = show.time;
      if (show === nextUpShow) li.classList.add('next-up');
      const hasMint = show.mint;
      const hasAlmost = show.almostSoldOut;
      // New Year's Eve badge for Dec 31 shows
      const isNYE = ds.endsWith('-12-31');
      // Holiday show badge - API sets isHolidayShow (detected from description/note fields)
      const isHoliday = show.isHolidayShow === true || show.isHoliday === true;
      // Brunch badge for Sunday 1:30pm shows
      const isBrunch = show.showTitle === 'Brunch';
      const eventTitle = detectShowTitle(show);
      const seriesName = detectSeriesName(show);
      const rawNote = stripTimePrefix(show.showDescription || show.note || '');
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
          link.dataset.website = website;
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
            span.setAttribute('tabindex', '0'); // keyboard access to the bio tooltip
          }
          span.textContent = name;
          wrapper.appendChild(span);
        }

        return wrapper;
      }).filter(Boolean);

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

      const timeDivContainer = document.createElement('div');
      timeDivContainer.className = 'show-time';
      const timeDiv = document.createElement(ds && to24h(show.time || '') ? 'time' : 'div');
      timeDiv.className = 't';
      timeDiv.textContent = show.time || '';
      if (timeDiv.tagName === 'TIME') timeDiv.dateTime = `${ds}T${to24h(show.time || '')}`;
      timeDivContainer.appendChild(timeDiv);

      if (show === nextUpShow) {
        const nextUpBadge = document.createElement('span');
        nextUpBadge.className = 'next-up-badge';
        nextUpBadge.textContent = 'Next up';
        timeDivContainer.appendChild(nextUpBadge);
      }

      const showMain = document.createElement('div');
      showMain.className = 'show-main';
      const showCtas = document.createElement('div');
      showCtas.className = 'show-ctas';
      const primaryCtas = document.createElement('div');
      primaryCtas.className = 'primary-ctas';
      const secondaryCtas = document.createElement('div');
      secondaryCtas.className = 'secondary-ctas';
      showCtas.append(primaryCtas, secondaryCtas);
      li.append(timeDivContainer, showMain, showCtas);

      if (dateLabel || hasSoldOut || hasAlmost) {
        const frag = document.createDocumentFragment();
        if (dateLabel) {
          const dDiv = document.createElement('div');
          dDiv.className = 'd';
          dDiv.textContent = dateLabel;
          frag.appendChild(dDiv);
        }
        // Use cloneBadge for efficient badge insertion
        if (hasSoldOut) frag.appendChild(cloneBadge('soldOut'));
        if (hasAlmost) frag.appendChild(cloneBadge('almost'));
        timeDivContainer.appendChild(frag);
      }

      const venueRow = document.createElement('div');
      venueRow.className = 'show-venue-row';
      const venueDiv = document.createElement('div');
      venueDiv.className = 'show-venue';
      venueDiv.title = displayVenue;
      const venueText = document.createTextNode(venuePresentation.venueLabel);
      venueDiv.appendChild(venueText);
      // Use cloneBadge for efficient badge insertion
      if (hasMint) venueDiv.appendChild(cloneBadge('mint'));
      if (isNYE) venueDiv.appendChild(cloneBadge('nye'));
      if (isHoliday) venueDiv.appendChild(cloneBadge('holiday'));
      if (isBrunch) venueDiv.appendChild(cloneBadge('brunch'));
      venueRow.appendChild(venueDiv);
      if (venuePresentation.roomLabel) {
        const roomBadge = document.createElement('span');
        roomBadge.className = 'room-badge';
        roomBadge.dataset.room = venuePresentation.room;
        roomBadge.textContent = venuePresentation.roomLabel;
        venueRow.appendChild(roomBadge);
      }
      showMain.appendChild(venueRow);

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

      if (comedianFragments.length) {
        const comediansDiv = document.createElement('div');
        comediansDiv.className = 'show-comedians';
        comedianFragments.forEach(fragment => comediansDiv.appendChild(fragment));
        showMain.appendChild(comediansDiv);
      } else if (!eventTitle && !seriesName && !isNYE && !isHoliday && !isBrunch) {
        const comediansDiv = document.createElement('div');
        comediansDiv.className = 'show-comedians no-lineup';
        const emptyLineup = document.createElement('em');
        emptyLineup.textContent = 'no comedians listed yet';
        comediansDiv.appendChild(emptyLineup);
        showMain.appendChild(comediansDiv);
      }

      if (price) {
        const priceSpan = document.createElement('span');
        priceSpan.className = 'price';
        priceSpan.setAttribute('aria-label', 'Cover price');
        priceSpan.textContent = price;
        primaryCtas.appendChild(priceSpan);
      }
      // Scarcity hint: only when seats are genuinely running low (API provides available/max)
      const seatsLeft = Number.isFinite(show.available) ? show.available : null;
      const seatsScarce = !show.soldout && seatsLeft !== null && seatsLeft > 0 &&
        (seatsLeft <= 25 || (Number.isFinite(show.max) && show.max > 0 && seatsLeft / show.max <= 0.2));
      if (seatsScarce) {
        const seatsSpan = document.createElement('span');
        seatsSpan.className = 'seats-left';
        seatsSpan.textContent = seatsLeft === 1 ? '1 seat left' : `${seatsLeft} seats left`;
        primaryCtas.appendChild(seatsSpan);
      }
      if (show.reservationUrl) {
        const reserveBtn = document.createElement('a');
        reserveBtn.className = 'btn';
        reserveBtn.href = show.reservationUrl;
        reserveBtn.target = '_blank';
        reserveBtn.rel = 'noopener noreferrer';
        reserveBtn.textContent = 'Reserve';
        reserveBtn.setAttribute('aria-label', `Reserve at ${displayVenue} for ${show.time || 'this show'}`);
        primaryCtas.appendChild(reserveBtn);
      }

      if (extUrl) {
        const websiteBtn = document.createElement('a');
        websiteBtn.className = 'btn btn-secondary';
        websiteBtn.href = extUrl;
        websiteBtn.target = '_blank';
        websiteBtn.rel = 'noopener noreferrer';
        websiteBtn.textContent = 'Website';
        secondaryCtas.appendChild(websiteBtn);
      }
      // Add-to-calendar (.ics) download
      if (ds && to24h(show.time || '')) {
        const calBtn = document.createElement('button');
        calBtn.type = 'button';
        calBtn.className = 'btn btn-secondary btn-ics';
        calBtn.title = 'Add to calendar';
        calBtn.setAttribute('aria-label', 'Add this show to your calendar');
        calBtn.textContent = '+ Cal';
        calBtn.addEventListener('click', () => downloadShowICS(show, displayVenue, eventTitle));
        secondaryCtas.appendChild(calBtn);
      }

      fragment.appendChild(li);
    });

    // Single DOM append for all show cards (reduces reflows from N to 1)
    listEl.appendChild(fragment);

    // Add "Load More" button if there are more items
    if (paginationState.hasMore && totalItems > SHOWS_PER_PAGE) {
      const loadMoreContainer = document.createElement('li');
      loadMoreContainer.className = 'load-more-container';
      loadMoreContainer.style.cssText = 'grid-column: 1 / -1; text-align: center; padding: 2rem 0;';

      const loadMoreBtn = document.createElement('button');
      loadMoreBtn.className = 'btn load-more-btn';
      loadMoreBtn.textContent = `Load More Shows (${totalItems - endIdx} remaining)`;
      loadMoreBtn.style.cssText = 'min-width: 200px; padding: 0.75rem 1.5rem; font-size: 1rem;';

      loadMoreBtn.addEventListener('click', () => {
        paginationState.page++;
        render();
      });

      loadMoreContainer.appendChild(loadMoreBtn);
      listEl.appendChild(loadMoreContainer);
    }

    // Update visible shows tracking
    visibleShows = renderItems.slice(0, endIdx).filter(it => it.type === 'show').map(it => it.show);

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

    // Setup observation for infinite scroll load more button
    watchLoadMore();

    // Reflect current filters in the URL (shareable links)
    syncUrl();
  };

  // Setup infinite scroll with IntersectionObserver
  let infiniteScrollObserver = null;

  const setupInfiniteScroll = () => {
    // Create intersection observer for auto-loading more shows
    infiniteScrollObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting && paginationState.hasMore && !paginationState.isLoading) {
          // Auto-load more when load button scrolls into view
          paginationState.page++;
          render();
        }
      });
    }, {
      root: document.querySelector('main'), // Use main as scroll container
      rootMargin: '200px', // Start loading 200px before reaching bottom
      threshold: 0
    });
  };

  // Watch for load more button after render
  const watchLoadMore = () => {
    if (!infiniteScrollObserver) return;
    const loadMoreBtn = listEl.querySelector('.load-more-btn');
    if (loadMoreBtn) {
      infiniteScrollObserver.observe(loadMoreBtn);
    }
  };

  // Initialize infinite scroll
  setupInfiniteScroll();

  listEl.addEventListener('click', (e) => {
    const star = e.target.closest('.fav-star');
    if (star) {
      e.preventDefault();
      e.stopPropagation();
      const comedianName = star.dataset.comedian;
      if (comedianName) {
        toggleFavorite(comedianName);
      }
      return;
    }

    // Expand/collapse a "lineup TBA" group
    const tbaBtn = e.target.closest('.tba-toggle');
    if (tbaBtn) {
      const d = tbaBtn.dataset.date;
      if (d) {
        if (expandedTBADates.has(d)) {
          expandedTBADates.delete(d);
        } else {
          expandedTBADates.add(d);
          pendingRevealDate = d;
        }
        // Items shift positions either way; force a full repaint of rendered pages
        paginationState.structuralDirty = true;
        render();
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

    // Drop a selected date that's no longer available under the current source filter
    if (selectedDate && !availableDates.includes(selectedDate)) {
      selectedDate = '';
      updateDateButtonLabel();
    }
    updateChipStates();
  };

  // Initialize autocomplete if available
  try {
    if (typeof AutoComplete !== 'undefined' && searchInput) {
      autoComplete = new AutoComplete(searchInput, (suggestion) => {
        // When a comedian is selected, clear filters to show all their shows
        try {
          // Clear date and location filters to show all shows for this comedian
          selectedDate = '';
          weekendDates = null;
          updateDateButtonLabel();
          updateChipStates();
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
        debounceDelay: 150,
        showClearButton: true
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
      // Apply any shared-link filters once controls have their options
      applyParamsFromUrl();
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
  if (locationSelect) locationSelect.addEventListener('change', render);
  searchInput.addEventListener('input', debounce(render, 150));

  // Quick date chips: clicking an active chip toggles back to all dates
  if (chipTonight) {
    chipTonight.addEventListener('click', () => {
      const t = todayYMD();
      setDateFilter(selectedDate === t && !weekendDates ? '' : t);
    });
  }
  if (chipTomorrow) {
    chipTomorrow.addEventListener('click', () => {
      const t = tomorrowYMD();
      setDateFilter(selectedDate === t && !weekendDates ? '' : t);
    });
  }
  if (chipWeekend) {
    chipWeekend.addEventListener('click', () => {
      setDateFilter('', weekendDates ? null : weekendYMDs());
    });
  }

  // Back/forward navigation restores filter state from the URL
  window.addEventListener('popstate', () => {
    applyParamsFromUrl();
    populateDates(allShows);
    render();
  });

  if (favoritesBtn) {
    favoritesBtn.setAttribute('aria-pressed', 'false');
    favoritesBtn.addEventListener('click', () => {
      showFavoritesOnly = !showFavoritesOnly;
      favoritesBtn.classList.toggle('active', showFavoritesOnly);
      favoritesBtn.setAttribute('aria-pressed', String(showFavoritesOnly));
      render();
    });
  }

  if (dataSourceSelect) {
    // When data source changes, update available dates, calendar, and re-render
    // (populateDates also clears a selected date that's no longer available)
    dataSourceSelect.addEventListener('change', () => {
      populateDates(allShows);
      // Update calendar if it's visible
      if (!calendarPopup.classList.contains('hidden')) {
        updateAvailableShowDates();
        buildCalendar(currentCalendarMonth, currentCalendarYear);
      }
      render();
    });

    // Default to confirmed lineups on page load
    if (!dataSourceSelect.value) {
      dataSourceSelect.value = 'confirmed';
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
        const dateStr = toLocalYMD(date); // YYYY-MM-DD format

        const dayEl = document.createElement('button');
        dayEl.type = 'button';
        dayEl.className = 'calendar-day';
        dayEl.textContent = day;
        dayEl.dataset.date = dateStr;
        dayEl.setAttribute('aria-label', formatDateLabel(dateStr));

        // Check if this date has shows based on current filter
        const hasShows = availableShowDates.has(dateStr);
        if (!hasShows) {
          dayEl.classList.add('disabled');
          dayEl.disabled = true;
        }

        // Highlight today
        if (date.getTime() === today.getTime()) {
          dayEl.classList.add('today');
        }

        // Highlight selected date
        if (selectedDate === dateStr) {
          dayEl.classList.add('selected');
        }

        // Click handler
        if (hasShows) {
          dayEl.addEventListener('click', () => {
            closeCalendar();
            setDateFilter(dateStr);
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
          return d ? toLocalYMD(d) : null;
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

    // Toggle calendar visibility (icon button and the date display button both open it)
    const toggleCalendar = (e) => {
      e.stopPropagation();
      const isHidden = calendarPopup.classList.contains('hidden');
      if (isHidden) {
        updateAvailableShowDates();

        // Start with current selected date or today
        if (selectedDate) {
          const selDate = safeParseYMD(selectedDate);
          if (selDate) {
            currentCalendarMonth = selDate.getMonth();
            currentCalendarYear = selDate.getFullYear();
          }
        }

        buildCalendar(currentCalendarMonth, currentCalendarYear);
        calendarPopup.classList.remove('hidden');
        calendarBackdrop.classList.remove('hidden');
        document.body.classList.add('calendar-open'); // Add blur to lineup
      } else {
        closeCalendar();
      }
    };

    calendarToggle.addEventListener('click', toggleCalendar);
    if (dateFilterBtn) dateFilterBtn.addEventListener('click', toggleCalendar);

    // "All dates" footer button clears the date filter
    const calendarClear = document.getElementById('calendar-clear');
    if (calendarClear) {
      calendarClear.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCalendar();
        setDateFilter('');
      });
    }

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
      if (!calendarPopup.contains(e.target) && e.target !== calendarToggle && e.target !== dateFilterBtn) {
        closeCalendar();
      }
    });

    calendarBackdrop.addEventListener('click', closeCalendar);

    // Escape closes the calendar
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !calendarPopup.classList.contains('hidden')) {
        closeCalendar();
      }
    });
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
  // Pre-create tooltip structure once for better performance
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip hidden';

  // Pre-create child elements (reused on each show)
  const tooltipTextDiv = document.createElement('div');
  tooltipTextDiv.className = 'tooltip-text';
  tooltip.appendChild(tooltipTextDiv);

  const tooltipBtnRow = document.createElement('div');
  tooltipBtnRow.className = 'tooltip-btn-row';

  const tooltipWebsiteBtn = document.createElement('a');
  tooltipWebsiteBtn.target = '_blank';
  tooltipWebsiteBtn.rel = 'noopener noreferrer';
  tooltipWebsiteBtn.className = 'tooltip-btn';
  tooltipWebsiteBtn.textContent = 'Visit Website';

  const tooltipFavBtn = document.createElement('button');
  tooltipFavBtn.className = 'tooltip-fav-btn';

  document.body.appendChild(tooltip);

  let tooltipVisible = false;
  let currentComedian = null;
  let isTouch = false;
  // Cache touch detection result (doesn't change during session)
  let _isTouchCached = null;

  // Detect if this is a touch device (cached)
  const isTouchDevice = () => {
    if (_isTouchCached === null) {
      _isTouchCached = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    }
    return _isTouchCached;
  };

  const showTip = (text, x, y, websiteUrl = null, comedianName = null) => {
    // Update text content (faster than rebuilding DOM)
    tooltipTextDiv.textContent = text;

    // Handle buttons row
    const hasFavorite = comedianName && isTouchDevice();
    const hasWebsite = !!websiteUrl;

    // Remove button row if present (we'll re-add if needed)
    if (tooltipBtnRow.parentNode === tooltip) {
      tooltip.removeChild(tooltipBtnRow);
    }
    // Clear button row
    tooltipBtnRow.innerHTML = '';

    if (hasFavorite || hasWebsite) {
      if (hasWebsite) {
        tooltipWebsiteBtn.href = websiteUrl;
        tooltipBtnRow.appendChild(tooltipWebsiteBtn);
      }
      if (hasFavorite) {
        const isFav = isFavorite(comedianName);
        tooltipFavBtn.className = isFav ? 'tooltip-fav-btn favorited' : 'tooltip-fav-btn';
        tooltipFavBtn.dataset.comedian = comedianName;
        tooltipFavBtn.textContent = isFav ? '★ Favorited' : '☆ Favorite';
        tooltipBtnRow.appendChild(tooltipFavBtn);
      }
      tooltip.appendChild(tooltipBtnRow);
    }

    tooltip.classList.remove('hidden');
    tooltipVisible = true;
    // Set initial position immediately (refined in rAF after measuring)
    tooltip.style.transform = `translate3d(${x + 12}px, ${y + 12}px, 0)`;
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

  // Performance: Cache dimensions and use rAF
  let tooltipWidth = 0;
  let tooltipHeight = 0;
  let rafId = null;
  let lastShowTime = 0;
  const SHOW_GUARD_MS = 100;

  // Initialize tooltip styles for GPU acceleration
  tooltip.style.left = '0';
  tooltip.style.top = '0';
  // Use will-change to hint browser about movement
  tooltip.style.willChange = 'transform';

  const updateTooltipPosition = (clientX, clientY) => {
    if (!tooltipVisible) return;

    const pad = 12;
    const edgeMargin = 16;

    // Calculate naive position
    let x = clientX + pad;
    let y = clientY + pad;

    // Clamp to viewport edges (prevent overflow)
    // Use cached dimensions to avoid layout thrashing (checking offsetWidth repeatedly)
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;

    if (x + tooltipWidth + edgeMargin > viewWidth) {
      x = viewWidth - tooltipWidth - edgeMargin;
    }
    // Optional: Clamp bottom edge too
    if (y + tooltipHeight + edgeMargin > viewHeight) {
      y = clientY - tooltipHeight - pad; // Flip to top if no space below
    }

    // Ensure we don't go off top/left
    x = Math.max(edgeMargin, x);
    y = Math.max(edgeMargin, y);

    // GPU Accelerated movement
    tooltip.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  // Hide debounce timer (needs to be declared early so all handlers can access it)
  let hideTimer = null;
  const HIDE_DELAY_MS = 150; // Grace period before hiding

  // 1. Show tooltip on mouseover (Delegated)
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      // Cancel any pending hide timer
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }

      // If switching elements
      if (currentComedian !== el) {
        currentComedian = el;
        lastShowTime = Date.now();

        // Show execution
        showTip(el.dataset.bio, e.clientX, e.clientY, el.dataset.website, el.textContent.trim());

        // Measure once when showing
        requestAnimationFrame(() => {
          tooltipWidth = tooltip.offsetWidth;
          tooltipHeight = tooltip.offsetHeight;
          updateTooltipPosition(e.clientX, e.clientY);
        });
      }
    }
  });

  // 2. Hide tooltip via global tracking (with debounce)
  document.addEventListener('mousemove', (e) => {
    if (!tooltipVisible) return;

    // Use rAF for visual updates (decouples 1000hz mouse polling from 60hz render)
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      updateTooltipPosition(e.clientX, e.clientY);
      rafId = null;
    });

    // Check if we should hide (with debounce) - only skip if tooltip is visible
    // If tooltip is NOT visible, we want to allow the self-healing checks below to run immediately
    if (tooltipVisible && Date.now() - lastShowTime < SHOW_GUARD_MS) return;

    // Fast path: check if target is the tooltip element itself
    const target = e.target;
    const isOnTooltip = target === tooltip || tooltip.contains(target);
    const isOnComedian = !isOnTooltip && (target === currentComedian || (currentComedian && currentComedian.contains(target)));

    // Only do expensive closest() if neither fast-path matched
    const isValid = isOnTooltip || isOnComedian || target.closest('.comedian');

    if (isValid) {
      // Mouse is on a valid target - cancel any pending hide
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }

      // Self-healing: If mouse is over a comedian but tooltip is hidden or stale, show it
      // This fixes race conditions where mouseover might be missed during rapid movement
      const el = target.closest('.comedian');
      if (el && el.dataset.bio) {
        if (!tooltipVisible || currentComedian !== el) {
          currentComedian = el;
          lastShowTime = Date.now();
          showTip(el.dataset.bio, e.clientX, e.clientY, el.dataset.website, el.textContent.trim());

          requestAnimationFrame(() => {
            tooltipWidth = tooltip.offsetWidth;
            tooltipHeight = tooltip.offsetHeight;
            updateTooltipPosition(e.clientX, e.clientY);
          });
        }
      }
    } else if (!hideTimer) {
      // Mouse moved to empty space - start hide timer if not already started
      hideTimer = setTimeout(() => {
        hideTip();
        hideTimer = null;
      }, HIDE_DELAY_MS);
    }
  }, { passive: true });

  // Fallback click handler for non-touch devices or if touch events aren't working
  document.addEventListener('click', (e) => {
    if (isTouch) return; // Skip on touch devices since we handle touchstart
    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      if (currentComedian === el && tooltipVisible) {
        hideTip();
      } else {
        currentComedian = el;
        lastShowTime = Date.now();

        showTip(el.dataset.bio, e.clientX || el.getBoundingClientRect().x, e.clientY || el.getBoundingClientRect().y, el.dataset.website, el.textContent.trim());

        requestAnimationFrame(() => {
          tooltipWidth = tooltip.offsetWidth;
          tooltipHeight = tooltip.offsetHeight;
          updateTooltipPosition(e.clientX, e.clientY);
        });
      }
    } else if (tooltipVisible && !e.target.closest('.tooltip')) {
      hideTip();
    }
  });

  // Reset touch flag after a delay to allow for mixed input
  document.addEventListener('touchend', () => {
    setTimeout(() => { isTouch = false; }, 500);
  });

  // Keyboard access: show the bio tooltip on focus, hide on blur/Escape
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest ? e.target.closest('.comedian') : null;
    if (el && el.dataset.bio) {
      currentComedian = el;
      lastShowTime = Date.now();
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.bottom;
      showTip(el.dataset.bio, x, y, el.dataset.website, el.textContent.trim());
      requestAnimationFrame(() => {
        tooltipWidth = tooltip.offsetWidth;
        tooltipHeight = tooltip.offsetHeight;
        updateTooltipPosition(x, y);
      });
    }
  });

  document.addEventListener('focusout', (e) => {
    if (e.target.closest && e.target.closest('.comedian')) {
      hideTip();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tooltipVisible) {
      hideTip();
    }
  });

  // Register/refresh the service worker so app JS and assets update reliably.
  registerServiceWorker();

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
