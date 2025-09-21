import { createSlice, PayloadAction } from '@reduxjs/toolkit'

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'

export interface WebSocketState {
  connectionStatus: ConnectionStatus
  isOnline: boolean
  lastPing: number | null
  reconnectAttempts: number
  maxReconnectAttempts: number
  reconnectDelay: number
  lastError: string | null
  messagesReceived: number
  messagesSent: number
  lastActivity: number | null
  subscriptions: string[]
}

const initialState: WebSocketState = {
  connectionStatus: 'disconnected',
  isOnline: navigator.onLine,
  lastPing: null,
  reconnectAttempts: 0,
  maxReconnectAttempts: 5,
  reconnectDelay: 1000,
  lastError: null,
  messagesReceived: 0,
  messagesSent: 0,
  lastActivity: null,
  subscriptions: [],
}

const websocketSlice = createSlice({
  name: 'websocket',
  initialState,
  reducers: {
    updateConnectionStatus: (state, action: PayloadAction<ConnectionStatus>) => {
      state.connectionStatus = action.payload
      if (action.payload === 'connected') {
        state.reconnectAttempts = 0
        state.lastError = null
      }
    },
    setOnlineStatus: (state, action: PayloadAction<boolean>) => {
      state.isOnline = action.payload
    },
    updateLastPing: (state, action: PayloadAction<number>) => {
      state.lastPing = action.payload
      state.lastActivity = action.payload
    },
    incrementReconnectAttempts: (state) => {
      state.reconnectAttempts += 1
    },
    resetReconnectAttempts: (state) => {
      state.reconnectAttempts = 0
    },
    setReconnectDelay: (state, action: PayloadAction<number>) => {
      state.reconnectDelay = action.payload
    },
    setLastError: (state, action: PayloadAction<string | null>) => {
      state.lastError = action.payload
    },
    incrementMessagesReceived: (state) => {
      state.messagesReceived += 1
      state.lastActivity = Date.now()
    },
    incrementMessagesSent: (state) => {
      state.messagesSent += 1
      state.lastActivity = Date.now()
    },
    addSubscription: (state, action: PayloadAction<string>) => {
      if (!state.subscriptions.includes(action.payload)) {
        state.subscriptions.push(action.payload)
      }
    },
    removeSubscription: (state, action: PayloadAction<string>) => {
      state.subscriptions = state.subscriptions.filter(sub => sub !== action.payload)
    },
    clearSubscriptions: (state) => {
      state.subscriptions = []
    },
    resetWebSocketState: () => initialState,
  },
})

export const {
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
  clearSubscriptions,
  resetWebSocketState,
} = websocketSlice.actions

export default websocketSlice.reducer
