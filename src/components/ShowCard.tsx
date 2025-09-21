import React from 'react'
import type { Show } from '@/types/show'

interface ShowCardProps {
  show: Show
}

export const ShowCard: React.FC<ShowCardProps> = ({ show }) => {
  const {
    time,
    location,
    venue,
    showTitle,
    title,
    cover,
    coverPrice,
    soldout,
    almostSoldOut,
    reservationUrl,
    forwardUrl,
    website,
    externalUrl,
    url,
    note,
    showDescription,
    comedians,
    mint
  } = show
  // Calculate display values
  const displayDate = show.displayDate || show.date
  const displayLocation = location || venue || 'Unknown Venue'
  const displayTitle = showTitle || title
  const displayPrice = coverPrice || (cover ? `$${Math.round(Number(cover))}` : '')
  const externalLink = forwardUrl || website || externalUrl || url
  const performers = comedians?.map(c => typeof c === 'string' ? c : c.name).filter(Boolean) || []
  const hasImportantNote = note && /important\s*note/i.test(note)

  return (
    <article
      className={`show ${soldout ? 'soldout' : ''} ${almostSoldOut ? 'almost-soldout' : ''}`}
      role="listitem"
      aria-label={`Comedy show at ${time} - ${displayLocation}`}
    >
      <div className="show-time">
        <div className="t">{time}</div>
        {displayDate && (
          <div className="d">
            {new Date(displayDate).toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'numeric',
              day: 'numeric'
            })}
          </div>
        )}
      </div>

      <div className="show-main">
        <div className="show-venue">
          {displayLocation}
          {soldout && <span className="badge" title="Sold out">Sold out</span>}
          {mint && <span className="badge mint" title="Streaming on Mint Comedy">Mint</span>}
          {almostSoldOut && <span className="badge almost" title="This show is almost sold out">Almost sold out</span>}
        </div>

        {displayTitle && <div className="show-title">{displayTitle}</div>}
        
        {showDescription && (
          <div className="show-description">{showDescription}</div>
        )}

        {note && (
          <div className={hasImportantNote ? 'show-note important' : 'show-note'}>
            {note}
          </div>
        )}

        {performers.length > 0 && (
          <div className="show-comedians">
            {performers.map((performer, index) => {
              const comedian = comedians?.[index]
              const bio = typeof comedian === 'object' ? comedian.bio : ''
              
              return (
                <span
                  key={performer}
                  className="comedian"
                  {...(bio ? { 'data-bio': bio, 'aria-label': bio } : {})}
                >
                  {performer}
                </span>
              )
            })}
          </div>
        )}
      </div>

      <div className="show-ctas">
        <div className="primary-ctas">
          {displayPrice && (
            <span className="price" aria-label="Cover price">
              {displayPrice}
            </span>
          )}
          {reservationUrl && (
            <a
              className="btn"
              href={reservationUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Make reservation for ${time} show at ${displayLocation}`}
            >
              Reserve
            </a>
          )}
        </div>
        {externalLink && (
          <div className="secondary-ctas">
            <a
              className="btn btn-secondary"
              href={externalLink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Visit event page for ${time} show at ${displayLocation}`}
            >
              Website
            </a>
          </div>
        )}
      </div>
    </article>
  )
}

export default ShowCard

