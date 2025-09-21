import React from 'react'

interface LoadingSkeletonProps {
  count?: number
}

export const LoadingSkeleton: React.FC<LoadingSkeletonProps> = ({ count = 5 }) => {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="show skeleton-card">
          <div className="skeleton-time"></div>
          <div className="skeleton-main">
            <div className="skeleton-line w-60"></div>
            <div className="skeleton-line w-90"></div>
            <div className="skeleton-chip-row">
              <span className="skeleton-chip"></span>
              <span className="skeleton-chip"></span>
              <span className="skeleton-chip"></span>
            </div>
          </div>
          <div className="skeleton-ctas">
            <span className="skeleton-pill"></span>
            <span className="skeleton-btn"></span>
          </div>
        </div>
      ))}
    </>
  )
}
