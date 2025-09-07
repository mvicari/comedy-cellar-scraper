// Load environment variables
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const compression = require('compression');
const helmet = require('helmet');
const WebSocket = require('ws');
const rateLimit = require('express-rate-limit');

// Custom modules
const ComprehensiveComedyCellarScraper = require('./comprehensive-scraper');
const ComedyCellarAPIClient = require('./lib/ComedyCellarAPIClient');
const AnalyticsStore = require('./lib/AnalyticsStore');
const logger = require('./utils/logger').child('Server');
const config = require('./config/default');

// Initialize API client and analytics store
const comedyCellarAPI = new ComedyCellarAPIClient();
const analyticsStore = new AnalyticsStore();

// Setup rate limiting
const apiLimiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests, please try again later'
});
    constructor() {
        this.baseURL = 'https://www.comedycellar.com/reservations/api';
        this.headers = {
            'Content-Type': 'application/json',
            'Accept': '*/*',
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            'Accept-Language': 'en-US,en;q=0.9',
            'Origin': 'https://www.comedycellar.com',
            'Referer': 'https://www.comedycellar.com/reservations-newyork/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Ch-Ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
            'Sec-Ch-Ua-Mobile': '?0',
            'Sec-Ch-Ua-Platform': '"Windows"',
            'Priority': 'u=1, i',
            'DNT': '1',
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1'
        };
        
        // API monitoring
        this.apiStats = {
            totalRequests: 0,
            successfulRequests: 0,
            failedRequests: 0,
            lastSuccess: null,
            lastFailure: null,
            successRate: 0
        };
        
        // Session persistence
        this.sessionCookies = null;
        this.lastSessionTime = null;
        this.sessionExpiry = null;
        this.sessionHealth = {
            isValid: false,
            lastHealthCheck: null,
            consecutiveFailures: 0,
            maxFailures: 3
        };
        
        // Rate limiting and circuit breaker
        this.rateLimiter = {
            lastRequestTime: 0,
            minDelayBetweenRequests: 1000, // 1 second minimum
            adaptiveDelay: 1000,
            maxDelay: 10000, // 10 seconds max
            backoffMultiplier: 1.5,
            jitterRange: 0.3 // 30% jitter
        };
        
        this.circuitBreaker = {
            state: 'CLOSED', // CLOSED, OPEN, HALF_OPEN
            failureCount: 0,
            failureThreshold: 5,
            recoveryTimeout: 30000, // 30 seconds
            lastFailureTime: null,
            successCount: 0,
            successThreshold: 3
        };
        
        // Fallback optimization
        this.fallbackOptimizer = {
            dateSuccessRate: new Map(), // Track success rate per date
            lastFallbackTime: null,
            fallbackCooldown: 60000, // 1 minute cooldown between fallbacks
            qualityThreshold: 0.8, // 80% quality threshold for API data
            hybridMode: false, // Whether to use hybrid API + web scraping
            dataComparison: {
                apiDataQuality: 0,
                webScrapingQuality: 0,
                lastComparison: null
            }
        };
    }

    async getShowsForDate(date, retryCount = 0) {
        const maxRetries = 3;
        const baseDelay = 2000; // 2 seconds base delay
        
        try {
            // console.log(`Attempting to fetch shows from Comedy Cellar API for date: ${date} (attempt ${retryCount + 1}/${maxRetries + 1})`);
            
            // Check if we should attempt API (fallback optimization)
            if (!this.shouldAttemptAPI(date)) {
                // console.log('📊 Fallback optimizer suggests skipping API attempt');
                return null;
            }
            
            // Enforce rate limiting
            await this.enforceRateLimit();
            
            // Update API stats
            this.apiStats.totalRequests++;
            
            // Create a persistent session with cookies
            const session = axios.create({
                baseURL: this.baseURL,
                headers: this.headers,
                timeout: 10000,
                withCredentials: true
            });
            
            // Step 1: Visit the main page to establish session (or reuse existing)
            // console.log('Step 1: Establishing session...');
            
            if (this.isSessionValid()) {
                const sessionAge = Math.round((Date.now() - this.lastSessionTime) / 1000);
                // console.log(`✅ Reusing existing session (age: ${sessionAge}s, valid: ${this.sessionHealth.isValid})`);
                session.defaults.headers.Cookie = this.sessionCookies;
            } else {
                try {
                    const sessionResponse = await session.get('https://www.comedycellar.com/reservations-newyork/');
                    // console.log('✅ Session established');
                    // console.log('Session cookies:', sessionResponse.headers['set-cookie']);
                    
                    // Store cookies for reuse
                    if (sessionResponse.headers['set-cookie']) {
                        this.sessionCookies = sessionResponse.headers['set-cookie'].join('; ');
                        this.lastSessionTime = Date.now();
                        
                        // Parse cookie expiry
                        const firstCookie = sessionResponse.headers['set-cookie'][0];
                        this.sessionExpiry = this.parseCookieExpiry(firstCookie);
                        
                        // Reset session health on new session
                        this.sessionHealth.consecutiveFailures = 0;
                        this.sessionHealth.isValid = true;
                        this.sessionHealth.lastHealthCheck = new Date().toISOString();
                        
                        // console.log(`Session expiry: ${this.sessionExpiry ? new Date(this.sessionExpiry).toISOString() : 'Unknown'}`);
                    }
                    
                    // Add human-like delay
                    await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
                } catch (error) {
                    console.warn('Session establishment failed:', error.message);
                }
            }
            
            // Step 2: Get the header token
            // console.log('Step 2: Getting header token...');
            const headerResponse = await session.post('/header', {});
            
            if (headerResponse.status !== 200 || !headerResponse.data.data.header) {
                console.warn('Failed to get header token from API');
                return null;
            }
            
            const headerToken = headerResponse.data.data.header;
            // console.log('✅ Got header token');
            
            // Add delay between header and getShows requests
            await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000));
            
            // Step 3: Set up headers with token and page creation timestamp
            const pageCreationTime = Math.floor(Date.now() / 1000);
            const enhancedHeaders = {
                ...this.headers,
                'X-Code-Localize': headerToken,
                'X-Page-Creation': pageCreationTime.toString(),
                // Add dynamic referer with date context
                'Referer': `https://www.comedycellar.com/reservations-newyork/?date=${date}`
            };
            
            // Step 4: Try to get shows data
            // console.log('Step 3: Fetching shows data...');
            const requestBody = { date: date };
            // console.log('Request body:', JSON.stringify(requestBody, null, 2));
            
            const response = await session.post('/getShows', requestBody, {
                headers: enhancedHeaders,
                validateStatus: function (status) {
                    return status < 500;
                }
            });

            // console.log('Response status:', response.status);
            // console.log('Response headers:', response.headers);
            // console.log('Response data:', response.data);
            
                    if (response.status === 200 && response.data && response.data.message === 'Ok' && response.data.data) {
                        // console.log(`✅ Successfully fetched shows from Comedy Cellar API for ${date}`);
                        // Update success stats
                        this.apiStats.successfulRequests++;
                        this.apiStats.lastSuccess = new Date().toISOString();
                        this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;
                        
                        // Update session health on success
                        this.updateSessionHealth(true);
                        
                        // Update rate limiting and circuit breaker on success
                        this.updateRateLimitDelay(true);
                        this.recordRequestResult(true);
                        
                        // Update fallback optimizer on success
                        this.updateDateSuccessRate(date, true);
                        
                        return this.transformAPIData(response.data.data);
            } else if (response.status === 500 && retryCount < maxRetries) {
                // Rate limiting or server error - retry with exponential backoff
                const delay = baseDelay * Math.pow(2, retryCount) + Math.random() * 1000;
                // console.log(`API returned 500 error, retrying in ${Math.round(delay)}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
                return this.getShowsForDate(date, retryCount + 1);
                    } else {
                        // console.log(`API returned status ${response.status}, falling back to web scraping`);
                        // Update failure stats
                        this.apiStats.failedRequests++;
                        this.apiStats.lastFailure = new Date().toISOString();
                        this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;
                        
                        // Update session health on failure
                        this.updateSessionHealth(false);
                        
                        // Update rate limiting and circuit breaker on failure
                        this.updateRateLimitDelay(false);
                        this.recordRequestResult(false);
                        
                        // Update fallback optimizer on failure
                        this.updateDateSuccessRate(date, false);
                        this.fallbackOptimizer.lastFallbackTime = Date.now();
                        
                        return null;
                    }
        } catch (error) {
            if (error.response && error.response.status === 500 && retryCount < maxRetries) {
                // Rate limiting or server error - retry with exponential backoff
                const delay = baseDelay * Math.pow(2, retryCount) + Math.random() * 1000;
                // console.log(`API error 500, retrying in ${Math.round(delay)}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
                return this.getShowsForDate(date, retryCount + 1);
            } else {
                // console.log('Comedy Cellar API unavailable, falling back to web scraping:', error.message);
                // Update failure stats
                this.apiStats.failedRequests++;
                this.apiStats.lastFailure = new Date().toISOString();
                this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;
                
                // Update session health on failure
                this.updateSessionHealth(false);
                
                // Update rate limiting and circuit breaker on failure
                this.updateRateLimitDelay(false);
                this.recordRequestResult(false);
                
                // Update fallback optimizer on failure
                this.updateDateSuccessRate(date, false);
                this.fallbackOptimizer.lastFallbackTime = Date.now();
                
                return null;
            }
        }
    }

    parseCookieExpiry(cookieString) {
        try {
            const expiryMatch = cookieString.match(/Expires=([^;]+)/);
            if (expiryMatch) {
                return new Date(expiryMatch[1]).getTime();
            }
        } catch (error) {
            console.warn('Error parsing cookie expiry:', error.message);
        }
        return null;
    }

    isSessionValid() {
        if (!this.sessionCookies || !this.lastSessionTime) {
            return false;
        }

        // Check if session is expired
        if (this.sessionExpiry && Date.now() > this.sessionExpiry) {
            // console.log('Session expired, need to refresh');
            return false;
        }

        // Check session age (max 5 minutes)
        const sessionAge = (Date.now() - this.lastSessionTime) / 1000;
        if (sessionAge > 300) {
            // console.log(`Session too old (${Math.round(sessionAge)}s), need to refresh`);
            return false;
        }

        // Check session health
        if (this.sessionHealth.consecutiveFailures >= this.sessionHealth.maxFailures) {
            // console.log('Session has too many consecutive failures, need to refresh');
            return false;
        }

        return true;
    }

    updateSessionHealth(success) {
        if (success) {
            this.sessionHealth.consecutiveFailures = 0;
            this.sessionHealth.isValid = true;
        } else {
            this.sessionHealth.consecutiveFailures++;
            if (this.sessionHealth.consecutiveFailures >= this.sessionHealth.maxFailures) {
                this.sessionHealth.isValid = false;
            }
        }
        this.sessionHealth.lastHealthCheck = new Date().toISOString();
    }

    getSessionInfo() {
        return {
            hasSession: !!this.sessionCookies,
            sessionAge: this.lastSessionTime ? Math.round((Date.now() - this.lastSessionTime) / 1000) : null,
            lastSessionTime: this.lastSessionTime ? new Date(this.lastSessionTime).toISOString() : null,
            sessionExpiry: this.sessionExpiry ? new Date(this.sessionExpiry).toISOString() : null,
            sessionValid: this.isSessionValid(),
            sessionHealth: this.sessionHealth
        };
    }

    // Rate limiting methods
    async enforceRateLimit() {
        const now = Date.now();
        const timeSinceLastRequest = now - this.rateLimiter.lastRequestTime;
        
        if (timeSinceLastRequest < this.rateLimiter.adaptiveDelay) {
            const delayNeeded = this.rateLimiter.adaptiveDelay - timeSinceLastRequest;
            // console.log(`⏱️ Rate limiting: waiting ${delayNeeded}ms before next request`);
            await new Promise(resolve => setTimeout(resolve, delayNeeded));
        }
        
        this.rateLimiter.lastRequestTime = Date.now();
    }

    updateRateLimitDelay(success) {
        if (success) {
            // Decrease delay on success (but not below minimum)
            this.rateLimiter.adaptiveDelay = Math.max(
                this.rateLimiter.minDelayBetweenRequests,
                this.rateLimiter.adaptiveDelay / this.rateLimiter.backoffMultiplier
            );
        } else {
            // Increase delay on failure (but not above maximum)
            this.rateLimiter.adaptiveDelay = Math.min(
                this.rateLimiter.maxDelay,
                this.rateLimiter.adaptiveDelay * this.rateLimiter.backoffMultiplier
            );
        }
        
        // Add jitter to prevent thundering herd
        const jitter = this.rateLimiter.adaptiveDelay * this.rateLimiter.jitterRange * (Math.random() - 0.5);
        this.rateLimiter.adaptiveDelay = Math.max(0, this.rateLimiter.adaptiveDelay + jitter);
        
        // console.log(`📊 Rate limit delay updated: ${Math.round(this.rateLimiter.adaptiveDelay)}ms (success: ${success})`);
    }

    // Circuit breaker methods
    canMakeRequest() {
        const now = Date.now();
        
        switch (this.circuitBreaker.state) {
            case 'CLOSED':
                return true;
                
            case 'OPEN':
                if (now - this.circuitBreaker.lastFailureTime > this.circuitBreaker.recoveryTimeout) {
                    // console.log('🔄 Circuit breaker: transitioning to HALF_OPEN');
                    this.circuitBreaker.state = 'HALF_OPEN';
                    this.circuitBreaker.successCount = 0;
                    return true;
                }
                return false;
                
            case 'HALF_OPEN':
                return true;
                
            default:
                return true;
        }
    }

    recordRequestResult(success) {
        if (success) {
            this.circuitBreaker.failureCount = 0;
            
            if (this.circuitBreaker.state === 'HALF_OPEN') {
                this.circuitBreaker.successCount++;
                if (this.circuitBreaker.successCount >= this.circuitBreaker.successThreshold) {
                    // console.log('✅ Circuit breaker: transitioning to CLOSED');
                    this.circuitBreaker.state = 'CLOSED';
                }
            }
        } else {
            this.circuitBreaker.failureCount++;
            this.circuitBreaker.lastFailureTime = Date.now();
            
            if (this.circuitBreaker.failureCount >= this.circuitBreaker.failureThreshold) {
                // console.warn('🚨 Circuit breaker: transitioning to OPEN');
                this.circuitBreaker.state = 'OPEN';
            }
        }
    }

    getCircuitBreakerInfo() {
        return {
            state: this.circuitBreaker.state,
            failureCount: this.circuitBreaker.failureCount,
            failureThreshold: this.circuitBreaker.failureThreshold,
            lastFailureTime: this.circuitBreaker.lastFailureTime ? new Date(this.circuitBreaker.lastFailureTime).toISOString() : null,
            successCount: this.circuitBreaker.successCount,
            successThreshold: this.circuitBreaker.successThreshold
        };
    }

    // Fallback optimization methods
    shouldAttemptAPI(date) {
        const dateSuccessRate = this.fallbackOptimizer.dateSuccessRate.get(date) || 1.0;
        const timeSinceLastFallback = this.fallbackOptimizer.lastFallbackTime ? 
            Date.now() - this.fallbackOptimizer.lastFallbackTime : Infinity;
        
        // Don't attempt API if:
        // 1. Circuit breaker is OPEN
        // 2. Date has very low success rate (< 20%)
        // 3. We just did a fallback recently (< 1 minute)
        if (!this.canMakeRequest()) {
            // console.warn('🚨 Circuit breaker is OPEN, skipping API attempt');
            return false;
        }
        
        if (dateSuccessRate < 0.2) {
            // console.warn(`📊 Date ${date} has low success rate (${(dateSuccessRate * 100).toFixed(1)}%), skipping API attempt`);
            return false;
        }
        
        if (timeSinceLastFallback < this.fallbackOptimizer.fallbackCooldown) {
            // console.log(`⏱️ Recent fallback (${Math.round(timeSinceLastFallback / 1000)}s ago), skipping API attempt`);
            return false;
        }
        
        return true;
    }

    updateDateSuccessRate(date, success) {
        const currentRate = this.fallbackOptimizer.dateSuccessRate.get(date) || 1.0;
        const newRate = success ? 
            Math.min(1.0, currentRate + 0.1) : // Increase on success
            Math.max(0.0, currentRate - 0.2);  // Decrease on failure
        
        this.fallbackOptimizer.dateSuccessRate.set(date, newRate);
        // console.log(`📊 Date ${date} success rate updated: ${(newRate * 100).toFixed(1)}%`);
    }

    assessDataQuality(apiData, webScrapingData) {
        if (!apiData || !webScrapingData) return { api: 0, web: 0 };
        
        const apiQuality = this.calculateDataQuality(apiData);
        const webQuality = this.calculateDataQuality(webScrapingData);
        
        this.fallbackOptimizer.dataComparison.apiDataQuality = apiQuality;
        this.fallbackOptimizer.dataComparison.webScrapingQuality = webQuality;
        this.fallbackOptimizer.dataComparison.lastComparison = new Date().toISOString();
        
        // console.log(`📊 Data quality assessment - API: ${(apiQuality * 100).toFixed(1)}%, Web: ${(webQuality * 100).toFixed(1)}%`);
        
        return { api: apiQuality, web: webQuality };
    }

    calculateDataQuality(data) {
        if (!data || !data.shows || data.shows.length === 0) return 0;
        
        let qualityScore = 0;
        const shows = data.shows;
        
        // Check for essential fields
        const hasEssentialFields = shows.every(show => 
            show.id && show.date && show.time && show.location
        );
        if (hasEssentialFields) qualityScore += 0.3;
        
        // Check for rich metadata (API data)
        const hasRichMetadata = shows.every(show => 
            show.cover !== undefined && show.available !== undefined && show.max !== undefined
        );
        if (hasRichMetadata) qualityScore += 0.4;
        
        // Check for comedian information
        const hasComedianInfo = shows.some(show => 
            show.comedians && show.comedians.length > 0
        );
        if (hasComedianInfo) qualityScore += 0.2;
        
        // Check for special show information
        const hasSpecialShows = shows.some(show => 
            show.isSpecialShow || show.showTitle
        );
        if (hasSpecialShows) qualityScore += 0.1;
        
        return Math.min(1.0, qualityScore);
    }

    shouldUseHybridMode() {
        const { apiDataQuality, webScrapingQuality } = this.fallbackOptimizer.dataComparison;
        
        // Use hybrid mode if both data sources have reasonable quality
        // and API quality is significantly better
        return apiDataQuality > 0.7 && webScrapingQuality > 0.5 && 
               apiDataQuality > webScrapingQuality + 0.2;
    }

    getFallbackOptimizerInfo() {
        const dateSuccessRates = {};
        for (const [date, rate] of this.fallbackOptimizer.dateSuccessRate) {
            dateSuccessRates[date] = Math.round(rate * 100) / 100;
        }
        
        return {
            dateSuccessRates,
            lastFallbackTime: this.fallbackOptimizer.lastFallbackTime ? 
                new Date(this.fallbackOptimizer.lastFallbackTime).toISOString() : null,
            fallbackCooldown: this.fallbackOptimizer.fallbackCooldown,
            qualityThreshold: this.fallbackOptimizer.qualityThreshold,
            hybridMode: this.fallbackOptimizer.hybridMode,
            dataComparison: this.fallbackOptimizer.dataComparison
        };
    }

    transformAPIData(apiData) {
        const shows = [];
        const showInfo = apiData.showInfo;
        
        if (!showInfo || !showInfo.shows) {
            return { shows: [], locations: {}, lastUpdated: new Date().toISOString(), totalShows: 0 };
        }

        const roomMapping = {
            1: { name: 'Comedy Cellar (MacDougal St)', code: 'macdougal' },
            2: { name: 'Village Underground', code: 'villageunderground' },
            3: { name: 'Fat Black Pussy Cat', code: 'fatblackpussycat' }
        };

        // console.log(`🎯 Transforming ${showInfo.shows.length} shows from API data for ${showInfo.date}`);

        showInfo.shows.forEach(show => {
            const room = roomMapping[show.roomId] || roomMapping[1];
            const time = this.formatTime(show.time);
            
            // Determine if this is a special show
            const isSpecialShow = this.detectSpecialShow(show);
            
            const transformedShow = {
                id: show.id,
                date: showInfo.date,
                displayDate: showInfo.date,
                time: time,
                location: room.name,
                city: room.code,
                comedians: show.comedians || [], // Preserve comedian information
                venue: room.code,
                cityCode: room.code,
                reservationUrl: `https://www.comedycellar.com/reservations-newyork/?showid=${show.id}`,
                // Special show information
                showTitle: isSpecialShow ? this.extractShowTitle(show) : null,
                showDescription: isSpecialShow ? this.extractShowDescription(show) : null,
                isSpecialShow: isSpecialShow,
                // Rich API data - these are the key advantages of using the API
                cover: show.cover,
                coverPrice: `$${show.cover}`,
                available: show.available,
                max: show.max,
                soldout: show.soldout,
                note: show.note,
                timestamp: show.timestamp,
                // Room information
                roomId: show.roomId,
                // Additional metadata from API
                dataSource: 'api', // Mark this as API data
                lastUpdated: new Date().toISOString()
            };

            shows.push(transformedShow);
        });

        return {
            shows: shows,
            locations: {
                macdougal: 'Comedy Cellar (MacDougal St)',
                fatblackpussycat: 'Fat Black Pussy Cat',
                villageunderground: 'Village Underground'
            },
            lastUpdated: new Date().toISOString(),
            totalShows: shows.length
        };
    }

    detectSpecialShow(show) {
        // Check if it's marked as special in the API
        if (show.special) return true;
        
        // Check if it has a note field (indicates special show with details)
        const hasSpecialNote = show.note && show.note.length > 0;
        
        // Check note for special show indicators
        if (hasSpecialNote) {
            const note = show.note.toLowerCase();
            const specialIndicators = [
                'special',
                'one-man show',
                'one man show',
                'one comic working on a new hour',
                'working on a new hour',
                'returns to',
                'an hour with',
                'presents',
                'work in progress',
                'secret',
                'guest',
                'new joke night',
                'chemistry set',
                'hot soup comedy',
                'not an ordinary cellar showcase',
                'this is not an ordinary'
            ];
            
            if (specialIndicators.some(indicator => note.includes(indicator))) {
                return true;
            }
        }
        
        // Check if it's a single comedian show (likely a special show)
        if (show.comedians && show.comedians.length === 1) {
            return true;
        }
        
        return false;
    }

    extractShowTitle(show) {
        // Extract the show title from the show data
        // The API description field often contains the show title
        
        // console.log('🎯 extractShowTitle called for show:', {
        //     id: show.id,
        //     description: show.description,
        //     comedians: show.comedians?.length,
        //     note: show.note?.substring(0, 100) + '...'
        // });
        
        // First, try to extract from the description field
        if (show.description) {
            // Remove time patterns from description (e.g., "10:30 An Hour With Louis Katz" -> "An Hour With Louis Katz")
            // Handles: "7pm", "10:30pm", "10:30", "pm", "am", etc.
            const timePattern = /^\d{1,2}:?\d{0,2}\s*(am|pm)?\s*/i;
            let title = show.description.replace(timePattern, '').trim();
            
            // Fix known typos in show titles
            if (title.includes('Work In Progresso Show')) {
                title = title.replace('Work In Progresso Show', 'Work In Progress Show');
                // console.log('🎯 Fixed typo: Work In Progresso Show -> Work In Progress Show');
            }
            
            if (title && title.length > 0) {
                // console.log('🎯 Title extracted from description:', title);
                return title;
            }
        }
        
        // Fallback: If there's a note with special show information, try to extract from it
        if (show.note) {
            const note = show.note.toLowerCase();
            
            // Check for specific patterns in the note
            if (note.includes('one-man show') || note.includes('one man show')) {
                // This is a one-man show, construct title from comedian name
                if (show.comedians && show.comedians.length === 1) {
                    const comedianName = show.comedians[0].name;
                    // console.log('🎯 Creating title for one-man show:', `An Hour with ${comedianName}`);
                    return `An Hour with ${comedianName}`;
                }
            }
            
            // Check for other special show patterns
            if (note.includes('work in progress')) {
                // console.log('🎯 Creating title for work in progress show');
                return 'Work In Progress Show';
            }
            
            if (note.includes('secret')) {
                // console.log('🎯 Creating title for secret show');
                return 'Secret Show';
            }
            
            if (note.includes('guest')) {
                // console.log('🎯 Creating title for guest show');
                return 'Guest Show';
            }
        }
        
        // If it's a single comedian show, create a title
        if (show.comedians && show.comedians.length === 1) {
            const comedianName = show.comedians[0].name;
            // console.log('🎯 Creating title for single comedian show:', `An Hour with ${comedianName}`);
            return `An Hour with ${comedianName}`;
        }
        
        // console.log('🎯 No title extracted for show');
        return null;
    }

    extractShowDescription(show) {
        // Use the note field if available, otherwise generate based on show type
        if (show.note) {
            // Clean up the note field
            let note = show.note.replace(/IMPORTANT MESSAGE ABOUT THIS SHOW:\n\n/, '').trim();
            // Remove pricing information for cleaner description
            note = note.replace(/There is a \$\d+ cover plus a two-item minimum per person at this show\./, '').trim();
            return note;
        }
        
        const description = show.description.toLowerCase();
        if (description.includes('returns to')) {
            return 'A special return performance!';
        } else if (description.includes('an hour with')) {
            return 'A special one-hour performance!';
        } else if (description.includes('work in progress')) {
            return 'A show with a secret headliner!';
        } else if (description.includes('presents')) {
            return 'A special presentation!';
        } else if (description.includes('new joke night')) {
            return 'A special new joke night show!';
        } else if (description.includes('chemistry set')) {
            return 'The Chemistry Set - a special comedy show!';
        } else if (description.includes('hot soup comedy')) {
            return 'Hot Soup Comedy Show!';
        } else {
            return 'Special show with surprise performers!';
        }
    }

    formatTime(timeString) {
        // Convert "19:00:00" to "7:00 pm"
        const [hours, minutes] = timeString.split(':');
        const hour = parseInt(hours);
        const ampm = hour >= 12 ? 'pm' : 'am';
        const displayHour = hour > 12 ? hour - 12 : (hour === 0 ? 12 : hour);
        return `${displayHour}:${minutes} ${ampm}`;
    }
