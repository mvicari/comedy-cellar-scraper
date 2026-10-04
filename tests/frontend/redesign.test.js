const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cheerio = require('cheerio');

const publicPath = (...parts) => path.resolve(__dirname, '../../public', ...parts);
const scriptSource = fs.readFileSync(publicPath('script.js'), 'utf8');
const indexSource = fs.readFileSync(publicPath('index.html'), 'utf8');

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

describe('lineup markup and render helpers', () => {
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

    test('next up picks the earliest upcoming show and the first of equal times', () => {
        const now = new Date('2026-08-02T16:00:00.000Z'); // Aug 2, noon in New York
        const a = { id: 'a', displayDate: '2026-08-02', time: '9:30 PM' };
        const b = { id: 'b', displayDate: '2026-08-02', time: '7:00 PM' };
        const c = { id: 'c', displayDate: '2026-08-02', time: '7:00 PM' };
        const late = { id: 'late', displayDate: '2026-08-02', time: '12:30 AM' };

        expect(helpers.findNextUpShow([a, late, b, c], '', null, now)).toBe(b);
        expect(helpers.findNextUpShow([late], '', null, now)).toBe(late);
        expect(helpers.findNextUpShow([], '', null, now)).toBeNull();
    });

    test('keeps the billing order of comedians instead of sorting by name length', () => {
        expect(scriptSource).not.toMatch(/nameA\.length\s*-\s*nameB\.length/);
        expect(scriptSource).toMatch(/const comedianFragments = \(show\.comedians \|\| \[\]\)\.map\(/);
    });

    test('observes the load-more button against the viewport, not the non-scrolling <main>', () => {
        const observerSource = extractFunction(scriptSource, 'setupInfiniteScroll');
        expect(observerSource).toMatch(/root:\s*null/);
        expect(observerSource).not.toMatch(/querySelector\('main'\)/);
    });

    test('no longer compensates for the old sticky header and fixed footer', () => {
        expect(scriptSource).not.toMatch(/--header-height-dynamic/);
        expect(scriptSource).not.toMatch(/scrollPaddingTop/);
        expect(scriptSource).not.toMatch(/paddingBottom/);
        expect(scriptSource).not.toMatch(/new ResizeObserver/);
    });

    test('index.html has no inline scripts and loads every script versioned and non-blocking', () => {
        const $ = cheerio.load(indexSource);
        const scripts = $('script').toArray();

        expect(scripts.length).toBeGreaterThan(0);
        scripts.forEach(element => {
            const src = $(element).attr('src');
            expect(src).toMatch(/\?v=\d+\.\d+\.\d+$/);
            expect($(element).attr('type') === 'module' || $(element).attr('defer') !== undefined).toBe(true);
        });
        expect($('[onclick]')).toHaveLength(0);
        expect($('link[rel="stylesheet"]').map((_, element) => $(element).attr('href')).get())
            .toEqual(['styles/markdown.css?v=7.0.0']);
    });

    describe('syncFavoriteMarkup', () => {
        const makeClassList = (initial = []) => {
            const set = new Set(initial);
            return {
                contains: name => set.has(name),
                toggle: (name, force) => (force ? set.add(name) : set.delete(name))
            };
        };
        const makeStar = (name) => {
            const wrapper = { classList: makeClassList(['comedian-wrapper']) };
            const attributes = {};
            return {
                wrapper,
                dataset: { comedian: name },
                classList: makeClassList(['fav-star']),
                title: '',
                attributes,
                setAttribute: (key, value) => { attributes[key] = value; },
                closest: selector => (selector === '.comedian-wrapper' ? wrapper : null)
            };
        };
        let syncFavoriteMarkup;

        beforeAll(() => {
            const context = {};
            vm.runInNewContext(
                `${extractFunction(scriptSource, 'syncFavoriteMarkup')}; result = syncFavoriteMarkup;`,
                context
            );
            syncFavoriteMarkup = context.result;
        });

        test('highlights the name as well as the star, for every row of that comedian', () => {
            const first = makeStar('Dave Attell');
            const second = makeStar('dave attell');
            const other = makeStar('Robert Kelly');
            const root = { querySelectorAll: () => [first, second, other] };

            syncFavoriteMarkup(root, 'DAVE ATTELL', true);

            [first, second].forEach(star => {
                expect(star.classList.contains('favorited')).toBe(true);
                expect(star.wrapper.classList.contains('favorited')).toBe(true);
            });
            expect(first.attributes['aria-label']).toBe('Remove Dave Attell from favorites');
            expect(first.title).toBe('Remove Dave Attell from favorites');
            expect(other.classList.contains('favorited')).toBe(false);
            expect(other.wrapper.classList.contains('favorited')).toBe(false);

            syncFavoriteMarkup(root, 'dave attell', false);

            expect(first.classList.contains('favorited')).toBe(false);
            expect(first.wrapper.classList.contains('favorited')).toBe(false);
            expect(first.attributes['aria-label']).toBe('Add Dave Attell to favorites');
        });

        test('matches names containing quotes without building a selector from them', () => {
            const star = makeStar('"Big Jay" Oakerson');
            syncFavoriteMarkup({ querySelectorAll: () => [star] }, '"big jay" oakerson', true);
            expect(star.wrapper.classList.contains('favorited')).toBe(true);
        });
    });

    describe('calendar export', () => {
        const buildIcs = (show) => {
            let captured = '';
            const context = {
                Blob: class {
                    constructor(parts) { captured = parts.join(''); }
                },
                URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
                document: {
                    createElement: () => ({ click: () => {}, remove: () => {} }),
                    body: { appendChild: () => {} }
                },
                setTimeout: () => {},
                console,
                to24h: value => {
                    const match = String(value || '').match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
                    if (!match) return '';
                    let hour = Number(match[1]);
                    if (match[3].toLowerCase() === 'pm' && hour < 12) hour += 12;
                    if (match[3].toLowerCase() === 'am' && hour === 12) hour = 0;
                    return `${String(hour).padStart(2, '0')}:${match[2] || '00'}`;
                },
                makeShowId: () => 'id',
                icsEscape: value => String(value || '')
            };
            vm.runInNewContext(
                `${extractFunction(scriptSource, 'downloadShowICS')}; downloadShowICS(show, 'Comedy Cellar', '');`,
                { ...context, show }
            );
            return captured;
        };

        test('places an evening show on its listed date', () => {
            const ics = buildIcs({ displayDate: '2026-08-07', time: '9:30 pm' });
            expect(ics).toMatch(/DTSTART;TZID=America\/New_York:20260807T213000/);
        });

        test('moves an after-midnight show listed under Friday night to Saturday', () => {
            const ics = buildIcs({ displayDate: '2026-08-07', time: '12:30 am' });
            expect(ics).toMatch(/DTSTART;TZID=America\/New_York:20260808T003000/);
            expect(ics).toMatch(/DTEND;TZID=America\/New_York:20260808T020000/);
        });
    });
});
