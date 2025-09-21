import { useEffect, useRef, useCallback } from 'react'
import { useAppDispatch, useAppSelector } from '@/store'
import {
  updateConnectionStatus,
  setOnlineStatus,
  updateLastPing,
  incrementReconnectAttempts,
  resetReconnectAttempts,
  setReconnectDelay,
  setLastError,
  incrementMessagesReceived,
  incrementMessagesSent,
  addSubscription,
  removeSubscription,
} from '@/store/slices/websocketSlice'
import { addNotification } from '@/store/slices/uiSlice'

export interface WebSocketMessage {
  type: string
  payload?: any
}

export type MessageHandler = (payload: any) => void
export type HandlersMap = Record<string, MessageHandler>

export function useEnhancedWebSocket(url: string, handlers: HandlersMap = {}) {
  const dispatch = useAppDispatch()
  const websocketState = useAppSelector(state => state.websocket)
  const socketRef = useRef<WebSocket | null>(null)
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null)

  // Handle online/offline status
  useEffect(() => {
    const handleOnline = () => dispatch(setOnlineStatus(true))
    const handleOffline = () => dispatch(setOnlineStatus(false))

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [dispatch])

  // Calculate reconnect delay with exponential backoff
  const getReconnectDelay = useCallback(() => {
    const baseDelay = 1000
    const maxDelay = 30000
    const delay = Math.min(baseDelay * Math.pow(2, websocketState.reconnectAttempts), maxDelay)
    dispatch(setReconnectDelay(delay))
    return delay
  }, [websocketState.reconnectAttempts, dispatch])

  // Start ping/pong to keep connection alive
  const startPing = useCallback(() => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current)
    }

    pingIntervalRef.current = setInterval(() => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(JSON.stringify({ type: 'ping' }))
        dispatch(incrementMessagesSent())
        dispatch(updateLastPing(Date.now()))
      }
    }, 30000) // Ping every 30 seconds
  }, [dispatch])

  // Stop ping interval
  const stopPing = useCallback(() => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current)
      pingIntervalRef.current = null
    }
  }, [])

  // Connect to WebSocket
  const connect = useCallback(() => {
    if (!url || !websocketState.isOnline) return

    dispatch(updateConnectionStatus('connecting'))

    try {
      const ws = new WebSocket(url)
      socketRef.current = ws

      ws.onopen = () => {
        dispatch(updateConnectionStatus('connected'))
        dispatch(resetReconnectAttempts())
        dispatch(setLastError(null))
        dispatch(addNotification({
          type: 'success',
          title: 'Connected',
          message: 'Real-time updates enabled',
          autoHide: true,
          duration: 3000
        }))
        startPing()
      }

      ws.onmessage = (event) => {
        try {
          const message: WebSocketMessage = JSON.parse(event.data)
          dispatch(incrementMessagesReceived())

          // Handle pong response
          if (message.type === 'pong') {
            dispatch(updateLastPing(Date.now()))
            return
          }

          // Call registered handlers
          const handler = handlers[message.type]
          if (handler) {
            handler(message.payload)
          }
        } catch (error) {
          console.warn('Failed to parse WebSocket message:', error)
        }
      }

      ws.onclose = (event) => {
        stopPing()
        
        if (event.wasClean) {
          dispatch(updateConnectionStatus('disconnected'))
        } else {
          dispatch(updateConnectionStatus('reconnecting'))
          dispatch(setLastError(`Connection closed: ${event.reason || 'Unknown reason'}`))
          
          // Attempt reconnection if under max attempts
          if (websocketState.reconnectAttempts < websocketState.maxReconnectAttempts) {
            dispatch(incrementReconnectAttempts())
            const delay = getReconnectDelay()
            
            reconnectTimeoutRef.current = setTimeout(() => {
              connect()
            }, delay)
          } else {
            dispatch(updateConnectionStatus('error'))
            dispatch(addNotification({
              type: 'error',
              title: 'Connection Failed',
              message: 'Unable to establish real-time connection. Please refresh the page.',
              autoHide: false
            }))
          }
        }
      }

      ws.onerror = (error) => {
        dispatch(updateConnectionStatus('error'))
        dispatch(setLastError('WebSocket connection error'))
        console.error('WebSocket error:', error)
      }
    } catch (error) {
      dispatch(updateConnectionStatus('error'))
      dispatch(setLastError(`Failed to create WebSocket: ${error}`))
    }
  }, [url, websocketState.isOnline, websocketState.reconnectAttempts, websocketState.maxReconnectAttempts, dispatch, handlers, getReconnectDelay, startPing, stopPing])

  // Send message
  const send = useCallback((type: string, payload?: any) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type, payload }))
      dispatch(incrementMessagesSent())
      return true
    }
    return false
  }, [dispatch])

  // Subscribe to message type
  const subscribe = useCallback((messageType: string) => {
    dispatch(addSubscription(messageType))
    send('subscribe', { type: messageType })
  }, [dispatch, send])

  // Unsubscribe from message type
  const unsubscribe = useCallback((messageType: string) => {
    dispatch(removeSubscription(messageType))
    send('unsubscribe', { type: messageType })
  }, [dispatch, send])

  // Initialize connection
  useEffect(() => {
    if (websocketState.isOnline && websocketState.connectionStatus === 'disconnected') {
      connect()
    }

    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
      }
      stopPing()
      if (socketRef.current) {
        socketRef.current.close(1000, 'Component unmounting')
      }
    }
  }, [connect, stopPing, websocketState.isOnline, websocketState.connectionStatus])

  return {
    send,
    subscribe,
    unsubscribe,
    connectionStatus: websocketState.connectionStatus,
    isConnected: websocketState.connectionStatus === 'connected',
    reconnectAttempts: websocketState.reconnectAttempts,
    lastError: websocketState.lastError
  }
}
