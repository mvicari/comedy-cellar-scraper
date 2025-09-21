import React from 'react'

interface ErrorMessageProps {
  title: string
  message: string
  onRetry?: () => void
  showDetails?: boolean
}

export const ErrorMessage: React.FC<ErrorMessageProps> = ({
  title,
  message,
  onRetry,
  showDetails = false
}) => {
  return (
    <div className="error-message" role="alert">
      <div className="error-icon">⚠️</div>
      <h2>{title}</h2>
      <p>{message}</p>
      
      {onRetry && (
        <button 
          onClick={onRetry}
          className="btn btn-primary"
          style={{ marginTop: '1rem' }}
        >
          Try Again
        </button>
      )}

      {showDetails && (
        <details style={{ marginTop: '1rem', textAlign: 'left' }}>
          <summary>Technical Details</summary>
          <pre style={{ 
            fontSize: '0.8rem',
            color: 'var(--text-muted)',
            whiteSpace: 'pre-wrap',
            overflow: 'auto'
          }}>
            {message}
          </pre>
        </details>
      )}
    </div>
  )
}
