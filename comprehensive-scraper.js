const axios = require('axios');
const cheerio = require('cheerio');

// Load logger if available, otherwise create a basic console logger
let logger;
try {
    logger = require('./utils/logger').child('Scraper');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

// Load config if available, otherwise use defaults
let config;
try {
    config = require('./config/default');
} catch (error) {
    config = {
        scraping: {
            daysAhead: 30,
            delayMs: 100
        }
    };
}

class ComprehensiveComedyCellarScraper {
    constructor() {
        this.baseUrl = 'https://www.comedycellar.com';
        this.apiUrl = 'https://www.comedycellar.com/lineup/api/';
        this.venues = {
            newyork: 'New York'
        };
        this.venueNames = {
            newyork: {
                macdougal: 'MacDougal Street',
                fatblackpussycat: 'Fat Black Pussy Cat',
                villageunderground: 'Village Underground'
            }
        };
    }

    /**
     * Scrape all upcoming shows from Comedy Cellar
     * @param {number} daysAhead - Number of days ahead to scrape (defaults to config value or 30)
     * @returns {Promise<Object>} - Shows data with metadata
     */
    async scrapeAllUpcomingShows(daysAhead = config.scraping.daysAhead || 30) {
        try {
            logger.info(`Scraping Comedy Cellar shows for next ${daysAhead} days...`);

            const allShows = [];
            const today = new Date();

            // Generate date range starting from today
            // Include an extra day to catch shows that start after midnight
            const dates = [];
            for (let i = 0; i < daysAhead + 1; i++) {
                const date = new Date(today);
                date.setDate(today.getDate() + i);
                dates.push(date.toISOString().split('T')[0]);
            }

            // Scrape each venue and date combination
            for (const [venueCode, venueName] of Object.entries(this.venues)) {
                logger.debug(`Scraping ${venueName} (${venueCode})...`);

                for (const date of dates) {
                    try {
                        const shows = await this.scrapeVenueDate(venueCode, date);
                        if (shows && shows.length > 0) {
                            logger.debug(`${date}: ${shows.length} shows found for ${venueCode}`);
                            allShows.push(...shows);
                        }

                        // Add small delay to be respectful
                        await new Promise(resolve => setTimeout(resolve, 100));
                    } catch (error) {
                        logger.warn(`Error scraping ${date}: ${error.message}`);
                    }
                }
            }

            // Remove duplicates and filter out past shows using NY timezone
            const uniqueShows = this.removeDuplicates(allShows);

            // Get current date and time in New York
            const now = new Date();
            const timeZone = 'America/New_York';
            const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
            const timeFormatter = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

            const currentDateNY = dateFormatter.format(now);
            const currentTimeNY = timeFormatter.format(now);

            logger.debug(`Current NY date: ${currentDateNY}, time: ${currentTimeNY}`);

            // Filter out shows that have already passed
            const futureShows = uniqueShows.filter(show => {
                // If show is on a future date, keep it
                if (show.date > currentDateNY) {
                    return true;
                }

                // If show is today, check if the time hasn't passed yet
                if (show.date === currentDateNY) {
                    const showTime = this.convertTo24Hour(show.time);
                    if (showTime) {
                        // Special handling for late shows (after midnight)
                        if (showTime < '06:00:00') {
                            // Late shows are always future (they happen tonight/early morning)
                            logger.debug(`Keeping late show ${show.time} (${showTime}) as future show`);
                            return true;
                        } else if (showTime > currentTimeNY) {
                            // Regular show that hasn't started yet
                            return true;
                        }
                    }
                }

                return false;
            });

            futureShows.sort((a, b) => {
                if (a.date !== b.date) return a.date.localeCompare(b.date);
                if (a.time !== b.time) return this.compareShowTimes(a.time, b.time);
                return a.location.localeCompare(b.location);
            });

            logger.info(`Total unique shows found: ${uniqueShows.length}`);
            logger.info(`Future shows (after ${currentDateNY} ${currentTimeNY}): ${futureShows.length}`);

	            // Keep all future shows for display (even if their displayDate was
	            // shifted to the previous day for late-night grouping).
	            const currentDisplayShows = futureShows;

            logger.debug(`Shows for display (displayDate >= ${currentDateNY}): ${currentDisplayShows.length}`);

            // Add data source indicator to each show
            const showsWithSource = currentDisplayShows.map(show => ({
                ...show,
                dataSource: 'web_scraping',
                lastUpdated: new Date().toISOString()
            }));

            return {
                shows: showsWithSource,
                lastUpdated: new Date().toISOString(),
                source: 'comprehensive_scraper',
                totalShows: showsWithSource.length,
                venues: this.venues,
                dateRange: {
                    start: dates[0],
                    end: dates[dates.length - 1],
                    days: dates.length
                }
            };
        } catch (error) {
            logger.error(`Error in comprehensive scraping: ${error.message}`);
            logger.error(`Stack trace: ${error.stack}`);
            return null;
        }
    }

    /**
     * Scrape shows for a specific venue and date
     * @param {string} venueCode - Venue code
     * @param {string} date - Date in YYYY-MM-DD format
     * @returns {Promise<Array>} - Array of shows for this venue and date
     */
    async scrapeVenueDate(venueCode, date) {
        try {
            const response = await axios.post(this.apiUrl,
                `action=cc_get_shows&json=${JSON.stringify({
                    date,
                    venue: venueCode,
                    type: 'lineup'
                })}`,
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
                        Referer: 'https://www.comedycellar.com/new-york-line-up/'
                    },
                    timeout: 10000
                }
            );

                if (response.data && response.data.show && response.data.show.html) {
                    const $ = cheerio.load(response.data.show.html);
                    const shows = this.extractShowsFromHtml($, date, venueCode);
                    // Optionally enrich via reservation page (disabled by default for speed)
                    if (config.scraping && config.scraping.enrichReservationAlmost) {
                        await this.markAlmostSoldOutFromReservation(shows);
                    }
                    return shows;
                }

            return [];
        } catch (error) {
            logger.warn(`Error scraping venue ${venueCode} on ${date}: ${error.message}`);
            return [];
        }
    }

    /**
     * Extract shows from HTML
     * @param {CheerioAPI} $ - Cheerio API instance
     * @param {string} date - Date in YYYY-MM-DD format
     * @param {string} venueCode - Venue code
     * @returns {Array} - Array of shows
     */
    extractShowsFromHtml($, date, venueCode) {
        const shows = [];

        $('.set-header').each((i, elem) => {
            const $header = $(elem);
            const $lineup = $header.next('.lineup');

            if ($lineup.length > 0) {
                const showData = this.parseShowFromStructure($, $header, $lineup, date, venueCode);
                if (showData) {
                    shows.push(showData);
                }
            }
        });

        return shows;
    }

    /**
     * Parse show details from HTML structure
     * @param {CheerioAPI} $ - Cheerio API instance
     * @param {Cheerio} $header - Header element
     * @param {Cheerio} $lineup - Lineup element
     * @param {string} date - Date in YYYY-MM-DD format
     * @param {string} venueCode - Venue code
     * @returns {Object|null} - Show data or null if parsing failed
     */
    parseShowFromStructure($, $header, $lineup, date, _venueCode) {
        try {
            // Extract time and venue from header
            const headerText = $header.text();
            // Match times with or without minutes (e.g., "7pm" or "7:00 pm")
            const timeMatch = headerText.match(/(\d{1,2}(?::\d{2})?\s*[ap]m)/i);

            if (!timeMatch) {
                return null;
            }

            let time = timeMatch[1];
            // Add minutes if not present (e.g., "7pm" -> "7:00 pm")
            if (!time.includes(':')) {
                time = time.replace(/(\d{1,2})\s*([ap]m)/i, '$1:00 $2');
            }

            // Keep original date for filtering, will adjust displayDate later
            const showDate = date;

            // Extract venue from header or use default
            // Match various venue name patterns from the Comedy Cellar website
            const venuePatterns = [
                /\b(Comedy Cellar|Village Underground|Fat Black Pussycat|MacDougal Street|MacDougal|Fat Black|Village)\b/i,
                /\b(main stage|main room|main)\b/i,
                /\b(the cellar|cellar)\b/i
            ];

            let venue = 'Comedy Cellar (MacDougal St)'; // Default to main location
            let venueCode = 'macdougal'; // Default venue code
            let room = null; // e.g., Bar or Lounge for FBPC

            for (const pattern of venuePatterns) {
                const match = headerText.match(pattern);
                if (match) {
                    venue = match[1];
                    venueCode = this.getVenueCode(venue);
                    break; // Use first match found
                }
            }

            // Detect FBPC sub-room when present: "Fat Black Pussycat (Bar|Lounge)"
            const fbpcRoomMatch = headerText.match(/Fat\s*Black\s*Pussycat\s*\((Bar|Lounge)\)/i);
            if (fbpcRoomMatch) {
                venueCode = 'fatblackpussycat';
                venue = 'Fat Black Pussy Cat';
                room = fbpcRoomMatch[1];
            }

            // Detect acronym: "FBPC" (e.g., "Hot Soup in the FBPC")
            if (/\bFBPC\b/i.test(headerText)) {
                venueCode = 'fatblackpussycat';
                venue = 'Fat Black Pussy Cat';
            }

            // Detect Mint Comedy streaming
            let isMint = /Mint\s*Comedy/i.test(headerText) || /Mint\s*Comedy/i.test($lineup.text());
            // Normalize venue for Mint streams to Village Underground
            if (isMint) {
                venueCode = 'villageunderground';
                venue = 'Village Underground';
            }

            // Detect "almost sold out" label if present in the surrounding block
            const hasAlmostSoldOut = ($header.closest('div').find('.almost-sold-out').length > 0)
                || ($lineup.find('.almost-sold-out').length > 0);

            // Handle specific venue name mappings
            if (venue.toLowerCase() === 'comedy cellar' || venue.toLowerCase() === 'macdougal' ||
                venue.toLowerCase() === 'cellar' || venue.toLowerCase() === 'the cellar' ||
                venue.toLowerCase() === 'main' || venue.toLowerCase() === 'main stage' ||
                venue.toLowerCase() === 'main room') {
                venue = 'Comedy Cellar (MacDougal St)';
                venueCode = 'macdougal';
            } else if (venue.toLowerCase() === 'fat black') {
                venue = 'Fat Black Pussy Cat';
                venueCode = 'fatblackpussycat';
            } else if (venue.toLowerCase() === 'village') {
                venue = 'Village Underground';
                venueCode = 'villageunderground';
            }

            // Filter out show titles that might be mistaken for venues
            const showTitlePatterns = [
                /an hour with/i,
                /residencies/i,
                /upcoming one-offs/i,
                /streaming on/i,
                /mint comedy/i
            ];

            if (showTitlePatterns.some(pattern => pattern.test(headerText))) {
                venue = 'Comedy Cellar (MacDougal St)'; // Use proper main location name
                venueCode = 'macdougal'; // Use proper venue code
            }

            // Extract comedians and special shows from lineup
            const comedians = [];
            let showTitle = null;
            let showDescription = null;

            $lineup.find('.set-content').each((i, content) => {
                const $content = $(content);
                const nameElement = $content.find('.name');

                if (nameElement.length > 0) {
                    const nameText = nameElement.text().trim();

                    // Check if this is a special show (contains "Show" or other special show indicators)
                    const specialShowIndicators = [
                        'show',
                        'an hour with',
                        'returns to',
                        'presents',
                        'special',
                        'guest',
                        'secret',
                        'work in progress',
                        'come to papa',
                        'hot soup'
                    ];

                    const isSpecialShow = specialShowIndicators.some(indicator =>
                        nameText.toLowerCase().includes(indicator)
                    ) && (
                        !nameText.includes(' ') || // Single word with special indicator
                        nameText.toLowerCase().includes('work in progress') ||
                        nameText.toLowerCase().includes('secret') ||
                        nameText.toLowerCase().includes('special') ||
                        nameText.toLowerCase().includes('guest') ||
                        nameText.toLowerCase().includes('an hour with') ||
                        nameText.toLowerCase().includes('returns to') ||
                        nameText.toLowerCase().includes('presents')
                    );

                    if (isSpecialShow) {
                        // This is a special show
                        // Normalize known titles
                        if (/come\s*to\s*papa/i.test(nameText)) {
                            showTitle = 'Come To Papa';
                        } else if (/hot\s*soup/i.test(nameText)) {
                            showTitle = 'Hot Soup in the FBPC';
                        } else {
                            showTitle = nameText;
                        }

                        // Fix the typo in the title: "progresso" -> "progress"
                        showTitle = showTitle.replace(/progresso/gi, 'Progress');

                        // Provide specific descriptions for known special shows
                        if (nameText.toLowerCase().includes('work in progress')) {
                            showDescription = 'A show with a secret headliner!';
                        } else if (nameText.toLowerCase().includes('secret')) {
                            showDescription = 'A special show featuring surprise performers!';
                        } else if (nameText.toLowerCase().includes('guest')) {
                            showDescription = 'A special show with guest performers!';
                        } else if (/come\s*to\s*papa/i.test(nameText)) {
                            showDescription = 'Live recording of Tom Papa\'s award-winning show Come To Papa.';
                        } else if (/hot\s*soup/i.test(nameText)) {
                            showDescription = 'Hot Soup in the FBPC — a curated showcase show.';
                        } else if (nameText.toLowerCase().includes('an hour with')) {
                            showDescription = 'A special one-hour performance!';
                        } else if (nameText.toLowerCase().includes('returns to')) {
                            showDescription = 'A special return performance!';
                        } else if (nameText.toLowerCase().includes('presents')) {
                            showDescription = 'A special presentation!';
                        } else {
                            // Extract description from bio section for other special shows
                            const bioData = this.extractComedianBio($, $content, nameText);
                            showDescription = bioData.bio;

                            // Fix the typo in description too: "progresso" -> "progress"
                            if (showDescription) {
                                showDescription = showDescription.replace(/progresso/gi, 'Progress');
                            }

                            // Fallback to generic description if no bio found
                            if (!showDescription || showDescription === 'No bio available') {
                                showDescription = 'Special show with surprise performers!';
                            }
                        }

                        logger.debug(`Found special show: "${showTitle}" with description: "${showDescription}"`);
                    } else if (nameText &&
                        nameText.length > 2 &&
                        nameText.includes(' ') && // Must be a full name
                        !nameText.toLowerCase().includes('village underground') &&
                        !nameText.toLowerCase().includes('macdougal street') &&
                        !nameText.toLowerCase().includes('fat black pussycat') &&
                        !nameText.toLowerCase().includes('website') &&
                        !nameText.toLowerCase().includes('from') &&
                        !nameText.toLowerCase().includes('the ') &&
                        !nameText.toLowerCase().includes('and ') &&
                        !nameText.toLowerCase().includes('an hour with') &&
                        !nameText.toLowerCase().includes('residencies') &&
                        !nameText.toLowerCase().includes('streaming') &&
                        !nameText.toLowerCase().includes('mint comedy')) {
                        // Regular comedian
                        const bioData = this.extractComedianBio($, $content, nameText);
                        comedians.push(bioData);
                    } else if (nameText &&
                        (nameText.toLowerCase().includes('village underground') ||
                         nameText.toLowerCase().includes('macdougal street') ||
                         nameText.toLowerCase().includes('fat black pussycat') ||
                         nameText.toLowerCase().includes('comedy cellar'))) {
                        // This is a venue name being displayed as a show - likely a placeholder
                        // Skip this entry as it's not a real show with performers
                        logger.debug(`Skipping venue placeholder: "${nameText}"`);
                    }
                }
            });

            // Extract reservation URL
            const reservationLink = $lineup.find('.make-reservation a').attr('href');
            const reservationUrl = reservationLink
                ? `https://www.comedycellar.com${reservationLink}`
                : `https://www.comedycellar.com/reservations-${venueCode}`;

	            // Official rule: AM shows (after midnight) are the late-night shows
	            // of the previous calendar day. Example: Saturday 12:15 AM is still
	            // the Saturday late show. Assign displayDate to previous day when < 06:00.
	            const showTime24 = this.convertTo24Hour(time);
	            let displayDate = showDate;
	            if (showTime24 && showTime24 < '06:00:00') {
	                try {
	                    const d = new Date(showDate + 'T00:00:00');
	                    d.setDate(d.getDate() - 1);
	                    displayDate = d.toISOString().split('T')[0];
	                    logger.debug(`Late show ${time} (${showTime24}) assigned to previous day ${displayDate}`);
	                } catch (e) {
	                    logger.warn(`Failed to compute previous day for ${showDate}: ${e.message}`);
	                }
	            }

            // Skip shows that have no comedians and no special show title (venue placeholders)
            if (comedians.length === 0 && !showTitle) {
                logger.debug(`Skipping show at ${time} - no comedians and no special show title (likely venue placeholder)`);
                return null;
            }

            // Pretty display location; append FBPC sub-room if detected
            const prettyVenue = (code) => {
                if (code === 'macdougal') return 'Comedy Cellar (MacDougal St)';
                if (code === 'fatblackpussycat') return 'Fat Black Pussy Cat';
                if (code === 'villageunderground') return 'Village Underground';
                return venue; // fallback
            };
            const displayLocation = venueCode === 'fatblackpussycat' && room
                ? `${prettyVenue(venueCode)} (${room})`
                : prettyVenue(venueCode);

            return {
                date: showDate,  // Original date for filtering/reservations
                displayDate,     // Adjusted date for display/grouping
                time,
                location: displayLocation,
                city: this.venues[venueCode] || venueCode,
                comedians,
                venue: venueCode,
                cityCode: venueCode,
                roomId: room ? room.toLowerCase() : undefined,
                reservationUrl,
                forwardUrl: isMint ? 'https://mintcomedy.com/live-shows/' : undefined,
                // Special show information
                showTitle,
                showDescription,
                isSpecialShow: !!showTitle,
                mint: isMint,
                almostSoldOut: hasAlmostSoldOut
            };
        } catch (error) {
            logger.warn(`Error parsing show structure: ${error.message}`);
            return null;
        }
    }

    /**
     * Enhance shows by visiting the reservation page to detect explicit
     * "Almost sold out" indicator (#showtimes > li.selected > p.almost-sold-out).
     * This is conservative and rate‑limited to avoid hammering the site.
     */
    async markAlmostSoldOutFromReservation(shows) {
        const axiosInstance = require('axios');
        const cheerio = require('cheerio');
        const delay = ms => new Promise(r => setTimeout(r, ms));

        for (const show of shows) {
            try {
                if (show.almostSoldOut) continue; // already detected from lineup block
                if (!show.reservationUrl) continue;
                const url = show.reservationUrl;
                if (!/showid=\d+/.test(url)) continue;
                const res = await axiosInstance.get(url, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
                        'Referer': 'https://www.comedycellar.com/reservations-newyork/'
                    },
                    timeout: 8000,
                    validateStatus: s => s < 500
                });
                if (!res || res.status !== 200 || !res.data) { await delay(150); continue; }
                const $$ = cheerio.load(res.data);
                let found = $$('#showtimes > li.selected > p.almost-sold-out').length > 0
                    || $$('.almost-sold-out').length > 0;
                // Fallback: plain text occurrence anywhere on the page
                if (!found) {
                    const text = $$.text() || '';
                    if (/almost\s*sold\s*out/i.test(text)) found = true;
                }
                if (found) show.almostSoldOut = true;
                // small delay between requests
                await delay(200);
            } catch (_) {
                // best effort; ignore errors
            }
        }
        return shows;
    }

    /**
     * Get venue code from venue name
     * @param {string} venue - Venue name
     * @returns {string} - Venue code
     */
    getVenueCode(venue) {
        const venueLower = venue.toLowerCase();

        if (venueLower.includes('fat black pussycat') || venueLower.includes('fat black')) return 'fatblackpussycat';
        if (venueLower.includes('village underground') || venueLower === 'village') return 'villageunderground';
        if (venueLower.includes('macdougal') || venueLower.includes('comedy cellar') ||
            venueLower.includes('cellar') || venueLower === 'main' ||
            venueLower.includes('main stage') || venueLower.includes('main room')) return 'macdougal';

        return 'macdougal'; // Default to main Comedy Cellar location
    }

    /**
     * Enhanced comedian bio extraction with multiple strategies
     */
    /**
     * Extract comedian bio information
     * @param {Cheerio} $content - Content element
     * @param {string} comedianName - Comedian name
     * @returns {Object} - Comedian bio data
     */
    extractComedianBio($, $content, comedianName) {
        const bioData = {
            name: comedianName,
            bio: 'No bio available',
            website: null,
            socialMedia: [],
            credits: [],
            tags: []
        };

        try {
            // Strategy 1: Extract from structured elements
            const structuredBio = this.extractStructuredBio($, $content, comedianName);
            if (structuredBio.bio) {
                bioData.bio = structuredBio.bio;
                bioData.website = structuredBio.website;
                bioData.socialMedia = structuredBio.socialMedia;
                bioData.credits = structuredBio.credits;
                bioData.tags = structuredBio.tags;
                return bioData;
            }

            // Strategy 2: Extract from text content with intelligent parsing
            const textBio = this.extractTextBio($content, comedianName);
            if (textBio.bio) {
                bioData.bio = textBio.bio;
                bioData.website = textBio.website;
                bioData.socialMedia = textBio.socialMedia;
                bioData.credits = textBio.credits;
                bioData.tags = textBio.tags;
                return bioData;
            }

            // Strategy 3: Extract from HTML structure analysis
            const htmlBio = this.extractHtmlBio($, $content, comedianName);
            if (htmlBio.bio) {
                bioData.bio = htmlBio.bio;
                bioData.website = htmlBio.website;
                bioData.socialMedia = htmlBio.socialMedia;
                bioData.credits = htmlBio.credits;
                bioData.tags = htmlBio.tags;
                return bioData;
            }

            // Strategy 4: Fallback to basic extraction
            const basicBio = this.extractBasicBio($content, comedianName);
            bioData.bio = basicBio.bio;
            bioData.website = basicBio.website;
        } catch (error) {
            logger.warn(`Error extracting comedian bio: ${error.message}`);
        }

        return bioData;
    }

    /**
     * Extract bio from structured elements (p, div, span with specific classes)
     */
    extractStructuredBio($, $content, comedianName) {
        const bioData = {
            bio: '',
            website: null,
            socialMedia: [],
            credits: [],
            tags: []
        };

        // Look for bio-specific elements
        const bioSelectors = [
            '.bio', '.description', '.about', '.info', '.details',
            '.comedian-bio', '.performer-bio', '.artist-bio',
            'p', '.bio-text', '.description-text'
        ];

        for (const selector of bioSelectors) {
            const $bioElement = $content.find(selector).first();
            if ($bioElement.length > 0) {
                const text = $bioElement.text().trim();
                if (text && text !== comedianName && text.length > 10) {
                    bioData.bio = this.cleanBioText(text, comedianName);

                    // Extract additional data
                    bioData.website = this.extractWebsite($bioElement);
                    bioData.socialMedia = this.extractSocialMedia($, $bioElement);
                    bioData.credits = this.extractCredits(text);
                    bioData.tags = this.extractTags(text);

                    if (bioData.bio) break;
                }
            }
        }

        return bioData;
    }

    /**
     * Extract bio from text content with intelligent parsing
     */
    extractTextBio($content, comedianName) {
        const bioData = {
            bio: '',
            website: null,
            socialMedia: [],
            credits: [],
            tags: []
        };

        const allText = $content.text().trim();
        if (!allText || allText === comedianName) return bioData;

        // Find the comedian's name position
        const nameIndex = allText.indexOf(comedianName);
        if (nameIndex === -1) return bioData;

        // Extract text after the name
        let afterName = allText.substring(nameIndex + comedianName.length).trim();

        // Clean up the text
        afterName = afterName.replace(/^[\s,.\-:;]*/, ''); // Remove leading punctuation
        afterName = afterName.split('\n')[0]; // Take first line
        afterName = afterName.split('.')[0]; // Take first sentence

        if (afterName && afterName.length > 10) {
            bioData.bio = this.cleanBioText(afterName, comedianName);
            bioData.website = this.extractWebsiteFromText(afterName);
            bioData.socialMedia = this.extractSocialMediaFromText(afterName);
            bioData.credits = this.extractCredits(afterName);
            bioData.tags = this.extractTags(afterName);
        }

        return bioData;
    }

    /**
     * Extract bio from HTML structure analysis
     */
    extractHtmlBio($, $content, comedianName) {
        const bioData = {
            bio: '',
            website: null,
            socialMedia: [],
            credits: [],
            tags: []
        };

        // Look for links and extract context
        const $links = $content.find('a');
        $links.each((i, link) => {
            const $link = $(link);
            const href = $link.attr('href');

            if (href && href !== '#' && href !== 'http://') {
                if (this.isWebsiteLink(href)) {
                    bioData.website = href;
                } else if (this.isSocialMediaLink(href)) {
                    bioData.socialMedia.push({ platform: this.getSocialPlatform(href), url: href });
                }
            }
        });

        // Look for specific patterns in the HTML
        const htmlContent = $content.html();
        const bioPatterns = [
            /<p[^>]*>([^<]+)<\/p>/gi,
            /<div[^>]*>([^<]+)<\/div>/gi,
            /<span[^>]*>([^<]+)<\/span>/gi
        ];

        for (const pattern of bioPatterns) {
            const matches = htmlContent.match(pattern);
            if (matches) {
                for (const match of matches) {
                    const text = match.replace(/<[^>]*>/g, '').trim();
                    if (text && text !== comedianName && text.length > 10) {
                        bioData.bio = this.cleanBioText(text, comedianName);
                        if (bioData.bio) break;
                    }
                }
            }
            if (bioData.bio) break;
        }

        return bioData;
    }

    /**
     * Basic bio extraction fallback
     */
    extractBasicBio($content, comedianName) {
        const bioData = {
            bio: 'No bio available',
            website: null
        };

        // Simple text extraction
        const text = $content.text().trim();
        if (text && text !== comedianName) {
            const afterName = text.substring(text.indexOf(comedianName) + comedianName.length).trim();
            if (afterName && afterName.length > 5) {
                bioData.bio = this.cleanBioText(afterName, comedianName);
            }
        }

        // Simple website extraction
        const $link = $content.find('a').first();
        if ($link.length > 0) {
            const href = $link.attr('href');
            if (href && this.isWebsiteLink(href)) {
                bioData.website = href;
            }
        }

        return bioData;
    }

    /**
     * Clean and format bio text
     */
    cleanBioText(text, comedianName) {
        if (!text) return '';

        // Remove the comedian's name if it appears in the text
        let cleaned = text.replace(new RegExp(comedianName, 'gi'), '').trim();

        // Remove common prefixes
        cleaned = cleaned.replace(/^[\s,.\-:;]*/, '');

        // Remove common suffixes
        cleaned = cleaned.replace(/[\s,.\-:;]*$/, '');

        // Remove extra whitespace
        cleaned = cleaned.replace(/\s+/g, ' ');

        // Limit length
        if (cleaned.length > 200) {
            cleaned = cleaned.substring(0, 200) + '...';
        }

        return cleaned || 'No bio available';
    }

    /**
     * Extract website from element
     */
    extractWebsite($element) {
        const $link = $element.find('a').first();
        if ($link.length > 0) {
            const href = $link.attr('href');
            if (href && this.isWebsiteLink(href)) {
                return href;
            }
        }
        return null;
    }

    /**
     * Extract website from text
     */
    extractWebsiteFromText(text) {
        const urlPattern = /(https?:\/\/[^\s]+)/gi;
        const matches = text.match(urlPattern);
        if (matches) {
            for (const match of matches) {
                if (this.isWebsiteLink(match)) {
                    return match;
                }
            }
        }
        return null;
    }

    /**
     * Extract social media links
     */
    extractSocialMedia($, $element) {
        const socialMedia = [];
        const $links = $element.find('a');

        $links.each((i, link) => {
            const $link = $(link);
            const href = $link.attr('href');
            if (href && this.isSocialMediaLink(href)) {
                socialMedia.push({
                    platform: this.getSocialPlatform(href),
                    url: href
                });
            }
        });

        return socialMedia;
    }

    /**
     * Extract social media from text
     */
    extractSocialMediaFromText(text) {
        const socialMedia = [];
        const urlPattern = /(https?:\/\/[^\s]+)/gi;
        const matches = text.match(urlPattern);

        if (matches) {
            for (const match of matches) {
                if (this.isSocialMediaLink(match)) {
                    socialMedia.push({
                        platform: this.getSocialPlatform(match),
                        url: match
                    });
                }
            }
        }

        return socialMedia;
    }

    /**
     * Extract credits from text
     */
    extractCredits(text) {
        const credits = [];
        const creditPatterns = [
            /appeared on ([^,]+)/gi,
            /featured in ([^,]+)/gi,
            /starred in ([^,]+)/gi,
            /performed on ([^,]+)/gi
        ];

        for (const pattern of creditPatterns) {
            const matches = text.match(pattern);
            if (matches) {
                credits.push(...matches);
            }
        }

        return credits;
    }

    /**
     * Extract tags from text
     */
    extractTags(text) {
        const tags = [];
        const tagPatterns = [
            /stand-up/i,
            /comedy/i,
            /comedian/i,
            /actor/i,
            /writer/i,
            /producer/i,
            /director/i
        ];

        for (const pattern of tagPatterns) {
            if (pattern.test(text)) {
                tags.push(pattern.source.replace(/[\/]/g, '')); // eslint-disable-line no-useless-escape
            }
        }

        return tags;
    }

    /**
     * Check if link is a website
     */
    isWebsiteLink(url) {
        const websitePatterns = [
            /^https?:\/\/[^/\\]+\.[a-z]{2,}/i,
            /^www\./i
        ];

        return websitePatterns.some(pattern => pattern.test(url));
    }

    /**
     * Check if link is social media
     */
    isSocialMediaLink(url) {
        const socialPatterns = [
            /twitter\.com/i,
            /facebook\.com/i,
            /instagram\.com/i,
            /youtube\.com/i,
            /tiktok\.com/i,
            /linkedin\.com/i
        ];

        return socialPatterns.some(pattern => pattern.test(url));
    }

    /**
     * Get social media platform from URL
     */
    getSocialPlatform(url) {
        if (/twitter\.com/i.test(url)) return 'Twitter';
        if (/facebook\.com/i.test(url)) return 'Facebook';
        if (/instagram\.com/i.test(url)) return 'Instagram';
        if (/youtube\.com/i.test(url)) return 'YouTube';
        if (/tiktok\.com/i.test(url)) return 'TikTok';
        if (/linkedin\.com/i.test(url)) return 'LinkedIn';
        return 'Social Media';
    }

    /**
     * Remove duplicate shows from array
     * @param {Array} shows - Array of shows
     * @returns {Array} - Array of unique shows
     */
    removeDuplicates(shows) {
        const seen = new Set();
        return shows.filter(show => {
            // Use displayDate for deduplication since that's what determines grouping
            const key = `${show.displayDate}-${show.time}-${show.location}-${show.cityCode}`;
            if (seen.has(key)) {
                logger.debug(`Removing duplicate: ${show.time} on ${show.displayDate} at ${show.location}`);
                return false;
            }
            seen.add(key);
            return true;
        });
    }

    isAfterMidnight(time12h) {
        try {
            const match = time12h.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
            if (!match) return false;

            let hours = parseInt(match[1]);
            const ampm = match[3].toLowerCase();

            if (ampm === 'am') {
                // Convert 12-hour to 24-hour format for easier logic
                if (hours === 12) hours = 0; // 12 AM = 00:00 (midnight)

                // Consider shows from 12:01 AM to 5:59 AM as "after midnight"
                return hours >= 0 && hours <= 5;
            }

            return false;
        } catch (error) {
            logger.warn(`Error checking if time '${time12h}' is after midnight: ${error.message}`);
            return false;
        }
    }

    convertTo24Hour(time12h) {
        try {
            // Handle various time formats: "1:00 AM", "1:00AM", "1 AM", "1AM"
            const match = time12h.match(/(\d{1,2}):?(\d{0,2})\s*(am|pm)/i);
            if (!match) {
                logger.debug(`Could not parse time format: ${time12h}`);
                return null;
            }

            let hours = parseInt(match[1]);
            const minutes = match[2] || '00';
            const ampm = match[3].toLowerCase();

            if (ampm === 'pm' && hours < 12) {
                hours += 12;
            } else if (ampm === 'am' && hours === 12) { // Midnight case
                hours = 0;
            }

            return `${hours.toString().padStart(2, '0')}:${minutes.padStart(2, '0')}:00`;
        } catch (error) {
            logger.warn(`Error converting time '${time12h}': ${error.message}`);
            return null;
        }
    }

    compareShowTimes(timeA, timeB) {
        const time24A = this.convertTo24Hour(timeA);
        const time24B = this.convertTo24Hour(timeB);

        if (!time24A || !time24B) return 0;

        // For shows after midnight (00:00 - 05:59), treat them as if they're at the end of the day
        // by adding 24 hours for sorting purposes only
        let sortTimeA = time24A;
        let sortTimeB = time24B;

        if (time24A < '06:00:00') {
            const hours = parseInt(time24A.split(':')[0]) + 24;
            sortTimeA = hours.toString().padStart(2, '0') + time24A.substring(2);
        }

        if (time24B < '06:00:00') {
            const hours = parseInt(time24B.split(':')[0]) + 24;
            sortTimeB = hours.toString().padStart(2, '0') + time24B.substring(2);
        }

        return sortTimeA.localeCompare(sortTimeB);
    }
}
if (require.main === module) {
    const daysAheadArg = parseInt(process.argv[2], 10);
    const daysAhead = Number.isFinite(daysAheadArg) ? daysAheadArg : (config.scraping.daysAhead || 30);
    const scraper = new ComprehensiveComedyCellarScraper();
    scraper.scrapeAllUpcomingShows(daysAhead)
        .then(data => {
            console.log(JSON.stringify(data, null, 2));
        })
        .catch(err => {
            console.error('Error running scraper:', err);
            process.exit(1);
        });
}

module.exports = ComprehensiveComedyCellarScraper;