const app = express();
const PORT = config.server.port;
const WEBSOCKET_PORT = config.websocket.port;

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
    cacheTimeSeconds: config.cache.timeSeconds || 300 // Using config value with fallback
};

// WebSocket server - will be attached to the HTTP server
let wss;
const connectedClients = new Set();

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
        // console.log('Scraping Comedy Cellar lineup data (next 30 days)...');
        const scraper = new ComprehensiveComedyCellarScraper();
        const data = await scraper.scrapeAllUpcomingShows(30); // Next 30 days

        if (data && data.shows && data.shows.length > 0) {
            // console.log(`Found ${data.shows.length} shows across ${Object.keys(data.venues || {}).length} cities`);
            return data;
        }

        // console.log('No data available from scraper');
        return null;

    } catch (error) {
        // console.error('Error scraping lineup data:', error.message);
        return null;
    }
}

// Function to fetch API data for all dates with shows
async function fetchAPIDataForAllDates(webData) {
    try {
        if (!webData || !webData.shows || webData.shows.length === 0) {
            // console.log('⚠️ No web data available for API enhancement');
            return null;
        }
        
        // Extract all unique dates from web data
        const uniqueDates = [...new Set(webData.shows.map(show => show.date))].sort();
        // console.log(`🎯 Found ${uniqueDates.length} unique dates to fetch API data for`);
        
        // Fetch API data for all dates in parallel (with rate limiting)
        const apiDataPromises = uniqueDates.map(async (date, index) => {
            // Add delay between requests to respect rate limits
            if (index > 0) {
                await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay
            }
            
            try {
                // console.log(`📡 Fetching API data for date: ${date} (${index + 1}/${uniqueDates.length})`);
                const dateData = await comedyCellarAPI.getShowsForDate(date);
                return dateData;
            } catch (error) {
                // console.warn(`⚠️ Failed to fetch API data for ${date}:`, error.message);
                return null;
            }
        });
        
        // Wait for all API requests to complete
        const apiResults = await Promise.all(apiDataPromises);
        
        // Combine all successful API results
        const allApiShows = [];
        let successCount = 0;
        
        apiResults.forEach((result, index) => {
            if (result && result.shows && result.shows.length > 0) {
                allApiShows.push(...result.shows);
                successCount++;
                // console.log(`✅ Successfully fetched ${result.shows.length} shows for ${uniqueDates[index]}`);
            } else {
                // console.log(`❌ No API data for ${uniqueDates[index]}`);
            }
        });
        
        // console.log(`🎉 API data fetch complete: ${successCount}/${uniqueDates.length} dates successful, ${allApiShows.length} total API shows`);
        
        if (allApiShows.length > 0) {
            return {
                shows: allApiShows,
                lastUpdated: new Date().toISOString()
            };
        }
        
        return null;
        
    } catch (error) {
        // console.error('❌ Error fetching API data for all dates:', error);
        return null;
    }
}

