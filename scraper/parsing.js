// HTML parsing and show extraction helpers
const { extractComedianBio } = require('./bio');
const { convertTo24Hour, normalizeShowTime } = require('./time');

let logger;
try {
    logger = require('../utils/logger').child('Scraper:Parsing');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

function getVenueCode(venue) {
    const venueLower = (venue || '').toLowerCase();
    if (venueLower.includes('fat black pussycat') || venueLower.includes('fat black')) return 'fatblackpussycat';
    if (venueLower.includes('village underground') || venueLower === 'village') return 'villageunderground';
    if (
        venueLower.includes('macdougal') ||
        venueLower.includes('comedy cellar') ||
        venueLower.includes('cellar') ||
        venueLower === 'main' ||
        venueLower.includes('main stage') ||
        venueLower.includes('main room')
    ) return 'macdougal';
    return 'macdougal';
}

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

        const venuePatterns = [
            /\b(Comedy Cellar|Village Underground|Fat Black Pussycat|MacDougal Street|MacDougal|Fat Black|Village)\b/i,
            /\b(main stage|main room|main)\b/i,
            /\b(the cellar|cellar)\b/i
        ];

        let venue = 'Comedy Cellar (MacDougal St)';
        let venueCode = 'macdougal';
        let room = null;

        for (const pattern of venuePatterns) {
            const match = headerText.match(pattern);
            if (match) {
                venue = match[1];
                venueCode = getVenueCode(venue);
                break;
            }
        }

        const fbpcRoomMatch = headerText.match(/Fat\s*Black\s*Pussycat\s*(?:Lounge|Bar|\((Lounge|Bar)\))/i);
        if (fbpcRoomMatch) {
            venueCode = 'fatblackpussycat';
            venue = 'Fat Black Pussy Cat';
            // Extract room from "Fat Black Pussycat Bar" or "Fat Black Pussycat (Bar)"
            const roomType = headerText.match(/Fat\s*Black\s*Pussycat\s*\(?\s*(Bar|Lounge)\s*\)?/i);
            if (roomType && roomType[1]) {
                room = roomType[1].toLowerCase(); // Normalize to lowercase
            }
        }

        if (/\bFBPC\b/i.test(headerText)) {
            venueCode = 'fatblackpussycat';
            venue = 'Fat Black Pussy Cat';
        }

        const isMint = /Mint\s*Comedy/i.test(headerText) || /Mint\s*Comedy/i.test($lineup.text());
        if (isMint) {
            venueCode = 'villageunderground';
            venue = 'Village Underground';
        }

        const hasAlmostSoldOut = ($header.closest('div').find('.almost-sold-out').length > 0) || ($lineup.find('.almost-sold-out').length > 0);

        if (
            venue.toLowerCase() === 'comedy cellar' ||
            venue.toLowerCase() === 'macdougal' ||
            venue.toLowerCase() === 'cellar' ||
            venue.toLowerCase() === 'the cellar' ||
            venue.toLowerCase() === 'main' ||
            venue.toLowerCase() === 'main stage' ||
            venue.toLowerCase() === 'main room'
        ) {
            venue = 'Comedy Cellar (MacDougal St)';
            venueCode = 'macdougal';
        } else if (venue.toLowerCase() === 'fat black') {
            venue = 'Fat Black Pussy Cat';
            venueCode = 'fatblackpussycat';
        } else if (venue.toLowerCase() === 'village') {
            venue = 'Village Underground';
            venueCode = 'villageunderground';
        }

        const showTitlePatterns = [
            /an hour with/i,
            /residencies/i,
            /upcoming one-offs/i,
            /streaming on/i,
            /mint comedy/i
        ];
        if (showTitlePatterns.some((p) => p.test(headerText))) {
            venue = 'Comedy Cellar (MacDougal St)';
            venueCode = 'macdougal';
        }

        const comedians = [];
        let showTitle = null;
        let showDescription = null;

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
        let displayDate = showDate;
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

        const prettyVenue = (code) => {
            if (code === 'macdougal') return 'Comedy Cellar (MacDougal St)';
            if (code === 'fatblackpussycat') return 'Fat Black Pussy Cat';
            if (code === 'villageunderground') return 'Village Underground';
            return venue;
        };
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
    parseShowFromStructure,
    getVenueCode
};
