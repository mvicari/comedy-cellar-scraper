// Bio extraction strategies
const {
    cleanBioText,
    isWebsiteLink,
    isSocialMediaLink,
    getSocialPlatform,
    extractCredits,
    extractTags,
    extractWebsiteFromText,
    extractSocialMediaFromText
} = require('./text');

let logger;
try {
    logger = require('../utils/logger').child('Scraper:Bio');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

// Helper to fix common URL typos
function fixWebsiteUrl(url) {
    if (!url) return null;
    return url.replace(/instegram\.com/i, 'instagram.com');
}

function extractWebsite($element) {
    const $link = $element.find('a').first();
    if ($link.length > 0) {
        const href = $link.attr('href');
        if (href && isWebsiteLink(href)) return fixWebsiteUrl(href);
    }
    return null;
}

function extractSocialMedia($, $element) {
    const socialMedia = [];
    const $links = $element.find('a');
    $links.each((i, link) => {
        const $link = $(link);
        const href = $link.attr('href');
        if (href && isSocialMediaLink(href)) {
            socialMedia.push({ platform: getSocialPlatform(href), url: href });
        }
    });
    return socialMedia;
}

function extractStructuredBio($, $content, comedianName) {
    const bioData = { bio: '', website: null, socialMedia: [], credits: [], tags: [] };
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
                bioData.bio = cleanBioText(text, comedianName);
                bioData.website = extractWebsite($bioElement);
                bioData.socialMedia = extractSocialMedia($, $bioElement);
                bioData.credits = extractCredits(text);
                bioData.tags = extractTags(text);
                if (bioData.bio) break;
            }
        }
    }

    // Also check for website in separate .website element (Comedy Cellar's structure)
    if (!bioData.website) {
        const $websiteElement = $content.find('.website, p.website');
        if ($websiteElement.length > 0) {
            bioData.website = extractWebsite($websiteElement);
        }
    }

    return bioData;
}

function extractTextBio($content, comedianName) {
    const bioData = { bio: '', website: null, socialMedia: [], credits: [], tags: [] };
    const allText = $content.text().trim();
    if (!allText || allText === comedianName) return bioData;
    const nameIndex = allText.indexOf(comedianName);
    if (nameIndex === -1) return bioData;
    let afterName = allText.substring(nameIndex + comedianName.length).trim();
    afterName = afterName.replace(/^[\s,.\-:;]*/, '');
    afterName = afterName.split('\n')[0];
    afterName = afterName.split('.')[0];
    if (afterName && afterName.length > 10) {
        bioData.bio = cleanBioText(afterName, comedianName);
        bioData.website = fixWebsiteUrl(extractWebsiteFromText(afterName));
        bioData.socialMedia = extractSocialMediaFromText(afterName);
        bioData.credits = extractCredits(afterName);
        bioData.tags = extractTags(afterName);
    }
    return bioData;
}

function extractHtmlBio($, $content, comedianName) {
    const bioData = { bio: '', website: null, socialMedia: [], credits: [], tags: [] };
    const $links = $content.find('a');
    $links.each((i, link) => {
        const $link = $(link);
        const href = $link.attr('href');
        if (href && href !== '#' && href !== 'http://') {
            if (isWebsiteLink(href)) bioData.website = fixWebsiteUrl(href);
            else if (isSocialMediaLink(href)) {
                bioData.socialMedia.push({
                    platform: getSocialPlatform(href),
                    url: href
                });
            }
        }
    });

    const htmlContent = $content.html() || '';
    const bioPatterns = [/<p[^>]*>([^<]+)<\/p>/gi, /<div[^>]*>([^<]+)<\/div>/gi, /<span[^>]*>([^<]+)<\/span>/gi];
    for (const pattern of bioPatterns) {
        const matches = htmlContent.match(pattern);
        if (matches) {
            for (const match of matches) {
                const text = match.replace(/<[^>]*>/g, '').trim();
                if (text && text !== comedianName && text.length > 10) {
                    bioData.bio = cleanBioText(text, comedianName);
                    if (bioData.bio) break;
                }
            }
        }
        if (bioData.bio) break;
    }
    return bioData;
}

function extractBasicBio($content, comedianName) {
    const bioData = { bio: 'No bio available', website: null };
    const text = $content.text().trim();
    if (text && text !== comedianName) {
        const afterName = text.substring(text.indexOf(comedianName) + comedianName.length).trim();
        if (afterName && afterName.length > 5) bioData.bio = cleanBioText(afterName, comedianName);
    }
    const $link = $content.find('a').first();
    if ($link.length > 0) {
        const href = $link.attr('href');
        if (href && isWebsiteLink(href)) bioData.website = fixWebsiteUrl(href);
    }
    return bioData;
}

function extractComedianBio($, $content, comedianName) {
    const bioData = {
        name: comedianName,
        bio: 'No bio available',
        website: null,
        socialMedia: [],
        credits: [],
        tags: []
    };

    try {
        const structuredBio = extractStructuredBio($, $content, comedianName);
        if (structuredBio.bio) return { name: comedianName, ...structuredBio };

        const textBio = extractTextBio($content, comedianName);
        if (textBio.bio) return { name: comedianName, ...textBio };

        const htmlBio = extractHtmlBio($, $content, comedianName);
        if (htmlBio.bio) return { name: comedianName, ...htmlBio };

        const basicBio = extractBasicBio($content, comedianName);
        return { name: comedianName, ...basicBio };
    } catch (error) {
        logger.warn(`Error extracting comedian bio: ${error.message}`);
        return bioData;
    }
}

module.exports = {
    extractComedianBio,
    extractStructuredBio,
    extractTextBio,
    extractHtmlBio,
    extractBasicBio,
    extractWebsite,
    extractSocialMedia
};
