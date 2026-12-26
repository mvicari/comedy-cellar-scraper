// HTML parsing and show extraction helpers
const { extractComedianBio } = require('./bio');
const { convertTo24Hour, normalizeShowTime } = require('./time');
const { VENUE_PATTERNS, VENUE_DISPLAY_NAMES } = require('../constants/venues');
const { createLogger } = require('../utils/logger-factory');

const logger = createLogger('Scraper:Parsing');

function extractShowsFromHtml($, date, _venueCode) {
    const shows = [];
    $('.set-header').each((i, elem) => {
        const $header = $(elem);
        const $lineup = $header.next('.lineup');
        if ($lineup.length > 0) {
            const showData = parseShowFromStructure($, $header, $lineup, date);
            if (showData) shows.push(showData);
        }
    });
    return shows;
}

function parseShowFromStructure($, $header, $lineup, date) {
    try {
        const headerText = $header.text();
        logger.debug(`Parsing header text: "${headerText}"`);

        const timeMatch = headerText.match(/(\d{1,2}(?::\d{2})?\s*[ap]m)/i);
        if (!timeMatch) {
            logger.debug(`No time match found in header: "${headerText}"`);
            return null;
        }

        let time = timeMatch[1];
        logger.debug(`Raw extracted time: "${time}"`);

        // Add :00 for times without minutes (e.g., "7pm" -> "7:00 pm")
        if (!time.includes(':')) {
            time = time.replace(/(\d{1,2})\s*([ap]m)/i, '$1:00 $2');
            logger.debug(`Added minutes to time: "${time}"`);
        }

        // Normalize minute variations (e.g., "7:01 pm" -> "7:00 pm")
        time = normalizeShowTime(time);
        logger.debug(`Final normalized time: "${time}"`);

        const showDate = date; // keep original

        // What follows the time: "+7:00 pm show-An Hour with Jim Norton" -> "An Hour with Jim Norton".
        // Regular shows have the venue here. Specials have their title and usually no venue.
        const headerLabel = headerText
            .replace(/^[\s+]*\d{1,2}(?::\d{2})?\s*[ap]m\s*(?:show\b)?[\s-]*/i, '')
            .replace(/\s+/g, ' ')
            .trim();
        const venueGuessed = !VENUE_PATTERNS.some(({ pattern }) => pattern.test(headerLabel));

        let venue = VENUE_DISPLAY_NAMES.macdougal;
        let venueCode = 'macdougal';
        let room = null;

        for (const { pattern, code } of VENUE_PATTERNS) {
            const match = headerText.match(pattern);
            if (match) {
                venue = match[1];
                venueCode = code;
                break;
            }
        }

        const fbpcRoomMatch = headerText.match(/Fat\s*Black\s*Pussycat\s*(?:Lounge|Bar|\((Lounge|Bar)\))/i);
        if (fbpcRoomMatch) {
            venueCode = 'fatblackpussycat';
            venue = 'Fat Black Pussycat';
            // Extract room from "Fat Black Pussycat Bar" or "Fat Black Pussycat (Bar)"
            const roomType = headerText.match(/Fat\s*Black\s*Pussycat\s*\(?\s*(Bar|Lounge)\s*\)?/i);
            if (roomType && roomType[1]) {
                room = roomType[1].toLowerCase(); // Normalize to lowercase
            }
        }

        if (/\bFBPC\b/i.test(headerText)) {
            venueCode = 'fatblackpussycat';
            venue = 'Fat Black Pussycat';
        }

        const isMint = /Mint\s*Comedy/i.test(headerText) || /Mint\s*Comedy/i.test($lineup.text());
        if (isMint) {
            venueCode = 'villageunderground';
            venue = 'Village Underground';
        }

        const hasAlmostSoldOut = ($header.closest('div').find('.almost-sold-out').length > 0) || ($lineup.find('.almost-sold-out').length > 0);

        // Normalize venue names using constants
        const normalizedVenue = venue.toLowerCase();
        if (['comedy cellar', 'macdougal', 'cellar', 'the cellar', 'main', 'main stage', 'main room'].includes(normalizedVenue)) {
            venue = VENUE_DISPLAY_NAMES.macdougal;
            venueCode = 'macdougal';
        } else if (normalizedVenue === 'fat black') {
            venue = VENUE_DISPLAY_NAMES.fatblackpussycat;
            venueCode = 'fatblackpussycat';
        } else if (normalizedVenue === 'village') {
            venue = VENUE_DISPLAY_NAMES.villageunderground;
            venueCode = 'villageunderground';
        }

        // Check for special show titles in header (e.g., "The Free Press Presents:")
        let showTitle = null;
        let showDescription = null;
        const headerSpecialIndicators = [
            /presents:/i,
            /live/i,
            /special/i,
            /taping/i
        ];
        const hasSpecialHeader = headerSpecialIndicators.some(p => p.test(headerText));
        // "Live stand-up from the Village Underground streaming on Mint Comedy" is a regular show
        const isStreamNote = !venueGuessed && /streaming on/i.test(headerLabel);
        if (hasSpecialHeader && !isStreamNote && !headerText.match(/^\d{1,2}:\d{2}\s*(am|pm)\s*show/i)) {
            const potentialTitle = headerLabel;
            // Only use if it looks like a title (contains letters and isn't just venue name)
            if (potentialTitle.length > 5 && /[a-zA-Z]/.test(potentialTitle) &&
                !potentialTitle.match(/^(Comedy Cellar|MacDougal|Village Underground|Fat Black)/i)) {
                showTitle = potentialTitle;
            }
        }

        const comedians = [];

        $lineup.find('.set-content').each((i, content) => {
            const $content = $(content);
            const nameElement = $content.find('.name');
            if (nameElement.length > 0) {
                const nameText = nameElement.text().trim();
                const lowerName = nameText.toLowerCase();
                const specialShowIndicators = [
                    'show',
                    'an hour with',
                    'returns to',
                    'presents',
                    'special',
                    'secret',
                    'work in progress',
                    'come to papa',
                    'hot soup',
                    'taping'
                ];
                const indicatorHit = specialShowIndicators.some((indicator) => lowerName.includes(indicator));
                const hasTitleKeyword =
                    /\b(show|hour|series|tour|taping|podcast|recording|residency)\b/.test(lowerName) ||
                    lowerName.includes('an hour with') ||
                    lowerName.includes('work in progress') ||
                    lowerName.includes('come to papa') ||
                    lowerName.includes('hot soup');
                const isSpecialShow = indicatorHit && (hasTitleKeyword || !lowerName.includes(' '));

                if (isSpecialShow) {
                    showTitle = nameText
                        .replace(/\bWork\s*In\s*Progresso\s*Show\b/i, 'Work In Progress Show')
                        .trim();

                    const bioData = extractComedianBio($, $content, nameText);
                    showDescription = bioData.bio;
                    if (showDescription) showDescription = showDescription.replace(/progresso/gi, 'Progress');
                    if (!showDescription || showDescription === 'No bio available') {
                        showDescription = 'Special show with surprise performers!';
                    }
                    logger.debug(`Found special show: "${showTitle}" with description: "${showDescription}"`);
                } else if (
                    nameText &&
                    nameText.length > 2 &&
                    nameText.includes(' ') &&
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
                    !nameText.toLowerCase().includes('mint comedy')
                ) {
                    const bioData = extractComedianBio($, $content, nameText);
                    comedians.push(bioData);
                } else if (
                    nameText &&
                    (nameText.toLowerCase().includes('village underground') ||
                        nameText.toLowerCase().includes('macdougal street') ||
                        nameText.toLowerCase().includes('fat black pussycat') ||
                        nameText.toLowerCase().includes('comedy cellar'))
                ) {
                    logger.debug(`Skipping venue placeholder: "${nameText}"`);
                }
            }
        });

        const reservationLink = $lineup.find('.make-reservation a').attr('href');
        const reservationUrl = reservationLink
            ? `https://www.comedycellar.com${reservationLink}`
            : `https://www.comedycellar.com/reservations-${venueCode}`;
        let reservationId = null;
        if (reservationLink) {
            const idMatch = reservationLink.match(/showid=(\d+)/i);
            if (idMatch) reservationId = Number(idMatch[1]);
        }

        // Extract pricing information from the HTML
        let cover = null;
        let coverPrice = null;

        // Look for pricing in multiple possible locations
        const priceSelectors = [
            '.show-price',
            '.price',
            '.cover-price',
            '.set-price',
            '[class*="price"]',
            '[class*="cover"]'
        ];

        for (const selector of priceSelectors) {
            const $priceElement = $lineup.find(selector);
            if ($priceElement.length > 0) {
                const priceText = $priceElement.text().trim();
                logger.debug(`Found price element with selector "${selector}": "${priceText}"`);

                // Extract numeric price from text like "$25", "$18.00", "Cover: $25", etc.
                const priceMatch = priceText.match(/\$(\d+(?:\.\d{2})?)/);
                if (priceMatch) {
                    cover = parseInt(priceMatch[1]);
                    coverPrice = `$${priceMatch[1]}`;
                    logger.debug(`Extracted price: ${cover} (${coverPrice})`);
                    break;
                }
            }
        }

        // Also check for pricing in the header text
        if (!cover) {
            const headerPriceMatch = headerText.match(/\$(\d+)/);
            if (headerPriceMatch) {
                cover = parseInt(headerPriceMatch[1]);
                coverPrice = `$${headerPriceMatch[1]}`;
                logger.debug(`Extracted price from header: ${cover} (${coverPrice})`);
            }
        }

        // Also check for pricing in the lineup text
        if (!cover) {
            const lineupText = $lineup.text();
            const lineupPriceMatch = lineupText.match(/\$(\d+)/);
            if (lineupPriceMatch) {
                cover = parseInt(lineupPriceMatch[1]);
                coverPrice = `$${lineupPriceMatch[1]}`;
                logger.debug(`Extracted price from lineup text: ${cover} (${coverPrice})`);
            }
        }

        const showTime24 = convertTo24Hour(time);
        const displayDate = showDate;
        // According to Comedy Cellar's official approach:
        // "AM shows (after midnight) are the LATE NIGHT shows of the day chosen."
        // For example: Saturday 12:15 AM show is technically Sunday morning
        // but it is still the Saturday late show.
        //
        // This means late shows keep the SAME displayDate as the day they're scheduled for,
        // not the previous day. So Saturday's late shows (12:30am Sunday morning)
        // should appear in Saturday's lineup.
        if (showTime24 && showTime24 < '06:00:00') {
            logger.debug(`Late show ${time} (${showTime24}) kept with same displayDate: ${displayDate}`);
        }

        if (comedians.length === 0 && !showTitle) {
            logger.debug(`Skipping show at ${time} - no comedians and no special show title (likely venue placeholder)`);
            return null;
        }
        if (!showTitle && venueGuessed && headerLabel) showTitle = headerLabel;

        const prettyVenue = (code) => VENUE_DISPLAY_NAMES[code] || venue;
        const displayLocation = venueCode === 'fatblackpussycat'
            ? room
                ? `${prettyVenue(venueCode)} (${room.charAt(0).toUpperCase() + room.slice(1)})`
                : prettyVenue(venueCode)
            : prettyVenue(venueCode);

        return {
            date: showDate,
            displayDate,
            time,
            location: displayLocation,
            city: venueCode, // legacy behaviour in original file
            comedians,
            venue: venueCode,
            cityCode: venueCode,
            // The page named no venue, so the one above is only a default
            venueGuessed: venueGuessed || undefined,
            roomId: room ? room.toLowerCase() : undefined,
            reservationUrl,
            timestamp: reservationId || undefined,
            forwardUrl: isMint ? 'https://mintcomedy.com/live-shows/' : undefined,
            showTitle,
            showDescription,
            isSpecialShow: !!showTitle,
            mint: isMint,
            almostSoldOut: hasAlmostSoldOut,
            // Pricing information extracted from HTML
            cover,
            coverPrice
        };
    } catch (error) {
        logger.warn(`Error parsing show structure: ${error.message}`);
        return null;
    }
}

module.exports = {
    extractShowsFromHtml,
    parseShowFromStructure
    // Note: getVenueCode is now exported from constants/venues
};
