import React from 'react'

export const Header: React.FC = () => {
  return (
    <header className="app-header">
      <div className="header-content">
        <h1 className="app-title">
          <span className="title-main">Comedy Cellar NYC</span>
          <span className="title-sub">Lineup</span>
        </h1>
        
        <div className="header-actions">
          <button 
            type="button" 
            className="btn btn-secondary"
            onClick={() => window.location.reload()}
            aria-label="Refresh page"
          >
            Refresh
          </button>
        </div>
      </div>
    </header>
  )
}