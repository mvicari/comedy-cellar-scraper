const { removeDuplicates } = require('../scraper/dedupe');

describe('scraper/dedupe', () => {
    test('removeDuplicates keeps unique by displayDate+time+location+cityCode', () => {
        const shows = [
            { displayDate: '2025-01-01', time: '7:00 pm', location: 'Comedy Cellar (MacDougal St)', cityCode: 'macdougal' },
            { displayDate: '2025-01-01', time: '7:00 pm', location: 'Comedy Cellar (MacDougal St)', cityCode: 'macdougal' },
            { displayDate: '2025-01-01', time: '9:00 pm', location: 'Comedy Cellar (MacDougal St)', cityCode: 'macdougal' },
            { displayDate: '2025-01-02', time: '12:15 am', location: 'Village Underground', cityCode: 'villageunderground' }
        ];

        const unique = removeDuplicates(shows);
        expect(unique.length).toBe(3);
    });
});
