import React from 'react'

const Header: React.FC = () => (
  <>
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <header className="header" id="masthead">
      <div className="header-top">
        <div className="header-content">
          <div className="logo">
            <div className="logo-icon">
              <i className="fas fa-microphone-alt"></i>
            </div>
            <h1>Comedy Cellar</h1>
          </div>
          <div className="header-actions">
            <button className="mobile-menu-toggle" id="mobileMenuToggle" aria-label="Toggle menu" aria-expanded="false">
              <span className="hamburger-line"></span>
              <span className="hamburger-line"></span>
              <span className="hamburger-line"></span>
            </button>
            <div className="header-cta">
              <a
                className="bmc-fallback"
                href="https://buymeacoffee.com/mvicari"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Buy me a coffee"
              >
                <span className="bmc-emoji">☕</span>
                <span className="bmc-label">Buy me a coffee</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className="header-main">
        <div className="header-content">
          <div className="brand-section">
            <p className="tagline" id="rotatingTagline">NYC's Premier Comedy Venue Lineup</p>
            <div className="live-stats">
              <div className="stat-pill">
                <span className="stat-value" id="liveShowsCount">0</span>
                <span className="stat-label">Shows Today</span>
              </div>
              <div className="stat-pill">
                <span className="stat-value" id="liveVenuesCount">0</span>
                <span className="stat-label">Venues</span>
              </div>
              <div className="stat-pill">
                <span className="stat-value" id="liveComediansCount">0</span>
                <span className="stat-label">Comedians</span>
              </div>
            </div>
          </div>

          <div className="header-search-section">
            <div className="search-group header-search">
              <i className="fas fa-search"></i>
              <input
                type="text"
                id="headerSearchFilter"
                placeholder="Search comedians or show titles"
                autoComplete="off"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="header-filters">
        <div className="header-content">
          <div className="quick-actions">
            <button className="quick-action-btn" data-action="today">
              <i className="fas fa-calendar-day"></i>
              <span>Today</span>
            </button>
            <button className="quick-action-btn" data-action="tonight">
              <i className="fas fa-moon"></i>
              <span>Tonight</span>
            </button>
            <button className="quick-action-btn" data-action="weekend">
              <i className="fas fa-calendar-week"></i>
              <span>Weekend</span>
            </button>
            <button className="quick-action-btn" data-action="special">
              <i className="fas fa-star"></i>
              <span>Special</span>
            </button>
          </div>

          <div className="status-info">
            <div className="refresh-status">
              <i className="fas fa-sync-alt" id="refreshStatusIcon"></i>
              <span id="lastUpdatedText">Updated just now</span>
            </div>
          </div>
        </div>
      </div>

      <nav className="mobile-nav" id="mobileNav" hidden>
        <div className="mobile-nav-header">
          <h3>Quick Navigation</h3>
          <button className="mobile-nav-close" id="mobileNavClose" aria-label="Close menu">
            <i className="fas fa-times"></i>
          </button>
        </div>
        <div className="mobile-nav-content">
          <div className="mobile-search">
            <div className="search-group">
              <i className="fas fa-search"></i>
              <input
                type="text"
                id="mobileSearchFilter"
                placeholder="Search comedians or show titles"
                autoComplete="off"
              />
            </div>
          </div>
          <div className="mobile-quick-actions">
            <button className="mobile-quick-action-btn" data-action="today">
              <i className="fas fa-calendar-day"></i>
              Today's Shows
            </button>
            <button className="mobile-quick-action-btn" data-action="tonight">
              <i className="fas fa-moon"></i>
              Tonight's Shows
            </button>
            <button className="mobile-quick-action-btn" data-action="weekend">
              <i className="fas fa-calendar-week"></i>
              This Weekend
            </button>
            <button className="mobile-quick-action-btn" data-action="special">
              <i className="fas fa-star"></i>
              Special Shows
            </button>
          </div>
          <div className="mobile-stats">
            <div className="mobile-stat-item">
              <span className="mobile-stat-value" id="mobileShowsCount">0</span>
              <span className="mobile-stat-label">Shows Today</span>
            </div>
            <div className="mobile-stat-item">
              <span className="mobile-stat-value" id="mobileVenuesCount">0</span>
              <span className="mobile-stat-label">Active Venues</span>
            </div>
            <div className="mobile-stat-item">
              <span className="mobile-stat-value" id="mobileComediansCount">0</span>
              <span className="mobile-stat-label">Comedians</span>
            </div>
          </div>
        </div>
      </nav>
    </header>
  </>
)

export default Header

