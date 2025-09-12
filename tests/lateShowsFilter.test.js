const { convertTo24Hour } = require('../scraper/time');

function filterShows(shows, currentDateNY, currentTimeNY) {
    return shows.filter((show) => {
        if (show.date > currentDateNY) return true;
        if (show.date === currentDateNY) {
            const showTime = convertTo24Hour(show.time);
            if (showTime) {
                const isLateShow = showTime < '06:00:00';
                if (isLateShow) {
                    if (currentTimeNY < '06:00:00' && showTime > currentTimeNY) {
                        return true;
                    }
                } else if (showTime > currentTimeNY) {
                    return true;
                }
            }
        }
        return false;
    });
}

describe('late night show filtering', () => {
    const show = { date: '2025-09-12', time: '12:30 AM' };

    test('keeps late show before it happens', () => {
        const result = filterShows([show], '2025-09-12', '00:15:00');
        expect(result).toHaveLength(1);
    });

    test('drops late show after it happens but before 6am', () => {
        const result = filterShows([show], '2025-09-12', '00:45:00');
        expect(result).toHaveLength(0);
    });

    test('drops late show after 6am', () => {
        const result = filterShows([show], '2025-09-12', '10:00:00');
        expect(result).toHaveLength(0);
    });
});
