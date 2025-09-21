import React from 'react'
import { useLineup } from '@/hooks/useLineup'
import { useAppSelector, useAppDispatch } from '@/store'
import { 
  setSearchQuery, 
  setDateFilter, 
  setLocationFilter 
} from '@/store/slices/filtersSlice'
import { Filters } from '@/components/Filters'
import { ShowCard } from '@/components/ShowCard'
import { LoadingSkeleton } from '@/components/LoadingSkeleton'
import { ErrorMessage } from '@/components/ErrorMessage'
import type { Show } from '@/types/show'

export function LineupPage() {
  const dispatch = useAppDispatch()
  const { searchQuery, dateFilter, locationFilter } = useAppSelector(state => state.filters)

  // Fetch lineup data using React Query
  const {
    data: lineupData,
    isLoading,
    error,
    refetch
  } = useLineup({
    date: dateFilter || undefined,
    location: locationFilter || undefined,
  })

  // Filter shows based on search query
  const filteredShows = React.useMemo(() => {
    if (!lineupData?.shows) return []

    let shows = lineupData.shows

    // Apply search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim()
      shows = shows.filter(show => {
        const searchableText = [
          show.venue,
          show.location,
          show.city,
          show.cityCode,
          show.showTitle,
          show.title,
          show.showDescription,
          show.note,
          ...(show.comedians || []).map(c => 
            typeof c === 'string' ? c : c.name || ''
          )
        ].filter(Boolean).join(' ').toLowerCase()

        return searchableText.includes(query)
      })
    }

    return shows
  }, [lineupData?.shows, searchQuery])

  // Group shows by date for display
  const showsByDate = React.useMemo(() => {
    const groups: Record<string, Show[]> = {}
    
    filteredShows.forEach(show => {
      const date = show.displayDate || show.date
      if (!groups[date]) {
        groups[date] = []
      }
      groups[date].push(show)
    })

    // Sort shows within each date group
    Object.keys(groups).forEach(date => {
      groups[date].sort((a, b) => {
        // Sort by time, then venue, then title
        const timeA = a.time || ''
        const timeB = b.time || ''
        if (timeA !== timeB) return timeA.localeCompare(timeB)
        
        const venueA = a.venue || ''
        const venueB = b.venue || ''
        if (venueA !== venueB) return venueA.localeCompare(venueB)
        
        const titleA = a.showTitle || a.title || ''
        const titleB = b.showTitle || b.title || ''
        return titleA.localeCompare(titleB)
      })
    })

    return groups
  }, [filteredShows])

  const sortedDates = Object.keys(showsByDate).sort()

  if (error) {
    return (
      <div className="container">
        <ErrorMessage 
          title="Failed to load lineup"
          message={error instanceof Error ? error.message : 'An unknown error occurred'}
          onRetry={refetch}
        />
      </div>
    )
  }

  return (
    <div className="container">
      <Filters
        searchQuery={searchQuery}
        onSearchChange={(query) => dispatch(setSearchQuery(query))}
        dateFilter={dateFilter}
        onDateChange={(date) => dispatch(setDateFilter(date))}
        locationFilter={locationFilter}
        onLocationChange={(location) => dispatch(setLocationFilter(location))}
        availableDates={lineupData?.shows.map(s => s.displayDate || s.date) || []}
        locations={lineupData?.locations || {}}
      />

      {lineupData?.lastUpdated && (
        <div className="last-updated">
          Last updated: <span id="last-updated">{lineupData.lastUpdated}</span>
        </div>
      )}

      <div id="shows" className="shows-list">
        {isLoading ? (
          <LoadingSkeleton count={5} />
        ) : sortedDates.length === 0 ? (
          <div className="empty-state">
            <p>No shows match your current filters.</p>
            {(dateFilter || locationFilter || searchQuery) && (
              <button 
                onClick={() => {
                  dispatch(setDateFilter(''))
                  dispatch(setLocationFilter(''))
                  dispatch(setSearchQuery(''))
                }}
                className="btn btn-secondary"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          sortedDates.map(date => (
            <div key={date} className="date-group">
              <h2 className="date-divider">
                <span className="date-label">
                  {new Date(date).toLocaleDateString(undefined, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric'
                  })}
                </span>
              </h2>
              
              <div className="shows-grid">
                {showsByDate[date].map((show, index) => (
                  <ShowCard
                    key={`${show.date}-${show.time}-${show.venue}-${index}`}
                    show={show}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
