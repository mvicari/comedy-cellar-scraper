export function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

export function hasLineupInfo(show) {
    return (Array.isArray(show.comedians) && show.comedians.length > 0) || Boolean(show.showTitle);
}

export function filterShowsByDataSource(shows, dataSource) {
    if (dataSource === 'all') return shows;
    return shows.filter(show => (
        dataSource === 'confirmed' ? hasLineupInfo(show) : !hasLineupInfo(show)
    ));
}

export function formatLastUpdated(isoString, now = new Date()) {
    if (!isoString) return '-';

    try {
        const date = new Date(isoString);
        const diffMs = now - date;
        const diffSecs = Math.floor(diffMs / 1000);
        const diffMins = Math.floor(diffSecs / 60);
        const diffHours = Math.floor(diffMins / 60);
        const diffDays = Math.floor(diffHours / 24);

        if (diffSecs < 60) return 'just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;

        return date.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch {
        return isoString;
    }
}

export function makeShowId(show) {
    try {
        const date = String(show.displayDate || show.date || '').toLowerCase();
        const time = String(show.time || '').replace(/[^\w]/g, '').toLowerCase();
        const venue = String(show.venue || '').replace(/[^\w]/g, '').toLowerCase();
        return `${date}-${time}-${venue}`;
    } catch (_) {
        return '';
    }
}

export function venueKey(value) {
    return String(value || '').toLowerCase().replace(/[^a-z]/g, '');
}

const VENUE_NAMES = {
    macdougal: 'Comedy Cellar (MacDougal St)',
    comedycellar: 'Comedy Cellar (MacDougal St)',
    macdougalst: 'Comedy Cellar (MacDougal St)',
    cellarmacougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacougal: 'Comedy Cellar (MacDougal St)',
    ccmacdougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacougalst: 'Comedy Cellar (MacDougal St)',
    villageunderground: 'Village Underground',
    vu: 'Village Underground',
    villageu: 'Village Underground',
    cellarvu: 'Village Underground',
    cellarvillageunderground: 'Village Underground',
    comedycellarvillageunderground: 'Village Underground',
    fatblackpussycat: 'Fat Black Pussycat',
    fbpc: 'Fat Black Pussycat',
    fatblackpussy: 'Fat Black Pussycat',
    fatblackpussycatlounge: 'Fat Black Pussycat',
    fbpclounge: 'Fat Black Pussycat',
    lasvegas: 'Comedy Cellar Las Vegas (Rio)',
    vegas: 'Comedy Cellar Las Vegas (Rio)',
    rio: 'Comedy Cellar Las Vegas (Rio)',
    riolasvegas: 'Comedy Cellar Las Vegas (Rio)',
    comedycellarlasvegas: 'Comedy Cellar Las Vegas (Rio)',
    ccvegas: 'Comedy Cellar Las Vegas (Rio)'
};

export function friendlyVenueLabel(key, fallback = '') {
    return VENUE_NAMES[key] || fallback || key;
}

export function detectSeriesName(show) {
    const parts = [show.showDescription, show.note].filter(Boolean);
    for (const raw of parts) {
        const match = String(raw).match(/([A-Z][^\n\r]{3,}?\bseries)\b/i);
        if (match) return match[1].trim();
    }
    return '';
}

export function stripTimePrefix(text) {
    if (!text) return '';
    return String(text).trim()
        .replace(/^\+?\d{1,2}:\d{2}\s*(am|pm)\s*show[-:]\s*/i, '')
        .trim();
}

export function detectShowTitle(show) {
    if (show.showTitle) return stripTimePrefix(show.showTitle);
    if (show.title) return stripTimePrefix(show.title);

    const parts = [show.showDescription, show.note]
        .filter(Boolean)
        .map(stripTimePrefix)
        .filter(Boolean);
    if (!parts.length) return '';

    const comedians = (show.comedians || []).map(
        comedian => typeof comedian === 'string' ? comedian : (comedian.name || '')
    );
    const comedianNames = new Set(comedians.map(name => name.toLowerCase()));
    const triggers = ['show', 'series', 'special', 'live', 'podcast', 'tour', 'recording', 'debate'];
    const triggerPattern = new RegExp(`\\b(${triggers.join('|')})\\b`, 'i');
    const candidates = [];
    const isDisclaimer = text => /important\s*note|not\s+a\s+regular\s+comedy\s+cellar\s+show/i.test(text);
    const addCandidate = (text, weight = 0) => {
        const candidate = String(text || '').trim();
        if (!candidate || comedianNames.has(candidate.toLowerCase()) || isDisclaimer(candidate)) return;
        candidates.push({ t: candidate, w: weight });
    };

    for (const raw of parts) {
        const text = String(raw);
        let match;
        const quotedPattern = /["“”'‘’]\s*([^"“”'‘’]+?)\s*["“”'‘’]/g;
        while ((match = quotedPattern.exec(text)) !== null) addCandidate(match[1], 2);

        // Preserve the legacy matcher exactly while moving it behind a tested module seam.
        // eslint-disable-next-line no-useless-escape, max-len
        const descriptorPattern = /(show|series|special|live|podcast|tour|recording|presents|present)[:\---]\s*([A-Za-z0-9'&][^\.;\n\r]+?)(?=[\.;\n\r]|$)/gi;
        while ((match = descriptorPattern.exec(text)) !== null) addCandidate(match[2], 3);

        // eslint-disable-next-line no-useless-escape, max-len
        const titlePattern = /(^|[\.\---:;\n\r\(\[])\s*([A-Z][\w'&]+(?:\s+[A-Z][\w'&]+){1,6}(?:\s+(?:Show|Series|Live|Special|Podcast|Tour))?)/g;
        while ((match = titlePattern.exec(text)) !== null) addCandidate(match[2], 1);
    }

    if (!candidates.length) return '';

    const score = ({ t: title, w: weight }) => {
        const words = title.split(/\s+/);
        let result = weight;
        if (words.length >= 2 && words.length <= 8) result += 2;
        else if (words.length <= 12) result += 1;
        if (triggerPattern.test(title)) result += 2;
        if (isDisclaimer(title)) result -= 5;
        const titleCase = words.every(word => /^(?:[A-Z][\w'&]+|in|of|the|and|with|to|for|a|an)$/i.test(word));
        if (titleCase) result += 2;
        const titleCaseWords = words.filter(word => /^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(word)).length;
        if (titleCaseWords / Math.max(1, words.length) > 0.6) result += 1;
        return result;
    };

    candidates.sort((first, second) => score(second) - score(first));
    const best = candidates[0];
    return score(best) >= 2 ? best.t : '';
}

export function to24h(time) {
    if (!time) return '';
    try {
        const match = String(time).trim().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
        if (!match) return '';
        let hour = parseInt(match[1], 10);
        const minute = match[2] || '00';
        const period = match[3].toLowerCase();
        if (period === 'pm' && hour < 12) hour += 12;
        if (period === 'am' && hour === 12) hour = 0;
        return `${String(hour).padStart(2, '0')}:${minute.padStart(2, '0')}`;
    } catch (_) {
        return '';
    }
}

export function sortKeyTime(time) {
    const value = to24h(time);
    if (!value) return '9999';
    if (value < '06:00') {
        const hour = parseInt(value.slice(0, 2), 10) + 24;
        return `${String(hour).padStart(2, '0')}${value.slice(3)}`;
    }
    return value.replace(':', '');
}

export function fixUrlClient(url) {
    if (!url) return '';
    let fixed = url.trim();
    fixed = fixed.replace(/^(?:(?:https?|ftp):\/\/|https?:\/\/|https?\/\/)+/i, 'https://');
    if (!/^https?:\/\//i.test(fixed) && /^www\./i.test(fixed)) fixed = `https://${fixed}`;
    fixed = fixed.replace(/instegram\.com/gi, 'instagram.com')
        .replace(/twtter\.com/gi, 'twitter.com')
        .replace(/yotube\.com/gi, 'youtube.com');

    try {
        const parsed = new URL(fixed);
        if (parsed.protocol === 'http:') parsed.protocol = 'https:';
        return parsed.href;
    } catch (_) {
        return fixed;
    }
}

export function icsEscape(value) {
    return String(value || '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r?\n/g, '\\n');
}