// Function to merge API data with web scraped data
function mergeAPIDataWithWebData(apiData, webData) {
    try {
        // console.log('🔄 Merging API data with web scraped data...');
        
        if (!apiData || !apiData.shows || !webData || !webData.shows) {
            // console.warn('⚠️ Missing data for merge, returning web data');
            return webData;
        }
        
        const mergedShows = [...webData.shows];
        const apiShows = apiData.shows;
        
        // Create a map of web shows by date and time for quick lookup
        const webShowMap = new Map();
        mergedShows.forEach(show => {
            const key = `${show.date}_${show.time}`;
            webShowMap.set(key, show);
        });
        
        // Merge API data into web shows (only merge, don't add new shows)
        let mergedCount = 0;
        apiShows.forEach(apiShow => {
            const key = `${apiShow.date}_${apiShow.time}`;
            const webShow = webShowMap.get(key);
            
            if (webShow) {
                // Merge API data into existing web show
                webShow.cover = apiShow.cover;
                webShow.coverPrice = apiShow.coverPrice;
                webShow.available = apiShow.available;
                webShow.max = apiShow.max;
                webShow.soldout = apiShow.soldout;
                webShow.note = apiShow.note;
                webShow.roomId = apiShow.roomId;
                webShow.dataSource = 'api';
                webShow.lastUpdated = apiShow.lastUpdated;
                
                // Merge special show information from API
                if (apiShow.isSpecialShow) {
                    webShow.isSpecialShow = apiShow.isSpecialShow;
                    webShow.showTitle = apiShow.showTitle;
                    webShow.showDescription = apiShow.showDescription;
                }
                
                mergedCount++;
            }
            // Don't add new API shows that don't exist in web data
            // This prevents stale/incorrect API data from appearing
        });
        
        // console.log(`✅ Successfully merged ${mergedCount} API shows with web data`);
        
        return {
            ...webData,
            shows: mergedShows,
            lastUpdated: new Date().toISOString()
        };
        
    } catch (error) {
        // console.error('❌ Error merging API data:', error);
        return webData; // Return web data as fallback
    }
}


