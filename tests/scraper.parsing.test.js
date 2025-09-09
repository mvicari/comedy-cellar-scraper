const cheerio = require('cheerio');
const { extractShowsFromHtml } = require('../scraper/parsing');

describe('scraper/parsing', () => {
    test('extractShowsFromHtml parses simple lineup with comedians', () => {
        const html = `
          <div class="set-header">7:00 pm Comedy Cellar</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Jane Doe</span>
              <p class="bio">Jane Doe is a comedian from NYC.</p>
            </div>
            <div class="make-reservation"><a href="/reservations-newyork/?showid=123"></a></div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-01-01', 'newyork');
        expect(shows.length).toBe(1);
        const s = shows[0];
        expect(s.time).toBe('7:00 pm');
        expect(s.date).toBe('2025-01-01');
        expect(s.reservationUrl).toContain('showid=123');
        expect(s.comedians.length).toBe(1);
        expect(s.comedians[0].name).toBe('Jane Doe');
    });

    test('extractShowsFromHtml recognizes special show title', () => {
        const html = `
          <div class="set-header">9:00 pm Village Underground</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Work In Progresso Show</span>
              <p>Note about the show</p>
            </div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-01-01', 'newyork');
        expect(shows.length).toBe(1);
        expect(shows[0].isSpecialShow).toBe(true);
        expect(shows[0].showTitle).toBe('Work In Progress Show');
    });
});
