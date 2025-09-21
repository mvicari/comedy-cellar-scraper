export interface Comedian {
  name: string
  bio?: string
}

export interface Show {
  id?: string
  date: string
  displayDate?: string
  time: string
  venue: string
  location: string
  city: string
  cityCode: string
  comedians: (Comedian | string)[]
  reservationUrl?: string
  forwardUrl?: string
  website?: string
  externalUrl?: string
  url?: string
  soldout?: boolean
  almostSoldOut?: boolean
  cover?: number
  coverPrice?: number | string
  available?: number
  max?: number
  note?: string
  showDescription?: string
  showTitle?: string
  title?: string
  isSpecialShow?: boolean
  mint?: boolean
  roomId?: number
  timestamp?: number
  dataSource?: 'api' | 'web_scraping' | 'merged'
  lastUpdated?: string
}

export interface LineupResponse {
  shows: Show[]
  locations: Record<string, string>
  lastUpdated: string
  totalShows: number
  error?: string
}

export interface LineupQueryParams {
  date?: string
  location?: string
}

export interface VenueLocations {
  [key: string]: string
}
