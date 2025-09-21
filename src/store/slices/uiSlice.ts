import { createSlice, PayloadAction } from '@reduxjs/toolkit'

export interface UIState {
  isFiltersExpanded: boolean
  isMobileMenuOpen: boolean
  theme: 'light' | 'dark' | 'auto'
  viewMode: 'grid' | 'list'
  showDetails: boolean
  lastRefreshTime: string | null
  notifications: Notification[]
  isLoading: boolean
  error: string | null
}

export interface Notification {
  id: string
  type: 'success' | 'error' | 'warning' | 'info'
  title: string
  message: string
  timestamp: number
  autoHide?: boolean
  duration?: number
}

const initialState: UIState = {
  isFiltersExpanded: true,
  isMobileMenuOpen: false,
  theme: 'light',
  viewMode: 'list',
  showDetails: false,
  lastRefreshTime: null,
  notifications: [],
  isLoading: false,
  error: null,
}

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    toggleFiltersExpanded: (state) => {
      state.isFiltersExpanded = !state.isFiltersExpanded
    },
    setFiltersExpanded: (state, action: PayloadAction<boolean>) => {
      state.isFiltersExpanded = action.payload
    },
    toggleMobileMenu: (state) => {
      state.isMobileMenuOpen = !state.isMobileMenuOpen
    },
    setMobileMenuOpen: (state, action: PayloadAction<boolean>) => {
      state.isMobileMenuOpen = action.payload
    },
    setTheme: (state, action: PayloadAction<UIState['theme']>) => {
      state.theme = action.payload
    },
    setViewMode: (state, action: PayloadAction<UIState['viewMode']>) => {
      state.viewMode = action.payload
    },
    toggleViewMode: (state) => {
      state.viewMode = state.viewMode === 'grid' ? 'list' : 'grid'
    },
    setShowDetails: (state, action: PayloadAction<boolean>) => {
      state.showDetails = action.payload
    },
    setLastRefreshTime: (state, action: PayloadAction<string>) => {
      state.lastRefreshTime = action.payload
    },
    addNotification: (state, action: PayloadAction<Omit<Notification, 'id' | 'timestamp'>>) => {
      const notification: Notification = {
        ...action.payload,
        id: crypto.randomUUID(),
        timestamp: Date.now(),
      }
      state.notifications.push(notification)
    },
    removeNotification: (state, action: PayloadAction<string>) => {
      state.notifications = state.notifications.filter(n => n.id !== action.payload)
    },
    clearNotifications: (state) => {
      state.notifications = []
    },
    setLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload
    },
    setError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload
    },
    clearError: (state) => {
      state.error = null
    },
  },
})

export const {
  toggleFiltersExpanded,
  setFiltersExpanded,
  toggleMobileMenu,
  setMobileMenuOpen,
  setTheme,
  setViewMode,
  toggleViewMode,
  setShowDetails,
  setLastRefreshTime,
  addNotification,
  removeNotification,
  clearNotifications,
  setLoading,
  setError,
  clearError,
} = uiSlice.actions

export default uiSlice.reducer
