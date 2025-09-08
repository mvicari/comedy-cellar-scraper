import React from 'react'

const Filters: React.FC = () => (
  <nav className="filters">
    <div className="filter-header">
      <button className="filters-toggle" id="filtersToggle" aria-expanded="true" aria-controls="filtersContent">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <path fill="currentColor" d="M3 7h14v2H3V7zm0 4h10v2H3v-2zm0 4h18v2H3v-2z" />
        </svg>
        <span>Advanced Filters</span>
      </button>
      <button className="collapse-toggle" id="collapseFiltersBtn" aria-label="Collapse filters" title="Collapse filters">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
          <path fill="currentColor" d="M7 14l5-5 5 5z" />
        </svg>
      </button>
    </div>
    <div className="filter-content" id="filtersContent">
      <div className="filter-bar">
        <div className="filter-group">
          <select id="locationFilter">
            <option value="">All Venues</option>
          </select>
        </div>
        <div className="filter-group">
          <select id="dateFilter">
            <option value="">All Dates</option>
          </select>
        </div>
        <div className="filter-group">
          <select id="timeFilter">
            <option value="">All Times</option>
            <option value="morning">Morning (6AM-12PM)</option>
            <option value="afternoon">Afternoon (12PM-5PM)</option>
            <option value="evening">Evening (5PM-12AM)</option>
            <option value="late">Late Night (12AM-6AM)</option>
          </select>
        </div>
        <button id="refreshBtn" className="refresh-btn" aria-label="Refresh lineup">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
            <path fill="currentColor" d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.1A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L14 10h8V2l-4.35 4.35Z" />
          </svg>
        </button>
        <button
          id="forceRefreshBtn"
          className="refresh-btn force-refresh-btn"
          aria-label="Force refresh and clear cache"
          title="Force refresh and clear cache"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
            <path
              fill="currentColor"
              d="M12 16c1.671 0 3-1.329 3-3s-1.329-3-3-3-3 1.329-3 3 1.329 3 3 3zM12 18c-2.757 0-5-2.243-5-5s2.243-5 5-5 5 2.243 5 5-2.243 5-5 5zm0-12c-3.866 0-7 3.134-7 7 0 3.866 3.134 7 7 7 3.866 0 7-3.134 7-7 0-3.866-3.134-7-7-7zm0 12.5c-3.033 0-5.5-2.467-5.5-5.5s2.467-5.5 5.5-5.5 5.5 2.467 5.5 5.5-2.467 5.5-5.5 5.5z"
            />
          </svg>
        </button>
      </div>
    </div>
    <div className="filters-overlay" id="filtersOverlay" hidden></div>
  </nav>
)

export default Filters

