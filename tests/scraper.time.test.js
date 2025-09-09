const { convertTo24Hour, isAfterMidnight, compareShowTimes } = require('../scraper/time');

describe('scraper/time', () => {
    test('convertTo24Hour handles common formats', () => {
        expect(convertTo24Hour('7 pm')).toBe('19:00:00');
        expect(convertTo24Hour('7pm')).toBe('19:00:00');
        expect(convertTo24Hour('7:30 pm')).toBe('19:30:00');
        expect(convertTo24Hour('12:00 am')).toBe('00:00:00');
        expect(convertTo24Hour('12 am')).toBe('00:00:00');
        expect(convertTo24Hour('12:15 pm')).toBe('12:15:00');
        expect(convertTo24Hour('1:05 am')).toBe('01:05:00');
    });

    test('isAfterMidnight identifies 00:00–05:59 AM', () => {
        expect(isAfterMidnight('12:30 am')).toBe(true);
        expect(isAfterMidnight('1:00 am')).toBe(true);
        expect(isAfterMidnight('5:59 am')).toBe(true);
        expect(isAfterMidnight('6:00 am')).toBe(false);
        expect(isAfterMidnight('11:00 pm')).toBe(false);
    });

    test('compareShowTimes sorts late shows to end of day', () => {
        // 12:15 am should sort after 11:00 pm
        expect(compareShowTimes('11:00 pm', '12:15 am')).toBeLessThan(0);
        expect(compareShowTimes('12:15 am', '11:00 pm')).toBeGreaterThan(0);
        // Same daytime ordering
        expect(compareShowTimes('7:00 pm', '9:00 pm')).toBeLessThan(0);
    });
});
