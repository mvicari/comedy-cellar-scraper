/**
 * Unit tests for Show model
 * Run with: npm test
 */

const Show = require('../public/js/models/Show');

describe('Show Model', () => {
    const mockShowData = {
        id: '2025-01-15-8:00 PM-MacDougal Street',
        date: '2025-01-15',
        displayDate: '2025-01-15',
        time: '8:00 PM',
        venue: 'MacDougal Street',
        location: 'MacDougal Street',
        comedians: [
            { name: 'John Doe', bio: 'Comedian bio', website: null },
            { name: 'Jane Smith', bio: 'Another bio', website: 'https://jane.com' }
        ],
        reservationUrl: 'https://example.com',
        dataSource: 'api'
    };

    test('should create a Show instance with correct properties', () => {
        const show = new Show(mockShowData);

        expect(show.id).toBe(mockShowData.id);
        expect(show.date).toBe(mockShowData.date);
        expect(show.time).toBe(mockShowData.time);
        expect(show.venue).toBe(mockShowData.venue);
        expect(show.comedians).toHaveLength(2);
        expect(show.dataSource).toBe(mockShowData.dataSource);
    });

    test('should generate correct searchable text', () => {
        const show = new Show(mockShowData);
        const searchableText = show.searchableText;

        expect(searchableText).toContain('macdougal street');
        expect(searchableText).toContain('john doe');
        expect(searchableText).toContain('jane smith');
    });

    test('should convert 12-hour time to 24-hour format', () => {
        const show = new Show({ ...mockShowData, time: '8:00 PM' });
        expect(show.time24Hour).toBe('20:00');

        const morningShow = new Show({ ...mockShowData, time: '9:30 AM' });
        expect(morningShow.time24Hour).toBe('09:30');
    });

    test('should determine correct time period', () => {
        const eveningShow = new Show({ ...mockShowData, time: '8:00 PM' });
        expect(eveningShow.timePeriod).toBe('evening');

        const morningShow = new Show({ ...mockShowData, time: '10:00 AM' });
        expect(morningShow.timePeriod).toBe('morning');

        const afternoonShow = new Show({ ...mockShowData, time: '2:00 PM' });
        expect(afternoonShow.timePeriod).toBe('afternoon');

        const lateShow = new Show({ ...mockShowData, time: '1:00 AM' });
        expect(lateShow.timePeriod).toBe('late');
    });

    test('should handle special shows', () => {
        const specialShowData = {
            ...mockShowData,
            isSpecialShow: true,
            showTitle: 'Work In Progress',
            showDescription: 'A special show with surprise performers'
        };

        const specialShow = new Show(specialShowData);
        expect(specialShow.isSpecialShow).toBe(true);
        expect(specialShow.showTitle).toBe('Work In Progress');
        expect(specialShow.searchableText).toContain('work in progress');
    });

    test('should serialize to JSON correctly', () => {
        const show = new Show(mockShowData);
        const json = show.toJSON();

        expect(json).toHaveProperty('id');
        expect(json).toHaveProperty('date');
        expect(json).toHaveProperty('time');
        expect(json).toHaveProperty('venue');
        expect(json).toHaveProperty('comedians');
        expect(json.comedians).toHaveLength(2);
    });

    test('should create Show from JSON', () => {
        const jsonData = mockShowData;
        const show = Show.fromJSON(jsonData);

        expect(show).toBeInstanceOf(Show);
        expect(show.id).toBe(mockShowData.id);
    });

    test('should compare shows for sorting', () => {
        const show1 = new Show({ ...mockShowData, date: '2025-01-15', time: '8:00 PM' });
        const show2 = new Show({ ...mockShowData, date: '2025-01-15', time: '10:00 PM' });
        const show3 = new Show({ ...mockShowData, date: '2025-01-16', time: '8:00 PM' });

        // Same date, different time
        expect(Show.compare(show1, show2)).toBeLessThan(0);

        // Different date
        expect(Show.compare(show1, show3)).toBeLessThan(0);
        expect(Show.compare(show3, show1)).toBeGreaterThan(0);
    });

    test('should generate unique ID', () => {
        const show = new Show(mockShowData);
        expect(show.id).toBe('2025-01-15-800 PM-macdougal street');
    });
});

