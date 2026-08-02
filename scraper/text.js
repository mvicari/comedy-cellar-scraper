// Text utilities for bio/metadata extraction

function cleanBioText(text, comedianName) {
    if (!text) return '';
    let cleaned = text.replace(new RegExp(comedianName, 'gi'), '').trim();
    cleaned = cleaned.replace(/^[\s,.:;-]*/, '');
    cleaned = cleaned.replace(/[\s,.:;-]*$/, '');
    cleaned = cleaned.replace(/\s+/g, ' ');
    if (cleaned.length > 200) cleaned = cleaned.substring(0, 200) + '...';
    return cleaned || 'No bio available';
}

function isWebsiteLink(url) {
    const websitePatterns = [/^https?:\/\/[^/\\]+\.[a-z]{2,}/i, /^www\./i];
    return websitePatterns.some(pattern => pattern.test(url));
}

function isSocialMediaLink(url) {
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

function getSocialPlatform(url) {
    if (/twitter\.com/i.test(url)) return 'Twitter';
    if (/facebook\.com/i.test(url)) return 'Facebook';
    if (/instagram\.com/i.test(url)) return 'Instagram';
    if (/youtube\.com/i.test(url)) return 'YouTube';
    if (/tiktok\.com/i.test(url)) return 'TikTok';
    if (/linkedin\.com/i.test(url)) return 'LinkedIn';
    return 'Social Media';
}

function extractCredits(text) {
    const credits = [];
    const creditPatterns = [
        /appeared on ([^,]+)/gi,
        /featured in ([^,]+)/gi,
        /starred in ([^,]+)/gi,
        /performed on ([^,]+)/gi
    ];
    for (const pattern of creditPatterns) {
        const matches = text.match(pattern);
        if (matches) credits.push(...matches);
    }
    return credits;
}

function extractTags(text) {
    const tags = [];
    const tagPatterns = [/stand-up/i, /comedy/i, /comedian/i, /actor/i, /writer/i, /producer/i, /director/i];
    for (const pattern of tagPatterns) {
        if (pattern.test(text)) {
            tags.push(pattern.source.replace(/[/\\]/g, ''));
        }
    }
    return tags;
}

function extractWebsiteFromText(text) {
    const urlPattern = /(https?:\/\/[^\s]+)/gi;
    const matches = text.match(urlPattern);
    if (matches) {
        for (const match of matches) {
            if (isWebsiteLink(match)) return match;
        }
    }
    return null;
}

function extractSocialMediaFromText(text) {
    const socialMedia = [];
    const urlPattern = /(https?:\/\/[^\s]+)/gi;
    const matches = text.match(urlPattern);
    if (matches) {
        for (const match of matches) {
            if (isSocialMediaLink(match)) {
                socialMedia.push({ platform: getSocialPlatform(match), url: match });
            }
        }
    }
    return socialMedia;
}

module.exports = {
    cleanBioText,
    isWebsiteLink,
    isSocialMediaLink,
    getSocialPlatform,
    extractCredits,
    extractTags,
    extractWebsiteFromText,
    extractSocialMediaFromText
};
