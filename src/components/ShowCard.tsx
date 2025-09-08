import React from 'react'

interface ShowCardProps {
  date: string
  time: string
  location: string
  showTitle?: string
  coverPrice?: string
  soldout?: boolean
  reservationUrl: string
  forwardUrl?: string
  note?: string
  isSpecialShow?: boolean
  performers?: string[]
}

const ShowCard: React.FC<ShowCardProps> = ({
  date,
  time,
  location,
  showTitle,
  coverPrice,
  soldout,
  reservationUrl,
  forwardUrl,
  note,
  isSpecialShow,
  performers
}) => {
  const importantMessageIcon =
    note && note.includes('IMPORTANT MESSAGE') ? (
      <div
        className="important-message-icon"
        title={note}
        aria-label="Important message about this show"
      >
        <i className="fas fa-info-circle" aria-hidden="true"></i>
      </div>
    ) : null

  return (
    <article
      className="show-card api-enhanced"
      role="listitem"
      aria-label={`Comedy show at ${time}`}
      tabIndex={0}
    >
      <div className="show-header">
        <div className="show-date">{date}</div>
        <div className="show-time">{time}</div>
        {importantMessageIcon}
      </div>

      <div className="show-location">
        <i className="fas fa-map-marker-alt" aria-hidden="true"></i>
        <span>{location}</span>
      </div>

      {coverPrice && (
        <div className="show-price">
          <i className="fas fa-ticket-alt" aria-hidden="true"></i>
          <span>{coverPrice}</span>
        </div>
      )}

      {soldout && (
        <div className="show-availability sold-out">
          <i className="fas fa-users" aria-hidden="true"></i>
          <span>Sold Out</span>
        </div>
      )}

      {isSpecialShow && showTitle && <div className="show-title">{showTitle}</div>}

      {performers && performers.length > 0 && (
        <div
          className="comedians-list"
          role="list"
          aria-label={isSpecialShow ? 'Special Show' : 'Comedians performing'}
        >
          {performers.map((p) => (
            <div key={p} className="comedian" role="listitem">
              {p}
            </div>
          ))}
        </div>
      )}

      <div className="actions-row">
        <a
          href={reservationUrl}
          className={`reservation-btn ${soldout ? 'sold-out-btn' : ''}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Make reservation for ${time} show at ${location}`}
          {...(soldout ? { 'aria-disabled': true } : {})}
        >
          {soldout ? 'Sold Out' : 'Reserve Seats'}
          <i className="fas fa-external-link-alt" aria-hidden="true"></i>
        </a>
        {forwardUrl && (
          <a
            href={forwardUrl}
            className="reservation-btn alt"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Visit event page for ${time} show at ${location}`}
          >
            Event Page
            <i className="fas fa-external-link-alt" aria-hidden="true"></i>
          </a>
        )}
      </div>
    </article>
  )
}

export default ShowCard

