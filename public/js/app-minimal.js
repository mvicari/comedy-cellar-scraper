document.addEventListener('DOMContentLoaded', () => {
  const dateSelect = document.getElementById('filter-date');
  const locationSelect = document.getElementById('filter-location');
  const searchInput = document.getElementById('filter-search');
  const listEl = document.getElementById('shows');
  const errorEl = document.getElementById('error');
  const lastUpdatedEl = document.getElementById('last-updated');

  let allShows = [];
  let availableDates = [];

  const render = () => {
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
        const venueMatch = (s.venue || '').toLowerCase() === loc.toLowerCase();
        const locationMatch = (s.location || '').toLowerCase().includes(loc.toLowerCase());
        return venueMatch || locationMatch;
      });
    }
    if (q) {
      filtered = filtered.filter(s => [
        s.venue,
        s.location,
        ...(Array.isArray(s.comedians) ? s.comedians.map(c => c.name || c) : [])
      ].join(' ').toLowerCase().includes(q));
    }

    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<li class="empty">No shows match your filters.</li>';
      return;
    }

    filtered
      .sort((a, b) => {
        const ad = (a.displayDate || a.date || '').localeCompare(b.displayDate || b.date || '');
        if (ad !== 0) return ad;
        return (a.time || '').localeCompare(b.time || '');
      })
      .forEach(show => {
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
        const note = show.showTitle || show.note || '';
        li.innerHTML = `
          <div class="show-time">${show.time || ''}</div>
          <div class="show-main">
            <div class="show-venue">${show.venue || ''} ${sold}</div>
            ${note ? `<div class="show-note">${note}</div>` : ''}
            <div class="show-comedians">${comedians}</div>
          </div>
          <div class="show-ctas">
            ${price ? `<span class="price" aria-label="Cover price">${price}</span>` : ''}
            ${show.reservationUrl ? `<a class="btn" href="${show.reservationUrl}" target="_blank" rel="noopener noreferrer">Reserve</a>` : ''}
          </div>`;
        listEl.appendChild(li);
      });
  };

  const populateLocations = async (shows) => {
    try {
      // Prefer backend-provided locations if available
      const res = await fetch('/api/locations');
      if (res.ok) {
        const locs = await res.json();
        const options = ['<option value="all">All locations</option>']
          .concat(Object.values(locs).sort().map(v => `<option value="${v}">${v}</option>`));
        locationSelect.innerHTML = options.join('');
        return;
      }
    } catch (_) { /* fall back to deriving from shows */ }
    const set = new Set();
    shows.forEach(s => {
      if (s.venue) set.add(s.venue);
      if (s.location) set.add(s.location);
    });
    const options = ['<option value="all">All locations</option>']
      .concat([...set].sort().map(v => `<option value="${v}">${v}</option>`));
    locationSelect.innerHTML = options.join('');
  };

  const populateDates = (shows) => {
    const set = new Set(shows.map(s => (s.displayDate || s.date)).filter(Boolean));
    availableDates = [...set].sort();
    const opts = ['<option value="">All dates</option>']
      .concat(availableDates.map(d => `<option value="${d}">${d}</option>`));
    dateSelect.innerHTML = opts.join('');

    const today = new Date().toISOString().split('T')[0];
    const next = availableDates.find(d => d >= today) || availableDates[0] || '';
    if (next) {
      dateSelect.value = next;
    }
  };

  const load = async () => {
    try {
      errorEl.hidden = true;
      // Fetch all shows and filter client-side to only available dates
      const res = await fetch(`/api/lineup`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allShows = data.shows || [];
      lastUpdatedEl.textContent = data.lastUpdated || '—';
      await populateLocations(allShows);
      populateDates(allShows);
      render();
    } catch (e) {
      errorEl.hidden = false;
      errorEl.querySelector('.msg').textContent = `Failed to load lineup: ${e.message}`;
    }
  };

  // Wire events
  [dateSelect, locationSelect].forEach(el => el.addEventListener('change', render));
  searchInput.addEventListener('input', render);

  load();
});

