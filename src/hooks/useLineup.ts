import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchLineup, LineupQueryParams } from '../services/api';
import { useWebSocket } from './useWebSocket';

export const LINEUP_QUERY_KEY = ['lineup'];

export function useLineup(params?: LineupQueryParams) {
  const queryClient = useQueryClient();

  const wsUrl = typeof window !== 'undefined'
    ? window.location.origin.replace(/^http/, 'ws')
    : '';

  const { send } = useWebSocket(wsUrl, {
    lineup_update: data => {
      queryClient.setQueryData(LINEUP_QUERY_KEY, data);
    }
  });

  useEffect(() => {
    send('subscribe', { type: 'lineup_updates' });
    send('request_lineup');
    return () => {
      send('unsubscribe', { type: 'lineup_updates' });
    };
  }, [send]);

  return useQuery({
    queryKey: [...LINEUP_QUERY_KEY, params],
    queryFn: () => fetchLineup(params),
    staleTime: 1000 * 60
  });
}
