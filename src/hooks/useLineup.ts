import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchLineup } from '@/services/api'
import type { LineupQueryParams, LineupResponse } from '@/types/show'
import { useEnhancedWebSocket } from './useEnhancedWebSocket'
import { useAppDispatch } from '@/store'
import { setLastRefreshTime } from '@/store/slices/uiSlice'

export const LINEUP_QUERY_KEY = ['lineup']

export function useLineup(params?: LineupQueryParams) {
  const queryClient = useQueryClient()
  const dispatch = useAppDispatch()

  const wsUrl = typeof window !== 'undefined'
    ? window.location.origin.replace(/^http/, 'ws')
    : ''

  const { subscribe, unsubscribe, send, isConnected } = useEnhancedWebSocket(wsUrl, {
    lineup_update: (data: LineupResponse) => {
      // Update React Query cache with new data
      queryClient.setQueryData([...LINEUP_QUERY_KEY, params], data)
      
      // Update last refresh time in Redux
      dispatch(setLastRefreshTime(new Date().toISOString()))
    }
  })

  useEffect(() => {
    if (isConnected) {
      subscribe('lineup_updates')
      send('request_lineup')
      
      return () => {
        unsubscribe('lineup_updates')
      }
    }
  }, [subscribe, unsubscribe, send, isConnected])

  const query = useQuery({
    queryKey: [...LINEUP_QUERY_KEY, params],
    queryFn: () => fetchLineup(params),
    staleTime: 1000 * 60, // 1 minute
    retry: 2,
    refetchOnWindowFocus: false,
  })

  // Update last refresh time when data is fetched
  useEffect(() => {
    if (query.dataUpdatedAt) {
      dispatch(setLastRefreshTime(new Date(query.dataUpdatedAt).toISOString()))
    }
  }, [query.dataUpdatedAt, dispatch])

  return {
    ...query,
    isConnected,
  }
}
