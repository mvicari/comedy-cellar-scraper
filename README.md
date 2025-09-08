# Comedy Cellar Lineup Tracker

A web application that scrapes and displays upcoming lineup information from all New York Comedy Cellar locations with calendar and location filtering capabilities.

## Features

- **Real-time Data Scraping**: Automatically fetches lineup data from Comedy Cellar's API and website
- **Multi-location Support**: Displays shows from all NYC Comedy Cellar locations:
  - MacDougal Street
  - Fat Black Pussy Cat  
  - Olive Tree
- **Calendar Filtering**: Filter shows by specific dates
- **Location Filtering**: Filter shows by venue
- **Responsive Design**: Works on desktop and mobile devices
- **Auto-refresh**: Data updates every 5 minutes automatically
- **Manual Refresh**: Click refresh button to get latest data immediately

## Setup Instructions

### Prerequisites

- Node.js (version 20 or higher)
- npm (comes with Node.js)

### Installation

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Start the Application**
   ```bash
   npm start
   ```

   For development with auto-restart:
   ```bash
   npm run dev
   ```

3. **Run Tests**
   ```bash
   npm test
   ```

4. **Access the Application**
   Open your browser and go to: `http://localhost:3000`

## Architecture

### Modular Design
The application follows a clean modular architecture for better maintainability:

```
├── config/              # Configuration management
├── middleware/          # Express middleware
├── services/            # Business logic services
├── routes/              # API route handlers
├── websocket/           # Real-time communication
├── test/               # Unit tests
└── public/             # Frontend assets
```

### Key Components
- **Configuration**: Centralized config management with environment support
- **Services**: Modular business logic (API client, scheduler, etc.)
- **Routes**: RESTful API endpoints with proper error handling
- **WebSocket**: Real-time updates and live data streaming
- **Tests**: Comprehensive unit test suite with Jest

## How It Works

### Data Scraping Strategy

The application uses a robust scraping approach to fetch lineup data:

1. **API-Based Scraping**:
   - Uses Comedy Cellar's internal API at `https://www.comedycellar.com/lineup/api/`
   - Extracts real-time data from multiple venues and dates
   - Handles timezone and date adjustments properly
   - Fetches up to 30 days of upcoming shows

2. **Caching**:
   - Data is cached for 5 minutes to avoid overwhelming the Comedy Cellar servers
   - Automatic refresh every 5 minutes via cron job

### API Endpoints

- `GET /api/lineup` - Get lineup data with optional filtering
  - Query parameters: `date`, `location`
- `GET /api/locations` - Get available locations
- `GET /` - Serve the main application

### Data Structure

Each show object contains:
```javascript
{
  date: "2025-01-15",
  time: "8:00 PM",
  location: "MacDougal Street",
  comedians: ["Comedian 1", "Comedian 2"],
  venue: "macdougal",
  reservationUrl: "https://..."
}
```

## Customization

### Adding New Locations

To add support for new Comedy Cellar locations, update the `locations` object in `server.js`:

```javascript
const locations = {
    'macdougal': 'MacDougal Street',
    'fatblackpussycat': 'Fat Black Pussy Cat',
    'olivetree': 'Olive Tree',
    'newlocation': 'New Location Name'
};
```

### Modifying Scraping Logic

The scraping logic is in the `scrapeLineupData()` function in `server.js`. You can modify this to:
- Change the API endpoint
- Adjust parsing logic
- Add new data fields
- Modify caching behavior

### Styling

The application uses modern CSS with:
- CSS Grid and Flexbox for layouts
- CSS custom properties for theming
- Responsive design principles
- Font Awesome icons

## Troubleshooting

### Common Issues

1. **No data showing**: 
   - Check if the Comedy Cellar website is accessible
   - Verify the API endpoint is still working
   - Check browser console for errors

2. **CORS errors**:
   - The server includes CORS headers, but if you're running from a different domain, you may need to adjust the CORS configuration

3. **Rate limiting**:
   - The application includes a 5-minute cache to prevent rate limiting
   - If you're still getting rate limited, increase the `cacheTimeSeconds` value

### Debugging

Enable debug logging by setting the environment variable:
```bash
DEBUG=* npm start
```

## Contributing

Feel free to submit issues and enhancement requests! Some areas for improvement:

- Add support for other Comedy Cellar locations (Las Vegas, etc.)
- Implement user accounts and favorite shows
- Add email notifications for favorite comedians
- Create a mobile app version
- Add show reviews and ratings

## Legal Notice

This application is for educational and personal use. Please respect Comedy Cellar's terms of service and don't overload their servers with requests. The application includes appropriate caching and rate limiting to be respectful of their resources.

## License

MIT License - feel free to use this code for your own projects!
