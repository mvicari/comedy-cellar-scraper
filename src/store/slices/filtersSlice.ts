import { createSlice, PayloadAction } from '@reduxjs/toolkit'

export interface FiltersState {
  searchQuery: string
  dateFilter: string
  locationFilter: string
  timeFilter: string
  showSoldOut: boolean
  showAlmostSoldOut: boolean
  sortBy: 'date' | 'time' | 'venue' | 'popularity'
  sortOrder: 'asc' | 'desc'
}

const initialState: FiltersState = {
  searchQuery: '',
  dateFilter: '',
  locationFilter: '',
  timeFilter: '',
  showSoldOut: true,
  showAlmostSoldOut: true,
  sortBy: 'date',
  sortOrder: 'asc',
}

const filtersSlice = createSlice({
  name: 'filters',
  initialState,
  reducers: {
    setSearchQuery: (state, action: PayloadAction<string>) => {
      state.searchQuery = action.payload
    },
    setDateFilter: (state, action: PayloadAction<string>) => {
      state.dateFilter = action.payload
    },
    setLocationFilter: (state, action: PayloadAction<string>) => {
      state.locationFilter = action.payload
    },
    setTimeFilter: (state, action: PayloadAction<string>) => {
      state.timeFilter = action.payload
    },
    setShowSoldOut: (state, action: PayloadAction<boolean>) => {
      state.showSoldOut = action.payload
    },
    setShowAlmostSoldOut: (state, action: PayloadAction<boolean>) => {
      state.showAlmostSoldOut = action.payload
    },
    setSortBy: (state, action: PayloadAction<FiltersState['sortBy']>) => {
      state.sortBy = action.payload
    },
    setSortOrder: (state, action: PayloadAction<FiltersState['sortOrder']>) => {
      state.sortOrder = action.payload
    },
    clearAllFilters: (state) => {
      state.searchQuery = ''
      state.dateFilter = ''
      state.locationFilter = ''
      state.timeFilter = ''
      state.showSoldOut = true
      state.showAlmostSoldOut = true
    },
    resetFilters: () => initialState,
  },
})

export const {
  setSearchQuery,
  setDateFilter,
  setLocationFilter,
  setTimeFilter,
  setShowSoldOut,
  setShowAlmostSoldOut,
  setSortBy,
  setSortOrder,
  clearAllFilters,
  resetFilters,
} = filtersSlice.actions

export default filtersSlice.reducer
