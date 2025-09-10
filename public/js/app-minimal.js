document.addEventListener('DOMContentLoaded', () => {
  const headerEl = document.querySelector('header');
  const mainEl = document.querySelector('main');
  const dateSelect = document.getElementById('filter-date');
  const locationSelect = document.getElementById('filter-location');
  const searchInput = document.getElementById('filter-search');
  const listEl = document.getElementById('shows');
  const errorEl = document.getElementById('error');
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

  let allShows = [];
  let availableDates = [];

  // Normalize venue/location string to a stable key (e.g., "Fat Black Pussy Cat" => "fatblackpussycat")
  const venueKey = (s) => String(s || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

  // Friendly label for known keys
  const friendlyVenueLabel = (key, fallback = '') => {
    const map = {
      macdougal: 'MacDougal Street',
      fatblackpussycat: 'Fat Black Pussy Cat',
      villageunderground: 'Village Underground',
    };
    return map[key] || fallback || key;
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
    const triggers = ['show','series','special','live','podcast','tour','recording','debate'];
    const triggerRe = new RegExp(`\\b(${triggers.join('|')})\\b`, 'i');
    const candidates = [];
    const isDisclaimer = (t) => /important\s*note|not\s+a\s+regular\s+comedy\s+cellar\s+show/i.test(t);
    const add = (txt, w=0) => {
      const t = String(txt||'').trim();
      if (!t) return;
      if (comediansSet.has(t.toLowerCase())) return;
      if (isDisclaimer(t)) return; // ignore generic disclaimer text
      candidates.push({t, w});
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
    const score = ({t,w}) => {
      const words = t.split(/\s+/);
      let s = w;
      if (words.length>=2 && words.length<=8) s+=2; else if (words.length<=12) s+=1;
      if (triggerRe.test(t)) s+=2;
      if (isDisclaimer(t)) s-=5;
      // Boost clean Title Case phrases without trailing generic words like 'show' unless part of title
      const titleCase = words.every(x=>/^(?:[A-Z][\w'&]+|in|of|the|and|with|to|for|a|an)$/i.test(x));
      if (titleCase) s+=2;
      const tc = words.filter(x=>/^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(x)).length;
      if (tc/Math.max(1,words.length) > 0.6) s+=1;
      return s;
    };
    candidates.sort((a,b)=>score(b)-score(a));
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
      return `${String(h).padStart(2,'0')}:${min.padStart(2,'0')}`;
    } catch (_) {
      return '';
    }
  };

  // Within the same displayDate, treat 00:00–05:59 as 24:00–29:59 so late shows sort last
  const sortKeyTime = (t) => {
    const hhmm = to24h(t);
    if (!hhmm) return '9999';
    if (hhmm < '06:00') {
      const h = parseInt(hhmm.slice(0,2), 10) + 24;
      return `${String(h).padStart(2,'0')}${hhmm.slice(3)}`;
    }
    return hhmm.replace(':','');
  };

  const render = () => {
    // Ensure main has enough top padding for fixed header
    if (headerEl && mainEl) {
      mainEl.style.paddingTop = (headerEl.offsetHeight + 12) + 'px';
    }
    if (allShows && allShows.length) {
      errorEl.hidden = true;
    }
    const q = searchInput.value.trim().toLowerCase();
    const loc = locationSelect.value;
    const date = dateSelect.value;

    let filtered = allShows.slice();
    if (date) filtered = filtered.filter(s => (s.displayDate || s.date) === date);
    if (loc && loc !== 'all') {
      filtered = filtered.filter(s => {
        const vk = venueKey(s.venue);
        const lk = venueKey(s.location);
        const ck = venueKey(s.cityCode);
        return vk === loc || lk === loc || ck === loc;
      });
    }
    if (q) {
      filtered = filtered.filter(s => {
        const derived = detectShowTitle(s);
        const hay = [
          s.venue,
          s.location,
          s.city, s.cityCode,
          s.showTitle, s.title, s.showDescription, s.note, derived,
          ...(Array.isArray(s.comedians) ? s.comedians.map(c => c.name || c) : [])
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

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
      });

    // Lazy render the list in chunks using IntersectionObserver
    const pageSize = 25;
    render._lastDate = undefined;
    let idx = 0;

    const renderChunk = () => {
      const end = Math.min(idx + pageSize, filtered.length);
      for (let i = idx; i < end; i++) {
        const show = filtered[i];
        // Insert a visible date divider when browsing all dates
        const ds = show.displayDate || show.date || '';
        if (showAllDates) {
          if (!render._lastDate || render._lastDate !== ds) {
            const divider = document.createElement('li');
            divider.className = 'date-break';
            try {
              const d = new Date(ds + 'T00:00:00');
              const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
              const mo = d.toLocaleDateString(undefined, { month: 'short' });
              const dy = d.getDate();
              divider.innerHTML = `<div class="date-divider"><span class="wd">${wd}</span><span class="md">${mo} ${dy}</span></div>`;
            } catch {
              divider.innerHTML = `<div class="date-divider"><span class="md">${ds}</span></div>`;
            }
            listEl.appendChild(divider);
            render._lastDate = ds;
          }
        }
        const li = document.createElement('li');
        li.className = 'show';
        const comedians = (show.comedians || []).map(c => typeof c === 'string' ? c : (c.name || 'Unknown')).join(', ');
        let price = '';
        if (show.coverPrice !== undefined && show.coverPrice !== null && show.coverPrice !== '') {
          const num = (typeof show.coverPrice === 'number')
            ? show.coverPrice
            : parseFloat(String(show.coverPrice).replace(/[^0-9.]/g, ''));
          if (!Number.isNaN(num)) {
            price = `$${Math.round(num)}`;
          }
        }
        const sold = show.soldout ? '<span class="badge" title="Sold out">Sold out</span>' : '';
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
        const eventTitle = detectShowTitle(show);
        const seriesName = detectSeriesName(show);
        const rawNote = (show.showDescription || show.note || '').trim();
        const noteClass = /important\s*note/i.test(rawNote) ? 'show-note important' : 'show-note';
        // Build per-comedian spans with bio tooltips
        const comediansHtml = (show.comedians || []).map(c => {
          if (!c) return '';
          const name = typeof c === 'string' ? c : (c.name || 'Unknown');
          const bio = typeof c === 'string' ? '' : (c.bio || '');
          const safeBio = String(bio).replace(/\"/g, '&quot;');
          return `<span class=\"comedian\" ${bio ? `data-bio=\"${safeBio}\" aria-label=\"${safeBio}\"` : ''}>${name}</span>`;
        }).filter(Boolean).join(' ');

        const dateLabel = (() => {
          const ds2 = show.displayDate || show.date;
          if (!ds2) return '';
          try {
            const d = new Date(ds2 + 'T00:00:00');
            if (isNaN(d)) return '';
            const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
            const mo = (d.getMonth() + 1);
            const dy = d.getDate();
            return `${wd} ${mo}/${dy}`;
          } catch {
            return '';
          }
        })();

        // External event URL if present
        const extUrl = show.forwardUrl || show.website || show.externalUrl || show.url || '';

        li.innerHTML = `
          <div class=\"show-time\"><div class=\"t\">${show.time || ''}</div>${dateLabel ? `<div class=\"d\">${dateLabel}</div>` : ''}</div>
          <div class=\"show-main\">
            <div class=\"show-venue\">${displayVenue} ${sold} ${mintBadge} ${almostBadge}</div>
            ${eventTitle ? `<div class=\"show-title\">${eventTitle}</div>` : ''}
            ${seriesName ? `<div class=\"show-series\">${seriesName}</div>` : ''}
            ${rawNote ? `<div class=\"${noteClass}\">${rawNote}</div>` : ''}
            <div class=\"show-comedians\">${comediansHtml}</div>
          </div>
          <div class=\"show-ctas\">
            <div class=\"primary-ctas\">
              ${price ? `<span class=\"price\" aria-label=\"Cover price\">${price}</span>` : ''}
              ${show.reservationUrl ? `<a class=\"btn\" href=\"${show.reservationUrl}\" target=\"_blank\" rel=\"noopener noreferrer\">Reserve</a>` : ''}
            </div>
            ${extUrl ? `<div class=\"secondary-ctas\"><a class=\"btn btn-secondary\" href=\"${extUrl}\" target=\"_blank\" rel=\"noopener noreferrer\">Website</a></div>` : ''}
          </div>`;
        listEl.appendChild(li);
      }
      idx = end;
    };

    // Initial batch
    renderChunk();

    // If there is more to render, observe a sentinel to load the next batch
    if (idx < filtered.length && 'IntersectionObserver' in window) {
      const sentinel = document.createElement('li');
      sentinel.setAttribute('aria-hidden', 'true');
      sentinel.style.height = '1px';
      listEl.appendChild(sentinel);
      const io = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            renderChunk();
            if (idx >= filtered.length) {
              io.disconnect();
              sentinel.remove();
            }
          }
        });
      }, { root: null, rootMargin: '800px 0px', threshold: 0 });
      io.observe(sentinel);
    } else {
      // Fallback: render all remaining synchronously
      while (idx < filtered.length) renderChunk();
    }
        // Insert a visible date divider when browsing all dates
        const ds = show.displayDate || show.date || '';
        if (showAllDates) {
          if (!render._lastDate || render._lastDate !== ds) {
            const divider = document.createElement('li');
            divider.className = 'date-break';
            try {
              const d = new Date(ds + 'T00:00:00');
              const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
              const mo = d.toLocaleDateString(undefined, { month: 'short' });
              const dy = d.getDate();
              divider.innerHTML = `<div class="date-divider"><span class="wd">${wd}</span><span class="md">${mo} ${dy}</span></div>`;
            } catch {
              divider.innerHTML = `<div class="date-divider"><span class="md">${ds}</span></div>`;
            }
            listEl.appendChild(divider);
            render._lastDate = ds;
          }
        }
        const li = document.createElement('li');
        li.className = 'show';
        const comedians = (show.comedians || []).map(c => typeof c === 'string' ? c : (c.name || 'Unknown')).join(', ');
        let price = '';
        if (show.coverPrice !== undefined && show.coverPrice !== null && show.coverPrice !== '') {
          const num = (typeof show.coverPrice === 'number')
            ? show.coverPrice
            : parseFloat(String(show.coverPrice).replace(/[^0-9.]/g, ''));
          if (!Number.isNaN(num)) {
            price = `$${Math.round(num)}`;
          }
        }
        const sold = show.soldout ? '<span class="badge" title="Sold out">Sold out</span>' : '';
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
        const eventTitle = detectShowTitle(show);
        const seriesName = detectSeriesName(show);
        const rawNote = (show.showDescription || show.note || '').trim();
        const noteClass = /important\s*note/i.test(rawNote) ? 'show-note important' : 'show-note';
        // Build per-comedian spans with bio tooltips
        const comediansHtml = (show.comedians || []).map(c => {
          if (!c) return '';
          const name = typeof c === 'string' ? c : (c.name || 'Unknown');
          const bio = typeof c === 'string' ? '' : (c.bio || '');
          const safeBio = String(bio).replace(/"/g, '&quot;');
          return `<span class="comedian" ${bio ? `data-bio="${safeBio}" aria-label="${safeBio}"` : ''}>${name}</span>`;
        }).filter(Boolean).join(' ');

        const dateLabel = (() => {
          const ds = show.displayDate || show.date;
          if (!ds) return '';
          try {
            const d = new Date(ds + 'T00:00:00');
            if (isNaN(d)) return '';
            const wd = d.toLocaleDateString(undefined, { weekday: 'short' });
            const mo = (d.getMonth() + 1);
            const dy = d.getDate();
            return `${wd} ${mo}/${dy}`;
          } catch {
            return '';
          }
        })();

        // External event URL if present
        const extUrl = show.forwardUrl || show.website || show.externalUrl || show.url || '';

        li.innerHTML = `
          <div class="show-time"><div class="t">${show.time || ''}</div>${dateLabel ? `<div class="d">${dateLabel}</div>` : ''}</div>
          <div class="show-main">
            <div class="show-venue">${displayVenue} ${sold} ${mintBadge} ${almostBadge}</div>
            ${eventTitle ? `<div class="show-title">${eventTitle}</div>` : ''}
            ${seriesName ? `<div class="show-series">${seriesName}</div>` : ''}
            ${rawNote ? `<div class="${noteClass}">${rawNote}</div>` : ''}
            <div class="show-comedians">${comediansHtml}</div>
          </div>
          <div class="show-ctas">
            <div class="primary-ctas">
              ${price ? `<span class="price" aria-label="Cover price">${price}</span>` : ''}
              ${show.reservationUrl ? `<a class="btn" href="${show.reservationUrl}" target="_blank" rel="noopener noreferrer">Reserve</a>` : ''}
            </div>
            ${extUrl ? `<div class="secondary-ctas"><a class="btn btn-secondary" href="${extUrl}" target="_blank" rel="noopener noreferrer">Website</a></div>` : ''}
          </div>`;
        listEl.appendChild(li);
      });
  };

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
    const map = new Map();
    shows.forEach(s => {
      const kv = venueKey(s.venue);
      const kl = venueKey(s.location);
      if (kv) map.set(kv, friendlyVenueLabel(kv, s.venue));
      if (kl) map.set(kl, friendlyVenueLabel(kl, s.location));
    });
    const options = ['<option value="all">All locations</option>']
      .concat([...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([k, label]) => `<option value="${k}">${label}</option>`));
    locationSelect.innerHTML = options.join('');
  };

  const populateDates = (shows) => {
    const set = new Set(shows.map(s => (s.displayDate || s.date)).filter(Boolean));
    availableDates = [...set].sort();
    const opts = ['<option value="">All dates</option>']
      .concat(availableDates.map(d => {
        try {
          const dt = new Date(d + 'T00:00:00');
          const wd = dt.toLocaleDateString(undefined, { weekday: 'short' });
          const mo = dt.getMonth() + 1;
          const dy = dt.getDate();
          const label = `${wd} ${mo}/${dy}`; // e.g., Mon 9/22
          return `<option value="${d}">${label}</option>`;
        } catch {
          return `<option value="${d}">${d}</option>`;
        }
      }));
    dateSelect.innerHTML = opts.join('');

    // Default to All dates (no auto-select)
    if (!dateSelect.value) dateSelect.value = '';
  };

  const load = async () => {
    try {
      errorEl.hidden = true;
      showSkeleton();
      // Fetch all shows and filter client-side to only available dates
      const res = await fetch(`/api/lineup`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allShows = data.shows || [];
      lastUpdatedEl.textContent = data.lastUpdated || '—';
      await populateLocations(allShows);
      populateDates(allShows);
      render();
      hideSkeleton();
      if (headerEl && mainEl) {
        mainEl.style.paddingTop = (headerEl.offsetHeight + 12) + 'px';
      }
    } catch (e) {
      hideSkeleton();
      errorEl.hidden = false;
      errorEl.querySelector('.msg').textContent = `Failed to load lineup: ${e.message}`;
    }
  };

  // Wire events
  [dateSelect, locationSelect].forEach(el => el.addEventListener('change', render));
  searchInput.addEventListener('input', render);

  load();

  // Keep main padding synced with header height on resize
  if (window.ResizeObserver && headerEl && mainEl) {
    const ro = new ResizeObserver(() => {
      mainEl.style.paddingTop = (headerEl.offsetHeight + 12) + 'px';
    });
    ro.observe(headerEl);
    window.addEventListener('orientationchange', () => {
      setTimeout(() => mainEl.style.paddingTop = (headerEl.offsetHeight + 12) + 'px', 200);
    });
  } else {
    window.addEventListener('resize', () => {
      if (headerEl && mainEl) mainEl.style.paddingTop = (headerEl.offsetHeight + 12) + 'px';
    });
  }

  // Simple tooltip for comedian bios (hover/tap)
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip hidden';
  document.body.appendChild(tooltip);
  let tooltipVisible = false;
  const showTip = (text, x, y) => {
    tooltip.textContent = text;
    tooltip.classList.remove('hidden');
    // Position after text content paints to get offsetWidth
    requestAnimationFrame(() => {
      const pad = 8;
      let left = x + pad;
      if (left + tooltip.offsetWidth + 8 > window.innerWidth) {
        left = window.innerWidth - tooltip.offsetWidth - 8;
      }
      tooltip.style.left = Math.max(8, left) + 'px';
      tooltip.style.top = Math.max(8, y + pad) + 'px';
    });
    tooltipVisible = true;
  };
  const hideTip = () => { tooltip.classList.add('hidden'); tooltipVisible = false; };

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      showTip(el.dataset.bio, e.clientX, e.clientY);
    } else if (tooltipVisible) {
      hideTip();
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (!tooltipVisible) return;
    tooltip.style.left = (e.clientX + 8) + 'px';
    tooltip.style.top = (e.clientY + 8) + 'px';
  });
  document.addEventListener('click', (e) => {
    const el = e.target.closest('.comedian');
    if (el && el.dataset.bio) {
      if (tooltipVisible) hideTip(); else showTip(el.dataset.bio, e.clientX || el.getBoundingClientRect().x, e.clientY || el.getBoundingClientRect().y);
    } else if (tooltipVisible) {
      hideTip();
    }
  });
});

