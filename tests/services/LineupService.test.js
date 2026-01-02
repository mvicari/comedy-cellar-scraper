const LineupService = require('../../services/LineupService');
const fs = require('fs').promises;
const path = require('path');

// Mock dependencies
jest.mock('fs', () => ({
  promises: {
    readFile: jest.fn().mockRejectedValue({ code: 'ENOENT' }), // Default: file not found
    writeFile: jest.fn().mockResolvedValue(),
    mkdir: jest.fn().mockResolvedValue()
  }
}));

jest.mock('../../comprehensive-scraper');
jest.mock('../../lib/ComedyCellarAPIClient');
jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));
jest.mock('../../config/default', () => ({
    cache: { timeSeconds: 300 },
    scraping: { daysAhead: 90 }
}));

const ComprehensiveComedyCellarScraper = require('../../comprehensive-scraper');

describe('LineupService', () => {
    let service;
    let mockScraperInstance;
    
    beforeEach(() => {
        jest.clearAllMocks();
        
        // Setup Scraper mock
        mockScraperInstance = {
            scrapeAllUpcomingShows: jest.fn().mockResolvedValue({
                shows: [{ id: '1', title: 'Test Show' }],
                venues: {}
            })
        };
        ComprehensiveComedyCellarScraper.mockImplementation(() => mockScraperInstance);
        
        service = new LineupService({});
    });

    test('refreshLineup should prevent concurrent scrapes', async () => {
        // Slow down the scraper to simulate work
        mockScraperInstance.scrapeAllUpcomingShows.mockImplementation(() => 
            new Promise(resolve => setTimeout(() => resolve({ shows: [] }), 50))
        );

        // Call refreshLineup twice concurrently
        const promise1 = service.refreshLineup();
        const promise2 = service.refreshLineup();

        await Promise.all([promise1, promise2]);

        expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(1);
    });

    test('refreshLineup should save state to file on success', async () => {
        await service.refreshLineup();
        
        expect(fs.writeFile).toHaveBeenCalled();
        // Check if the first argument to writeFile contains the correct path part
        expect(fs.writeFile.mock.calls[0][0]).toContain('lineup-cache.json');
    });
});