// API Routes
app.get('/api/stats', apiLimiter, (req, res) => {
    res.json({
        apiStats: comedyCellarAPI.apiStats,
        sessionInfo: comedyCellarAPI.getSessionInfo(),
        rateLimiter: {
            adaptiveDelay: Math.round(comedyCellarAPI.rateLimiter.adaptiveDelay),
            minDelay: comedyCellarAPI.rateLimiter.minDelayBetweenRequests,
            maxDelay: comedyCellarAPI.rateLimiter.maxDelay,
            lastRequestTime: comedyCellarAPI.rateLimiter.lastRequestTime ? 
                new Date(comedyCellarAPI.rateLimiter.lastRequestTime).toISOString() : null
        },
        circuitBreaker: comedyCellarAPI.getCircuitBreakerInfo(),
        fallbackOptimizer: comedyCellarAPI.getFallbackOptimizerInfo(),
        cacheStats: {
            lastUpdated: lineupCache.lastUpdated,
            cacheAge: lineupCache.lastUpdated ? 
                Math.round((new Date() - new Date(lineupCache.lastUpdated)) / 1000) : null,
            totalShows: lineupCache.data ? lineupCache.data.shows.length : 0
        },
        timestamp: new Date().toISOString()
    });
});

app.get('/api/lineup', async (req, res) => {
    try {
        const { date, location } = req.query;
        
        // Check if cache is still valid
        const now = new Date();
        const cacheAge = lineupCache.lastUpdated ? 
            (now - new Date(lineupCache.lastUpdated)) / 1000 : Infinity;
        
        if (!lineupCache.data || cacheAge > lineupCache.cacheTimeSeconds) {
            // console.log('Cache expired or empty, fetching new data...');
            
            // Always get web scraped data first for comprehensive coverage
            // console.log('Fetching comprehensive data via web scraping...');
            const webData = await scrapeLineupData();
            
            // Fetch API data for ALL dates that have shows
            let apiData = null;
            if (webData && webData.shows && webData.shows.length > 0) {
                // console.log('🚀 Fetching API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
            }
            
            // Merge API data with web scraped data
            let mergedData = webData;
            if (apiData && webData) {
                // console.log('Merging API data with web scraped data...');
                mergedData = mergeAPIDataWithWebData(apiData, webData);
            } else if (apiData && !webData) {
                // console.log('Using API data only (web scraping failed)');
                mergedData = apiData;
            } else if (!apiData && webData) {
                // console.log('Using web scraped data only (API failed)');
                mergedData = webData;
            }
            
            if (mergedData) {
                lineupCache.data = mergedData;
                lineupCache.lastUpdated = now.toISOString();
                
                // Broadcast update to WebSocket clients
                broadcastToClients('lineup_update', mergedData);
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
        
        // Filter out shows without comedians (empty time slots)
        filteredShows = filteredShows.filter(show => {
            // Keep shows that have comedians OR are special shows with titles OR have valid notes
            const hasComedians = show.comedians && show.comedians.length > 0;
            const isSpecialShowWithTitle = show.isSpecialShow && show.showTitle;
            const hasValidNote = show.note && show.note.trim().length > 0;
            
            // Keep shows that have any of these criteria:
            // 1. Has comedians (regular shows)
            // 2. Is a special show with a title (like "Work In Progress Show")
            // 3. Has a valid note (like special show messages)
            return hasComedians || isSpecialShowWithTitle || hasValidNote;
        });
        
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
        // console.error('Error in /api/lineup:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/api/locations', (req, res) => {
    res.json(locations);
});

// Analytics endpoint with rate limiting
app.post('/api/analytics', apiLimiter, async (req, res) => {
    try {
        const { sessionId, events } = req.body;
        
        // Store analytics data in persistent storage
        const result = await analyticsStore.store(sessionId, events);
        
        logger.debug(`Received ${events.length} analytics events from ${sessionId}`);
        
        res.json({ success: true, received: events.length });
    } catch (error) {
        logger.error('Error in /api/analytics:', error);
        res.status(500).json({ error: 'Failed to store analytics' });
    }
});

// Get analytics data (admin endpoint)
app.get('/api/analytics', apiLimiter, async (req, res) => {
    try {
        const { limit = 100, event, sessionId, startTime, endTime } = req.query;
        
        const options = {
            limit: parseInt(limit),
            event,
            sessionId,
            startTime: startTime ? parseInt(startTime) : undefined,
            endTime: endTime ? parseInt(endTime) : undefined
        };
        
        // Query from persistent storage
        const results = await analyticsStore.query(options);
        const stats = await analyticsStore.getStats();
        
        logger.debug(`Analytics query returned ${results.length} results`);
        
        res.json({
            data: results,
            stats: stats,
            queryOptions: options
        });
    } catch (error) {
        logger.error('Error in /api/analytics GET:', error);
        res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
});

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Schedule data refresh using config cache time
const cronSchedule = `*/${Math.floor(config.cache.timeSeconds / 60)} * * * *`;
logger.info(`Setting up cron job to refresh data every ${Math.floor(config.cache.timeSeconds / 60)} minutes`);

cron.schedule(cronSchedule, async () => {
    // console.log('Scheduled data refresh...');
    
    // Get web scraped data for comprehensive coverage
    const webData = await scrapeLineupData();
    
    // Fetch API data for ALL dates that have shows
    let apiData = null;
    if (webData && webData.shows && webData.shows.length > 0) {
        // console.log('🚀 Scheduled refresh: Fetching API data for ALL dates with shows...');
        apiData = await fetchAPIDataForAllDates(webData);
    }
    
    // Merge data if both sources available
    let finalData = webData;
    if (apiData && webData) {
        finalData = mergeAPIDataWithWebData(apiData, webData);
    } else if (apiData && !webData) {
        finalData = apiData;
    }
    
    if (finalData) {
        lineupCache.data = finalData;
        lineupCache.lastUpdated = new Date().toISOString();
        // console.log('Data refreshed successfully');
        
        // Broadcast update to WebSocket clients
        broadcastToClients('lineup_update', finalData);
    }
});

// Start server
const server = app.listen(PORT, () => {
    logger.info(`Comedy Cellar Scraper running on http://localhost:${PORT}`);
    logger.info('Initial data fetch starting...');
    
    // Initialize WebSocket server on the same port
    wss = new WebSocket.Server({ server });
    logger.info(`WebSocket server running on port ${PORT}`);
    
    // Set up WebSocket connection handling
    wss.on('connection', (ws) => {
        logger.debug('WebSocket client connected');
        connectedClients.add(ws);
        
        ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                handleWebSocketMessage(ws, data);
            } catch (error) {
                // console.error('WebSocket message error:', error);
            }
        });
        
        ws.on('close', () => {
            // console.log('WebSocket client disconnected');
            connectedClients.delete(ws);
        });
        
        ws.on('error', (error) => {
            // console.error('WebSocket error:', error);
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
    
    // Initial data fetch with comprehensive API integration
    (async () => {
        try {
            // Get web scraped data for comprehensive coverage
            const webData = await scrapeLineupData();
            
            // Fetch API data for ALL dates that have shows
            let apiData = null;
            if (webData && webData.shows && webData.shows.length > 0) {
                logger.info('Initial fetch: Getting API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
            }
            
            // Merge data if both sources available
            let finalData = webData;
            if (apiData && webData) {
                finalData = mergeAPIDataWithWebData(apiData, webData);
            } else if (apiData && !webData) {
                finalData = apiData;
            }
            
            if (finalData) {
                lineupCache.data = finalData;
                lineupCache.lastUpdated = new Date().toISOString();
                logger.info(`Initial data loaded successfully with ${finalData.shows.length} shows`);
            }
        } catch (error) {
            logger.error('Initial data fetch failed:', error);
        }
    })();
});
