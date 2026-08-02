const { execFileSync } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');

function moduleUrl(name) {
    return pathToFileURL(path.resolve(__dirname, `../../public/modules/${name}`)).href;
}

function executeModuleFixtures() {
    const script = `
        import * as dates from ${JSON.stringify(moduleUrl('date-utils.mjs'))};
        import * as shows from ${JSON.stringify(moduleUrl('show-utils.mjs'))};
        import * as browserServices from ${JSON.stringify(moduleUrl('browser-services.mjs'))};

        const thursday = new Date(2026, 7, 6, 12, 0);
        const confirmed = {
            displayDate: '2026-08-02',
            time: '9:30 PM',
            venue: 'MacDougal',
            comedians: ['A']
        };
        const titled = { showTitle: 'Special Event', comedians: [] };
        const pending = { comedians: [] };

        console.log(JSON.stringify({
            invalidDate: dates.safeParseYMD('2026-02-29'),
            leapDate: dates.toLocalYMD(dates.safeParseYMD('2028-02-29')),
            today: dates.todayYMD(new Date(2026, 7, 2, 23, 30)),
            tomorrow: dates.tomorrowYMD(new Date(2026, 7, 2, 23, 30)),
            weekend: [...dates.weekendYMDs(thursday)],
            unchangedInput: dates.toLocalYMD(thursday),
            confirmedShows: shows.filterShowsByDataSource([confirmed, titled, pending], 'confirmed'),
            availableShows: shows.filterShowsByDataSource([confirmed, titled, pending], 'available'),
            showId: shows.makeShowId(confirmed),
            sentenceTitle: shows.detectShowTitle({
                showDescription: 'Tonight only. Secret Late Night Show',
                comedians: []
            }),
            bracketTitle: shows.detectShowTitle({
                note: '[Comedy Cellar Live Special',
                comedians: []
            }),
            venue: shows.friendlyVenueLabel(shows.venueKey('Village Underground')),
            time: shows.to24h('12:30 am'),
            sortTime: shows.sortKeyTime('12:30 am'),
            url: shows.fixUrlClient('www.instegram.com/example'),
            escaped: shows.icsEscape('A, B; C\\nD'),
            hostedUrl: browserServices.getLineupUrl({ hostname: 'ccscraper.example' }),
            staticUrl: browserServices.getLineupUrl({ hostname: 'owner.github.io' }),
            overrideUrl: browserServices.getLineupUrl({
                apiBase: 'https://api.example',
                hostname: 'owner.github.io'
            })
        }));
    `;

    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
        encoding: 'utf8'
    }));
}

describe('frontend native modules', () => {
    let results;

    beforeAll(() => {
        results = executeModuleFixtures();
    });

    test('parses and formats local calendar dates without accepting rollover dates', () => {
        expect(results.invalidDate).toBeNull();
        expect(results.leapDate).toBe('2028-02-29');
        expect(results.today).toBe('2026-08-02');
        expect(results.tomorrow).toBe('2026-08-03');
    });

    test('returns the current upcoming weekend without mutating its input', () => {
        expect(results.weekend).toEqual(['2026-08-07', '2026-08-08', '2026-08-09']);
        expect(results.unchangedInput).toBe('2026-08-06');
    });

    test('filters lineup status and creates stable show identifiers', () => {
        expect(results.confirmedShows).toHaveLength(2);
        expect(results.availableShows).toEqual([{ comedians: [] }]);
        expect(results.showId).toBe('2026-08-02-930pm-macdougal');
    });

    test('preserves title detection after sentence and bracket delimiters', () => {
        expect(results.sentenceTitle).toBe('Secret Late Night Show');
        expect(results.bracketTitle).toBe('Comedy Cellar Live Special');
    });

    test('normalizes venue labels, late-show sorting, URLs, and calendar text', () => {
        expect(results.venue).toBe('Village Underground');
        expect(results.time).toBe('00:30');
        expect(results.sortTime).toBe('2430');
        expect(results.url).toBe('https://www.instagram.com/example');
        expect(results.escaped).toBe('A\\, B\\; C\\nD');
    });

    test('builds the correct lineup endpoint for hosted and static deployments', () => {
        expect(results.hostedUrl).toBe('/api/lineup');
        expect(results.staticUrl).toBe('./lineup.json');
        expect(results.overrideUrl).toBe('https://api.example/api/lineup');
    });
});
