import axios, { AxiosError } from 'axios'
import type { LineupResponse, LineupQueryParams, VenueLocations } from '@/types/show'

const api = axios.create({
  baseURL: '/api',
  timeout: 10000,
})

// Request interceptor for debugging
api.interceptors.request.use((config) => {
  console.debug('API Request:', config.method?.toUpperCase(), config.url, config.params)
  return config
})

// Response interceptor for error handling
api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    console.error('API Error:', error.response?.status, error.message)
    return Promise.reject(error)
  }
)

export async function fetchLineup(params?: LineupQueryParams): Promise<LineupResponse> {
  try {
    const { data } = await api.get<LineupResponse>('/lineup', { params })
    return data
  } catch (error) {
    console.error('Failed to fetch lineup:', error)
    throw error
  }
}

export async function fetchLocations(): Promise<VenueLocations> {
  try {
    const { data } = await api.get<VenueLocations>('/locations')
    return data
  } catch (error) {
    console.error('Failed to fetch locations:', error)
    throw error
  }
}

export async function refreshCache(): Promise<{ success: boolean; message: string }> {
  try {
    const { data } = await api.post('/refresh-cache')
    return data
  } catch (error) {
    console.error('Failed to refresh cache:', error)
    throw error
  }
}

export { type LineupQueryParams, type LineupResponse, type VenueLocations }
export default api
