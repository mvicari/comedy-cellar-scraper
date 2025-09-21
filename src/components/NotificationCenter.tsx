import React, { useEffect } from 'react'
import { useAppSelector, useAppDispatch } from '@/store'
import { removeNotification } from '@/store/slices/uiSlice'

export const NotificationCenter: React.FC = () => {
  const dispatch = useAppDispatch()
  const notifications = useAppSelector(state => state.ui.notifications)

  // Auto-hide notifications
  useEffect(() => {
    notifications.forEach(notification => {
      if (notification.autoHide) {
        const duration = notification.duration || 5000
        const timeElapsed = Date.now() - notification.timestamp
        
        if (timeElapsed >= duration) {
          dispatch(removeNotification(notification.id))
        } else {
          setTimeout(() => {
            dispatch(removeNotification(notification.id))
          }, duration - timeElapsed)
        }
      }
    })
  }, [notifications, dispatch])

  if (notifications.length === 0) {
    return null
  }

  return (
    <div className="notification-center">
      {notifications.map(notification => (
        <div
          key={notification.id}
          className={`notification notification-${notification.type}`}
          role="alert"
          aria-live="polite"
        >
          <div className="notification-content">
            <div className="notification-header">
              <h4 className="notification-title">{notification.title}</h4>
              <button
                type="button"
                className="notification-close"
                onClick={() => dispatch(removeNotification(notification.id))}
                aria-label="Close notification"
              >
                ×
              </button>
            </div>
            <p className="notification-message">{notification.message}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
