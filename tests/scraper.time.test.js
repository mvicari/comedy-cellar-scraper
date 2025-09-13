const { convertTo24Hour, isAfterMidnight, compareShowTimes, normalizeShowTime } = require('../scraper/time');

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

    describe('normalizeShowTime', () => {
        test('normalizes minute variations to :00', () => {
            expect(normalizeShowTime('7:01 pm')).toBe('7:00 pm');
            expect(normalizeShowTime('8:02 pm')).toBe('8:00 pm');
            expect(normalizeShowTime('9:03 pm')).toBe('9:00 pm');
            expect(normalizeShowTime('10:04 pm')).toBe('10:00 pm');
            expect(normalizeShowTime('12:01 am')).toBe('12:00 am');
        });

        test('preserves normal times unchanged', () => {
            expect(normalizeShowTime('7:00 pm')).toBe('7:00 pm');
            expect(normalizeShowTime('8:30 pm')).toBe('8:30 pm');
            expect(normalizeShowTime('9:15 pm')).toBe('9:15 pm');
            expect(normalizeShowTime('11:45 pm')).toBe('11:45 pm');
            expect(normalizeShowTime('12:00 am')).toBe('12:00 am');
        });

        test('preserves times with significant minutes (>4)', () => {
            expect(normalizeShowTime('7:05 pm')).toBe('7:05 pm');
            expect(normalizeShowTime('8:10 pm')).toBe('8:10 pm');
            expect(normalizeShowTime('9:15 pm')).toBe('9:15 pm');
            expect(normalizeShowTime('10:30 pm')).toBe('10:30 pm');
        });

        test('handles edge cases gracefully', () => {
            expect(normalizeShowTime('')).toBe('');
            expect(normalizeShowTime(null)).toBe(null);
            expect(normalizeShowTime(undefined)).toBe(undefined);
            expect(normalizeShowTime('invalid')).toBe('invalid');
            expect(normalizeShowTime('7pm')).toBe('7pm'); // No minutes to normalize
        });

        test('handles case variations', () => {
            expect(normalizeShowTime('7:01 PM')).toBe('7:00 PM');
            expect(normalizeShowTime('12:02 AM')).toBe('12:00 AM');
            expect(normalizeShowTime('9:03 pm')).toBe('9:00 pm');
        });

        test('handles late show times', () => {
            expect(normalizeShowTime('12:31 am')).toBe('12:31 am'); // Preserve real late show times
            expect(normalizeShowTime('1:01 am')).toBe('1:00 am'); // Normalize minor variations
            expect(normalizeShowTime('12:55 am')).toBe('12:55 am'); // Preserve real times
        });
    });
});
