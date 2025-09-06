const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const compression = require('compression');
const helmet = require('helmet');
const WebSocket = require('ws');
const ComprehensiveComedyCellarScraper = require('./comprehensive-scraper');

const app = express();
const PORT = process.env.PORT || 3000;
const WEBSOCKET_PORT = process.env.WEBSOCKET_PORT || 8080;

// Middleware
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'", "ws:", "wss:"],
            fontSrc: ["'self'", "https://cdnjs.cloudflare.com"]
        }
    }
}));
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));

// In-memory cache for lineup data
let lineupCache = {
    data: null,
    lastUpdated: null,
    cacheTimeSeconds: 300 // 5 minutes
};

// WebSocket server - will be attached to the HTTP server
let wss;
const connectedClients = new Set();

// Analytics storage
const analyticsData = [];

// WebSocket connection handling will be set up after server starts

// Handle WebSocket messages
function handleWebSocketMessage(ws, data) {
    const { type, payload } = data;
    
    switch (type) {
        case 'ping':
            ws.send(JSON.stringify({ type: 'pong' }));
            break;
        case 'subscribe':
            // Handle subscription logic
            break;
        case 'unsubscribe':
            // Handle unsubscription logic
            break;
        case 'request_lineup':
            if (lineupCache.data) {
                ws.send(JSON.stringify({
                    type: 'lineup_update',
                    payload: lineupCache.data
                }));
            }
            break;
    }
}

// Broadcast to all connected clients
function broadcastToClients(type, payload) {
    const message = JSON.stringify({ type, payload });
    connectedClients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(message);
        }
    });
}

// Comedy Cellar locations - NYC only (matching website names)
const locations = {
    'macdougal': 'Comedy Cellar (MacDougal St)',
    'fatblackpussycat': 'Fat Black Pussy Cat',
    'villageunderground': 'Village Underground'
};


// Function to scrape lineup data from Comedy Cellar API
async function scrapeLineupData() {
    try {
        console.log('Scraping Comedy Cellar lineup data (next 30 days)...');
        const scraper = new ComprehensiveComedyCellarScraper();
        const data = await scraper.scrapeAllUpcomingShows(30); // Next 30 days

        if (data && data.shows && data.shows.length > 0) {
            console.log(`Found ${data.shows.length} shows across ${Object.keys(data.venues || {}).length} cities`);
            return data;
        }

        console.log('No data available from scraper');
        return null;

    } catch (error) {
        console.error('Error scraping lineup data:', error.message);
        return null;
    }
}


// API Routes
app.get('/api/lineup', async (req, res) => {
    try {
        const { date, location } = req.query;
        
        // Check if cache is still valid
        const now = new Date();
        const cacheAge = lineupCache.lastUpdated ? 
            (now - new Date(lineupCache.lastUpdated)) / 1000 : Infinity;
        
        if (!lineupCache.data || cacheAge > lineupCache.cacheTimeSeconds) {
            console.log('Cache expired or empty, fetching new data...');
            const newData = await scrapeLineupData();
            if (newData) {
                lineupCache.data = newData;
                lineupCache.lastUpdated = now.toISOString();
                
                // Broadcast update to WebSocket clients
                broadcastToClients('lineup_update', newData);
            }
        }
        
        if (!lineupCache.data) {
            return res.json({
                shows: [],
                locations: locations,
                lastUpdated: new Date().toISOString(),
                totalShows: 0,
                error: 'Unable to fetch real Comedy Cellar data - please try again later'
            });
        }
        
        let filteredShows = lineupCache.data.shows || [];
        
        // Filter by date if provided
        if (date) {
            filteredShows = filteredShows.filter(show =>
                // Use displayDate for filtering to match how shows are grouped/displayed
                (show.displayDate || show.date) === date || (show.displayDate || show.date).startsWith(date)
            );
        }
        
        // Filter by location if provided
        if (location) {
            filteredShows = filteredShows.filter(show => 
                show.venue === location || 
                show.location.toLowerCase().includes(location.toLowerCase()) ||
                show.city === location ||
                show.cityCode === location
            );
        }
        
        res.json({
            shows: filteredShows,
            locations: locations,
            lastUpdated: lineupCache.lastUpdated,
            totalShows: filteredShows.length
        });
        
    } catch (error) {
        console.error('Error in /api/lineup:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/api/locations', (req, res) => {
    res.json(locations);
});

// Analytics endpoint
app.post('/api/analytics', (req, res) => {
    try {
        const { sessionId, events } = req.body;
        
        // Store analytics data
        analyticsData.push({
            sessionId,
            events,
            timestamp: Date.now(),
            ip: req.ip,
            userAgent: req.get('User-Agent')
        });
        
        // Keep only last 1000 entries to prevent memory issues
        if (analyticsData.length > 1000) {
            analyticsData.splice(0, analyticsData.length - 1000);
        }
        
        res.json({ success: true, received: events.length });
    } catch (error) {
        console.error('Error in /api/analytics:', error);
        res.status(500).json({ error: 'Failed to store analytics' });
    }
});

// Get analytics data (admin endpoint)
app.get('/api/analytics', (req, res) => {
    try {
        const { limit = 100, event } = req.query;
        
        let filteredData = analyticsData;
        
        if (event) {
            filteredData = analyticsData.filter(entry => 
                entry.events.some(e => e.event === event)
            );
        }
        
        const limitedData = filteredData
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, parseInt(limit));
        
        res.json({
            data: limitedData,
            total: analyticsData.length,
            filtered: filteredData.length
        });
    } catch (error) {
        console.error('Error in /api/analytics GET:', error);
        res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
});

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Schedule data refresh every 5 minutes
cron.schedule('*/5 * * * *', async () => {
    console.log('Scheduled data refresh...');
    const newData = await scrapeLineupData();
    if (newData) {
        lineupCache.data = newData;
        lineupCache.lastUpdated = new Date().toISOString();
        console.log('Data refreshed successfully');
    }
});

// Start server
const server = app.listen(PORT, () => {
    console.log(`Comedy Cellar Scraper running on http://localhost:${PORT}`);
    console.log('Initial data fetch...');
    
    // Initialize WebSocket server on the same port
    wss = new WebSocket.Server({ server });
    console.log(`WebSocket server running on same port as HTTP server`);
    
    // Set up WebSocket connection handling
    wss.on('connection', (ws) => {
        console.log('WebSocket client connected');
        connectedClients.add(ws);
        
        ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                handleWebSocketMessage(ws, data);
            } catch (error) {
                console.error('WebSocket message error:', error);
            }
        });
        
        ws.on('close', () => {
            console.log('WebSocket client disconnected');
            connectedClients.delete(ws);
        });
        
        ws.on('error', (error) => {
            console.error('WebSocket error:', error);
            connectedClients.delete(ws);
        });
        
        // Send initial lineup data
        if (lineupCache.data) {
            ws.send(JSON.stringify({
                type: 'lineup_update',
                payload: lineupCache.data
            }));
        }
    });
    
    // Initial data fetch
    scrapeLineupData().then(data => {
        if (data) {
            lineupCache.data = data;
            lineupCache.lastUpdated = new Date().toISOString();
            console.log('Initial data loaded successfully');
        }
    });
});
