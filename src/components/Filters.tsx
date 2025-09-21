import React, { useState } from 'react'
import type { VenueLocations } from '@/types/show'

interface FiltersProps {
  searchQuery: string
  onSearchChange: (query: string) => void
  dateFilter: string
  onDateChange: (date: string) => void
  locationFilter: string
  onLocationChange: (location: string) => void
  availableDates: string[]
  locations: VenueLocations
}

export const Filters: React.FC<FiltersProps> = ({
  searchQuery,
  onSearchChange,
  dateFilter,
  onDateChange,
  locationFilter,
  onLocationChange,
  availableDates,
  locations
}) => {
  const [isExpanded, setIsExpanded] = useState(true)

  // Get unique sorted dates
  const uniqueDates = [...new Set(availableDates)].sort()

  // Format date for display
  const formatDate = (dateStr: string) => {
    try {
      const date = new Date(dateStr)
      return date.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'numeric',
        day: 'numeric'
      })
    } catch {
      return dateStr
    }
  }

  return (
    <header className="header">
      <div className="header-top">
        <h1>Comedy Cellar NYC — Lineup</h1>
      </div>
      
      <div className="header-controls">
        <div className="search-group">
          <input
            type="search"
            id="filter-search"
            placeholder="Search comedians, venues, or shows..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="search-input"
          />
        </div>
        
        <div className="filter-group">
          <select
            id="filter-date"
            value={dateFilter}
            onChange={(e) => onDateChange(e.target.value)}
            aria-label="Filter by date"
          >
            <option value="">All dates</option>
            {uniqueDates.map(date => (
              <option key={date} value={date}>
                {formatDate(date)}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-group">
          <select
            id="filter-location"
            value={locationFilter}
            onChange={(e) => onLocationChange(e.target.value)}
            aria-label="Filter by location"
          >
            <option value="">All locations</option>
            {Object.entries(locations).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="expand-toggle"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-label={isExpanded ? "Collapse filters" : "Expand filters"}
        >
          <svg 
            viewBox="0 0 24 24" 
            width="16" 
            height="16" 
            style={{ transform: isExpanded ? 'rotate(180deg)' : 'none' }}
          >
            <path fill="currentColor" d="M7 14l5-5 5 5z" />
          </svg>
        </button>
      </div>
    </header>
  )
}

export default Filters

