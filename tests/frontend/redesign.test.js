const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cheerio = require('cheerio');

const publicPath = (...parts) => path.resolve(__dirname, '../../public', ...parts);
const scriptSource = fs.readFileSync(publicPath('script.js'), 'utf8');
const indexSource = fs.readFileSync(publicPath('index.html'), 'utf8');
const rectilinearSource = fs.readFileSync(publicPath('styles', 'rectilinear.css'), 'utf8');

function extractFunction(source, name) {
    const functionSignature = `function ${name}`;
    const constSignature = `const ${name}`;
    const functionStart = source.indexOf(functionSignature);
    const constStart = source.indexOf(constSignature);
    const start = functionStart === -1 ? constStart : functionStart;
    const signature = functionStart === -1 ? constSignature : functionSignature;
    if (start === -1) throw new Error(`Missing function: ${name}`);

    const bodyStart = source.indexOf('{', start + signature.length);
    if (bodyStart === -1) throw new Error(`Missing function body: ${name}`);

    let depth = 0;
    let quote = null;
    let escaped = false;
    let lineComment = false;
    let blockComment = false;

    for (let index = bodyStart; index < source.length; index++) {
        const current = source[index];
        const next = source[index + 1];

        if (lineComment) {
            if (current === '\n') lineComment = false;
            continue;
        }
        if (blockComment) {
            if (current === '*' && next === '/') {
                blockComment = false;
                index++;
            }
            continue;
        }
        if (quote) {
            if (escaped) {
                escaped = false;
            } else if (current === '\\') {
                escaped = true;
            } else if (current === quote) {
                quote = null;
            }
            continue;
        }
        if (current === '/' && next === '/') {
            lineComment = true;
            index++;
            continue;
        }
        if (current === '/' && next === '*') {
            blockComment = true;
            index++;
            continue;
        }
        if (current === '\'' || current === '"' || current === '`') {
            quote = current;
            continue;
        }
        if (current === '{') depth++;
        if (current === '}') {
            depth--;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }

    throw new Error(`Unclosed function body: ${name}`);
}

function loadRedesignHelpers() {
    const names = [
        'newYorkNowParts',
        'showChronologyKey',
        'findNextUpShow',
        'classifyVenuePresentation'
    ];
    const declarations = names.map(name => extractFunction(scriptSource, name)).join('\n');
    const to24h = value => {
        const match = String(value || '').match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
        if (!match) return '';
        let hour = Number(match[1]);
        if (match[3].toLowerCase() === 'pm' && hour < 12) hour += 12;
        if (match[3].toLowerCase() === 'am' && hour === 12) hour = 0;
        return `${String(hour).padStart(2, '0')}:${match[2] || '00'}`;
    };
    const venueKey = value => String(value || '').toLowerCase().replace(/[^a-z]/g, '');
    const toLocalYMD = date => [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
    const safeParseYMD = value => {
        const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return null;
        const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        return toLocalYMD(date) === value ? date : null;
    };

    const context = {
        to24h,
        sortKeyTime: value => to24h(value).replace(':', ''),
        venueKey,
        todayYMD: date => toLocalYMD(date || new Date()),
        toLocalYMD,
        safeParseYMD
    };
    vm.runInNewContext(`${declarations}; result = { ${names.join(', ')} };`, context);
    return context.result;
}

describe('rectilinear lineup redesign', () => {
    let helpers;

    beforeAll(() => {
        helpers = loadRedesignHelpers();
    });

    test('preserves the lineup controls and their accessible names', () => {
        const $ = cheerio.load(indexSource);
        const controls = {
            '#filter-date-btn': 'Filter by date',
            '#calendar-toggle': 'Open calendar',
            '#filter-location': 'Location',
            '#filter-data-source': 'Lineup filter',
            '#filter-search': 'Search',
            '#favorites-btn': 'Show only favorited comedians',
            '#theme-toggle': 'Toggle dark mode'
        };

        Object.entries(controls).forEach(([selector, label]) => {
            expect($(selector)).toHaveLength(1);
            expect($(selector).attr('aria-label')).toBe(label);
        });
        expect($('#shows').is('ol')).toBe(true);
        expect($('#shows').attr('aria-live')).toBe('polite');
        expect($('#filter-toggle').attr('aria-controls')).toBe('filters-panel');
        expect($('#filter-toggle').attr('aria-expanded')).toBe('true');
        expect($('#filters-panel')).toHaveLength(1);
        expect($('#shows').attr('aria-labelledby')).toBe('schedule-heading');
        expect($('#schedule-heading').is('h2')).toBe(true);
        expect($('.filter-field .filter-label').map((_, element) => $(element).text()).get()).toEqual([
            'Date',
            'Location',
            'Lineup',
            'Search'
        ]);
        expect($('.schedule-columns span').map((_, element) => $(element).text()).get()).toEqual([
            'Time',
            'Venue',
            'Lineup',
            'Price',
            'Action'
        ]);
    });

    test('defines the Nordic coastal palette and continuous timetable treatment', () => {
        expect(rectilinearSource).toMatch(/--coastal-oyster:\s*#F3F1EA/);
        expect(rectilinearSource).toMatch(/--coastal-fog:\s*#D9E3E7/);
        expect(rectilinearSource).toMatch(/--coastal-petrol:\s*#264951/);
        expect(rectilinearSource).toMatch(/--coastal-cornflower:\s*#526F91/);
        expect(rectilinearSource).toMatch(/grid-template-columns:\s*210px[^;]+100px 220px/);
        expect(rectilinearSource).toMatch(/border-radius:\s*0 !important/);
    });

    test('keeps wide-screen times contained and filter selections compact and distinct', () => {
        const compactFields =
            /\.filter-field\s*\{[^}]*min-height:\s*74px;[^}]*padding:\s*8px 14px 10px;/s;
        const controlsStart = rectilinearSource.indexOf('body.minimal .date-filter-wrapper,');
        const controlsEnd = rectilinearSource.indexOf('body.minimal .date-filter-wrapper {', controlsStart);
        const controlsSource = rectilinearSource.slice(controlsStart, controlsEnd);

        expect(rectilinearSource).toMatch(compactFields);
        expect(controlsStart).toBeGreaterThan(-1);
        expect(controlsSource).toMatch(/flex:\s*0 0 40px !important/);
        expect(controlsSource).toMatch(/height:\s*40px !important/);
        expect(controlsSource).toMatch(/background-color:\s*color-mix\([^;]+\) !important/);
        expect(controlsSource).toMatch(/border:\s*1px solid var\(--border\) !important/);
        expect(rectilinearSource).toMatch(/\.show,[\s\S]*grid-template-columns:\s*210px[^;]+100px 220px !important/);
        // eslint-disable-next-line max-len
        expect(rectilinearSource).toMatch(/@media \(min-width:\s*1201px\)[\s\S]*body\.minimal\s*\{[^}]*overflow:\s*visible !important;/s);
        // eslint-disable-next-line max-len
        expect(rectilinearSource).toMatch(/\.schedule-columns\s*\{[^}]*position:\s*sticky;[^}]*top:\s*var\(--header-height-dynamic, 240px\);/s);
        expect(rectilinearSource).toMatch(/\.schedule-columns\s*\{[^}]*z-index:\s*30;/s);
    });

    test('keeps the tablet title and show time inside their layout columns', () => {
        const tabletStart = rectilinearSource.indexOf('@media (max-width: 900px)');
        const mobileStart = rectilinearSource.indexOf('@media (max-width: 600px)');
        const tabletSource = rectilinearSource.slice(tabletStart, mobileStart);

        expect(tabletStart).toBeGreaterThan(-1);
        expect(mobileStart).toBeGreaterThan(tabletStart);
        expect(tabletSource).toMatch(/\.title-stack\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s);
        expect(tabletSource).toMatch(/h1\s*\{[^}]*max-width:\s*100%;[^}]*overflow:\s*hidden;/s);
        expect(tabletSource).toMatch(/grid-template-columns:\s*126px minmax\(0, 1fr\) !important/);
        expect(tabletSource).toMatch(/\.show-time \.t,[^}]*font-size:\s*1\.28rem !important/s);
    });

    test('uses the full control strip and a collision-free intermediate card layout', () => {
        const intermediateStart = rectilinearSource.indexOf('@media (min-width: 900px) and (max-width: 1200px)');
        const tabletStart = rectilinearSource.indexOf('@media (max-width: 900px)');
        const intermediateSource = rectilinearSource.slice(intermediateStart, tabletStart);
        const equalChipColumns =
            /\.quick-chips\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/s;

        expect(rectilinearSource).toMatch(equalChipColumns);
        expect(rectilinearSource).toMatch(/\.show-main > :not\(\.show-venue-row\)\s*\{[^}]*width:\s*auto !important/s);
        expect(intermediateStart).toBeGreaterThan(-1);
        expect(tabletStart).toBeGreaterThan(intermediateStart);
        expect(intermediateSource).toMatch(/\.schedule-columns\s*\{[^}]*display:\s*none/s);
        expect(intermediateSource).toMatch(/grid-template-columns:\s*132px minmax\(0, 1fr\) !important/);
        expect(intermediateSource).toMatch(/grid-template-areas:[^;]*"time main"[^;]*"ctas ctas" !important/s);
    });

    test('aligns price, reservation, and calendar controls as a responsive action rail', () => {
        const desktopActionRail =
            /\.show-ctas\s*\{[^}]*grid-template-columns:\s*96px minmax\(0, 1fr\) 96px !important/s;
        const reserveArrowCell =
            /\.primary-ctas \.btn::after\s*\{[^}]*width:\s*46px;[^}]*border-left:/s;
        const singleUtilityFillsRail =
            /\.secondary-ctas > :only-child\s*\{[^}]*grid-row:\s*1 \/ -1;/s;
        const pairedUtilityStart =
            rectilinearSource.indexOf('@media (min-width: 601px) and (max-width: 1200px)');
        const mobileActionStart = rectilinearSource.indexOf('@media (max-width: 600px)');
        const pairedUtilitySource = rectilinearSource.slice(pairedUtilityStart, mobileActionStart);
        const mobileActionSource = rectilinearSource.slice(mobileActionStart);

        expect(rectilinearSource).toMatch(desktopActionRail);
        expect(rectilinearSource).toMatch(/\.primary-ctas\s*\{[^}]*display:\s*contents !important/s);
        expect(rectilinearSource).toMatch(reserveArrowCell);
        expect(rectilinearSource).toMatch(singleUtilityFillsRail);
        expect(pairedUtilityStart).toBeGreaterThan(-1);
        expect(pairedUtilitySource).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
        expect(pairedUtilitySource).toMatch(/min-height:\s*44px/);
        expect(mobileActionSource).toMatch(/grid-template-columns:\s*74px minmax\(0, 1fr\) !important/);
        expect(mobileActionSource).toMatch(/\.secondary-ctas\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*3;/s);
    });

    test.each([
        ['Comedy Cellar (MacDougal St)', 'macdougal'],
        ['Village Underground', 'village-underground'],
        ['Fat Black Pussycat Bar', 'fbpc-bar'],
        ['Fat Black Pussycat Lounge', 'fbpc-lounge'],
        ['Guest Room', 'other']
    ])('classifies %s with a stable room and palette hook', (venue, expectedRoom) => {
        const presentation = helpers.classifyVenuePresentation({ location: venue }, venue);

        expect(presentation.room).toBe(expectedRoom);
        expect(presentation.venue).toBeTruthy();
        expect(['mineral', 'moss', 'apricot', 'slate']).toContain(presentation.theme);
    });

    test('selects only the earliest future show as Next up', () => {
        const now = new Date('2026-08-03T00:00:00.000Z'); // Aug 2, 8:00 PM in New York
        const past = { id: 'past', displayDate: '2026-08-02', time: '7:30 PM' };
        const next = { id: 'next', displayDate: '2026-08-02', time: '8:30 PM' };
        const later = { id: 'later', displayDate: '2026-08-02', time: '9:30 PM' };

        expect(helpers.findNextUpShow([later, past, next], '', null, now)).toBe(next);
        expect(helpers.findNextUpShow([later, past, next], '2026-08-02', null, now)).toBe(next);
    });

    test('treats after-midnight shows as part of the previous evening lineup', () => {
        const now = new Date('2026-08-03T05:00:00.000Z'); // Aug 3, 1:00 AM in New York
        const lateShow = { id: 'late', displayDate: '2026-08-02', time: '1:30 AM' };
        const tomorrow = { id: 'tomorrow', displayDate: '2026-08-03', time: '7:00 PM' };

        expect(helpers.findNextUpShow([tomorrow, lateShow], '2026-08-02', null, now)).toBe(lateShow);
    });

    test('does not label a show Next up in future-date or weekend browsing modes', () => {
        const now = new Date('2026-08-03T00:00:00.000Z'); // Aug 2, 8:00 PM in New York
        const future = { id: 'future', displayDate: '2026-08-03', time: '7:00 PM' };

        expect(helpers.findNextUpShow([future], '2026-08-03', null, now)).toBeNull();
        expect(helpers.findNextUpShow([future], '', new Set(['2026-08-02', '2026-08-03']), now)).toBeNull();
    });

    test('renders stable card, room, Next up, date, and reservation semantics', () => {
        expect(scriptSource).toMatch(/li\.className\s*=\s*['"]show show-card['"]/);
        expect(scriptSource).toMatch(/li\.dataset\.venue\s*=/);
        expect(scriptSource).toMatch(/li\.dataset\.room\s*=/);
        expect(scriptSource).toMatch(/li\.dataset\.venueTheme\s*=/);
        expect(scriptSource).toMatch(/className\s*=\s*['"][^'"]*\broom-badge\b[^'"]*['"]/);
        expect(scriptSource).toMatch(/className\s*=\s*['"]next-up-badge['"]/);
        expect(scriptSource).toMatch(/textContent\s*=\s*['"]Next up['"]/);
        expect(scriptSource).toMatch(/className\s*=\s*['"][^'"]*\bdate-group-heading\b[^'"]*['"]/);
        expect(scriptSource).toMatch(/dateTime\s*=\s*itemDate/);
        expect(scriptSource).toMatch(/Reserve at \$\{displayVenue\} for \$\{show\.time/);
    });
});
