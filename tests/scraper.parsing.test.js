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

    test('detects live taping special without show keyword', () => {
        const html = `
          <div class="set-header">7:00 pm Comedy Cellar</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Ophira Eisenberg Special Live Taping</span>
              <p class="bio">This is a SPECIAL live taping for Ophira Eisenberg.</p>
            </div>
            <div class="make-reservation"><a href="/reservations-newyork/?showid=789"></a></div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-11-09', 'newyork');
        expect(shows.length).toBe(1);
        expect(shows[0].isSpecialShow).toBe(true);
        expect(shows[0].showTitle).toBe('Ophira Eisenberg Special Live Taping');
    });

    test('handles late show times and assigns correct displayDate', () => {
        const html = `
          <div class="set-header">12:30 am Comedy Cellar</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">John Smith</span>
              <p class="bio">Late night comedian.</p>
            </div>
            <div class="make-reservation"><a href="/reservations-newyork/?showid=456"></a></div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-01-02', 'newyork');
        expect(shows.length).toBe(1);
        const show = shows[0];
        expect(show.time).toBe('12:30 am');
        expect(show.date).toBe('2025-01-02');
        expect(show.displayDate).toBe('2025-01-02'); // Late shows stay with same day per Comedy Cellar's official approach
        expect(show.comedians.length).toBe(1);
        expect(show.comedians[0].name).toBe('John Smith');
    });

    test('normalizes show times with minute variations', () => {
        const html = `
          <div class="set-header">7:01 pm Comedy Cellar</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Jane Doe</span>
              <p class="bio">Regular show comedian.</p>
            </div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-01-01', 'newyork');
        expect(shows.length).toBe(1);
        expect(shows[0].time).toBe('7:00 pm'); // Should be normalized from 7:01 pm
        expect(shows[0].comedians[0].name).toBe('Jane Doe');
    });

    test('handles multiple late shows correctly', () => {
        const html = `
          <div class="set-header">12:30 am Comedy Cellar</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Early Late Show</span>
            </div>
          </div>
          <div class="set-header">12:55 am Village Underground</div>
          <div class="lineup">
            <div class="set-content">
              <span class="name">Later Late Show</span>
            </div>
          </div>
        `;
        const $ = cheerio.load(html);
        const shows = extractShowsFromHtml($, '2025-01-02', 'newyork');
        expect(shows.length).toBe(2);

        const firstShow = shows[0];
        expect(firstShow.time).toBe('12:30 am');
        expect(firstShow.displayDate).toBe('2025-01-02'); // Late shows stay with same day

        const secondShow = shows[1];
        expect(secondShow.time).toBe('12:55 am');
        expect(secondShow.displayDate).toBe('2025-01-02'); // Late shows stay with same day
    });

    // Headers copied from the live page
    const parseHeader = (header, name = 'Jim Norton') => extractShowsFromHtml(cheerio.load(`
        <div class="set-header">${header}</div>
        <div class="lineup"><div class="set-content"><span class="name">${name}</span></div></div>
    `), '2027-01-06', 'newyork')[0];

    test('marks the venue of a special as guessed when the page names none', () => {
        const show = parseHeader('+7:00 pm show-An Hour with Jim Norton');
        expect(show).toMatchObject({ venueGuessed: true, showTitle: 'An Hour with Jim Norton', isSpecialShow: true });
        expect(parseHeader('+7:00 pm show-').showTitle).toBeNull();
    });

    test.each([
        ['+6:45 pm show-MacDougal Street', 'macdougal'],
        ['+7:01 pm show-Fat Black Pussycat (Lounge)', 'fatblackpussycat'],
        ['+10:00 pm show-Live stand-up from the Village Underground streaming on Mint Comedy', 'villageunderground']
    ])('keeps the venue named in "%s"', (header, venue) => {
        const show = parseHeader(header);
        expect(show).toMatchObject({ venue, showTitle: null, isSpecialShow: false });
        expect(show.venueGuessed).toBeUndefined();
    });
});
