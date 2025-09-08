import axios from 'axios';

const api = axios.create({
  baseURL: '/api'
});

export interface LineupQueryParams {
  [key: string]: string | number | undefined;
}

export async function fetchLineup(params?: LineupQueryParams) {
  const { data } = await api.get('/lineup', { params });
  return data;
}

export default api;
