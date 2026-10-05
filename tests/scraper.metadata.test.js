const axios = require('axios');
const cellarHttp = require('../lib/cellarHttp');
const cheerio = require('cheerio');

jest.mock('axios');
jest.mock('../lib/cellarHttp', () => ({
    USER_AGENT: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
    request: jest.fn(send => send()),
    isBlockedError: error => Boolean(error && error.isCellarBlocked)
}));
jest.mock('../utils/logger-factory', () => ({
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn() })
}));

const {
    cleanBioText,
    isWebsiteLink,
    isSocialMediaLink,
    getSocialPlatform,
    extractCredits,
    extractTags,
    extractWebsiteFromText,
    extractSocialMediaFromText
} = require('../scraper/text');
const {
    extractComedianBio,
    extractStructuredBio,
    extractTextBio,
    extractHtmlBio,
    extractBasicBio,
    extractWebsite,
    extractSocialMedia
} = require('../scraper/bio');
const { markAlmostSoldOutFromReservation } = require('../scraper/reservation');

describe('scraper metadata helpers', () => {
    describe('text extraction', () => {
        test('cleans names, punctuation, whitespace, and long biographies', () => {
            expect(cleanBioText('', 'A')).toBe('');
            expect(cleanBioText('Jane Doe --  Stand-up   writer. ', 'Jane Doe')).toBe('Stand-up writer');
            expect(cleanBioText('A'.repeat(205), 'Nobody')).toHaveLength(203);
            expect(cleanBioText('Jane Doe', 'Jane Doe')).toBe('No bio available');
        });

        test.each([
            ['https://example.com/path', true],
            ['www.example.com', true],
            ['mailto:test@example.com', false]
        ])('classifies website %s', (url, expected) => {
            expect(isWebsiteLink(url)).toBe(expected);
        });

        test.each([
            ['https://twitter.com/name', true],
            ['https://instagram.com/name', true],
            ['https://example.com/name', false]
        ])('classifies social URL %s', (url, expected) => {
            expect(isSocialMediaLink(url)).toBe(expected);
        });

        test.each([
            ['twitter.com/a', 'Twitter'],
            ['facebook.com/a', 'Facebook'],
            ['instagram.com/a', 'Instagram'],
            ['youtube.com/a', 'YouTube'],
            ['tiktok.com/a', 'TikTok'],
            ['linkedin.com/a', 'LinkedIn'],
            ['example.com/a', 'Social Media']
        ])('identifies social platform for %s', (url, platform) => {
            expect(getSocialPlatform(url)).toBe(platform);
        });

        test('extracts credits, tags, websites, and social links from text', () => {
            const text = 'A stand-up comedian and writer appeared on HBO, featured in Netflix, ' +
                'https://example.com https://instagram.com/comic';
            expect(extractCredits(text)).toEqual(expect.arrayContaining([
                expect.stringMatching(/appeared on HBO/i),
                expect.stringMatching(/featured in Netflix/i)
            ]));
            expect(extractTags(text)).toEqual(expect.arrayContaining(['stand-up', 'comedian', 'writer']));
            expect(extractWebsiteFromText(text)).toBe('https://example.com');
            expect(extractWebsiteFromText('no links')).toBeNull();
            expect(extractSocialMediaFromText(text)).toEqual([{
                platform: 'Instagram',
                url: 'https://instagram.com/comic'
            }]);
            expect(extractSocialMediaFromText('no links')).toEqual([]);
        });
    });

    describe('bio strategies', () => {
        test('extracts structured biography metadata and repairs common URL errors', () => {
            const $ = cheerio.load(`
                <section id="comic">
                    <p class="bio">Jane Doe is a stand-up comedian and writer who appeared on HBO,
                        <a href="http://instegram.com/jane">Instagram</a>
                    </p>
                    <p class="website"><a href="www.janedoe.com">Website</a></p>
                </section>
            `);
            const content = $('#comic');
            const result = extractStructuredBio($, content, 'Jane Doe');

            expect(result.bio).toContain('stand-up comedian');
            expect(result.website).toBe('https://instagram.com/jane');
            expect(result.socialMedia).toEqual([]);
            expect(result.credits).toEqual(expect.arrayContaining([expect.stringMatching(/appeared on HBO/i)]));
        });

        test('extracts standalone website and social anchors', () => {
            const $ = cheerio.load(`
                <div id="links">
                    <a href="http://example.com">Site</a>
                    <a href="https://youtube.com/example">Video</a>
                </div>
            `);
            expect(extractWebsite($('#links'))).toBe('https://example.com/');
            expect(extractSocialMedia($, $('#links'))).toEqual([{
                platform: 'YouTube',
                url: 'https://youtube.com/example'
            }]);
        });

        test('supports text, HTML, and basic fallback strategies', () => {
            let $ = cheerio.load('<div id="bio">Jane Doe -- A very funny writer and actor</div>');
            expect(extractTextBio($('#bio'), 'Jane Doe').bio).toContain('very funny writer');

            $ = cheerio.load('<div id="bio"><span>A long biography in a span element.</span></div>');
            expect(extractHtmlBio($, $('#bio'), 'Jane Doe').bio).toContain('long biography');

            $ = cheerio.load('<div id="bio">Jane Doe Short biography text<a href="www.jane.test">Site</a></div>');
            expect(extractBasicBio($('#bio'), 'Jane Doe')).toMatchObject({
                bio: expect.stringContaining('Short biography'),
                website: 'https://www.jane.test/'
            });
        });

        test('selects the first successful strategy and handles malformed content safely', () => {
            const $ = cheerio.load('<div id="bio"><p>Jane Doe has a useful structured biography.</p></div>');
            expect(extractComedianBio($, $('#bio'), 'Jane Doe')).toMatchObject({
                name: 'Jane Doe',
                bio: expect.stringContaining('useful structured biography')
            });

            const broken = { find: () => { throw new Error('broken DOM'); } };
            expect(extractComedianBio($, broken, 'Jane Doe')).toEqual({
                name: 'Jane Doe',
                bio: 'No bio available',
                website: null,
                socialMedia: [],
                credits: [],
                tags: []
            });
        });
    });

    describe('reservation enrichment', () => {
        let timeoutSpy;

        beforeEach(() => {
            jest.clearAllMocks();
            timeoutSpy = jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
                callback();
                return 0;
            });
        });

        afterEach(() => timeoutSpy.mockRestore());

        test('skips ineligible shows and marks selector/text matches', async () => {
            axios.get
                .mockResolvedValueOnce({ status: 200, data: '<p class="almost-sold-out">Almost sold out</p>' })
                .mockResolvedValueOnce({ status: 200, data: '<div>ALMOST SOLD OUT</div>' });
            const shows = [
                { almostSoldOut: true, reservationUrl: 'https://example.test/?showid=1' },
                {},
                { reservationUrl: 'https://example.test/no-id' },
                { reservationUrl: 'https://example.test/?showid=2' },
                { reservationUrl: 'https://example.test/?showid=3' }
            ];

            await expect(markAlmostSoldOutFromReservation(shows)).resolves.toBe(shows);
            expect(shows[3].almostSoldOut).toBe(true);
            expect(shows[4].almostSoldOut).toBe(true);
            expect(axios.get).toHaveBeenCalledTimes(2);
        });

        test('continues after non-200 responses and request errors', async () => {
            axios.get
                .mockResolvedValueOnce({ status: 404, data: 'not found' })
                .mockRejectedValueOnce(new Error('timeout'));
            const shows = [
                { reservationUrl: 'https://example.test/?showid=1' },
                { reservationUrl: 'https://example.test/?showid=2' }
            ];

            await expect(markAlmostSoldOutFromReservation(shows)).resolves.toBe(shows);
            expect(shows.every(show => !show.almostSoldOut)).toBe(true);
        });

        test('a block stops the enrichment loop and propagates', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            cellarHttp.request.mockRejectedValueOnce(blocked);
            const shows = [
                { reservationUrl: 'https://www.comedycellar.com/reservations-newyork/?showid=1' },
                { reservationUrl: 'https://www.comedycellar.com/reservations-newyork/?showid=2' }
            ];
            cellarHttp.request.mockClear();

            await expect(markAlmostSoldOutFromReservation(shows)).rejects.toBe(blocked);
            expect(cellarHttp.request).toHaveBeenCalledTimes(1);
        });
    });
});
